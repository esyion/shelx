//! [`super::probe`] 的报文回归:探测只打协议规定的路径、只带该带的鉴权头,
//! 并在各种应答下给出正确判读与文案。全部走假传输,不发网络请求。

use rig::http_client::DynHttpClient;

use super::http_stub::{Reply, ScriptedTransport};
use super::probe::{ProbeDetail, ProbeOutcome, ProtocolProbe};
use super::provider::ProviderError;
use crate::domain::agent::ProtocolKind;

/// 智谱 Responses 端点在密钥无效时的真实应答:HTTP 200 + 错误体(线上抓到的形状)。
const ZHIPU_BAD_KEY_BODY: &str = r#"{"code":401,"msg":"令牌已过期或验证不正确","success":false}"#;

/// 用户实际遇到的智谱套餐额度错误体(Responses 协议)。
const ZHIPU_QUOTA_BODY: &str = r#"{"error":{"code":"insufficient_quota","message":"余额不足或无可用资源包,请充值。","param":null,"type":"insufficient_quota"}}"#;

/// 用假传输构造探测器。
fn probe_with(transport: &ScriptedTransport) -> ProtocolProbe {
    ProtocolProbe::with_client(DynHttpClient::new(transport.clone()))
}

/// OpenAI Responses:只打 `/responses`、只带 Bearer,带 `stream:false` 的最小请求体。
#[tokio::test]
async fn responses_probe_posts_to_responses_with_bearer() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(
        200,
        r#"{"id":"resp_1","object":"response","status":"completed","output":[]}"#.into(),
        Vec::new(),
    ));
    let verdict = probe_with(&transport)
        .probe(
            ProtocolKind::OpenAiResponses,
            "glm-5.4",
            Some("https://open.bigmodel.cn/api/v1"),
            "sk-x",
        )
        .await
        .expect("应给出判读");
    assert_eq!(verdict.outcome, ProbeOutcome::Supported);
    assert_eq!(verdict.message("glm-5.4"), "glm-5.4 已应答,接入点可用");

    let seen = transport.take();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].method, "POST");
    assert_eq!(seen[0].url, "https://open.bigmodel.cn/api/v1/responses");
    assert_eq!(seen[0].header("authorization"), Some("Bearer sk-x"));
    assert_eq!(
        seen[0].header("x-api-key"),
        None,
        "OpenAI 协议不带 x-api-key"
    );
    let body: serde_json::Value = serde_json::from_str(&seen[0].body).expect("请求体是 JSON");
    assert_eq!(body["model"], "glm-5.4");
    assert_eq!(body["input"], "ping");
    assert_eq!(body["stream"], false);
    assert!(body["max_output_tokens"].as_u64().is_some_and(|n| n <= 16));

    // 官方地址(不填)与带尾斜杠的地址拼出的路径一样。
    for base in [None, Some("https://api.openai.com/v1/")] {
        let transport = ScriptedTransport::default();
        transport.push(Reply::Status(
            200,
            r#"{"object":"response"}"#.into(),
            Vec::new(),
        ));
        let _ = probe_with(&transport)
            .probe(ProtocolKind::OpenAiResponses, "m", base, "k")
            .await
            .expect("应给出判读");
        let seen = transport.take();
        assert_eq!(seen[0].url, "https://api.openai.com/v1/responses");
    }
}

/// Anthropic Messages:只打 `/v1/messages`、带 `x-api-key` 与版本头;SSE 应答也算通过。
#[tokio::test]
async fn anthropic_probe_posts_to_messages_with_api_key() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(
        200,
        concat!(
            "event: message_start\n",
            r#"data: {"type":"message_start","message":{"id":"msg_1","role":"assistant"}}"#,
            "\n\n"
        )
        .into(),
        Vec::new(),
    ));
    let verdict = probe_with(&transport)
        .probe(ProtocolKind::AnthropicMessages, "glm-5.4", None, "sk-ant")
        .await
        .expect("应给出判读");
    assert_eq!(verdict.outcome, ProbeOutcome::Supported);

    let seen = transport.take();
    assert_eq!(seen[0].url, "https://api.anthropic.com/v1/messages");
    assert_eq!(seen[0].header("x-api-key"), Some("sk-ant"));
    assert_eq!(seen[0].header("anthropic-version"), Some("2023-06-01"));
    assert_eq!(
        seen[0].header("authorization"),
        None,
        "官方端点保持 rig 原样,不多发 Bearer"
    );
    let body: serde_json::Value = serde_json::from_str(&seen[0].body).expect("请求体是 JSON");
    assert_eq!(body["max_tokens"], 16);
    assert_eq!(body["messages"][0]["content"], "ping");
}

/// 从服务商文档整段粘来的地址(带 `/v1/messages`、`/messages`、`/v1` 结尾)与正式对话
/// 打到同一个 URL(回归:以前探测原样拼接,多出一层 `/v1/messages/v1/messages`)。
#[tokio::test]
async fn pasted_anthropic_addresses_resolve_like_the_chat_path() {
    for (base, expected) in [
        (
            "https://gw.example/anthropic/v1/messages",
            "https://gw.example/anthropic/v1/messages",
        ),
        (
            "https://gw.example/anthropic/messages/",
            "https://gw.example/anthropic/v1/messages",
        ),
        (
            "https://gw.example/anthropic/v1",
            "https://gw.example/anthropic/v1/messages",
        ),
        (
            "https://open.bigmodel.cn/api/anthropic",
            "https://open.bigmodel.cn/api/anthropic/v1/messages",
        ),
        (
            "https://api.anthropic.com/v1",
            "https://api.anthropic.com/v1/messages",
        ),
    ] {
        let transport = ScriptedTransport::default();
        transport.push(Reply::Status(
            200,
            r#"{"id":"msg_1","type":"message","role":"assistant","content":[]}"#.into(),
            Vec::new(),
        ));
        let verdict = probe_with(&transport)
            .probe(ProtocolKind::AnthropicMessages, "m", Some(base), "sk-ant")
            .await
            .expect("应给出判读");
        assert_eq!(verdict.outcome, ProbeOutcome::Supported, "{base}");
        let seen = transport.take();
        assert_eq!(seen[0].url, expected, "{base}");
    }
}

/// 第三方 Anthropic 兼容端点:探测与正式对话一样同时带 `x-api-key` 与 Bearer
/// (只认 Bearer 的服务商才测得通,测通的才是对话真能用的)。
#[tokio::test]
async fn custom_anthropic_probe_carries_bearer_like_the_chat_path() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(
        200,
        r#"{"id":"msg_1","type":"message","role":"assistant","content":[]}"#.into(),
        Vec::new(),
    ));
    let _ = probe_with(&transport)
        .probe(
            ProtocolKind::AnthropicMessages,
            "m",
            Some("https://gw.example/anthropic"),
            "sk-ant",
        )
        .await
        .expect("应给出判读");
    let seen = transport.take();
    assert_eq!(seen[0].header("x-api-key"), Some("sk-ant"));
    assert_eq!(seen[0].header("authorization"), Some("Bearer sk-ant"));
}

/// 模型不存在时也有服务商回 404:要说「不认识这个模型」并指向模型列表,
/// 不能断成地址不对(回归:以前 404 一律判成「这个地址上没有对应的接口」)。
#[tokio::test]
async fn not_found_that_names_the_model_is_not_a_missing_path() {
    for (protocol, body, said) in [
        (
            ProtocolKind::OpenAiResponses,
            r#"{"error":{"message":"The model `glm-9` does not exist or you do not have access to it.","type":"invalid_request_error","code":"model_not_found"}}"#,
            "The model `glm-9` does not exist",
        ),
        (
            ProtocolKind::OpenAiResponses,
            r#"{"error":{"code":"1211","message":"模型不存在，请检查模型代码。"}}"#,
            "模型不存在，请检查模型代码。",
        ),
        (
            ProtocolKind::AnthropicMessages,
            r#"{"type":"error","error":{"type":"not_found_error","message":"model: glm-9"}}"#,
            "model: glm-9",
        ),
    ] {
        let transport = ScriptedTransport::default();
        transport.push(Reply::Status(404, body.into(), Vec::new()));
        let verdict = probe_with(&transport)
            .probe(protocol, "glm-9", Some("https://gw.example/v1"), "sk-x")
            .await
            .expect("应给出判读");
        assert_eq!(verdict.outcome, ProbeOutcome::Other, "{said}");
        let message = verdict.message("glm-9");
        assert!(
            message.starts_with(&format!("服务商不认识这个模型(HTTP 404):{said}")),
            "{message}"
        );
        assert!(message.contains("获取模型列表"), "{message}");
        assert!(!message.contains("没有对应的接口"), "{message}");
    }
}

/// 本机免密端点的占位密钥(`local`)不是需要替换的秘密:`localhost` 这类原话要原样保留
/// (回归:以前拿它做替换,错误页里的 `localhost` 被改得认不出来)。
#[tokio::test]
async fn short_placeholder_keys_are_not_redacted() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(
        502,
        "dial tcp 127.0.0.1:11434: connect: connection refused (localhost)".into(),
        Vec::new(),
    ));
    let verdict = probe_with(&transport)
        .probe(
            ProtocolKind::OpenAiResponses,
            "gpt-oss:20b",
            Some("http://localhost:11434/v1"),
            "local",
        )
        .await
        .expect("应给出判读");
    let ProbeDetail::Http { raw, .. } = &verdict.detail else {
        panic!("应是 HTTP 判读:{:?}", verdict.detail);
    };
    assert!(raw.contains("(localhost)"), "原话不该被改写:{raw}");
}

/// 智谱 Responses 端点密钥无效:HTTP 200 + 错误体,必须判成「密钥被拒」并说出原话
/// (回归:以前这里显示的是 rig 的「the payload names no `type`」)。
#[tokio::test]
async fn zhipu_200_with_error_body_is_a_rejected_key() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(200, ZHIPU_BAD_KEY_BODY.into(), Vec::new()));
    let verdict = probe_with(&transport)
        .probe(
            ProtocolKind::OpenAiResponses,
            "glm-5.4",
            Some("https://open.bigmodel.cn/api/v1"),
            "sk-wrong",
        )
        .await
        .expect("应给出判读");
    assert_eq!(verdict.outcome, ProbeOutcome::CredentialRejected);
    let message = verdict.message("glm-5.4");
    assert!(
        message.starts_with("密钥被服务商拒绝(HTTP 401):令牌已过期或验证不正确"),
        "{message}"
    );
    assert!(message.contains("密钥复制完整"), "{message}");
}

/// 用户实际遇到的智谱套餐额度错误(两种协议的落点都验):说明要讲清原因与出路,
/// 请求 ID 留在最后一行;不算通过。
#[tokio::test]
async fn zhipu_plan_quota_miss_explains_the_way_out() {
    for (protocol, base, url) in [
        (
            ProtocolKind::OpenAiResponses,
            "https://open.bigmodel.cn/api/v1",
            "https://open.bigmodel.cn/api/v1/responses",
        ),
        (
            ProtocolKind::AnthropicMessages,
            "https://open.bigmodel.cn/api/anthropic",
            "https://open.bigmodel.cn/api/anthropic/v1/messages",
        ),
    ] {
        let transport = ScriptedTransport::default();
        transport.push(Reply::Status(
            429,
            ZHIPU_QUOTA_BODY.into(),
            vec![("x-request-id", "resp_abc".into())],
        ));
        let verdict = probe_with(&transport)
            .probe(protocol, "glm-5.4", Some(base), "sk-plan")
            .await
            .expect("应给出判读");
        assert_eq!(verdict.outcome, ProbeOutcome::Other, "{url}");
        let message = verdict.message("glm-5.4");
        assert!(
            message.starts_with("智谱拒绝了这次请求(HTTP 429):余额不足或无可用资源包,请充值。"),
            "{message}"
        );
        assert!(message.contains("编程套餐"), "{message}");
        assert!(message.contains("标准 API 密钥"), "{message}");
        assert!(message.ends_with("request id: resp_abc"), "{message}");
        assert_eq!(transport.take()[0].url, url);
    }
}

/// 按状态码直接判读:404 是地址上没有这个接口,401 是密钥被拒。
#[tokio::test]
async fn status_codes_classify_without_a_body() {
    for (status, outcome, opening) in [
        (
            404,
            ProbeOutcome::Unsupported,
            "这个地址上没有对应的接口(HTTP 404)",
        ),
        (
            405,
            ProbeOutcome::Unsupported,
            "这个地址上没有对应的接口(HTTP 405)",
        ),
        (
            403,
            ProbeOutcome::CredentialRejected,
            "密钥被服务商拒绝(HTTP 403)",
        ),
        (503, ProbeOutcome::Other, "服务商返回错误(HTTP 503)"),
    ] {
        let transport = ScriptedTransport::default();
        transport.push(Reply::Status(
            status,
            "upstream unavailable".into(),
            Vec::new(),
        ));
        let verdict = probe_with(&transport)
            .probe(
                ProtocolKind::OpenAiResponses,
                "m",
                Some("https://gw.example/v1"),
                "k",
            )
            .await
            .expect("应给出判读");
        assert_eq!(verdict.outcome, outcome, "HTTP {status}");
        assert!(
            verdict.message("m").starts_with(opening),
            "{}",
            verdict.message("m")
        );
        if status == 503 {
            // 响应体不是 JSON 时没有服务商原话可摘,首行只报状态,原话留在最后一行。
            assert!(verdict.message("m").ends_with("upstream unavailable"));
        }
    }
}

/// 2xx 但回的是别的内容(比如旧版 Chat Completions 的报文):不算通过,并指向格式 / 地址。
#[tokio::test]
async fn two_hundred_with_a_foreign_payload_is_not_supported() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(
        200,
        r#"{"choices":[{"message":{"role":"assistant","content":"pong"}}]}"#.into(),
        Vec::new(),
    ));
    let verdict = probe_with(&transport)
        .probe(
            ProtocolKind::OpenAiResponses,
            "m",
            Some("https://gw.example/v1"),
            "k",
        )
        .await
        .expect("应给出判读");
    assert_eq!(verdict.outcome, ProbeOutcome::Other);
    assert!(
        matches!(verdict.detail, ProbeDetail::Unexpected { .. }),
        "{:?}",
        verdict.detail
    );
    let message = verdict.message("m");
    assert!(
        message.starts_with("OpenAI Responses 格式的应答没有出现,这个地址回的是别的内容。"),
        "{message}"
    );
    assert!(message.contains("换一种格式再试"), "{message}");
}

/// 请求没到服务商、密钥空白、密钥被回显进错误页这三种边界。
#[tokio::test]
async fn transport_failure_blank_key_and_echoed_key() {
    let transport = ScriptedTransport::default();
    transport.push(Reply::Transport(
        "error sending request for url (https://gw.example/v1/responses)",
    ));
    let verdict = probe_with(&transport)
        .probe(
            ProtocolKind::OpenAiResponses,
            "m",
            Some("https://gw.example/v1"),
            "k",
        )
        .await
        .expect("应给出判读");
    assert_eq!(verdict.outcome, ProbeOutcome::Other);
    assert!(
        matches!(verdict.detail, ProbeDetail::Transport(_)),
        "{:?}",
        verdict.detail
    );
    assert!(
        verdict
            .message("m")
            .starts_with("连不上这个地址,请求没有到达服务商:"),
        "{}",
        verdict.message("m")
    );

    let blank = probe_with(&ScriptedTransport::default())
        .probe(ProtocolKind::OpenAiResponses, "m", None, "   ")
        .await;
    assert!(matches!(blank, Err(ProviderError::MissingApiKey)));

    // 测试密钥在运行时拼出来,源码里不放像密钥的字面量。
    let secret = ["sk", "probe", "not", "a", "real", "key"].join("-");
    let transport = ScriptedTransport::default();
    transport.push(Reply::Status(
        401,
        format!(r#"{{"error":"bad key {secret}"}}"#),
        Vec::new(),
    ));
    let verdict = probe_with(&transport)
        .probe(
            ProtocolKind::OpenAiResponses,
            "m",
            Some("https://gw.example/v1"),
            &secret,
        )
        .await
        .expect("应给出判读");
    assert_eq!(verdict.outcome, ProbeOutcome::CredentialRejected);
    let ProbeDetail::Http { raw, .. } = &verdict.detail else {
        panic!("应是 HTTP 判读:{:?}", verdict.detail);
    };
    assert!(raw.contains("bad key ***"), "{raw}");
    assert!(!raw.contains(&secret), "密钥不得出现在文案里:{raw}");
}
