//! 协议探测:接入点表单「测试连接」背后那一次最小补全请求。
//!
//! 这一枪不借 rig 的补全客户端发,而是自己发、自己判读。原因是部分网关(智谱的
//! Responses 端点)在密钥无效时回 **HTTP 200 + 错误体**,经 rig 的响应解析后只剩
//! 一句「the payload names no `type`」,状态码与服务商原话全丢了。自己看状态码和
//! 响应体,才能把「密钥不对 / 没走套餐额度 / 地址上没有这个接口」翻译成用户照着
//! 能做的话。
//!
//! 请求形状与 rig 正式对话时发出的保持一致(路径、鉴权头、非流式最小补全):
//! 探测通过,正式对话的鉴权与协议就是通的。

use std::time::Duration;

use rig::http_client::{DynHttpClient, Error as HttpError, HttpClientExt, ReqwestClient};
use serde_json::{json, Value};

use super::error_hints::{
    explain_http, is_unknown_model, provider_error, redacted_excerpt, RAW_PREFIX,
};
use super::provider::{dressed, endpoint_base, ProviderError};
use crate::domain::agent::ProtocolKind;

/// 探测整体超时(连接 + 读体):推理模型可能要先想一会儿才吐出第一个字。
const PROBE_TIMEOUT: Duration = Duration::from_secs(60);
/// 探测请求的输出上限(tokens):只为让请求合法,几乎不花额度。
const PROBE_MAX_TOKENS: u16 = 16;
/// 探测用的输入。
const PROBE_PROMPT: &str = "ping";
/// Anthropic Messages 的必填版本头(与 rig 正式对话时发的一致)。
const ANTHROPIC_VERSION: &str = "2023-06-01";
/// 可能承载请求 ID 的响应头(排查时报给服务商用)。
const REQUEST_ID_HEADERS: [&str; 4] = [
    "x-request-id",
    "request-id",
    "x-ms-request-id",
    "x-onecloud-request-id",
];

/// 探测结论。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeOutcome {
    /// 端点按要求的协议应答了。
    Supported,
    /// 这个地址上没有该协议的接口(404 / 405 / 501)。
    Unsupported,
    /// 密钥被服务商拒绝。
    CredentialRejected,
    /// 其它失败(额度、限流、网络、应答形状不对等),原因见判读依据。
    Other,
}

impl ProbeOutcome {
    /// 是否可判定为「支持要求的协议」。
    #[must_use]
    pub fn is_supported(self) -> bool {
        matches!(self, Self::Supported)
    }
}

/// 判读依据:给用户的说明文案从它来。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProbeDetail {
    /// 服务商给了 HTTP 应答:状态码 + 响应体摘要(服务商在 2xx 里自带状态码时取它的)。
    Http { status: u16, raw: String },
    /// 服务商应答了,但返回的不是这种 API 格式的应答。
    Unexpected { protocol: ProtocolKind, raw: String },
    /// 请求没有到达服务商,传输错误原文随附。
    Transport(String),
    /// 应答传到一半断了。
    Unread(String),
    /// 等不到应答。
    Timeout,
}

/// 一次探测的判读:结论 + 依据。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeVerdict {
    /// 结论。
    pub outcome: ProbeOutcome,
    /// 依据。
    pub detail: ProbeDetail,
}

impl ProbeVerdict {
    /// 面向用户的说明(界面原样展示):通过说哪个模型应答了,失败说原因与出路。
    #[must_use]
    pub fn message(&self, model: &str) -> String {
        if self.outcome == ProbeOutcome::Supported {
            return format!("{model} 已应答,接入点可用");
        }
        match &self.detail {
            ProbeDetail::Http { status, raw } => explain_http(Some(*status), raw),
            ProbeDetail::Unexpected { protocol, raw } => [
                format!(
                    "{} 格式的应答没有出现,这个地址回的是别的内容。",
                    format_name(*protocol)
                ),
                "它可能只支持另一种 API 格式,或地址指向了别的接口;换一种格式再试,或对照服务商文档核对地址。"
                    .to_owned(),
                format!("{RAW_PREFIX}{raw}"),
            ]
            .join("\n"),
            ProbeDetail::Transport(raw) => explain_http(None, raw),
            ProbeDetail::Unread(raw) => [
                "服务商的应答没有传完(连接中途断开)。".to_owned(),
                "多为网络不稳或代理中断,重试一次;持续出现请检查网络与代理。".to_owned(),
                format!("{RAW_PREFIX}{raw}"),
            ]
            .join("\n"),
            ProbeDetail::Timeout => format!(
                "等了 {} 秒服务商还没有应答。\n可能是网络慢或服务商在排队,稍后重试;地址在境外时请确认代理可用。",
                PROBE_TIMEOUT.as_secs()
            ),
        }
    }
}

/// API 格式的名字(与服务商文档、界面上的叫法一致)。
fn format_name(protocol: ProtocolKind) -> &'static str {
    match protocol {
        ProtocolKind::AnthropicMessages => "Anthropic Messages",
        ProtocolKind::OpenAiResponses => "OpenAI Responses",
    }
}

/// 协议探测器。
#[derive(Clone)]
pub struct ProtocolProbe {
    http: DynHttpClient,
}

impl ProtocolProbe {
    /// 进程级共享传输。
    #[must_use]
    pub fn shared() -> Self {
        Self {
            http: DynHttpClient::new(ReqwestClient::default()),
        }
    }

    /// 以给定传输构造(报文测试注入假传输用)。
    #[must_use]
    pub fn with_client(http: DynHttpClient) -> Self {
        Self { http }
    }

    /// 发一次最小补全请求,判读端点是否实现了要求的协议。
    ///
    /// 只用于接入点保存前的探测。直接收协议、模型与端点事实:探测对象可以尚未通过
    /// 验证、尚未落库。地址归一与鉴权头加工同正式对话共用一套(`provider`),测通的
    /// 才是对话真正会发的那一枪。失败一律折成判读交回,不向上抛;响应体里的密钥会被
    /// 替换成 `***`(个别网关会把请求头回显进错误页)。
    ///
    /// # Errors
    /// 密钥空白 → [`ProviderError::MissingApiKey`];请求组装失败 → [`ProviderError::Call`]。
    pub async fn probe(
        &self,
        protocol: ProtocolKind,
        model: &str,
        base_url: Option<&str>,
        api_key: &str,
    ) -> Result<ProbeVerdict, ProviderError> {
        let key = api_key.trim();
        if key.is_empty() {
            return Err(ProviderError::MissingApiKey);
        }
        let request = build_request(protocol, model, base_url, key)?;
        let http = dressed(protocol, base_url, self.http.clone());
        // 超时罩住「发送 + 读体」整体:只罩一半会出现请求已发出、读体悬死的状态。
        let send = async {
            match http.send::<Vec<u8>, Vec<u8>>(request).await {
                Ok(response) => Reply {
                    status: response.status().as_u16(),
                    request_id: request_id(response.headers()),
                    body: response
                        .into_body()
                        .await
                        .map_err(|unread| unread.to_string()),
                },
                Err(HttpError::InvalidStatusCodeWithDetails {
                    status,
                    body,
                    headers,
                }) => Reply {
                    status: status.as_u16(),
                    request_id: request_id(&headers),
                    body: Ok(body.into_bytes()),
                },
                Err(transport) => Reply {
                    status: 0,
                    request_id: None,
                    body: Err(transport.to_string()),
                },
            }
        };
        let reply = match tokio::time::timeout(PROBE_TIMEOUT, send).await {
            Ok(reply) => reply,
            Err(_) => {
                return Ok(ProbeVerdict {
                    outcome: ProbeOutcome::Other,
                    detail: ProbeDetail::Timeout,
                });
            }
        };
        let bytes = match reply.body {
            Ok(bytes) => bytes,
            Err(unread) if reply.status == 0 => {
                return Ok(ProbeVerdict {
                    outcome: ProbeOutcome::Other,
                    detail: ProbeDetail::Transport(redacted_excerpt(&unread, key)),
                });
            }
            Err(unread) => {
                tracing::warn!("协议探测:响应没有读完({protocol:?}):{unread}");
                return Ok(ProbeVerdict {
                    outcome: ProbeOutcome::Other,
                    detail: ProbeDetail::Unread(redacted_excerpt(&unread, key)),
                });
            }
        };
        let text = String::from_utf8_lossy(&bytes);
        let raw = with_request_id(redacted_excerpt(&text, key), reply.request_id.as_deref());
        // 说明文案里引用的状态码:通过时是实际状态;失败时可能是服务商在 2xx 里自带的那个。
        let (outcome, status) = match judge(protocol, reply.status, &text) {
            Judgement::Supported => (ProbeOutcome::Supported, Some(reply.status)),
            Judgement::CredentialRejected { status } => {
                (ProbeOutcome::CredentialRejected, Some(status))
            }
            Judgement::Unsupported { status } => (ProbeOutcome::Unsupported, Some(status)),
            Judgement::Failed { status } => (ProbeOutcome::Other, Some(status)),
            Judgement::Unexpected => (ProbeOutcome::Other, None),
        };
        let detail = match status {
            Some(status) => ProbeDetail::Http { status, raw },
            None => ProbeDetail::Unexpected { protocol, raw },
        };
        Ok(ProbeVerdict { outcome, detail })
    }
}

/// 一次应答的三要素(`status` 为 0 表示请求没有到达服务商)。
struct Reply {
    status: u16,
    request_id: Option<String>,
    body: Result<Vec<u8>, String>,
}

/// 判读结论的中间表示:分类 + 说明文案要引用的状态码。
enum Judgement {
    Supported,
    CredentialRejected {
        status: u16,
    },
    Unsupported {
        status: u16,
    },
    /// 其它错误(额度、限流、服务商故障;状态码可能取自 2xx 里自带的错误体)。
    Failed {
        status: u16,
    },
    /// 2xx,但应答不是这种协议的形状。
    Unexpected,
}

/// 组装探测请求:路径、鉴权头与请求体都照 rig 正式对话时的样子(地址归一与「补
/// Bearer」由 `provider` 统一负责,这里只写协议本身的事实)。
fn build_request(
    protocol: ProtocolKind,
    model: &str,
    base_url: Option<&str>,
    api_key: &str,
) -> Result<rig::http_client::Request<Vec<u8>>, ProviderError> {
    let base = endpoint_base(protocol, base_url);
    let (url, body) = match protocol {
        ProtocolKind::OpenAiResponses => (
            format!("{base}/responses"),
            json!({
                "model": model,
                "input": PROBE_PROMPT,
                "max_output_tokens": PROBE_MAX_TOKENS,
                "stream": false,
            }),
        ),
        ProtocolKind::AnthropicMessages => (
            format!("{base}/v1/messages"),
            json!({
                "model": model,
                "max_tokens": PROBE_MAX_TOKENS,
                "messages": [{"role": "user", "content": PROBE_PROMPT}],
            }),
        ),
    };
    let bytes = serde_json::to_vec(&body)
        .map_err(|err| ProviderError::Call(format!("探测请求组装失败:{err}")))?;
    let assembled = match protocol {
        ProtocolKind::OpenAiResponses => rig::http_client::Request::post(url)
            .header("authorization", format!("Bearer {api_key}"))
            .header("content-type", "application/json")
            .body(bytes),
        ProtocolKind::AnthropicMessages => rig::http_client::Request::post(url)
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header("content-type", "application/json")
            .body(bytes),
    };
    assembled.map_err(|err| ProviderError::Call(format!("探测请求组装失败:{err}")))
}

/// 从响应头里取请求 ID。
fn request_id(headers: &rig::http_client::HeaderMap) -> Option<String> {
    REQUEST_ID_HEADERS.iter().find_map(|name| {
        headers
            .get(*name)
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    })
}

/// 有请求 ID 时缀在原文后面(rig 的错误也是这个形状,文案层统一认它)。
fn with_request_id(raw: String, request_id: Option<&str>) -> String {
    match request_id {
        Some(id) => format!("{raw} (request id: {id})"),
        None => raw,
    }
}

/// 文本最外层的 JSON 对象(不是 JSON 文档时为 `None`)。
fn parse_object(text: &str) -> Option<Value> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    if start >= end {
        return None;
    }
    serde_json::from_str(&text[start..=end]).ok()
}

/// HTTP 200 却带错误体(智谱系网关的做法):返回服务商给的状态码(没有为 `None`)
/// 与原话;正常应答返回 `None`。
fn embedded_error(json: &Value) -> Option<(Option<u16>, String)> {
    let error = json.get("error");
    let failed = json.get("success").and_then(Value::as_bool) == Some(false)
        || json.get("type").and_then(Value::as_str) == Some("error")
        || error.is_some_and(|error| {
            error.is_object() || error.as_str().is_some_and(|text| !text.trim().is_empty())
        });
    if !failed {
        return None;
    }
    let code = error
        .and_then(|error| error.get("code"))
        .or_else(|| json.get("code"))
        .and_then(|code| match code {
            Value::String(code) => code.trim().parse::<u16>().ok(),
            Value::Number(code) => code.as_u64().and_then(|code| u16::try_from(code).ok()),
            _ => None,
        });
    let message = ["message", "msg"]
        .iter()
        .find_map(|key| {
            error
                .and_then(|error| error.get(*key))
                .and_then(Value::as_str)
        })
        .or_else(|| {
            ["message", "msg"]
                .iter()
                .find_map(|key| json.get(*key).and_then(Value::as_str))
        })
        .or_else(|| error.and_then(Value::as_str))
        .unwrap_or_default()
        .trim()
        .to_owned();
    Some((code, message))
}

/// 原话是否在说「密钥 / 令牌不对」。
fn mentions_key(message: &str) -> bool {
    let lower = message.to_lowercase();
    [
        "令牌",
        "api key",
        "apikey",
        "api_key",
        "unauthor",
        "authenticat",
        "鉴权",
        "认证失败",
        "token非法",
        "token 非法",
        "token已过期",
        "token 已过期",
        "invalid token",
        "invalid api",
        "密钥无效",
        "密钥不正确",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

/// 是否该协议的正常应答(JSON 文档,或带协议事件的 SSE 流)。
fn is_protocol_payload(protocol: ProtocolKind, body: &str) -> bool {
    if let Some(json) = parse_object(body) {
        let text = |key: &str| json.get(key).and_then(Value::as_str);
        return match protocol {
            // Messages 的完整应答,或事件流的首个事件(只带一个事件的流也读得出对象)。
            ProtocolKind::AnthropicMessages => {
                matches!(text("type"), Some("message" | "message_start"))
                    || text("role") == Some("assistant")
            }
            ProtocolKind::OpenAiResponses => {
                text("object") == Some("response")
                    || text("type").is_some_and(|kind| kind.starts_with("response."))
            }
        };
    }
    let head = body.trim_start();
    let stream = head.starts_with("event:") || head.starts_with("data:");
    stream
        && match protocol {
            ProtocolKind::AnthropicMessages => body.contains("message_start"),
            ProtocolKind::OpenAiResponses => body.contains("response."),
        }
}

/// 由 HTTP 状态与响应体判读;纯函数,单测直接喂报文。
///
/// 2xx 先认「带了错误体」的错误(服务商自带的状态码优先),再认协议应答的形状 ——
/// 2xx 但形状不对不算通过(地址可能指到了别的接口上)。
fn judge(protocol: ProtocolKind, status: u16, body: &str) -> Judgement {
    match status {
        401 | 403 => return Judgement::CredentialRejected { status },
        404 | 405 | 501 => {
            // 模型不存在时也有服务商回 404(OpenAI、SambaNova、Fireworks):原话在说
            // 模型,就按「其它失败」交回原话,别断成地址上没有这个接口。
            let unknown_model = parse_object(body)
                .as_ref()
                .and_then(provider_error)
                .is_some_and(|(code, message)| is_unknown_model(code.as_deref(), &message));
            return if unknown_model {
                Judgement::Failed { status }
            } else {
                Judgement::Unsupported { status }
            };
        }
        200..=299 => {}
        _ => return Judgement::Failed { status },
    }
    if let Some(json) = parse_object(body) {
        if let Some((code, message)) = embedded_error(&json) {
            let key_rejected =
                matches!(code, Some(401 | 403 | 1001..=1004)) || mentions_key(&message);
            let effective = match code {
                Some(code) if (400..=599).contains(&code) => code,
                _ if key_rejected => 401,
                _ => status,
            };
            return if key_rejected {
                Judgement::CredentialRejected { status: effective }
            } else {
                Judgement::Failed { status: effective }
            };
        }
    }
    if is_protocol_payload(protocol, body) {
        Judgement::Supported
    } else {
        Judgement::Unexpected
    }
}
