//! 内置提供商预设数据 · 云服务商(事实来源见 `mod.rs`)。

use super::{Endpoint, ProviderFamily, ProviderVersion};
use crate::domain::agent::PresetCategory;

/// SambaNova 两种格式各自的推荐模型。
const SAMBANOVA_ANTHROPIC: &[&str] = &["MiniMax-M3"];
const SAMBANOVA_RESPONSES: &[&str] = &["MiniMax-M3", "gpt-oss-120b"];

/// Fireworks 两种格式各自的推荐模型。
const FIREWORKS_ANTHROPIC: &[&str] = &["accounts/fireworks/models/glm-5p3"];
const FIREWORKS_RESPONSES: &[&str] = &[
    "accounts/fireworks/models/glm-5p3",
    "accounts/fireworks/models/kimi-k3",
];

pub(super) const FAMILIES: &[ProviderFamily] = &[
    ProviderFamily::new(
        "sambanova",
        "SambaNova",
        PresetCategory::Cloud,
        "https://sambanova.ai",
        "https://cloud.sambanova.ai/apis",
        &[ProviderVersion::new(
            "sambanova",
            "",
            "",
            Some(Endpoint::base("https://api.sambanova.ai").models(SAMBANOVA_ANTHROPIC)),
            Some(Endpoint::base("https://api.sambanova.ai/v1").models(SAMBANOVA_RESPONSES)),
        )],
    ),
    ProviderFamily::new(
        "digitalocean",
        "DigitalOcean",
        PresetCategory::Cloud,
        "https://www.digitalocean.com/products/ai-platform",
        "https://cloud.digitalocean.com/model-studio/manage-keys",
        &[ProviderVersion::new(
            "digitalocean",
            "",
            "",
            Some(Endpoint::base("https://inference.do-ai.run")),
            Some(Endpoint::base("https://inference.do-ai.run/v1").models(&[
                "openai-gpt-6-1-sol",
                "glm-5.3",
                "deepseek-v4.1-flash-1017",
            ])),
        )],
    ),
    ProviderFamily::new(
        "fireworks",
        "Fireworks AI",
        PresetCategory::Cloud,
        "https://fireworks.ai",
        "https://app.fireworks.ai/settings/users/api-keys",
        &[ProviderVersion::new(
            "fireworks",
            "",
            "",
            Some(Endpoint::base("https://api.fireworks.ai/inference").models(FIREWORKS_ANTHROPIC)),
            Some(
                Endpoint::base("https://api.fireworks.ai/inference/v1").models(FIREWORKS_RESPONSES),
            ),
        )],
    ),
];
