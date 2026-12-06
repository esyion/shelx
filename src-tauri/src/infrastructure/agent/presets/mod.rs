//! 内置提供商预设(界面「选择提供商」的数据源;结构照 cc-switch)。
//!
//! 厂商一家一行([`ProviderFamily`]),「套餐 × 地区」是它的版本([`ProviderVersion`]);
//! 每个版本各自声明两种 API 格式(Anthropic Messages / OpenAI Responses)在这家提供商上
//! 的落点([`Endpoint`]),没有的那种格式为 `None`,界面按用户先选的格式过滤。
//! 端点事实来自 cc-switch 4.0.48 的 claudeProviderPresets / codexProviderPresets 与各家
//! 官方文档,并逐个做过「路径是否存在」的免凭据探测(2026-12-05)。
//!
//! 只收本项目支持的两种格式:Chat Completions 专用套餐、OAuth 专属与带占位符地址的条目
//! 不在内。数据表按分类拆在 `vendor` / `platform` / `cloud` / `local` 四个文件里。

mod cloud;
mod local;
mod platform;
mod vendor;

use std::collections::HashMap;
use std::sync::OnceLock;

use crate::application::agent::types::PresetCatalog;
use crate::domain::agent::{PresetCategory, ProtocolKind};

/// 模型列表接口的落点。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelsUrl {
    /// 按协议从接入点地址推导:Anthropic `{base}/v1/models`,Responses `{base}/models`。
    Derived,
    /// 列表落在另一条路径上的固定完整地址。
    At(&'static str),
    /// 这家不提供模型列表接口(界面只给推荐模型与手动添加)。
    None,
}

/// 一种 API 格式在某个版本上的落点。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Endpoint {
    /// 接入点地址;`None` = 官方默认。
    pub base_url: Option<&'static str>,
    /// 推荐模型(各家官方文档口径;拉不到列表时的现成选项,也是列表的首批预选)。
    pub models: &'static [&'static str],
    /// 模型列表接口落点。
    pub models_url: ModelsUrl,
}

impl Endpoint {
    /// 带地址的端点。
    #[must_use]
    const fn base(base_url: &'static str) -> Self {
        Self {
            base_url: Some(base_url),
            models: &[],
            models_url: ModelsUrl::Derived,
        }
    }

    /// 官方默认地址的端点。
    #[must_use]
    const fn official() -> Self {
        Self {
            base_url: None,
            models: &[],
            models_url: ModelsUrl::Derived,
        }
    }

    /// 挂上推荐模型。
    #[must_use]
    const fn models(mut self, models: &'static [&'static str]) -> Self {
        self.models = models;
        self
    }

    /// 指定模型列表的完整地址。
    #[must_use]
    const fn list_at(mut self, url: &'static str) -> Self {
        self.models_url = ModelsUrl::At(url);
        self
    }

    /// 声明这家不提供模型列表接口。
    #[must_use]
    const fn no_list(mut self) -> Self {
        self.models_url = ModelsUrl::None;
        self
    }

    /// 模型列表接口的完整地址;不提供时为 `None`。
    #[must_use]
    pub fn resolved_models_url(&self, protocol: ProtocolKind) -> Option<String> {
        match self.models_url {
            ModelsUrl::None => None,
            ModelsUrl::At(url) => Some(url.to_owned()),
            ModelsUrl::Derived => {
                let base = self.base_url.unwrap_or(default_base(protocol));
                let base = base.trim_end_matches('/');
                Some(match protocol {
                    ProtocolKind::AnthropicMessages => format!("{base}/v1/models"),
                    ProtocolKind::OpenAiResponses => format!("{base}/models"),
                })
            }
        }
    }
}

/// 官方默认地址(接入点地址留空时的落点)。
fn default_base(protocol: ProtocolKind) -> &'static str {
    match protocol {
        ProtocolKind::AnthropicMessages => "https://api.anthropic.com",
        ProtocolKind::OpenAiResponses => "https://api.openai.com/v1",
    }
}

/// 一个版本:某家提供商在「某套餐 × 某地区」下的端点组合。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProviderVersion {
    /// 稳定标识(界面选中态;不落库)。
    pub id: &'static str,
    /// 套餐名;空串表示这家不分套餐。
    pub plan: &'static str,
    /// 地区名;空串表示这家不分地区。
    pub region: &'static str,
    /// 这个版本的官网(与厂商行不同时才有;如海外站)。
    pub website: Option<&'static str>,
    /// 这个版本的密钥页面(与厂商行不同时才有)。
    pub api_key_url: Option<&'static str>,
    /// Anthropic Messages 格式的落点。
    pub anthropic: Option<Endpoint>,
    /// OpenAI Responses 格式的落点。
    pub responses: Option<Endpoint>,
}

impl ProviderVersion {
    /// 由标识、套餐、地区与两种格式的落点构造。
    #[must_use]
    const fn new(
        id: &'static str,
        plan: &'static str,
        region: &'static str,
        anthropic: Option<Endpoint>,
        responses: Option<Endpoint>,
    ) -> Self {
        Self {
            id,
            plan,
            region,
            website: None,
            api_key_url: None,
            anthropic,
            responses,
        }
    }

    /// 只提供 Anthropic Messages 格式的版本。
    #[must_use]
    const fn anthropic(
        id: &'static str,
        plan: &'static str,
        region: &'static str,
        endpoint: Endpoint,
    ) -> Self {
        Self::new(id, plan, region, Some(endpoint), None)
    }

    /// 只提供 OpenAI Responses 格式的版本。
    #[must_use]
    const fn responses(
        id: &'static str,
        plan: &'static str,
        region: &'static str,
        endpoint: Endpoint,
    ) -> Self {
        Self::new(id, plan, region, None, Some(endpoint))
    }

    /// 覆盖这个版本的官网。
    #[must_use]
    const fn website(mut self, url: &'static str) -> Self {
        self.website = Some(url);
        self
    }

    /// 覆盖这个版本的密钥页面。
    #[must_use]
    const fn keys_at(mut self, url: &'static str) -> Self {
        self.api_key_url = Some(url);
        self
    }

    /// 取某种格式的落点(这家不提供该格式时为 `None`)。
    #[must_use]
    pub fn endpoint(&self, protocol: ProtocolKind) -> Option<&Endpoint> {
        match protocol {
            ProtocolKind::AnthropicMessages => self.anthropic.as_ref(),
            ProtocolKind::OpenAiResponses => self.responses.as_ref(),
        }
    }
}

/// 一家提供商(界面「选择提供商」里的一张卡片)。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProviderFamily {
    /// 稳定标识(界面选中态;不落库)。
    pub id: &'static str,
    /// 中文显示名。
    pub label: &'static str,
    /// 分类(左侧导航分组)。
    pub category: PresetCategory,
    /// 官网。
    pub website: &'static str,
    /// 获取 API 密钥的官方页面;本地服务没有密钥页面时为空串。
    pub api_key_url: &'static str,
    /// 搜索别名(小写、空格分隔;名称之外的叫法)。
    pub aliases: &'static str,
    /// 密钥说明:入口处就要讲清楚的事(如某套餐不能在本产品使用),没有为 `None`。
    pub key_hint: Option<&'static str>,
    /// 版本(套餐 × 地区)。
    pub versions: &'static [ProviderVersion],
}

impl ProviderFamily {
    /// 由标识、名称、分类、官网、密钥页面与版本表构造。
    #[must_use]
    const fn new(
        id: &'static str,
        label: &'static str,
        category: PresetCategory,
        website: &'static str,
        api_key_url: &'static str,
        versions: &'static [ProviderVersion],
    ) -> Self {
        Self {
            id,
            label,
            category,
            website,
            api_key_url,
            aliases: "",
            key_hint: None,
            versions,
        }
    }

    /// 挂上搜索别名。
    #[must_use]
    const fn aliases(mut self, aliases: &'static str) -> Self {
        self.aliases = aliases;
        self
    }

    /// 挂上密钥说明。
    #[must_use]
    const fn key_hint(mut self, hint: &'static str) -> Self {
        self.key_hint = Some(hint);
        self
    }

    /// 在某个格式下提供的版本(界面按用户先选的格式过滤)。
    #[must_use]
    pub fn versions_for(&self, protocol: ProtocolKind) -> Vec<ProviderVersion> {
        self.versions
            .iter()
            .filter(|version| version.endpoint(protocol).is_some())
            .copied()
            .collect()
    }
}

/// 全部预设(界面列表与「命中预设」判定共用这一份)。
#[must_use]
pub fn families() -> &'static [ProviderFamily] {
    static ALL: OnceLock<Vec<ProviderFamily>> = OnceLock::new();
    ALL.get_or_init(|| {
        let mut all = Vec::new();
        all.extend_from_slice(vendor::FAMILIES);
        all.extend_from_slice(platform::FAMILIES);
        all.extend_from_slice(cloud::FAMILIES);
        all.extend_from_slice(local::FAMILIES);
        all
    })
}

/// (协议, 规范化地址) → 落点。地址比较不分大小写、忽略尾部斜杠。
fn endpoint_index() -> &'static HashMap<(ProtocolKind, String), Endpoint> {
    static INDEX: OnceLock<HashMap<(ProtocolKind, String), Endpoint>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut index = HashMap::new();
        for family in families() {
            for version in family.versions {
                for protocol in ProtocolKind::ALL {
                    if let Some(endpoint) = version.endpoint(protocol) {
                        let base = endpoint.base_url.unwrap_or(default_base(protocol));
                        index
                            .entry((protocol, normalize(base)))
                            .or_insert(*endpoint);
                    }
                }
            }
        }
        index
    })
}

/// 规范化地址:去首尾空白与尾部斜杠,再统一成小写(用于查表)。
fn normalize(url: &str) -> String {
    url.trim().trim_end_matches('/').to_lowercase()
}

/// 按协议与接入点地址找命中的预设落点(官方空地址也算命中)。
#[must_use]
pub fn match_preset(protocol: ProtocolKind, base_url: Option<&str>) -> Option<Endpoint> {
    let base = match base_url.map(str::trim).filter(|value| !value.is_empty()) {
        Some(base) => base,
        None => default_base(protocol),
    };
    endpoint_index().get(&(protocol, normalize(base))).copied()
}

/// 内置预设目录:回答「(协议, 地址) 是否命中官方已知端点」。
#[derive(Debug, Clone, Copy, Default)]
pub struct BuiltinPresetCatalog;

impl PresetCatalog for BuiltinPresetCatalog {
    fn matches(&self, protocol: ProtocolKind, base_url: Option<&str>) -> bool {
        match_preset(protocol, base_url).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching_ignores_case_and_trailing_slash() {
        assert!(match_preset(ProtocolKind::OpenAiResponses, Some("HTTPS://API.X.AI/V1")).is_some());
        assert!(
            match_preset(ProtocolKind::OpenAiResponses, Some("https://api.x.ai/v1/")).is_some()
        );
        // 官方空地址:两种格式都是已知端点。
        assert!(match_preset(ProtocolKind::OpenAiResponses, None).is_some());
        assert!(match_preset(ProtocolKind::AnthropicMessages, None).is_some());
        // 未知地址不算命中。
        assert!(match_preset(
            ProtocolKind::AnthropicMessages,
            Some("https://example.invalid")
        )
        .is_none());
    }

    #[test]
    fn zhipu_is_one_family_with_both_formats_per_region() {
        let zhipu = families()
            .iter()
            .find(|family| family.id == "zhipu")
            .expect("有智谱");
        assert_eq!(
            zhipu.versions.len(),
            2,
            "只有国内 / 海外两个版本,不再按格式拆行"
        );
        for version in zhipu.versions {
            let anthropic = version
                .endpoint(ProtocolKind::AnthropicMessages)
                .expect("有 Messages 落点");
            let responses = version
                .endpoint(ProtocolKind::OpenAiResponses)
                .expect("有 Responses 落点");
            assert_eq!(
                anthropic.base_url,
                Some(if version.region == "国内" {
                    "https://open.bigmodel.cn/api/anthropic"
                } else {
                    "https://api.z.ai/api/anthropic"
                })
            );
            assert_eq!(
                responses.base_url,
                Some(if version.region == "国内" {
                    "https://open.bigmodel.cn/api/v1"
                } else {
                    "https://api.z.ai/api/v1"
                })
            );
        }
    }

    #[test]
    fn family_data_is_well_formed() {
        let mut ids = std::collections::HashSet::new();
        for family in families() {
            assert!(ids.insert(family.id), "厂商标识重复:{}", family.id);
            assert!(!family.versions.is_empty(), "{} 没有任何版本", family.id);
            assert!(!family.label.is_empty());
            for version in family.versions {
                assert!(
                    version.anthropic.is_some() || version.responses.is_some(),
                    "{}:{} 两种格式都没有",
                    family.id,
                    version.id
                );
                for protocol in ProtocolKind::ALL {
                    if let Some(endpoint) = version.endpoint(protocol) {
                        if let Some(url) = endpoint.resolved_models_url(protocol) {
                            assert!(
                                url.starts_with("http"),
                                "{}:{} 列表地址不是 URL",
                                family.id,
                                version.id
                            );
                        }
                    }
                }
            }
            // 提供商自家域名不带 cc-switch 的推广 / 邀请参数。
            assert!(
                !family.api_key_url.contains("/i/"),
                "{} 的密钥页面带邀请参数",
                family.id
            );
            assert!(
                !family.api_key_url.contains("ccswitch"),
                "{} 的密钥页面带推广路径",
                family.id
            );
        }
    }

    #[test]
    fn derived_models_url_follows_the_protocol() {
        let endpoint = Endpoint::base("https://example.test/api");
        assert_eq!(
            endpoint
                .resolved_models_url(ProtocolKind::AnthropicMessages)
                .as_deref(),
            Some("https://example.test/api/v1/models")
        );
        assert_eq!(
            endpoint
                .resolved_models_url(ProtocolKind::OpenAiResponses)
                .as_deref(),
            Some("https://example.test/api/models")
        );
        assert_eq!(
            Endpoint::official()
                .resolved_models_url(ProtocolKind::AnthropicMessages)
                .as_deref(),
            Some("https://api.anthropic.com/v1/models")
        );
        assert_eq!(
            Endpoint::base("https://example.test")
                .no_list()
                .resolved_models_url(ProtocolKind::AnthropicMessages),
            None
        );
    }
}
