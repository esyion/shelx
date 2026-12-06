//! 模型服务报错的人话解释:把服务商的错误翻译成「发生了什么 + 为什么 + 怎么办」。
//!
//! 服务商的错误码对用户没有意义(「余额不足」四个字让套餐用户查了半天余额),
//! rig 的错误原文又是一整行英文加 JSON。这里按「HTTP 状态 + 服务商原话」归到
//! 几类用户能照着处理的原因,原文压缩成最后一行留作排查凭据(请求 ID、状态码)。
//! 只认已核实的错误签名,认不出的一律原样带出,不乱扣帽子。

/// 响应体摘要上限:错误页可能是几十 KB 的 HTML,不整页进文案。
const EXCERPT_MAX_CHARS: usize = 512;
/// 原始返回这一行的前缀(界面据此把该行排成次要的小字)。
pub const RAW_PREFIX: &str = "原始返回:";

/// 智谱的密钥说明(接入点表单里贴在密钥框上方;只说结论与做法)。
pub const ZHIPU_PLAN_NOTE: &str = concat!(
    "GLM 编程套餐(Coding Plan)的密钥只能在 Claude Code、Codex 等智谱官方点名的工具里使用,",
    "shelx 不在名单里。请在这里填智谱的「标准 API 密钥」(按量付费或资源包)。"
);

/// 密钥被拒后的出路。
const KEY_WAY_OUT: &str =
    "请确认密钥复制完整、没有过期;套餐密钥与标准 API 密钥通常是分开的两枚,不能混用。";

/// 地址上没有对应接口后的出路。
///
/// 不说「地址通常以 /v1 结尾」:各家的路径五花八门(`…/api/anthropic`、
/// `…/compatible-mode/v1`、`…/api/coding/v3`),猜一个反而把人引偏。
const PATH_WAY_OUT: &str =
    "请打开这个接入点,对照服务商文档核对「请求地址」;也可以换另一种 API 格式后再试「测试连接」。";

/// 出现在错误码里就表示「模型不存在或不可用」的取值(各家通用写法)。
const UNKNOWN_MODEL_CODES: [&str; 4] = [
    "model_not_found",
    "model_not_exist",
    "unknown_model",
    "model_not_available",
];

/// 短于这个长度的「密钥」不做替换:本机免密端点用的是 `local` 这类占位串,
/// 拿它去替换会把 `localhost`、`local` 之类的原话改得面目全非;真正的密钥远长于此。
const SECRET_MIN_CHARS: usize = 8;

/// 智谱套餐额度没走通:原因与解决(「余额不足 1113」这个签名专用)。
const ZHIPU_QUOTA_WAY_OUT: &str = concat!(
    "常见原因:这是一枚 GLM 编程套餐(Coding Plan)的密钥。按智谱的规则,套餐额度只能在 ",
    "Claude Code、Codex、Cline 等官方点名的工具里使用,shelx 不在名单内 —— 这类请求不扣套餐额度,",
    "而是按标准 API 计费,账户没有余额时就会被拒。\n",
    "解决:换一枚智谱「标准 API 密钥」(按量付费或购买资源包)并保证余额充足;",
    "如果用的就是标准密钥,请确认「地区」选的国内或海外与账户一致。"
);

/// 额度或余额不足的出路(智谱之外的各家)。
const QUOTA_WAY_OUT: &str = "请到服务商控制台查看用量与余额,充值或换一枚有额度的密钥。";

/// 模型名不被认识的出路。
const MODEL_WAY_OUT: &str =
    "请「获取模型列表」后换成列表里的模型名,或确认这个模型在你所选的套餐内。";

/// 取响应体摘要(只放前 512 个字符)。
fn excerpt(text: &str) -> String {
    let trimmed = text.trim();
    let mut taken: String = trimmed.chars().take(EXCERPT_MAX_CHARS).collect();
    if trimmed.chars().count() > EXCERPT_MAX_CHARS {
        taken.push('…');
    }
    taken
}

/// 从一段文本里截出最外层的 JSON 文档(`{` 到最后一个 `}`);不像 JSON 时返回 `None`。
fn extract_json(text: &str) -> Option<&str> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    (start < end).then(|| &text[start..=end])
}

/// 文本里带的请求 ID:rig 的错误尾部形如 `(request id: resp_…)`;返回 ID 与去掉它的正文。
fn split_request_id(text: &str) -> (Option<String>, &str) {
    const MARK: &str = "(request id:";
    match text.rfind(MARK) {
        Some(at) => {
            let rest = text[..at].trim_end();
            let id = text[at + MARK.len()..]
                .split(')')
                .next()
                .unwrap_or_default()
                .trim();
            (Some(id.to_owned()), rest)
        }
        None => (None, text.trim()),
    }
}

/// 取对象里某个字符串字段(空白串视为没有)。
fn text_at(value: Option<&serde_json::Value>, key: &str) -> Option<String> {
    value
        .and_then(|item| item.get(key))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// 取对象里某个错误码字段(字符串或数字都收)。
fn code_at(value: Option<&serde_json::Value>, key: &str) -> Option<String> {
    value
        .and_then(|item| item.get(key))
        .and_then(|item| match item {
            serde_json::Value::String(code) => Some(code.trim().to_owned()),
            serde_json::Value::Number(code) => Some(code.to_string()),
            _ => None,
        })
        .filter(|code| !code.is_empty())
}

/// 服务商回话里凡是可能带出密钥的文本,先过这一道:密钥替换成 `***`。
///
/// 个别网关会把请求头原样回显进错误页(「AccessKey:… IS UNAVAILABLE」),原文既然要
/// 显示给用户、写进日志,就不能留着密钥。过短的占位串不替换(见 [`SECRET_MIN_CHARS`])。
#[must_use]
pub fn redact(text: &str, secret: &str) -> String {
    if secret.chars().count() < SECRET_MIN_CHARS || !text.contains(secret) {
        return text.to_owned();
    }
    text.replace(secret, "***")
}

/// 脱敏 + 摘要([`redact`] 再取前 512 个字符):进文案的服务商原文统一过这一道。
#[must_use]
pub(crate) fn redacted_excerpt(text: &str, secret: &str) -> String {
    excerpt(&redact(text, secret))
}

/// 服务商的错误码与原话。认四种常见形状,其余字段忽略:
/// OpenAI `{"error":{"message","code"}}`、Anthropic `{"type":"error","error":{"code","message"}}`、
/// 智谱旧式 `{"code":401,"msg":"…"}`、顶层 `{"message"}` / `{"error":"…"}`。
pub(crate) fn provider_error(json: &serde_json::Value) -> Option<(Option<String>, String)> {
    let error = json.get("error");
    let message = text_at(error, "message")
        .or_else(|| text_at(Some(json), "message"))
        .or_else(|| text_at(Some(json), "msg"))
        .or_else(|| text_at(error, "msg"))
        .or_else(|| error.and_then(serde_json::Value::as_str).map(str::to_owned));
    let code = code_at(error, "code").or_else(|| code_at(Some(json), "code"));
    match (code, message) {
        (None, None) => None,
        (code, message) => Some((code, message.unwrap_or_default())),
    }
}

/// 是否智谱「没走套餐额度」的签名:余额不足的原话 + 1113 / insufficient_quota 错误码。
fn is_zhipu_quota(code: Option<&str>, message: &str) -> bool {
    let balance = message.contains("余额不足") || message.contains("无可用资源包");
    balance && matches!(code, Some("1113") | Some("insufficient_quota"))
}

/// 是否额度或余额不足(各家通用):402,或错误码 / 原话里的额度字样。
fn is_quota(status: u16, code: Option<&str>, message: &str) -> bool {
    if status == 402 {
        return true;
    }
    let code_hit = code.is_some_and(|code| {
        matches!(
            code.to_ascii_lowercase().as_str(),
            "insufficient_quota" | "insufficient_user_quota" | "credits_exhausted" | "arrear"
        )
    });
    let text_hit = [
        "余额不足",
        "资源包",
        "欠费",
        "额度已用",
        "insufficient balance",
        "exceeded your current quota",
        "billing",
    ]
    .iter()
    .any(|needle| message.to_lowercase().contains(needle));
    code_hit || text_hit
}

/// 是否「模型不存在或不可用」:错误码明说了,或原话在说「模型」不存在 / 无效 / 不支持
/// (中英文都认:智谱回的是「模型不存在,请检查模型代码」)。有的服务商在模型不存在时
/// 回 404,所以 404 也要先过这一问,不能一概断成地址不对。
pub(crate) fn is_unknown_model(code: Option<&str>, message: &str) -> bool {
    if code.is_some_and(|code| UNKNOWN_MODEL_CODES.contains(&code.to_ascii_lowercase().as_str())) {
        return true;
    }
    let lower = message.to_lowercase();
    // Anthropic 官方在模型不存在时只回一句 `model: <名字>`。
    if lower.starts_with("model:") {
        return true;
    }
    let about_model = ["model", "模型"]
        .iter()
        .any(|subject| lower.contains(subject));
    about_model
        && [
            "not exist",
            "does not exist",
            "not found",
            "unknown model",
            "invalid model",
            "not supported",
            "不支持",
            "不存在",
            "未找到",
            "找不到",
            "模型无效",
        ]
        .iter()
        .any(|needle| lower.contains(needle))
}

/// 不属于密钥 / 地址 / 额度 / 模型这几类时,按状态码给的通用出路。
fn tip_for(status: u16) -> &'static str {
    match status {
        429 => "请求太频繁:稍等片刻再试;持续出现请查看服务商的限流说明。",
        408 | 500..=599 => {
            "这是服务商一侧的临时故障,稍后重试即可;持续出现可带上请求 ID 联系服务商。"
        }
        400 | 409 | 422 => "多半是这个模型不支持当前的 API 格式或参数,换一个模型再试。",
        _ => "请对照服务商文档检查接入点的地址、密钥与模型名。",
    }
}

/// 把「HTTP 状态 + 响应体」翻译成用户能照着处理的几句话。
///
/// `status` 为 `None` 表示请求根本没到服务商(网络、超时)。认得出的错误给
/// 「发生了什么 / 怎么办」,最后一行固定是 [`RAW_PREFIX`] 摘要;认不出的只保留
/// 状态与服务商原话,不编原因。
#[must_use]
pub fn explain_http(status: Option<u16>, body: &str) -> String {
    let (request_id, rest) = split_request_id(body);
    let parsed =
        extract_json(rest).and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok());
    let (code, message) = parsed
        .as_ref()
        .and_then(provider_error)
        .unwrap_or((None, String::new()));
    let Some(status) = status else {
        return format!(
            "连不上这个地址,请求没有到达服务商:{}\n请检查请求地址是否写对、本机网络或代理是否可用。",
            excerpt(rest)
        );
    };
    // 首行:「发生了什么(HTTP 状态):服务商原话」。
    let head = |what: &str| {
        if message.is_empty() {
            format!("{what}(HTTP {status})")
        } else {
            format!("{what}(HTTP {status}):{message}")
        }
    };
    let unknown_model = is_unknown_model(code.as_deref(), &message);
    let (first, way_out) = match status {
        401 | 403 => (head("密钥被服务商拒绝"), KEY_WAY_OUT),
        // 模型不存在时也有服务商回 404:先看原话,再断定是地址上没有这个接口。
        404 | 405 | 501 if unknown_model => (head("服务商不认识这个模型"), MODEL_WAY_OUT),
        404 | 405 | 501 => (head("这个地址上没有对应的接口"), PATH_WAY_OUT),
        _ if is_zhipu_quota(code.as_deref(), &message) => {
            (head("智谱拒绝了这次请求"), ZHIPU_QUOTA_WAY_OUT)
        }
        _ => {
            if is_quota(status, code.as_deref(), &message) {
                (head("服务商返回错误"), QUOTA_WAY_OUT)
            } else if unknown_model {
                (head("服务商不认识这个模型"), MODEL_WAY_OUT)
            } else {
                (head("服务商返回错误"), tip_for(status))
            }
        }
    };
    let mut lines = vec![
        first,
        way_out.to_owned(),
        format!("{RAW_PREFIX}{}", excerpt(rest)),
    ];
    if let Some(id) = request_id {
        lines.push(format!("request id: {id}"));
    }
    lines.join("\n")
}

/// rig 的错误原文是否「HTTP 失败」形状(`… status 429 Too Many Requests: {响应体}`);
/// 是则取出状态码与响应体。
fn split_status(detail: &str) -> Option<(u16, &str)> {
    let at = detail.find("status ")?;
    let tail = detail[at + "status ".len()..].trim_start();
    let digits: String = tail.chars().take_while(char::is_ascii_digit).collect();
    let status: u16 = digits.parse().ok()?;
    if !(100..=599).contains(&status) {
        return None;
    }
    let rest = tail[digits.len()..].trim_start();
    let colon = rest.find(": ")?;
    Some((status, &rest[colon + 2..]))
}

/// 「服务商应答了,但不是要求的协议应答」在 rig 错误原文里的特征串(解析失败、内容类型不对)。
const UNREADABLE_REPLY_MARKS: [&str; 6] = [
    "the payload names no",
    "jsonerror",
    "error decoding response body",
    "failed to parse",
    "expected value",
    "invalid content type",
];

/// 原文是否属于「服务商应答了,但不是要求的协议应答」。
///
/// 这类原文里没有原因(智谱在密钥无效时回 HTTP 200 + 错误体,经 rig 只剩一句解析失败),
/// 调用方据此补一枪 [`super::probe::ProtocolProbe`] 去拿服务商给的具体原因。
#[must_use]
pub fn is_unreadable_reply(detail: &str) -> bool {
    mentions(&detail.to_lowercase(), &UNREADABLE_REPLY_MARKS)
}

/// 原文里是否出现任一特征串(不分大小写)。
fn mentions(lower: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| lower.contains(needle))
}

/// 给模型服务的错误原文补出路:HTTP 失败按 [`explain_http`] 翻译;请求没发出去、
/// 应答读不懂这两类非 HTTP 失败单独给下一步;其余原样返回(不丢任何原文)。
#[must_use]
pub fn explain(detail: &str) -> String {
    let detail = detail.trim();
    if let Some((status, body)) = split_status(detail) {
        return explain_http(Some(status), body);
    }
    let lower = detail.to_lowercase();
    // 传输层失败:地址解析不了、连不上、TLS 握手失败、超时。
    let transport = [
        "error sending request",
        "dns error",
        "connection refused",
        "connect error",
        "timed out",
        "timeout",
        "error trying to connect",
        "tcp connect error",
        "invalid url",
        "builder error",
    ];
    if mentions(&lower, &transport) {
        return explain_http(None, detail);
    }
    // 服务商回了 2xx 但不是要求的协议应答:这里拿不到响应体,指引到「测试连接」——
    // 那里自己判读,会显示服务商给的具体原因(对话运行时会先补一枪探测,见 rig_bridge)。
    if is_unreadable_reply(detail) {
        return format!(
            "服务商没有返回要求的协议应答,shelx 读不懂这段回复。\n请到「设置 → AI → 模型」打开这个接入点点一次「测试连接」,那里会显示服务商给出的具体原因。\n{RAW_PREFIX}{detail}"
        );
    }
    detail.to_owned()
}
