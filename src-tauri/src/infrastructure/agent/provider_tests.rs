//! [`super::provider`] 的回归:地址归一与 rig 逐条对账;第三方 Anthropic 兼容端点的
//! 正式对话请求同时带 `x-api-key` 与 `Authorization: Bearer`(只认 Bearer 的服务商
//! 才连得上),官方端点与 OpenAI 侧不多发。全部走假传输,不发网络请求。

use rig::completion::CompletionRequest;
use rig::http_client::DynHttpClient;
use rig::providers::anthropic::AnthropicConfig;

use super::http_stub::{ScriptedTransport, Seen};
use super::provider::{build_model_on, endpoint_base, sends_bearer};
use crate::domain::agent::{ModelProfile, ProfileId, ProtocolKind};

/// 构造 profile。
fn profile(protocol: ProtocolKind, base_url: Option<&str>) -> ModelProfile {
    ModelProfile::new(
        ProfileId::new("p-wire").expect("非空"),
        "报文".into(),
        protocol,
        "some-model".into(),
        base_url.map(str::to_owned),
        true,
    )
    .expect("配置合法")
}

/// 让模型发一次请求,返回假传输记下的那一笔。
async fn sent(protocol: ProtocolKind, base_url: Option<&str>) -> Seen {
    let transport = ScriptedTransport::default();
    let model = build_model_on(
        &profile(protocol, base_url),
        ["sk", "wire", "not", "a", "real", "key"].join("-").as_str(),
        DynHttpClient::new(transport.clone()),
    )
    .expect("构造成功");
    let _ = model
        .call(CompletionRequest::new("ping").max_tokens(16u64))
        .await;
    let mut seen = transport.take();
    assert_eq!(seen.len(), 1, "应发出恰好一笔请求");
    seen.remove(0)
}

/// 地址归一必须与 rig 一致:用户从文档整段粘来的地址,探测与对话才打得一样。
#[test]
fn endpoint_base_agrees_with_rig() {
    for pasted in [
        "https://gw.example/anthropic/v1/messages",
        "https://gw.example/anthropic/messages",
        "https://gw.example/anthropic/v1",
        "https://gw.example/anthropic/v1/",
        "https://gw.example/anthropic",
        "https://open.bigmodel.cn/api/anthropic",
        "https://api.anthropic.com",
        "/v1",
        "https://gw.example/v1/messages/",
    ] {
        let theirs = AnthropicConfig::new("k").with_base_url(pasted).base_url;
        assert_eq!(
            endpoint_base(ProtocolKind::AnthropicMessages, Some(pasted)),
            theirs,
            "{pasted}"
        );
    }
    // 没有自定义地址 = 官方默认;OpenAI 侧只去首尾空白与尾斜杠(与 rig 的拼法一致)。
    assert_eq!(
        endpoint_base(ProtocolKind::AnthropicMessages, None),
        "https://api.anthropic.com"
    );
    assert_eq!(
        endpoint_base(ProtocolKind::OpenAiResponses, None),
        "https://api.openai.com/v1"
    );
    assert_eq!(
        endpoint_base(
            ProtocolKind::OpenAiResponses,
            Some(" https://gw.example/v1/ ")
        ),
        "https://gw.example/v1"
    );
}

/// 只有「Anthropic 格式 + 自定义地址」补 Bearer。
#[test]
fn only_custom_anthropic_endpoints_send_bearer() {
    assert!(sends_bearer(
        ProtocolKind::AnthropicMessages,
        Some("https://gw.example")
    ));
    assert!(!sends_bearer(ProtocolKind::AnthropicMessages, None));
    assert!(!sends_bearer(
        ProtocolKind::OpenAiResponses,
        Some("https://gw.example/v1")
    ));
    assert!(!sends_bearer(ProtocolKind::OpenAiResponses, None));
}

/// 第三方 Anthropic 兼容端点:正式对话的请求同时带 `x-api-key` 与 Bearer(同一枚密钥),
/// 路径打到归一后的地址上。
#[tokio::test]
async fn custom_anthropic_request_carries_both_credentials() {
    let seen = sent(
        ProtocolKind::AnthropicMessages,
        Some("https://gw.example/anthropic/v1"),
    )
    .await;
    assert_eq!(seen.method, "POST");
    assert_eq!(seen.url, "https://gw.example/anthropic/v1/messages");
    let key = seen.header("x-api-key").expect("带 x-api-key").to_owned();
    assert!(key.starts_with("sk-wire"), "密钥原样放在 x-api-key:{key}");
    assert_eq!(
        seen.header("authorization"),
        Some(format!("Bearer {key}").as_str())
    );
    assert_eq!(seen.header("anthropic-version"), Some("2023-06-01"));
}

/// 官方 Anthropic 与 OpenAI 两侧保持 rig 原样:不多发、也不改动鉴权头。
#[tokio::test]
async fn official_and_openai_requests_are_untouched() {
    let official = sent(ProtocolKind::AnthropicMessages, None).await;
    assert_eq!(official.url, "https://api.anthropic.com/v1/messages");
    assert!(official.header("x-api-key").is_some());
    assert_eq!(
        official.header("authorization"),
        None,
        "官方端点不多发 Bearer"
    );

    let responses = sent(ProtocolKind::OpenAiResponses, Some("https://gw.example/v1")).await;
    assert_eq!(responses.url, "https://gw.example/v1/responses");
    assert!(responses
        .header("authorization")
        .is_some_and(|value| value.starts_with("Bearer ")));
    assert_eq!(
        responses.header("x-api-key"),
        None,
        "OpenAI 侧不带 x-api-key"
    );
}

/// 流式通道也经过同一个加工(对话默认走流式):rig 的流是惰性的,读第一帧时才发出
/// 请求;假传输在流式通道一律回失败,只看它记下来的请求头。
#[tokio::test]
async fn streaming_requests_carry_bearer_too() {
    use futures::StreamExt;

    let transport = ScriptedTransport::default();
    let model = build_model_on(
        &profile(ProtocolKind::AnthropicMessages, Some("https://gw.example")),
        "sk-wire-stream",
        DynHttpClient::new(transport.clone()),
    )
    .expect("构造成功");
    let mut streamed = model
        .stream(CompletionRequest::new("ping").max_tokens(16u64))
        .expect("流式请求应能建立");
    let _ = streamed.next().await;
    let seen = transport.take();
    assert_eq!(seen.len(), 1, "流式请求也应被记下");
    assert_eq!(seen[0].url, "https://gw.example/v1/messages");
    assert_eq!(seen[0].header("x-api-key"), Some("sk-wire-stream"));
    assert_eq!(
        seen[0].header("authorization"),
        Some("Bearer sk-wire-stream")
    );
}
