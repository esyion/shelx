//! 内置提供商预设数据 · 官方与模型厂商(事实来源见 `mod.rs`)。

use super::{Endpoint, ProviderFamily, ProviderVersion};
use crate::domain::agent::PresetCategory;

/// 智谱官方口径:所有套餐均支持的三款模型。
const ZHIPU_MODELS: &[&str] = &["glm-5.4", "glm-5.3", "glm-5.3-flash"];

/// 火山方舟各套餐的推荐模型(cc-switch 预设口径)。
const ARK_PAYG: &[&str] = &["doubao-seed-2-1-pro-260915"];
const ARK_PLAN: &[&str] = &[
    "ark-code-latest",
    "doubao-seed-2.1-pro",
    "glm-5.4",
    "glm-5.3",
    "deepseek-v4.1-flash",
    "kimi-k3.1-pro",
];

/// Kimi 两种计费、两个地区共用的推荐模型。
const KIMI_PAYG_ANTHROPIC: &[&str] = &["kimi-k3.1-pro"];
const KIMI_PAYG_RESPONSES: &[&str] = &["kimi-k3", "kimi-k2.7-code"];
const KIMI_CODING: &[&str] = &[
    "kimi-for-coding",
    "kimi-for-coding-highspeed",
    "k3",
    "k3-256k",
];

/// 通义 / 千问各套餐的推荐模型。
const QWEN_TOKEN: &[&str] = &["qwen3.8-max", "qwen3.8-flash"];
const QWEN_CLOUD: &[&str] = &["qwen3.8-max", "qwen3.8-flash", "qwen3.7-max"];
const QWEN_CLOUD_CODING: &[&str] = &["qwen3.7-plus", "qwen3.6-plus", "qwen3-coder-plus"];

/// 腾讯云 Token Plan 的推荐模型(个人版 / 企业版各一组)。
const TENCENT_TOKEN_CN: &[&str] = &[
    "tc-code-latest",
    "deepseek-v4-flash-202605",
    "glm-5.2",
    "kimi-k2.6",
];
const TENCENT_TOKEN_INTL: &[&str] = &[
    "auto",
    "glm-5.2",
    "kimi-k2.6",
    "deepseek-v4-flash-202605",
    "minimax-m3",
];
const TENCENT_PRO_CN: &[&str] = &[
    "auto",
    "glm-5.3",
    "glm-5.2",
    "kimi-k2.7-code",
    "minimax-m3",
    "deepseek-v4-flash",
];
const TENCENT_PRO_INTL: &[&str] = &[
    "auto",
    "glm-5.3",
    "glm-5.2",
    "minimax-m3",
    "kimi-k2.7-code",
    "deepseek-v4-flash",
];

/// MiniMax 两个地区共用的推荐模型。
const MINIMAX: &[&str] = &["MiniMax-M4", "MiniMax-M3.1-Flash"];

/// 小米 MiMo 的推荐模型(按量付费 / Token Plan 各一组)。
const MIMO_PAYG: &[&str] = &[
    "mimo-v2.6-pro",
    "mimo-v2.6-flash",
    "mimo-v2.6-pro-ultraspeed",
];
const MIMO_TOKEN: &[&str] = &["mimo-v2.6-pro", "mimo-v2.6-flash"];

/// 腾讯云各套餐的 Messages 落点(`auto` 是企业版通用模型)。
const fn tencent_anthropic(
    id: &'static str,
    plan: &'static str,
    region: &'static str,
    base: &'static str,
    models: &'static [&'static str],
) -> ProviderVersion {
    ProviderVersion::anthropic(
        id,
        plan,
        region,
        Endpoint::base(base).models(models).no_list(),
    )
}

pub(super) const FAMILIES: &[ProviderFamily] = &[
    // ───── 官方 ─────
    ProviderFamily::new(
        "anthropic",
        "Claude 官方",
        PresetCategory::Vendor,
        "https://claude.com/product/claude-code",
        "https://platform.claude.com",
        &[ProviderVersion::anthropic(
            "anthropic",
            "",
            "",
            Endpoint::official(),
        )],
    )
    .aliases("claude code sonnet opus haiku fable"),
    ProviderFamily::new(
        "openai",
        "OpenAI 官方",
        PresetCategory::Vendor,
        "https://platform.openai.com",
        "https://platform.openai.com/api-keys",
        &[ProviderVersion::responses(
            "openai",
            "",
            "",
            Endpoint::official(),
        )],
    )
    .aliases("gpt codex chatgpt"),
    // ───── 模型厂商 ─────
    ProviderFamily::new(
        "baidu-qianfan",
        "百度千帆",
        PresetCategory::Vendor,
        "https://cloud.baidu.com/product/qianfan_modelbuilder",
        "https://console.bce.baidu.com/qianfan/ais/console/applicationConsole/application",
        &[
            ProviderVersion::responses(
                "qianfan:payg",
                "按量付费",
                "",
                Endpoint::base("https://qianfan.baidubce.com/v2"),
            ),
            ProviderVersion::anthropic(
                "qianfan:coding",
                "Coding Plan",
                "",
                Endpoint::base("https://qianfan.baidubce.com/anthropic/coding")
                    .models(&["qianfan-code-latest"])
                    .no_list(),
            ),
            ProviderVersion::anthropic(
                "qianfan:token-plan",
                "Token Plan",
                "",
                Endpoint::base("https://qianfan.baidubce.com/anthropic/tokenplan/personal")
                    .models(&["deepseek-v4-flash", "glm-5.2", "kimi-k2.6"])
                    .no_list(),
            ),
        ],
    )
    .aliases("baidu qianfan bce ernate"),
    ProviderFamily::new(
        "deepseek",
        "DeepSeek",
        PresetCategory::Vendor,
        "https://platform.deepseek.com",
        "https://platform.deepseek.com/api_keys",
        &[ProviderVersion::new(
            "deepseek",
            "",
            "",
            Some(
                Endpoint::base("https://api.deepseek.com/anthropic")
                    .models(&["deepseek-flash", "deepseek-v4-pro"])
                    .list_at("https://api.deepseek.com/models"),
            ),
            Some(
                Endpoint::base("https://api.deepseek.com/v1")
                    .models(&["deepseek-flash", "deepseek-v4-pro"]),
            ),
        )],
    )
    .aliases("深度求索"),
    ProviderFamily::new(
        "volcengine",
        "火山方舟",
        PresetCategory::Vendor,
        "https://www.volcengine.com/product/ark",
        "https://console.volcengine.com/ark",
        &[
            ProviderVersion::new(
                "volcengine:payg",
                "按量付费",
                "",
                Some(Endpoint::base("https://ark.cn-beijing.volces.com/api/compatible").models(ARK_PAYG)),
                Some(Endpoint::base("https://ark.cn-beijing.volces.com/api/v3").models(ARK_PAYG)),
            ),
            ProviderVersion::new(
                "volcengine:coding",
                "Coding Plan",
                "",
                Some(Endpoint::base("https://ark.cn-beijing.volces.com/api/coding").models(ARK_PLAN)),
                Some(Endpoint::base("https://ark.cn-beijing.volces.com/api/coding/v3").models(ARK_PLAN)),
            ),
            ProviderVersion::new(
                "volcengine:agent",
                "Agent Plan",
                "",
                Some(Endpoint::base("https://ark.cn-beijing.volces.com/api/plan").models(&["ark-code-latest"])),
                Some(Endpoint::base("https://ark.cn-beijing.volces.com/api/plan/v3").models(&["ark-code-latest"])),
            ),
        ],
    )
    .aliases("字节 bytedance 豆包 doubao ark"),
    ProviderFamily::new(
        "byteplus",
        "BytePlus ModelArk",
        PresetCategory::Vendor,
        "https://www.byteplus.com/en/product/modelark",
        "https://console.byteplus.com/en/iam/identitymanage/apikey",
        &[ProviderVersion::new(
            "byteplus",
            "",
            "",
            Some(Endpoint::base("https://ark.ap-southeast.bytepluses.com/api/coding").models(&["ark-code-latest"])),
            Some(Endpoint::base("https://ark.ap-southeast.bytepluses.com/api/coding/v3").models(&["ark-code-latest"])),
        )],
    )
    .aliases("字节 海外"),
    ProviderFamily::new(
        "kimi",
        "Kimi",
        PresetCategory::Vendor,
        "https://platform.kimi.com",
        "https://platform.kimi.com/console/api-keys",
        &[
            ProviderVersion::new(
                "kimi:payg:cn",
                "按量付费",
                "国内",
                Some(
                    Endpoint::base("https://api.moonshot.cn/anthropic")
                        .models(KIMI_PAYG_ANTHROPIC)
                        .list_at("https://api.moonshot.cn/v1/models"),
                ),
                Some(Endpoint::base("https://api.moonshot.cn/v1").models(KIMI_PAYG_RESPONSES)),
            ),
            ProviderVersion::new(
                "kimi:payg:intl",
                "按量付费",
                "海外",
                Some(
                    Endpoint::base("https://api.moonshot.ai/anthropic")
                        .models(KIMI_PAYG_ANTHROPIC)
                        .list_at("https://api.moonshot.ai/v1/models"),
                ),
                Some(Endpoint::base("https://api.moonshot.ai/v1").models(KIMI_PAYG_RESPONSES)),
            )
            .website("https://platform.moonshot.ai")
            .keys_at("https://platform.moonshot.ai/console/api-keys"),
            ProviderVersion::new(
                "kimi:subscription:cn",
                "编程订阅",
                "国内",
                Some(Endpoint::base("https://api.kimi.com/coding/").models(KIMI_CODING).list_at("https://api.kimi.com/coding/v1/models")),
                Some(Endpoint::base("https://api.kimi.com/coding/v1").models(KIMI_CODING)),
            )
            .website("https://www.kimi.com/code/")
            .keys_at("https://www.kimi.com/code/"),
            ProviderVersion::new(
                "kimi:subscription:intl",
                "编程订阅",
                "海外",
                Some(Endpoint::base("https://api.kimi.ai/coding/").models(KIMI_CODING).list_at("https://api.kimi.ai/coding/v1/models")),
                Some(Endpoint::base("https://api.kimi.ai/coding/v1").models(KIMI_CODING)),
            )
            .website("https://www.kimi.ai/code")
            .keys_at("https://www.kimi.ai/code"),
        ],
    )
    .aliases("月之暗面 moonshot k3"),
    ProviderFamily::new(
        "qwen",
        "通义千问",
        PresetCategory::Vendor,
        "https://platform.qianwenai.com",
        "https://platform.qianwenai.com/home/api-keys",
        &[
            ProviderVersion::new(
                "qwen:payg",
                "按量付费",
                "",
                Some(Endpoint::base("https://maas.qianwenaiapi.com/apps/anthropic")),
                Some(Endpoint::base("https://maas.qianwenaiapi.com/compatible-mode/v1")),
            ),
            ProviderVersion::anthropic(
                "qwen:coding",
                "Coding Plan",
                "",
                Endpoint::base("https://coding.dashscope.aliyuncs.com/apps/anthropic")
                    .models(&["qwen3.7-plus"])
                    .no_list(),
            ),
            ProviderVersion::new(
                "qwen:token-plan",
                "Token Plan",
                "",
                Some(Endpoint::base("https://token-plan.maas.qianwenaiapi.com/apps/anthropic").models(QWEN_TOKEN).no_list()),
                Some(Endpoint::base("https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1").models(QWEN_TOKEN).no_list()),
            ),
        ],
    )
    .aliases("阿里 alibaba 通义 千问 dashscope qwen3"),
    ProviderFamily::new(
        "qwencloud",
        "QwenCloud",
        PresetCategory::Vendor,
        "https://home.qwencloud.com",
        "https://home.qwencloud.com/api-keys",
        &[
            ProviderVersion::new(
                "qwencloud:payg",
                "按量付费",
                "",
                Some(Endpoint::base("https://ap-southeast-1.maas.qwencloudapi.com/apps/anthropic").models(&["qwen3.8-max"]).no_list()),
                Some(Endpoint::base("https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1").models(QWEN_CLOUD).no_list()),
            ),
            ProviderVersion::anthropic(
                "qwencloud:coding",
                "Coding Plan",
                "",
                Endpoint::base("https://coding-intl.dashscope.aliyuncs.com/apps/anthropic")
                    .models(QWEN_CLOUD_CODING)
                    .no_list(),
            ),
            ProviderVersion::new(
                "qwencloud:token-plan",
                "Token Plan",
                "",
                Some(Endpoint::base("https://token-plan.maas.qwencloudapi.com/apps/anthropic").models(&["qwen3.8-max"]).no_list()),
                Some(Endpoint::base("https://token-plan.maas.qwencloudapi.com/compatible-mode/v1").models(QWEN_CLOUD).no_list()),
            ),
        ],
    )
    .aliases("阿里 alibaba 通义 千问 海外 qwen3"),
    ProviderFamily::new(
        "tencent",
        "腾讯云",
        PresetCategory::Vendor,
        "https://cloud.tencent.com/product/tokenhub",
        "https://console.cloud.tencent.com/tokenhub/tokenplan",
        &[
            ProviderVersion::responses(
                "tencent:payg:cn",
                "按量付费",
                "国内",
                Endpoint::base("https://tokenhub.tencentmaas.com/v1").models(&["hy3", "hy4-preview", "hy3-preview"]),
            ),
            ProviderVersion::anthropic(
                "tencent:token-plan:cn",
                "Token Plan",
                "国内",
                Endpoint::base("https://api.lkeap.cloud.tencent.com/plan/anthropic")
                    .models(TENCENT_TOKEN_CN)
                    .list_at("https://api.lkeap.cloud.tencent.com/plan/v3/models"),
            ),
            tencent_anthropic("tencent:token-plan:intl", "Token Plan", "海外", "https://tokenhub-intl.tencentcloudmaas.com/plan/anthropic", TENCENT_TOKEN_INTL)
                .website("https://www.tencentcloud.com")
                .keys_at("https://console.tencentcloud.com/tokenhub/tokenplan"),
            tencent_anthropic("tencent:enterprise-lite:cn", "企业 Lite", "国内", "https://tokenhub.tencentmaas.com/plan/anthropic", &["auto"]),
            tencent_anthropic("tencent:enterprise-lite:intl", "企业 Lite", "海外", "https://tokenhub-intl.tencentcloudmaas.com/plan/anthropic", &["auto"])
                .website("https://www.tencentcloud.com")
                .keys_at("https://console.tencentcloud.com/tokenhub/tokenplan-e"),
            tencent_anthropic("tencent:enterprise-pro:cn", "企业 Pro", "国内", "https://tokenhub.tencentmaas.com/plan/anthropic", TENCENT_PRO_CN),
            tencent_anthropic("tencent:enterprise-pro:intl", "企业 Pro", "海外", "https://tokenhub-intl.tencentcloudmaas.com/plan/anthropic", TENCENT_PRO_INTL)
                .website("https://www.tencentcloud.com")
                .keys_at("https://console.tencentcloud.com/tokenhub/tokenplan-e"),
        ],
    )
    .aliases("混元 hunyuan lkeap tokenhub"),
    ProviderFamily::new(
        "astron",
        "讯飞星辰 MaaS",
        PresetCategory::Vendor,
        "https://maas.xfyun.cn",
        "https://maas.xfyun.cn/packageSubscription",
        &[
            ProviderVersion::anthropic(
                "astron:payg",
                "按量付费",
                "",
                Endpoint::base("https://maas-api.cn-huabei-1.xf-yun.com/anthropic").models(&["spark-x2.6"]),
            ),
            ProviderVersion::new(
                "astron:coding",
                "Coding Plan",
                "",
                Some(Endpoint::base("https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic").models(&["astron-code-latest"]).no_list()),
                Some(Endpoint::base("https://maas-coding-api.cn-huabei-1.xf-yun.com/v1").models(&["astron-code-latest"]).no_list()),
            ),
        ],
    )
    .aliases("iflytek 讯飞 星火 spark"),
    ProviderFamily::new(
        "stepfun",
        "阶跃星辰",
        PresetCategory::Vendor,
        "https://platform.stepfun.com",
        "https://platform.stepfun.com/interface-key",
        &[
            // 照 cc-switch:Step Plan 走 Anthropic 格式,按量付费的 API 走 Responses
            // (Step Plan 的 OpenAI 侧是 Chat Completions 专用,本项目不支持,不列)。
            ProviderVersion::new(
                "stepfun:cn-plan",
                "Step Plan",
                "国内",
                Some(
                    Endpoint::base("https://api.stepfun.com/step_plan")
                        .models(&["step-5-preview"])
                        .list_at("https://api.stepfun.com/v1/models"),
                ),
                None,
            ),
            ProviderVersion::new(
                "stepfun:cn-api",
                "按量付费",
                "国内",
                None,
                Some(Endpoint::base("https://api.stepfun.com/v1").models(&["step-3.7-flash"])),
            ),
            ProviderVersion::new(
                "stepfun:intl-plan",
                "Step Plan",
                "海外",
                Some(
                    Endpoint::base("https://api.stepfun.ai/step_plan")
                        .models(&["step-3.5-flash-2603"])
                        .list_at("https://api.stepfun.ai/v1/models"),
                ),
                None,
            )
            .website("https://platform.stepfun.ai")
            .keys_at("https://platform.stepfun.ai/interface-key"),
            ProviderVersion::new(
                "stepfun:intl-api",
                "按量付费",
                "海外",
                None,
                Some(Endpoint::base("https://api.stepfun.ai/v1").models(&["step-3.7-flash"])),
            )
            .website("https://platform.stepfun.ai")
            .keys_at("https://platform.stepfun.ai/interface-key"),
        ],
    )
    .aliases("step"),
    ProviderFamily::new(
        "minimax",
        "MiniMax",
        PresetCategory::Vendor,
        "https://platform.minimax.cn",
        "https://platform.minimax.cn/subscribe/token-plan",
        &[
            ProviderVersion::new(
                "minimax:cn",
                "",
                "国内",
                Some(Endpoint::base("https://api.minimax.cn/anthropic").models(MINIMAX)),
                Some(Endpoint::base("https://api.minimax.cn/v1").models(MINIMAX)),
            ),
            ProviderVersion::new(
                "minimax:intl",
                "",
                "海外",
                Some(Endpoint::base("https://api.minimax.io/anthropic").models(MINIMAX)),
                Some(Endpoint::base("https://api.minimax.io/v1").models(MINIMAX)),
            )
            .website("https://platform.minimax.io")
            .keys_at("https://platform.minimax.io/subscribe/coding-plan"),
        ],
    )
    .aliases("稀宇 minimax-m4"),
    ProviderFamily::new(
        "xiaomi-mimo",
        "小米 MiMo",
        PresetCategory::Vendor,
        "https://platform.xiaomimimo.com",
        "https://platform.xiaomimimo.com/#/console/api-keys",
        &[
            ProviderVersion::new(
                "mimo:payg",
                "按量付费",
                "",
                Some(Endpoint::base("https://api.xiaomimimo.com/anthropic").models(MIMO_PAYG).no_list()),
                Some(Endpoint::base("https://api.xiaomimimo.com/v1").models(MIMO_PAYG)),
            ),
            ProviderVersion::new(
                "mimo:token-plan",
                "Token Plan",
                "",
                Some(Endpoint::base("https://token-plan-cn.xiaomimimo.com/anthropic").models(MIMO_TOKEN).no_list()),
                Some(Endpoint::base("https://token-plan-cn.xiaomimimo.com/v1").models(MIMO_TOKEN)),
            )
            .website("https://platform.xiaomimimo.com/#/token-plan")
            .keys_at("https://platform.xiaomimimo.com/#/console/plan-manage"),
        ],
    )
    .aliases("mi mo"),
    ProviderFamily::new(
        "zhipu",
        "智谱 GLM",
        PresetCategory::Vendor,
        "https://open.bigmodel.cn",
        "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys",
        &[
            // 智谱三端点分立(官方《接入工具》):Messages /api/anthropic、Chat /api/coding/paas/v4、
            // Responses /api/v1。本项目只收前两种格式里能在 shelx 用的两条地址。
            ProviderVersion::new(
                "zhipu:cn",
                "",
                "国内",
                Some(Endpoint::base("https://open.bigmodel.cn/api/anthropic").models(ZHIPU_MODELS)),
                Some(Endpoint::base("https://open.bigmodel.cn/api/v1").models(ZHIPU_MODELS)),
            ),
            ProviderVersion::new(
                "zhipu:intl",
                "",
                "海外",
                Some(Endpoint::base("https://api.z.ai/api/anthropic").models(ZHIPU_MODELS)),
                Some(Endpoint::base("https://api.z.ai/api/v1").models(ZHIPU_MODELS)),
            )
            .website("https://z.ai")
            .keys_at("https://z.ai/manage-apikey/apikey-list"),
        ],
    )
    // 密钥说明:编程套餐不在本产品可用范围内,入口处就要讲清楚,不等报错
    // (AGENTS.md §4.1.1「已知不支持的环境要在入口就说明」)。
    .aliases("智谱 bigmodel z.ai chatglm glm")
    .key_hint(crate::infrastructure::agent::error_hints::ZHIPU_PLAN_NOTE),
    ProviderFamily::new(
        "longcat",
        "美团 LongCat",
        PresetCategory::Vendor,
        "https://longcat.chat/platform",
        "https://longcat.chat/platform/api_keys",
        &[ProviderVersion::new(
            "longcat",
            "",
            "",
            Some(Endpoint::base("https://api.longcat.chat/anthropic").models(&["LongCat-2.0"])),
            Some(Endpoint::base("https://api.longcat.chat/openai/v1").models(&["LongCat-2.0"])),
        )],
    )
    .aliases("meituan"),
    ProviderFamily::new(
        "bailing",
        "蚂蚁百灵",
        PresetCategory::Vendor,
        "https://chat.ant-ling.com/open",
        "https://chat.ant-ling.com/open",
        &[ProviderVersion::anthropic(
            "bailing",
            "",
            "",
            Endpoint::base("https://api.ant-ling.com/anthropic").models(&["Ling-2.6-1T"]),
        )],
    )
    .aliases("ant group ling"),
    ProviderFamily::new(
        "streamlake",
        "商汤 StreamLake",
        PresetCategory::Vendor,
        "https://www.streamlake.com",
        "https://console.streamlake.com/console/wanqing/api-key",
        &[
            ProviderVersion::new(
                "streamlake:cn",
                "",
                "国内",
                Some(Endpoint::base("https://wanqing.streamlakeapi.com/api/gateway/v1/endpoints/kat-coder-pro-v2.5/claude-code-proxy").models(&["kat-coder-pro-v2.5"])),
                Some(Endpoint::base("https://wanqing.streamlakeapi.com/api/gateway/v1/endpoints").models(&["kat-coder-pro-v2.5"])),
            ),
            ProviderVersion::new(
                "streamlake:intl",
                "",
                "海外",
                Some(Endpoint::base("https://vanchin.streamlake.ai/api/gateway/v1/endpoints/kat-coder-pro-v2.5/claude-code-proxy").models(&["kat-coder-pro-v2.5"])),
                Some(Endpoint::base("https://vanchin.streamlake.ai/api/gateway/v1/endpoints").models(&["kat-coder-pro-v2.5"])),
            )
            .website("https://console.streamlake.ai")
            .keys_at("https://console.streamlake.ai/console/api-key"),
        ],
    )
    .aliases("sensetime 商汤"),
    ProviderFamily::new(
        "teleai",
        "电信星辰 MaaS",
        PresetCategory::Vendor,
        "https://www.teleai.com.cn",
        "https://console.teleai.com.cn/model-service-web/system-management/api-key",
        &[ProviderVersion::new(
            "teleai",
            "",
            "",
            Some(Endpoint::base("https://api-maas.teleai.com.cn").models(&["Xing4.1-Preview"])),
            Some(Endpoint::base("https://api-maas.teleai.com.cn/v1").models(&["Xing4.1-Preview"])),
        )],
    )
    .aliases("china telecom 中国电信"),
    ProviderFamily::new(
        "meta",
        "Meta Model API",
        PresetCategory::Vendor,
        "https://dev.meta.ai",
        "https://dev.meta.ai",
        &[ProviderVersion::new(
            "meta",
            "",
            "",
            Some(Endpoint::base("https://api.meta.ai").models(&["muse-wonder-1.0"])),
            Some(Endpoint::base("https://api.meta.ai/v1").models(&["muse-wonder-1.0", "muse-spark-1.3"])),
        )],
    )
    .aliases("llama muse"),
    ProviderFamily::new(
        "xai",
        "xAI Grok",
        PresetCategory::Vendor,
        "https://console.x.ai",
        "https://console.x.ai",
        &[ProviderVersion::responses(
            "xai",
            "",
            "",
            Endpoint::base("https://api.x.ai/v1").models(&["grok-4.7", "grok-4.5"]),
        )],
    )
    .aliases("grok"),
];
