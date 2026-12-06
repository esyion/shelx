//! Provider 单点构造与协议守卫(AGENTS.md §4.5;docs/AGENT_DESIGN.md §4.2 守卫 1)。
//!
//! 全项目只有这里允许出现 `OpenAIConfig` / `AnthropicConfig` 字面量。两条硬规则:
//! 1. OpenAI 侧一律强制 `Route::Responses`,禁止 Chat Completions(旧协议在本项目无表达位置);
//! 2. Anthropic 侧只有 Messages API 一条路径,天然合规。
//!
//! 上层拿到的只是 [`rig::DynModel`],不知道背后是哪家 provider,也不接触 rig 类型。
//! 正式对话走这里构造的模型;接入点保存前的「测试连接」走 [`super::probe`],
//! 它自己发请求、自己判读,不借 rig 的响应解析。两条路共用这里的地址归一
//! ([`endpoint_base`])与鉴权头加工([`dressed`]),测的才是正式对话会发的那一枪。

use rig::http_client::{
    DynHttpClient, Exchange, HeaderMap, HeaderValue, HttpMiddleware, ReqwestClient,
};
use rig::operation::Completion;
use rig::providers::anthropic::AnthropicConfig;
use rig::providers::openai::{OpenAIConfig, Route};
use rig::wasm_compat::WasmBoxedFuture;
use rig::DynModel;
use thiserror::Error;

use crate::domain::agent::{ModelProfile, ProtocolKind};

/// 没有自定义地址时 OpenAI 侧使用的官方地址(rig 的默认值)。
const OPENAI_BASE: &str = "https://api.openai.com/v1";
/// 没有自定义地址时 Anthropic 侧使用的官方地址(rig 的默认值)。
const ANTHROPIC_BASE: &str = "https://api.anthropic.com";

/// 构造错误。
#[derive(Debug, Error)]
pub enum ProviderError {
    /// API Key 为空(界面必须先收到密钥)。
    #[error("缺少 API 密钥")]
    MissingApiKey,
    /// 请求无法发出或模型服务调用失败,消息已脱敏(不含密钥)。
    #[error("模型服务调用失败:{0}")]
    Call(String),
}

/// 该 profile 应当命中的 HTTP 路径(协议守卫测试的断言口径)。
#[must_use]
pub fn expected_path(protocol: ProtocolKind) -> &'static str {
    match protocol {
        ProtocolKind::OpenAiResponses => "/responses",
        ProtocolKind::AnthropicMessages => "/v1/messages",
    }
}

/// OpenAI 侧强制使用的路由(守卫 1 的唯一取值)。
#[must_use]
pub fn enforced_openai_route() -> Route {
    Route::Responses
}

/// 接入点实际使用的地址基址:自定义地址按 rig 的规则归一,没有自定义地址取官方默认。
///
/// 探测与正式对话必须打到同一个 URL。用户从服务商文档整段粘来的地址常带着
/// `/v1/messages`、`/messages` 或 `/v1` 结尾,rig 的 Anthropic 客户端会先去掉它们再拼
/// 路径;探测若原样拼接,就会出现「测试说不存在、对话却能用」(或反过来)。
#[must_use]
pub fn endpoint_base(protocol: ProtocolKind, base_url: Option<&str>) -> String {
    let custom = base_url.map(|value| value.trim().trim_end_matches('/'));
    match protocol {
        ProtocolKind::OpenAiResponses => custom.unwrap_or(OPENAI_BASE).to_owned(),
        ProtocolKind::AnthropicMessages => {
            let base = custom.unwrap_or(ANTHROPIC_BASE);
            ANTHROPIC_SUFFIXES
                .iter()
                .find_map(|suffix| base.strip_suffix(suffix))
                .unwrap_or(base)
                .to_owned()
        }
    }
}

/// rig 的 Anthropic 客户端会从地址末尾去掉的片段(与它的 `normalize_base_url` 一致;
/// [`super::provider_tests`] 直接拿 rig 的结果对账)。
const ANTHROPIC_SUFFIXES: [&str; 3] = ["/v1/messages", "/messages", "/v1"];

/// 这种接入点的请求是否同时携带 `Authorization: Bearer`(与 `x-api-key` 同一枚密钥)。
///
/// rig 的 Anthropic 客户端只发 `x-api-key`。Claude Code 生态里的第三方兼容端点多数
/// 两个头都认,也有只认 Bearer 的(服务商文档只写 `Authorization: Bearer`);多带一个头
/// 对认 `x-api-key` 的端点没有影响。官方端点保持 rig 原样,不多发。
#[must_use]
pub fn sends_bearer(protocol: ProtocolKind, base_url: Option<&str>) -> bool {
    matches!(protocol, ProtocolKind::AnthropicMessages) && base_url.is_some()
}

/// 给传输按接入点补上正式对话需要的请求头加工(探测与正式对话共用)。
#[must_use]
pub fn dressed(
    protocol: ProtocolKind,
    base_url: Option<&str>,
    transport: DynHttpClient,
) -> DynHttpClient {
    if sends_bearer(protocol, base_url) {
        transport.with_middleware(BearerMirror)
    } else {
        transport
    }
}

/// 由 profile 与密钥构造可执行的补全模型。
///
/// # Errors
/// 密钥空白 → [`ProviderError::MissingApiKey`]。
pub fn build_model(
    profile: &ModelProfile,
    api_key: &str,
) -> Result<DynModel<Completion>, ProviderError> {
    build_model_on(
        profile,
        api_key,
        DynHttpClient::new(ReqwestClient::default()),
    )
}

/// 同 [`build_model`],但请求经给定传输发出(报文测试注入假传输用);鉴权头加工
/// 同样在这里做,调用方不会漏。
///
/// # Errors
/// 密钥空白 → [`ProviderError::MissingApiKey`]。
pub fn build_model_on(
    profile: &ModelProfile,
    api_key: &str,
    transport: DynHttpClient,
) -> Result<DynModel<Completion>, ProviderError> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err(ProviderError::MissingApiKey);
    }
    let transport = dressed(profile.protocol, profile.base_url.as_deref(), transport);
    let base_url = endpoint_base(profile.protocol, profile.base_url.as_deref());
    Ok(match profile.protocol {
        ProtocolKind::OpenAiResponses => {
            let config = OpenAIConfig::new(key)
                .with_route(enforced_openai_route())
                .with_base_url(base_url);
            debug_assert_eq!(config.completion_route(), Route::Responses);
            config
                .connect(transport.clone())
                .completion(profile.model.clone())
                .into()
        }
        ProtocolKind::AnthropicMessages => AnthropicConfig::new(key)
            .with_base_url(base_url)
            .connect(transport.clone())
            .completion(profile.model.clone())
            .into(),
    })
}

/// 给 Anthropic 格式的请求补 `Authorization: Bearer <同一枚密钥>`。
///
/// 挂在传输边界上(rig 的 `HttpMiddleware`),流式与非流式请求都会经过;请求里没有
/// `x-api-key`、或已经带了 `Authorization` 时不做任何事。
#[derive(Clone, Copy, Default)]
struct BearerMirror;

impl HttpMiddleware for BearerMirror {
    fn before_request_headers<'a>(
        &'a self,
        _exchange: Exchange<'a>,
        headers: &'a mut HeaderMap,
    ) -> WasmBoxedFuture<'a, rig::http_client::Result<()>> {
        let key = headers
            .get("x-api-key")
            .and_then(|value| value.to_str().ok())
            .filter(|key| !key.is_empty())
            .map(str::to_owned);
        if let (Some(key), false) = (key, headers.contains_key("authorization")) {
            if let Ok(value) = HeaderValue::from_str(&format!("Bearer {key}")) {
                headers.insert("authorization", value);
            }
        }
        Box::pin(async { Ok(()) })
    }
}
