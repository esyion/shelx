//! 模型目录查询:上下文窗口与回复上限的唯一来源(防腐层第三处)。
//!
//! 窗口是模型的事实,不由用户填:接入点表单不再有「上下文窗口 / 单次回复上限」,
//! 这里查不到时运行时才用保守兜底。查证顺序:
//! 1. 本文件维护的内置事实表(国内厂商的模型大多不在 models.dev 里;逐条核对过);
//! 2. rig 随包的 models.dev 目录(`rig::catalog::Catalog::builtin`)精确匹配;
//! 3. 同一份目录按「去掉厂商前缀的尾段」匹配(`ZhipuAI/GLM-5.2` ↔ `glm-5.2`)。
//!
//! 回复上限只取自随包目录。以上都查不到才返回 `None` —— 窗口未知时界面如实留空,
//! 不拿猜的数当分母。

use rig::catalog::Catalog;

use crate::domain::agent::ModelWindow;

/// 内置事实表:模型名(小写前缀,尾段)→ 上下文窗口(tokens)。
///
/// 口径取自 cc-switch 4.0.48 的 Codex 预设 `modelCatalog.contextWindow`(它逐条对过各家
/// 官方模型页)。**长前缀必须排在短前缀前面**:`glm-5.3-flash` 要先于 `glm-5.3`、`glm-5`
/// 命中。只收随包预设里推荐过的模型;查不到的走保守兜底,不在这里凑数。
const BUILTIN_WINDOWS: &[(&str, u32)] = &[
    ("kimi-for-coding-highspeed", 262_144),
    ("kimi-for-coding", 1_048_576),
    ("kimi-k3.1-pro", 1_048_576),
    ("kimi-k2.7-code", 262_144),
    ("kimi-k2.6", 262_144),
    ("kimi-k3", 1_048_576),
    ("k3-256k", 262_144),
    ("glm-5.3-flashx-legal", 1_048_576),
    ("glm-5.3-flashx", 1_048_576),
    ("glm-5.3-flash", 1_048_576),
    ("glm-5.3", 1_048_576),
    ("glm-5.4", 1_048_576),
    ("glm-5.2", 1_048_576),
    ("glm-5.1", 198_000),
    ("glm-5-turbo", 204_800),
    ("glm-5", 198_000),
    ("glm-4", 128_000),
    ("minimax-m4", 1_000_000),
    ("minimax-m3.1-flash", 1_000_000),
    ("minimax-m3", 1_048_576),
    ("mimo-v2.6-pro-ultraspeed", 1_048_576),
    ("mimo-v2.6-pro", 1_048_576),
    ("mimo-v2.6-flash", 1_048_576),
    ("deepseek-v4.1-flash", 1_048_576),
    ("deepseek-v4-flash", 1_048_576),
    ("deepseek-v4-pro", 1_048_576),
    ("deepseek-flash", 1_048_576),
    ("deepseek-v3.2", 131_072),
    ("qwen3.8-max", 1_000_000),
    ("qwen3.8-flash", 1_000_000),
    ("qwen3.7-max", 1_000_000),
    ("qwen3.7-plus", 1_000_000),
    ("qwen3.6-plus", 1_000_000),
    ("qwen3-coder-plus", 1_000_000),
    ("qwen3.6-27b", 262_144),
    ("doubao-seed-2.1-pro", 262_144),
    ("doubao-seed-2-1-pro", 262_144),
    ("ark-code-latest", 256_000),
    ("hy4-preview", 960_000),
    ("hy3-preview", 256_000),
    ("hy3", 256_000),
    ("astron-code-latest", 92_160),
    ("ling-2.6-1t", 262_144),
    ("longcat-2.0", 1_048_576),
    ("kat-coder-pro-v2.5", 262_144),
    ("xing4.1-preview", 1_024_000),
    ("grok-4.7", 500_000),
    ("grok-4.5", 500_000),
    ("gpt-oss-120b", 131_072),
    ("gpt-oss-20b", 131_072),
    ("gemini-4-carbon", 1_048_576),
    ("gemini-4-hydrogen", 1_048_576),
    ("gemini-4-neon", 1_048_576),
    ("mistral-large-4", 1_000_000),
];

/// 按模型名查窗口事实。
///
/// # Errors
/// 不返回错误;内置事实表与随包目录都查不到时为 `None`。
#[must_use]
pub fn lookup_window(model: &str) -> Option<ModelWindow> {
    // Ollama 一类本地服务用冒号标版本(`gpt-oss:20b`、`qwen3:8b`),与事实表的连字符写法
    // 视为同一个名字,否则本机模型的窗口一律查不到。
    let needle = model.trim().to_lowercase().replace(':', "-");
    if needle.is_empty() {
        return None;
    }
    // 内置事实表优先:它是为随包预设逐条核对过的口径,国内模型在 models.dev 里
    // 常常缺项或偏小(同一款 Kimi K3 两边就差了 4 倍)。
    let builtin = builtin_context_window(&needle);
    let exact: Vec<_> = Catalog::builtin()
        .iter()
        .filter(|spec| spec.id.to_lowercase() == needle)
        .collect();
    let spec = exact
        .iter()
        .find(|spec| spec.context_window.is_some())
        .or(exact.first())
        .copied()
        .or_else(|| {
            // 尾段匹配:厂商前缀有无都要能对上(自定义网关常把别家模型挂在自己名下)。
            let wanted = tail(&needle);
            Catalog::builtin().iter().find(|spec| {
                tail(&spec.id.to_lowercase()) == wanted && spec.context_window.is_some()
            })
        });
    let context_window = builtin.or_else(|| spec.and_then(|spec| spec.context_window));
    let max_output_tokens = spec.and_then(|spec| spec.max_output_tokens);
    // 两项事实都没有 = 目录里确实没有这个模型,如实说"窗口未知"。
    if context_window.is_none() && max_output_tokens.is_none() {
        return None;
    }
    Some(ModelWindow {
        display_name: spec
            .map(|spec| spec.display_name.clone())
            .unwrap_or_else(|| model.trim().to_owned()),
        context_window,
        max_output_tokens,
    })
}

/// 取模型 id 的尾段(最后一个 `/` 之后;Ollama 的 `gpt-oss:20b` 这类冒号名保持完整)。
fn tail(id: &str) -> &str {
    id.rsplit('/').next().unwrap_or(id)
}

/// 内置事实表查询:按尾段做小写前缀匹配,长前缀优先。
fn builtin_context_window(needle: &str) -> Option<u32> {
    let name = tail(needle);
    BUILTIN_WINDOWS
        .iter()
        .find(|(prefix, _)| name.starts_with(prefix))
        .map(|(_, window)| *window)
}

#[cfg(test)]
mod tests {
    use super::lookup_window;

    #[test]
    fn domestic_models_get_their_window_from_the_builtin_table() {
        // 用户实际遇到的组合:智谱 5.x 不在 models.dev 里,靠内置事实表给出 1M 窗口。
        for model in [
            "glm-5.4",
            "glm-5.3",
            "glm-5.3-flash",
            "kimi-k3.1-pro",
            "mimo-v2.6-pro",
        ] {
            assert_eq!(
                lookup_window(model).and_then(|facts| facts.context_window),
                Some(1_048_576),
                "{model}"
            );
        }
    }

    #[test]
    fn longest_prefix_wins() {
        assert_eq!(
            lookup_window("kimi-for-coding-highspeed").and_then(|facts| facts.context_window),
            Some(262_144)
        );
        assert_eq!(
            lookup_window("glm-5-turbo").and_then(|facts| facts.context_window),
            Some(204_800)
        );
    }

    #[test]
    fn vendor_prefix_and_case_are_ignored() {
        assert_eq!(
            lookup_window("ZhipuAI/GLM-5.2").and_then(|facts| facts.context_window),
            Some(1_048_576)
        );
        assert_eq!(
            lookup_window("MoonshotAI/Kimi-K3").and_then(|facts| facts.context_window),
            Some(1_048_576)
        );
    }

    #[test]
    fn colon_tagged_local_models_match_the_dash_spelling() {
        for model in [
            "gpt-oss:20b",
            "gpt-oss:120b",
            "GPT-OSS:20B",
            "ollama-cloud/gpt-oss:20b",
        ] {
            assert_eq!(
                lookup_window(model).and_then(|facts| facts.context_window),
                Some(131_072),
                "{model}"
            );
        }
    }

    #[test]
    fn unknown_and_empty_models_have_no_window() {
        assert!(lookup_window("").is_none());
        assert!(lookup_window("   ").is_none());
        assert!(lookup_window("totally-unknown-model-xyz").is_none());
    }
}
