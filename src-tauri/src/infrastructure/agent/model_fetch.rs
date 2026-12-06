//! 远端模型列表获取(接入点表单「获取模型列表」按钮的后端)。
//!
//! 与 [`super::web_search`] 同一手法:复用 rig 的 `http_client` 传输端口,
//! 不另引 HTTP 依赖。鉴权头按协议分流 —— Anthropic 端点用 `x-api-key` +
//! `anthropic-version`,OpenAI 端点用 `Authorization: Bearer`;部分内置
//! 预设(如 Kimi、火山方舟)的列表地址刻意落在 OpenAI 系路径上,因此
//! Anthropic 协议的请求同时携带 `Authorization: Bearer`,两族端点都能过
//! (服务端只认自己那一个头,多带的头被忽略)。报文兼容 `data[].id`
//! (OpenAI/Anthropic 官方文档)与 `models[].slug`(智谱 Responses 目录)。

use std::time::Duration;

use rig::http_client::{DynHttpClient, Error as HttpError, HttpClientExt, ReqwestClient};

use super::error_hints;
use crate::domain::agent::ProtocolKind;

/// 列表请求整体超时(连接 + 读体)。
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);
/// 错误响应体截断长度:404 页可能是几十 KB 的 HTML,不整页进错误串。
pub(crate) const ERROR_BODY_MAX_CHARS: usize = 512;
/// Anthropic 协议版本头(官方 List Models 文档示例值)。
const ANTHROPIC_VERSION: &str = "2026-10-21";

/// 拉到的一条远端模型。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteModel {
    /// 模型 ID(接入点里要填的那个名字)。
    pub id: String,
    /// 归属方(OpenAI 风格 `owned_by`;没有为 `None`)。
    pub owned_by: Option<String>,
}

/// 拉取失败分类:命令层据此映射稳定的 IPC 错误码(AGENTS.md §5)。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelFetchKind {
    /// 密钥被端点拒绝(401/403,或智谱系 200 + 鉴权错误体)。
    AuthRejected,
    /// 超时。
    Timeout,
    /// 网络/HTTP 其它失败。
    Network,
    /// 这家提供商不提供模型列表接口(界面不应给出「获取模型列表」入口)。
    NoList,
}

/// 面向调用方的失败:分类 + 面向用户的一句话(原文随附,不含密钥)。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelFetchError {
    /// 失败分类(IPC 错误码映射用)。
    pub kind: ModelFetchKind,
    /// 面向用户的文案。
    pub message: String,
}

impl ModelFetchError {
    /// 网络类失败。
    fn network(message: String) -> Self {
        Self {
            kind: ModelFetchKind::Network,
            message,
        }
    }
}

/// 两种兼容报文形状(其余字段忽略;`models` 收成 `Value`,见下方注释)。
#[derive(serde::Deserialize)]
struct ModelsResponse {
    #[serde(default)]
    data: Option<Vec<ModelEntry>>,
    #[serde(default)]
    models: Option<serde_json::Value>,
}

#[derive(serde::Deserialize)]
struct ModelEntry {
    id: String,
    #[serde(default)]
    owned_by: Option<String>,
}

/// 模型列表获取器。
#[derive(Clone)]
pub struct ModelListFetcher {
    http: DynHttpClient,
}

impl ModelListFetcher {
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

    /// 按协议与端点事实拉取模型列表。
    ///
    /// `base_url` 为 `None` 表示官方地址;命中预设端点时直接用预设的列表地址,
    /// 否则按协议生成候选地址依次尝试。密钥只进请求头,不进错误串。
    ///
    /// # Errors
    /// 见 [`ModelFetchError`];404/405 视为「该地址没有列表端点」,自动换下一候选。
    pub async fn fetch(
        &self,
        protocol: ProtocolKind,
        base_url: Option<&str>,
        api_key: &str,
    ) -> Result<Vec<RemoteModel>, ModelFetchError> {
        if api_key.trim().is_empty() {
            return Err(ModelFetchError {
                kind: ModelFetchKind::AuthRejected,
                message: "先填 API 密钥才能获取模型列表".into(),
            });
        }
        let candidates = candidate_urls(protocol, base_url)?;
        let mut last_err = String::new();
        for url in &candidates {
            match self.fetch_one(url, protocol, api_key).await {
                Ok(models) => return Ok(models),
                // 404/405 → 该地址没有列表端点,换下一个候选
                Err(err) if err.is_not_found() => last_err = err.error.message,
                Err(err) => return Err(err.error),
            }
        }
        Err(ModelFetchError::network(format!(
            "这个地址上没有找到模型列表接口。\n可以直接勾选推荐模型,或在下方手动添加模型名。\n{}{last_err}",
            error_hints::RAW_PREFIX
        )))
    }

    /// 请求单个地址并解析。
    async fn fetch_one(
        &self,
        url: &str,
        protocol: ProtocolKind,
        api_key: &str,
    ) -> Result<Vec<RemoteModel>, Fault> {
        let key = api_key.trim();
        let mut request = rig::http_client::Request::get(url);
        if matches!(protocol, ProtocolKind::AnthropicMessages) {
            // Anthropic 头照发;同时带 Bearer,兼容列表地址落在 OpenAI 系
            // 路径上的预设(Kimi /anthropic → /v1/models,方舟 /api/coding → /api/v3/models)。
            request = request
                .header("x-api-key", key)
                .header("anthropic-version", ANTHROPIC_VERSION)
                .header("authorization", format!("Bearer {key}"));
        } else {
            request = request.header("authorization", format!("Bearer {key}"));
        }
        let request = request
            .body(Vec::new())
            .map_err(|err| Fault::network(format!("请求组装失败:{err}")))?;
        let fetch = async {
            let response = self
                .http
                .send::<Vec<u8>, Vec<u8>>(request)
                .await
                .map_err(|err| Fault::from_http(err, key))?;
            response
                .into_body()
                .await
                .map_err(|err| Fault::from_http(err, key))
        };
        let payload = tokio::time::timeout(FETCH_TIMEOUT, fetch)
            .await
            .map_err(|_| {
                Fault::new(
                    ModelFetchKind::Timeout,
                    "获取模型列表超时(20 秒),请稍后再试",
                )
            })??;
        // 个别网关会把密钥回显进错误应答:进文案的文本先脱敏(模型列表里不会出现密钥)。
        let text = error_hints::redact(&String::from_utf8_lossy(&payload), key);
        let json: serde_json::Value = serde_json::from_str(&text).map_err(|_| {
            // 404 页一类的非 JSON 响应:把 body 摘要带出来,而不是只说「解析失败」。
            Fault::network(format!(
                "服务商的应答不是一份模型列表。\n{}{}",
                error_hints::RAW_PREFIX,
                excerpt(text.as_bytes())
            ))
        })?;
        // 智谱系网关在未鉴权/出错时回 HTTP 200 + 错误 body(`success:false`):先认出来,
        // 按真实原因分类,不要掉进「不是模型列表」的泛化文案。
        if let Some(fault) = embedded_error(&json, &text) {
            return Err(fault);
        }
        let parsed: ModelsResponse = serde_json::from_value(json).map_err(|_| {
            Fault::network("响应不是模型列表 JSON(缺少 data 或 models 列表)".to_owned())
        })?;
        let mut models: Vec<RemoteModel> = match parsed.data {
            Some(data) => data
                .into_iter()
                .filter(|entry| !entry.id.trim().is_empty())
                .map(|entry| RemoteModel {
                    id: entry.id,
                    owned_by: entry.owned_by,
                })
                .collect(),
            // 智谱 Responses 目录:{"models":[{"slug":"..."}]},slug 优先、id 兜底
            None => catalog_model_ids(parsed.models)
                .into_iter()
                .map(|id| RemoteModel { id, owned_by: None })
                .collect(),
        };
        if models.is_empty() {
            return Err(Fault::network(format!(
                "端点没有返回任何模型:{}",
                excerpt(text.as_bytes())
            )));
        }
        models.sort_by(|left, right| left.id.cmp(&right.id));
        Ok(models)
    }
}

/// 单次获取失败:带分类,并区分「路径不存在」好换下一个候选。
#[derive(Debug, Clone, PartialEq, Eq)]
struct Fault {
    /// 错误本体。
    error: ModelFetchError,
    /// 是否「地址不存在」(404/405):是则换下一候选,否则整单失败。
    not_found: bool,
}

impl Fault {
    /// 由分类与文案构造(非 404 失败)。
    fn new(kind: ModelFetchKind, message: &str) -> Self {
        Self {
            error: ModelFetchError {
                kind,
                message: message.to_owned(),
            },
            not_found: false,
        }
    }

    /// 网络类失败。
    fn network(message: String) -> Self {
        Self {
            error: ModelFetchError::network(message),
            not_found: false,
        }
    }

    /// 是否「地址不存在」(404/405,换下一候选)。
    fn is_not_found(&self) -> bool {
        self.not_found
    }

    /// 传输错误 → 分类失败(原文随附;服务商回显的密钥替换成 `***`)。
    fn from_http(err: HttpError, api_key: &str) -> Self {
        if let Some(status) = err.non_success_status() {
            let code = status.as_u16();
            let body = err.non_success_body().unwrap_or_default();
            let detail = error_hints::redacted_excerpt(body, api_key);
            // 404 / 405 会换下一候选地址,全部落空时由调用方汇总成一句话,这里只留响应体摘要。
            let message = if matches!(code, 404 | 405) {
                detail
            } else {
                error_hints::explain_http(Some(code), &detail)
            };
            return Self {
                error: ModelFetchError {
                    kind: if matches!(code, 401 | 403) {
                        ModelFetchKind::AuthRejected
                    } else {
                        ModelFetchKind::Network
                    },
                    message,
                },
                not_found: matches!(code, 404 | 405),
            };
        }
        Self::network(error_hints::explain_http(
            None,
            &error_hints::redact(&err.to_string(), api_key),
        ))
    }
}

/// `models[]` 条目里的模型名:`slug` 优先,回退 `id`,再回退去掉
/// `models/` 前缀的 `name`(取首段空白分隔);非数组、非字符串或空串一律跳过,不报错。
fn catalog_model_ids(models: Option<serde_json::Value>) -> Vec<String> {
    let Some(serde_json::Value::Array(entries)) = models else {
        return Vec::new();
    };
    entries
        .iter()
        .filter_map(|entry| {
            let id = ["slug", "id"]
                .iter()
                .find_map(|key| entry.get(key)?.as_str().filter(|s| !s.is_empty()))
                .map(str::to_owned)
                .or_else(|| {
                    entry
                        .get("name")?
                        .as_str()?
                        .strip_prefix("models/")?
                        .trim()
                        .split(' ')
                        .next()
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                })?;
            Some(id)
        })
        .collect()
}

/// HTTP 200 却带错误体的响应(没有模型列表,只有错误说明);正常列表返回 `None`。
///
/// 认两种形状:智谱系 `{"code":1001,"msg":"…","success":false}`,以及 OpenAI 风格
/// `{"error":{"message":"…"}}`。文案带上网关的原话,用户才知道是密钥不对还是额度问题。
fn embedded_error(json: &serde_json::Value, payload: &str) -> Option<Fault> {
    let has_list = matches!(json.get("data"), Some(serde_json::Value::Array(_)))
        || matches!(json.get("models"), Some(serde_json::Value::Array(_)));
    if has_list {
        return None;
    }
    let failed = json.get("success").and_then(serde_json::Value::as_bool) == Some(false)
        || json
            .get("error")
            .is_some_and(|error| error.is_object() || error.is_string());
    if !failed {
        return None;
    }
    let message = json
        .get("error")
        .and_then(|error| {
            error
                .get("message")
                .and_then(serde_json::Value::as_str)
                .or_else(|| error.as_str())
        })
        .or_else(|| json.get("msg").and_then(serde_json::Value::as_str))
        .or_else(|| json.get("message").and_then(serde_json::Value::as_str))
        .unwrap_or("")
        .trim()
        .to_owned();
    // 智谱的 1001–1004 = 没带鉴权头 / 密钥非法 / 已过期 / 验证失败;401、403 同理。
    let code = ["error", ""]
        .iter()
        .find_map(|path| {
            let parent = if path.is_empty() {
                Some(json)
            } else {
                json.get(*path)
            }?;
            Some(match parent.get("code")? {
                serde_json::Value::String(code) => code.trim().to_owned(),
                serde_json::Value::Number(code) => code.to_string(),
                _ => String::new(),
            })
        })
        .unwrap_or_default();
    let auth_rejected = matches!(
        code.as_str(),
        "401" | "403" | "1001" | "1002" | "1003" | "1004"
    ) || message.contains("Authentication")
        || message.contains("Authorization")
        || message.contains("api key")
        || message.contains("API Key")
        || message.contains("未收到");
    if message.is_empty() && code.is_empty() {
        return Some(Fault::new(
            ModelFetchKind::Network,
            "服务商的应答不是一份模型列表,也没有说明原因。",
        ));
    }
    // 文案里的状态码优先取服务商自带的那个(智谱旧式报文把它放在 2xx 的错误体里)。
    let status = code
        .parse::<u16>()
        .ok()
        .filter(|code| (400..=599).contains(code))
        .unwrap_or(if auth_rejected { 401 } else { 200 });
    Some(Fault::new(
        if auth_rejected {
            ModelFetchKind::AuthRejected
        } else {
            ModelFetchKind::Network
        },
        &error_hints::explain_http(Some(status), payload),
    ))
}

/// 生成模型列表端点的候选地址。
///
/// 1. 命中内置预设(含官方空地址)→ 只用预设的列表地址;预设声明「不提供列表」时直接报错;
/// 2. 自定义 Anthropic 地址 → `{base}/v1/models`、`{base}/models`;
/// 3. 自定义 OpenAI 地址 → 以 `/v{N}` 版本段结尾时拼 `/models`(OpenAI
///    惯例),否则拼 `/v1/models`,再补一个 `/models` 兜底。
fn candidate_urls(
    protocol: ProtocolKind,
    base_url: Option<&str>,
) -> Result<Vec<String>, ModelFetchError> {
    if let Some(preset) = super::presets::match_preset(protocol, base_url) {
        return match preset.resolved_models_url(protocol) {
            Some(url) => Ok(vec![url]),
            None => Err(ModelFetchError {
                kind: ModelFetchKind::NoList,
                message: "这家提供商不提供模型列表接口:请直接勾选推荐模型,或在下方手动添加模型名"
                    .into(),
            }),
        };
    }
    let Some(raw) = base_url.map(str::trim).filter(|value| !value.is_empty()) else {
        return Err(ModelFetchError {
            kind: ModelFetchKind::Network,
            message: "地址为空:请先选提供商或填写接入点地址".into(),
        });
    };
    let base = raw.trim_end_matches('/');
    let mut candidates: Vec<String> = match protocol {
        ProtocolKind::AnthropicMessages => {
            vec![format!("{base}/v1/models"), format!("{base}/models")]
        }
        ProtocolKind::OpenAiResponses => {
            let ends_with_version = base.rsplit('/').next().is_some_and(|segment| {
                segment.len() > 1
                    && segment.starts_with('v')
                    && segment[1..].chars().all(|c| c.is_ascii_digit())
            });
            if ends_with_version {
                vec![format!("{base}/models"), format!("{base}/v1/models")]
            } else {
                vec![format!("{base}/v1/models"), format!("{base}/models")]
            }
        }
    };
    candidates.dedup();
    Ok(candidates)
}

/// 响应体摘要(错误串里只放前 512 个字符)。
pub(crate) fn excerpt(payload: &[u8]) -> String {
    let text = String::from_utf8_lossy(payload);
    let mut taken: String = text.chars().take(ERROR_BODY_MAX_CHARS).collect();
    if text.chars().count() > ERROR_BODY_MAX_CHARS {
        taken.push('…');
    }
    taken.trim().to_owned()
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    use rig::http_client::{Request, Response};

    use super::*;

    #[test]
    fn candidate_urls_follow_protocol_conventions() {
        // 预设端点:直接用预设的列表地址(含官方空地址)
        assert_eq!(
            candidate_urls(ProtocolKind::AnthropicMessages, None).unwrap(),
            vec!["https://api.anthropic.com/v1/models".to_owned()]
        );
        assert_eq!(
            candidate_urls(
                ProtocolKind::AnthropicMessages,
                Some("https://open.bigmodel.cn/api/anthropic")
            )
            .unwrap(),
            vec!["https://open.bigmodel.cn/api/anthropic/v1/models".to_owned()]
        );
        // 自定义 Anthropic 地址
        assert_eq!(
            candidate_urls(
                ProtocolKind::AnthropicMessages,
                Some("https://gw.example.com")
            )
            .unwrap(),
            vec![
                "https://gw.example.com/v1/models".to_owned(),
                "https://gw.example.com/models".to_owned(),
            ]
        );
        // 自定义 OpenAI 地址:版本段结尾拼 /models 在前
        assert_eq!(
            candidate_urls(
                ProtocolKind::OpenAiResponses,
                Some("https://gw.example.com/v4")
            )
            .unwrap(),
            vec![
                "https://gw.example.com/v4/models".to_owned(),
                "https://gw.example.com/v4/v1/models".to_owned(),
            ]
        );
    }

    #[test]
    fn catalog_model_ids_reads_slug_id_and_name() {
        // 模拟智谱 Responses 目录:解析入口拿到的是 `models` 字段的值,不是整个 body。
        let body = serde_json::json!({ "models": [
            { "slug": "glm-5.3" },
            { "id": "fallback-id" },
            { "name": "models/gpt-5.6 snapshot" },
            { "name": "models/" },
            { "other": true },
            "not-an-object"
        ]});
        let models = body.get("models").cloned();
        assert_eq!(
            catalog_model_ids(models),
            vec![
                "glm-5.3".to_owned(),
                "fallback-id".to_owned(),
                "gpt-5.6".to_owned(),
            ]
        );
        assert!(catalog_model_ids(None).is_empty());
    }

    /// 可编排的假传输:按请求 URL 依次回放脚本响应,并记录每次请求的
    /// URL 与鉴权头(构造手法对齐 rig-http 自带 RecordingHttpClient)。
    #[derive(Clone, Default)]
    struct StubTransport {
        /// 每个请求到达时弹出一笔回放;空了回 501。
        replies: Arc<Mutex<VecDeque<Reply>>>,
        /// 已发出的请求(URL, 是否带 x-api-key, 是否带 Bearer)。
        seen: Arc<Mutex<Vec<(String, bool, bool)>>>,
    }

    /// 一笔回放。
    enum Reply {
        /// 200 + JSON 体。
        Json(u16, String),
        /// 非 2xx(走 InvalidStatusCodeWithDetails 分类)。
        Failure(rig::http_client::StatusCode, String),
    }

    impl StubTransport {
        /// 追加一笔 200 JSON 回放。
        fn push_json(&self, body: &str) {
            self.replies
                .lock()
                .expect("回放锁")
                .push_back(Reply::Json(200, body.to_owned()));
        }

        /// 追加一笔失败回放。
        fn push_failure(&self, status: rig::http_client::StatusCode, body: &str) {
            self.replies
                .lock()
                .expect("回放锁")
                .push_back(Reply::Failure(status, body.to_owned()));
        }

        /// 已记录请求的快照。
        fn take(&self) -> Vec<(String, bool, bool)> {
            std::mem::take(&mut *self.seen.lock().expect("记录锁"))
        }
    }

    impl HttpClientExt for StubTransport {
        fn send<T, U>(
            &self,
            req: Request<T>,
        ) -> impl std::future::Future<
            Output = rig::http_client::Result<Response<rig::http_client::LazyBody<U>>>,
        > + Send
               + 'static
        where
            T: Into<rig::http_client::Bytes> + Send,
            U: From<rig::http_client::Bytes> + Send + 'static,
        {
            let url = req.uri().to_string();
            let has_api_key = req.headers().contains_key("x-api-key");
            let has_bearer = req
                .headers()
                .get("authorization")
                .and_then(|value| value.to_str().ok())
                .is_some_and(|value| value.starts_with("Bearer "));
            self.seen
                .lock()
                .expect("记录锁")
                .push((url, has_api_key, has_bearer));
            let reply = self
                .replies
                .lock()
                .expect("回放锁")
                .pop_front()
                .unwrap_or(Reply::Failure(
                    rig::http_client::StatusCode::NOT_IMPLEMENTED,
                    String::new(),
                ));
            async move {
                match reply {
                    Reply::Json(status, body) => {
                        let bytes = rig::http_client::Bytes::from(body);
                        let lazy: rig::http_client::LazyBody<U> =
                            Box::pin(async move { Ok(U::from(bytes)) });
                        Response::builder()
                            .status(status)
                            .body(lazy)
                            .map_err(rig::http_client::Error::Protocol)
                    }
                    Reply::Failure(status, body) => {
                        Err(rig::http_client::Error::InvalidStatusCodeWithDetails {
                            status,
                            body,
                            headers: rig::http_client::HeaderMap::new(),
                        })
                    }
                }
            }
        }

        fn send_multipart<U>(
            &self,
            _req: Request<rig::http_client::MultipartForm>,
        ) -> impl std::future::Future<
            Output = rig::http_client::Result<Response<rig::http_client::LazyBody<U>>>,
        > + Send
               + 'static
        where
            U: From<rig::http_client::Bytes> + Send + 'static,
        {
            let reply = rig::http_client::Error::InvalidStatusCodeWithDetails {
                status: rig::http_client::StatusCode::NOT_IMPLEMENTED,
                body: "multipart 未经脚本".into(),
                headers: rig::http_client::HeaderMap::new(),
            };
            async { Err(reply) }
        }

        fn send_streaming<T>(
            &self,
            _req: Request<T>,
        ) -> impl std::future::Future<
            Output = rig::http_client::Result<rig::http_client::StreamingResponse>,
        > + Send
        where
            T: Into<rig::http_client::Bytes> + Send,
        {
            let reply = rig::http_client::Error::InvalidStatusCodeWithDetails {
                status: rig::http_client::StatusCode::NOT_IMPLEMENTED,
                body: "流式未经脚本".into(),
                headers: rig::http_client::HeaderMap::new(),
            };
            async { Err(reply) }
        }
    }

    /// 用假传输构造获取器。
    fn fetcher(transport: &StubTransport) -> ModelListFetcher {
        ModelListFetcher::with_client(DynHttpClient::new(transport.clone()))
    }

    /// OpenAI 风格的列表体。
    const OPENAI_BODY: &str = r#"{"object":"list","data":[
        {"id":"gpt-5.6","object":"model","owned_by":"openai"},
        {"id":"  ","object":"model"},
        {"id":"gpt-5.6-mini","object":"model","owned_by":"openai"}
    ]}"#;

    /// 解析 data[].id(含空 id 过滤),Anthropic 协议同时携带两族鉴权头。
    #[tokio::test]
    async fn parses_openai_shape_and_sends_both_auth_headers_on_anthropic() {
        let transport = StubTransport::default();
        transport.push_json(OPENAI_BODY);
        let models = fetcher(&transport)
            .fetch(
                ProtocolKind::AnthropicMessages,
                Some("https://gw.example.com"),
                "sk-x",
            )
            .await
            .expect("应成功");
        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            ["gpt-5.6", "gpt-5.6-mini"]
        );
        assert_eq!(models[0].owned_by.as_deref(), Some("openai"));
        // Kimi/方舟预设的列表地址在 OpenAI 系路径上:Anthropic 协议必须同时带
        // x-api-key 与 Bearer,两族端点才能都过(否则有效密钥被当无鉴权拒绝)。
        let seen = transport.take();
        assert_eq!(seen.len(), 1);
        assert!(seen[0].1, "缺 x-api-key");
        assert!(seen[0].2, "缺 Authorization: Bearer");
    }

    /// OpenAI 协议只带 Bearer;解析智谱 Responses 的 models[].slug 形状。
    #[tokio::test]
    async fn parses_zhipu_slug_shape_with_bearer_only() {
        let transport = StubTransport::default();
        transport.push_json(r#"{"models":[{"slug":"glm-5.3"},{"slug":"glm-5.3-flash"}]}"#);
        let models = fetcher(&transport)
            .fetch(
                ProtocolKind::OpenAiResponses,
                Some("https://open.bigmodel.cn/api/v1"),
                "sk-z",
            )
            .await
            .expect("应成功");
        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            ["glm-5.3", "glm-5.3-flash"]
        );
        let seen = transport.take();
        assert_eq!(seen.len(), 1, "命中预设只用列表地址");
        assert!(!seen[0].1, "OpenAI 协议不应带 x-api-key");
        assert!(seen[0].2, "缺 Authorization: Bearer");
    }

    /// 404 换下一候选;全部 404 聚合成一条失败。
    #[tokio::test]
    async fn not_found_falls_through_to_next_candidate() {
        let transport = StubTransport::default();
        transport.push_failure(rig::http_client::StatusCode::NOT_FOUND, "<html>404</html>");
        transport.push_json(OPENAI_BODY);
        let models = fetcher(&transport)
            .fetch(
                ProtocolKind::AnthropicMessages,
                Some("https://gw.example.com"),
                "sk-x",
            )
            .await
            .expect("第二候选应成功");
        assert_eq!(models.len(), 2);
        let seen = transport.take();
        assert_eq!(
            seen.iter()
                .map(|(url, _, _)| url.as_str())
                .collect::<Vec<_>>(),
            [
                "https://gw.example.com/v1/models",
                "https://gw.example.com/models"
            ]
        );

        let transport = StubTransport::default();
        transport.push_failure(rig::http_client::StatusCode::NOT_FOUND, "x");
        transport.push_failure(rig::http_client::StatusCode::NOT_FOUND, "y");
        let err = fetcher(&transport)
            .fetch(
                ProtocolKind::AnthropicMessages,
                Some("https://gw.example.com"),
                "sk-x",
            )
            .await
            .expect_err("应失败");
        assert_eq!(err.kind, ModelFetchKind::Network);
        assert!(err.message.starts_with("这个地址上没有找到模型列表接口。"));
        assert!(err.message.contains("手动添加模型名"));
    }

    /// 401 分类为 AuthRejected 且不再换候选;空密钥直接拒绝。
    #[tokio::test]
    async fn auth_rejection_classifies_and_aborts() {
        let transport = StubTransport::default();
        transport.push_failure(rig::http_client::StatusCode::UNAUTHORIZED, "bad key");
        let err = fetcher(&transport)
            .fetch(
                ProtocolKind::AnthropicMessages,
                Some("https://gw.example.com"),
                "sk-x",
            )
            .await
            .expect_err("应失败");
        assert_eq!(err.kind, ModelFetchKind::AuthRejected);
        assert!(err.message.starts_with("密钥被服务商拒绝(HTTP 401)"));
        assert_eq!(transport.take().len(), 1, "401 不换候选");

        let err = fetcher(&StubTransport::default())
            .fetch(ProtocolKind::AnthropicMessages, None, "  ")
            .await
            .expect_err("空密钥应拒绝");
        assert_eq!(err.kind, ModelFetchKind::AuthRejected);
    }

    /// 服务商把密钥回显进应答(个别网关会这样):错误文案里只能有 `***`。
    #[tokio::test]
    async fn echoed_keys_never_reach_the_message() {
        // 测试密钥在运行时拼出来,源码里不放像密钥的字面量。
        let secret = ["sk", "fetch", "not", "a", "real", "key"].join("-");
        let transport = StubTransport::default();
        transport.push_failure(
            rig::http_client::StatusCode::FORBIDDEN,
            &format!(
                r#"{{"ResponseMeta":{{"ErrorMessage":"AccessKey:{secret} IS UNAVAILABLE"}}}}"#
            ),
        );
        let err = fetcher(&transport)
            .fetch(
                ProtocolKind::OpenAiResponses,
                Some("https://gw.example/v1"),
                &secret,
            )
            .await
            .expect_err("应失败");
        assert!(!err.message.contains(&secret), "{}", err.message);
        assert!(err.message.contains("AccessKey:***"), "{}", err.message);

        // HTTP 200 + 错误体(智谱系的做法)同样不放过。
        let transport = StubTransport::default();
        transport.push_json(&format!(
            r#"{{"code":1002,"msg":"令牌非法:{secret}","success":false}}"#
        ));
        let err = fetcher(&transport)
            .fetch(
                ProtocolKind::OpenAiResponses,
                Some("https://gw.example/v1"),
                &secret,
            )
            .await
            .expect_err("应失败");
        assert!(!err.message.contains(&secret), "{}", err.message);
        assert!(err.message.contains("令牌非法:***"), "{}", err.message);
    }
}
