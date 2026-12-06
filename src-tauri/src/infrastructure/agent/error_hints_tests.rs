//! [`super::error_hints`] 的回归:每条文案都要回答「发生了什么 + 怎么办」,且不丢原文。

use super::error_hints::{
    explain, explain_http, is_unreadable_reply, redact, redacted_excerpt, RAW_PREFIX,
};

/// 用户实际遇到的智谱 Responses 原文(0.5.0 线上报错)。
const ZHIPU_RESPONSES_429: &str = concat!(
    r#"ProviderResponseError: status 429 Too Many Requests: {"error":"#,
    r#"{"code":"insufficient_quota","message":"余额不足或无可用资源包,请充值。","#,
    r#""param":null,"type":"insufficient_quota"}}"#,
    "\n (request id: resp_202612052107363c45e12fee7c42a7)"
);

/// 智谱 Anthropic 端点的同一个错误。
const ZHIPU_ANTHROPIC_429: &str = concat!(
    r#"ProviderResponseError: status 429 Too Many Requests: {"type":"error","error":"#,
    r#"{"type":"rate_limit_error","code":"1113","message":"[1113][余额不足或无可用资源包,请充值。]"}}"#
);

#[test]
fn zhipu_plan_quota_miss_says_why_and_what_to_do() {
    for detail in [ZHIPU_RESPONSES_429, ZHIPU_ANTHROPIC_429] {
        let text = explain(detail);
        let mut lines = text.lines();
        let first = lines.next().expect("首行");
        assert!(
            first.starts_with("智谱拒绝了这次请求(HTTP 429):"),
            "{first}"
        );
        assert!(first.contains("余额不足"), "服务商原话要在首行: {first}");
        // 第二段讲原因与解决;两句话都要在。
        let way_out = lines.by_ref().take(2).collect::<Vec<_>>().join("\n");
        assert!(
            way_out.starts_with("常见原因:这是一枚 GLM 编程套餐(Coding Plan)的密钥。"),
            "{way_out}"
        );
        assert!(
            way_out.contains("\n解决:换一枚智谱「标准 API 密钥」"),
            "{way_out}"
        );
        let raw = lines.next().expect("原始返回");
        assert!(raw.starts_with(RAW_PREFIX), "{raw}");
        assert!(
            raw.contains("insufficient_quota") || raw.contains("1113"),
            "原文不能丢: {raw}"
        );
        // 请求 ID 另起一行保留(Responses 的原文带它,Anthropic 的那条没有)。
        if detail == ZHIPU_RESPONSES_429 {
            assert_eq!(
                lines.next(),
                Some("request id: resp_202612052107363c45e12fee7c42a7")
            );
        }
        assert!(lines.next().is_none(), "不该有别的内容: {text}");
        // 英文内部类型名不应出现在给用户看的文案里。
        assert!(!text.contains("ProviderResponseError"), "{text}");
    }
}

#[test]
fn zhipu_quota_signature_requires_the_vendor_code() {
    // 同样是「余额不足」的字样,但不是智谱的签名:走通用的额度出路,不乱扣套餐的帽子。
    let text = explain_http(
        Some(402),
        r#"{"error":{"message":"Insufficient Balance","code":"invalid_request_error"}}"#,
    );
    assert!(
        text.starts_with("服务商返回错误(HTTP 402):Insufficient Balance"),
        "{text}"
    );
    assert!(text.contains("服务商控制台查看用量与余额"), "{text}");
    assert!(!text.contains("编程套餐"), "{text}");
    // 没有错误码的裸余额不足:只给通用提示。
    assert_eq!(explain("余额不足,请充值"), "余额不足,请充值");
}

#[test]
fn rejected_key_points_at_the_key() {
    let text = explain_http(
        Some(401),
        r#"{"error":{"message":"令牌已过期或验证不正确","type":"401"}}"#,
    );
    assert!(
        text.starts_with("密钥被服务商拒绝(HTTP 401):令牌已过期或验证不正确"),
        "{text}"
    );
    assert!(text.contains("密钥复制完整"), "{text}");
}

#[test]
fn missing_endpoint_points_at_the_address() {
    let text = explain_http(Some(404), "<html>404 Not Found</html>");
    assert!(
        text.starts_with("这个地址上没有对应的接口(HTTP 404)"),
        "{text}"
    );
    assert!(text.contains("核对「请求地址」"), "{text}");
    // 各家路径五花八门,出路里不猜「以 /v1 结尾」。
    assert!(!text.contains("/v1"), "{text}");
    assert!(
        text.contains("<html>404 Not Found</html>"),
        "HTML 页也要带出来: {text}"
    );
}

#[test]
fn unknown_model_on_404_points_at_the_model_list() {
    for (status, body) in [
        (
            404,
            r#"{"error":{"message":"The model `glm-9` does not exist or you do not have access to it.","code":"model_not_found"}}"#,
        ),
        (
            404,
            r#"{"error":{"code":"1211","message":"模型不存在，请检查模型代码。"}}"#,
        ),
        (
            400,
            r#"{"type":"error","error":{"type":"not_found_error","message":"model: glm-9"}}"#,
        ),
    ] {
        let text = explain_http(Some(status), body);
        assert!(
            text.contains("服务商不认识这个模型"),
            "模型不存在却没指出来:{text}"
        );
        assert!(text.contains("获取模型列表"), "{text}");
        assert!(!text.contains("没有对应的接口"), "{text}");
    }
}

#[test]
fn redaction_replaces_real_keys_but_not_short_placeholders() {
    // 测试密钥在运行时拼出来,源码里不放像密钥的字面量。
    let secret = ["sk", "redact", "not", "a", "real", "key"].join("-");
    let text = format!("AccessKey:{secret} IS UNAVAILABLE (https://gw.example/v1)");
    let expected = "AccessKey:*** IS UNAVAILABLE (https://gw.example/v1)";
    assert_eq!(redact(&text, &secret), expected);
    assert_eq!(redacted_excerpt(&text, &secret), expected);
    // 本机免密端点的占位串:不替换,`localhost` 原样保留。
    assert_eq!(redact(&text, "short"), text);
    assert_eq!(redact("localhost refused", "local"), "localhost refused");
    assert_eq!(redact("没有密钥", &secret), "没有密钥");
}

#[test]
fn other_statuses_get_a_tip_by_status() {
    let overloaded = explain_http(
        Some(529),
        r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#,
    );
    assert!(
        overloaded.starts_with("服务商返回错误(HTTP 529):Overloaded"),
        "{overloaded}"
    );
    assert!(overloaded.contains("服务商一侧的临时故障"), "{overloaded}");

    let unknown_model = explain_http(
        Some(400),
        r#"{"error":{"message":"The model `glm-9` does not exist","code":"model_not_found"}}"#,
    );
    assert!(unknown_model.contains("获取模型列表"), "{unknown_model}");

    // 没有可解析原话时,首行只报状态,不编原因。
    let bare = explain_http(Some(418), "teapot");
    assert!(bare.starts_with("服务商返回错误(HTTP 418)"), "{bare}");
    assert!(bare.ends_with("teapot"), "{bare}");
}

#[test]
fn network_failure_says_the_request_never_arrived() {
    let text = explain(
        "HttpError: Http client error: error sending request for url (https://gw.example/v1/responses)",
    );
    assert!(
        text.starts_with("连不上这个地址,请求没有到达服务商:"),
        "{text}"
    );
    assert!(text.contains("请检查请求地址是否写对"), "{text}");
    assert!(
        text.contains("gw.example/v1/responses"),
        "原始错误不能丢: {text}"
    );
}

#[test]
fn unreadable_payload_directs_to_the_connection_test() {
    // 智谱 Responses 在密钥无效时回 200 + 错误体,rig 只能给出一句解析失败。
    let text = explain("JsonError: the payload names no `type`");
    assert!(
        text.starts_with("服务商没有返回要求的协议应答,shelx 读不懂这段回复。"),
        "{text}"
    );
    assert!(text.contains("「测试连接」"), "{text}");
    assert!(
        text.ends_with("JsonError: the payload names no `type`"),
        "{text}"
    );
}

#[test]
fn unrelated_text_is_left_alone() {
    assert_eq!(
        explain("HTTP 500: upstream error"),
        "HTTP 500: upstream error"
    );
    assert_eq!(explain(""), "");
    assert_eq!(explain("  已取消  "), "已取消");
}

#[test]
fn request_id_moves_to_its_own_line() {
    let text = explain_http(
        Some(429),
        r#"{"error":{"message":"slow down"}} (request id: req_abc)"#,
    );
    assert!(text.ends_with("request id: req_abc"), "{text}");
    assert!(!text.contains("(request id:"), "{text}");
}

#[test]
fn unreadable_replies_are_recognized_for_the_follow_up_probe() {
    // 智谱 Responses 密钥无效:流式请求拿到的是 JSON 错误体,rig 只报内容类型不对。
    for detail in [
        "JsonError: the payload names no `type`",
        r#"HttpError: Invalid content type was returned: "application/json""#,
        "error decoding response body",
    ] {
        assert!(is_unreadable_reply(detail), "{detail}");
    }
    for detail in [
        "ProviderResponseError: status 429 Too Many Requests: {}",
        "error sending request for url (https://gw.example/v1/responses)",
        "已取消",
    ] {
        assert!(!is_unreadable_reply(detail), "{detail}");
    }
}
