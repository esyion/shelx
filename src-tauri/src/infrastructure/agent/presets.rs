//! 内置模型提供商预设表(AGENTS.md §4.5:外部端点事实集中在基础设施层)。
//!
//! 端点地址全部来自各家官方文档,并经无凭据探测核实(路径存在 = 401/403,
//! 不存在 = 404;智谱系网关未带凭据时回 200 + 错误 body,同样说明路径存在)。
//! 「获取模型列表」端点兼容三种报文:`data[].id`(OpenAI/Anthropic)、
//! `models[].slug`(智谱 Responses 目录)与 `models[].name`(去 `models/` 前缀)。
//!
//! 预设端点视为「官方已知地址」:保存时自动视为协议已确认,用户不必先点
//! 「测试并确认协议」;真正的自定义地址仍走探测。

use crate::domain::agent::ProtocolKind;

/// 一条内置提供商预设。
#[derive(Debug, Clone)]
pub struct ProviderPreset {
    /// 稳定标识(前端选中态用它,不参与落库)。
    pub id: &'static str,
    /// 中文显示名。
    pub label: &'static str,
    /// 协议。
    pub protocol: ProtocolKind,
    /// 接入点地址;`None` = 官方默认(rig 内置地址)。
    pub base_url: Option<&'static str>,
    /// 获取模型列表的完整端点(预设端点地址与列表地址不总在同一路径下,
    /// 例如 Kimi 的 Anthropic 端点没有 /v1/models,列表在 OpenAI 路径上)。
    pub models_url: &'static str,
    /// 获取 API 密钥的官方页面。
    pub website: &'static str,
    /// 推荐的默认模型;`None` = 由用户从列表里挑。
    pub default_model: Option<&'static str>,
}

/// 内置预设表(展示顺序即界面顺序:官方在前,国内提供商在后)。
pub const PRESETS: &[ProviderPreset] = &[
    ProviderPreset {
        id: "anthropic",
        label: "Anthropic 官方",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: None,
        models_url: "https://api.anthropic.com/v1/models",
        website: "https://console.anthropic.com",
        default_model: None,
    },
    ProviderPreset {
        id: "openai",
        label: "OpenAI 官方",
        protocol: ProtocolKind::OpenAiResponses,
        base_url: None,
        models_url: "https://api.openai.com/v1/models",
        website: "https://platform.openai.com",
        default_model: None,
    },
    ProviderPreset {
        id: "zhipu",
        label: "智谱 GLM",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://open.bigmodel.cn/api/anthropic"),
        models_url: "https://open.bigmodel.cn/api/anthropic/v1/models",
        website: "https://bigmodel.cn/apikey/coding-plan-per",
        default_model: Some("glm-5.3"),
    },
    ProviderPreset {
        id: "zhipu-responses",
        label: "智谱 GLM · Responses",
        protocol: ProtocolKind::OpenAiResponses,
        base_url: Some("https://open.bigmodel.cn/api/v1"),
        models_url: "https://open.bigmodel.cn/api/v1/models",
        website: "https://bigmodel.cn/apikey/coding-plan-per",
        default_model: Some("glm-5.3"),
    },
    ProviderPreset {
        id: "deepseek",
        label: "DeepSeek",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://api.deepseek.com/anthropic"),
        models_url: "https://api.deepseek.com/anthropic/v1/models",
        website: "https://platform.deepseek.com",
        default_model: None,
    },
    ProviderPreset {
        id: "kimi",
        label: "Kimi(月之暗面)",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://api.moonshot.cn/anthropic"),
        models_url: "https://api.moonshot.cn/v1/models",
        website: "https://platform.moonshot.cn",
        default_model: None,
    },
    ProviderPreset {
        id: "qwen",
        label: "通义千问(百炼)",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://dashscope.aliyuncs.com/api/v2/apps/claude-code-proxy"),
        models_url: "https://dashscope.aliyuncs.com/api/v2/apps/claude-code-proxy/v1/models",
        website: "https://bailian.console.aliyun.com",
        default_model: None,
    },
    ProviderPreset {
        id: "ark",
        label: "火山方舟",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://ark.cn-beijing.volces.com/api/coding"),
        models_url: "https://ark.cn-beijing.volces.com/api/v3/models",
        website: "https://console.volcengine.com/ark",
        default_model: None,
    },
    ProviderPreset {
        id: "minimax",
        label: "MiniMax",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://api.minimaxi.com/anthropic"),
        models_url: "https://api.minimaxi.com/anthropic/v1/models",
        website: "https://platform.minimaxi.com",
        default_model: None,
    },
    ProviderPreset {
        id: "zai",
        label: "Z.ai GLM(国际)",
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://api.z.ai/api/anthropic"),
        models_url: "https://api.z.ai/api/anthropic/v1/models",
        website: "https://z.ai",
        default_model: None,
    },
    ProviderPreset {
        id: "xai",
        label: "xAI Grok",
        protocol: ProtocolKind::OpenAiResponses,
        base_url: Some("https://api.x.ai/v1"),
        models_url: "https://api.x.ai/v1/models",
        website: "https://console.x.ai",
        default_model: None,
    },
];

/// 地址比较口径:大小写不敏感、忽略末尾斜杠。
fn same_endpoint(left: &str, right: &str) -> bool {
    left.trim()
        .trim_end_matches('/')
        .eq_ignore_ascii_case(right.trim().trim_end_matches('/'))
}

/// (协议, 地址) 是否命中内置预设端点(含官方 `None`)。
///
/// 命中即「官方已知地址」:保存时自动视为协议已确认,免除探测前置。
#[must_use]
pub fn match_preset(
    protocol: ProtocolKind,
    base_url: Option<&str>,
) -> Option<&'static ProviderPreset> {
    let base_url = base_url.map(str::trim).filter(|value| !value.is_empty());
    PRESETS.iter().find(|preset| {
        preset.protocol == protocol
            && match (preset.base_url, base_url) {
                (None, None) => true,
                (Some(preset_url), Some(url)) => same_endpoint(preset_url, url),
                _ => false,
            }
    })
}

/// [`crate::application::agent::types::PresetCatalog`] 的内置表实现
/// (应用层 save_profile 依赖此端口判定「命中预设 = 协议已确认」)。
#[derive(Debug, Clone, Copy, Default)]
pub struct BuiltinPresetCatalog;

impl crate::application::agent::types::PresetCatalog for BuiltinPresetCatalog {
    fn matches(&self, protocol: ProtocolKind, base_url: Option<&str>) -> bool {
        match_preset(protocol, base_url).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_endpoints_match_with_tolerance() {
        // 同一地址、大小写与尾斜杠差异都算命中
        assert!(match_preset(
            ProtocolKind::AnthropicMessages,
            Some("https://open.bigmodel.cn/api/anthropic/")
        )
        .is_some());
        assert!(match_preset(ProtocolKind::OpenAiResponses, Some("HTTPS://API.X.AI/V1")).is_some());
        // 官方(地址为空)按协议各自命中
        assert!(match_preset(ProtocolKind::OpenAiResponses, None).is_some());
        // 协议不同不算命中(智谱 Anthropic 地址配 Responses 协议)
        assert!(match_preset(
            ProtocolKind::OpenAiResponses,
            Some("https://open.bigmodel.cn/api/anthropic")
        )
        .is_none());
        // 未知地址不命中
        assert!(match_preset(
            ProtocolKind::AnthropicMessages,
            Some("https://example.com/api")
        )
        .is_none());
    }

    #[test]
    fn every_preset_lists_models_over_https() {
        for preset in PRESETS {
            assert!(preset.models_url.starts_with("https://"), "{}", preset.id);
            assert!(preset.website.starts_with("https://"), "{}", preset.id);
        }
    }

    #[test]
    fn builtin_catalog_port_delegates_to_match_preset() {
        // 应用层 save_profile 经此端口执行「命中预设 = 协议已确认」。
        let catalog = BuiltinPresetCatalog;
        use crate::application::agent::types::PresetCatalog;
        assert!(catalog.matches(ProtocolKind::OpenAiResponses, Some("https://api.x.ai/v1")));
        assert!(catalog.matches(ProtocolKind::AnthropicMessages, None));
        assert!(!catalog.matches(
            ProtocolKind::OpenAiResponses,
            Some("https://gw.example.com")
        ));
    }
}
