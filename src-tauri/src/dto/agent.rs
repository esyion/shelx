//! Agent IPC DTO:跨边界的稳定数据形状(AGENTS.md §5)。
//!
//! 字段 camelCase;ID 一律 string;枚举取值来自领域层(后端单点定义)。
//! 事件与用量结构直接复用应用层导出(`AgentEvent`/`AgentUsage`),与
//! `TransferProgressEvent` 同一先例,避免两处定义漂移。

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::application::agent::events::{AgentEvent, AgentUsage};
use crate::application::agent::types::{
    MessageRecord, MessageRole, ProfileRecord, RunRecord, ThreadRecord,
};
use crate::application::agent::{PendingApprovalView, ResolvedTarget, TargetView};
use crate::domain::agent::{
    AgentMemory, ApprovalDecision, ApprovalMode, MemoryScope, ProtocolKind, RunState, TargetStatus,
    ThreadLifecycle, ToolCallRecord, ToolCategory,
};

/// 时间戳(unix 毫秒,跨边界统一 number 仅用于时间而非 ID)。
pub type Millis = i64;

/// 线程。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ThreadDto {
    /// ID。
    pub id: String,
    /// 标题。
    pub title: String,
    /// 模型接入点 ID。
    pub profile_id: String,
    /// 这个对话用的模型(该接入点启用列表里的一项;输入框右下角可随时切换)。
    pub model: String,
    /// 审批档位。
    pub approval_mode: ApprovalMode,
    /// 手动绑定的会话 ID。
    pub bound_session_id: Option<String>,
    /// 绑定的本机工作区 ID;不使用本机能力为 null(工作区删除时自动置 null)。
    pub workspace_id: Option<String>,
    /// 创建时间。
    pub created_at: Millis,
    /// 更新时间。
    pub updated_at: Millis,
    /// 置顶时间(`None` = 未置顶;列表置顶在前、按置顶时间倒序)。
    pub pinned_at: Option<Millis>,
    /// 归档时间;未归档为 null(何时归档的时间戳,状态真源是 lifecycle)。
    pub archived_at: Option<Millis>,
    /// 生命周期:未发送 / 对话 / 已归档。
    pub lifecycle: ThreadLifecycle,
    /// 对话所用模型的上下文窗口(tokens),由模型目录带出;目录没有这个模型时为 null
    /// (界面如实说"窗口未知",不拿猜的数当分母)。
    pub context_window: Option<u32>,
}

impl From<ThreadRecord> for ThreadDto {
    /// 领域记录 → DTO(顺带从随包模型目录带出这个模型的窗口;纯内存查表,不做 I/O)。
    fn from(value: ThreadRecord) -> Self {
        let context_window = crate::infrastructure::agent::lookup_window(&value.model)
            .and_then(|facts| facts.context_window);
        Self {
            id: value.id,
            title: value.title,
            profile_id: value.profile_id,
            model: value.model,
            approval_mode: value.approval,
            bound_session_id: value.bound_session_id,
            workspace_id: value.workspace_id,
            created_at: value.created_at,
            updated_at: value.updated_at,
            pinned_at: value.pinned_at,
            archived_at: value.archived_at,
            lifecycle: value.lifecycle,
            context_window,
        }
    }
}

/// 一条消息。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MessageDto {
    /// ID。
    pub id: String,
    /// 角色。
    pub role: MessageRole,
    /// 正文。
    pub content: String,
    /// 创建时间。
    pub created_at: Millis,
}

impl From<MessageRecord> for MessageDto {
    /// 领域记录 → DTO。
    fn from(value: MessageRecord) -> Self {
        Self {
            id: value.id,
            role: value.role,
            content: value.content,
            created_at: value.created_at,
        }
    }
}

/// 一轮运行。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RunDto {
    /// 运行 ID。
    pub run_id: String,
    /// 状态。
    pub state: RunState,
    /// 提问。
    pub prompt: String,
    /// 最终回答。
    pub final_text: String,
    /// 失败原因。
    pub error: Option<String>,
    /// 用量。
    pub usage: Option<AgentUsage>,
    /// 工具轮次。
    pub turns: i64,
    /// 开始时间。
    pub created_at: Millis,
    /// 这一轮的过程日志(已发布事件,按 seq 正序;界面时间线的唯一来源)。
    pub timeline: Vec<AgentEvent>,
}

impl From<RunRecord> for RunDto {
    /// 领域记录 → DTO。
    fn from(value: RunRecord) -> Self {
        Self {
            run_id: value.run_id,
            state: value.state,
            prompt: value.prompt,
            final_text: value.final_text,
            error: value.error,
            usage: value.usage,
            turns: value.turns,
            created_at: value.created_at,
            timeline: value.timeline,
        }
    }
}

/// 工具审计行。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AuditDto {
    /// ID。
    pub id: String,
    /// 运行 ID。
    pub run_id: String,
    /// 工具名。
    pub tool_name: String,
    /// 类别。
    pub category: ToolCategory,
    /// 目标主机。
    pub conn_id: Option<String>,
    /// 入参原文。
    pub args_json: String,
    /// 状态。
    pub status: TargetStatus,
    /// 批准决策;按档位自动放行的只读操作为 null(没有人批准过)。
    pub approval: Option<ApprovalDecision>,
    /// 输出摘要(截断后);未执行或无输出为 null。
    pub output_excerpt: Option<String>,
    /// 该台主机上的执行耗时(毫秒);未开始执行(拒绝/取消)为 null。
    pub duration_ms: Option<i64>,
}

impl From<ToolCallRecord> for AuditDto {
    /// 领域记录 → DTO。
    fn from(value: ToolCallRecord) -> Self {
        Self {
            id: value.id.as_str().to_owned(),
            run_id: value.run_id.as_str().to_owned(),
            tool_name: value.tool_name,
            category: value.category,
            conn_id: value.conn_id,
            args_json: value.args_json,
            status: value.status,
            approval: value.approval,
            output_excerpt: value.output_excerpt,
            duration_ms: value.duration_ms,
        }
    }
}

/// 待批准请求(死状态必须持续可见)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalDto {
    /// 请求 ID。
    pub request_id: String,
    /// 所属线程(跨对话提醒需要它)。
    pub thread_id: String,
    /// 运行 ID。
    pub run_id: String,
    /// 工具名。
    pub tool_name: String,
    /// 类别。
    pub category: ToolCategory,
    /// 入参原文。
    pub args_json: String,
    /// 为什么要批准。
    pub reason: String,
    /// 涉及主机。
    pub targets: Vec<TargetDto>,
}

impl From<PendingApprovalView> for ApprovalDto {
    /// 应用层视图 → DTO。
    fn from(value: PendingApprovalView) -> Self {
        Self {
            request_id: value.request_id,
            thread_id: value.thread_id,
            run_id: value.run_id,
            tool_name: value.tool_name,
            category: value.category,
            args_json: value.args_json,
            reason: value.reason,
            targets: value.targets.into_iter().map(TargetDto::from).collect(),
        }
    }
}

/// 一台主机。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TargetDto {
    /// 连接 ID。
    pub conn_id: String,
    /// 显示名。
    pub conn_name: String,
    /// 地址。
    pub host: Option<String>,
    /// 端口。
    pub port: Option<u16>,
    /// 是否在线。
    pub online: Option<bool>,
}

impl From<TargetView> for TargetDto {
    /// 批准弹窗用的最小主机视图。
    fn from(value: TargetView) -> Self {
        Self {
            conn_id: value.conn_id,
            conn_name: value.conn_name,
            host: None,
            port: None,
            online: None,
        }
    }
}

impl From<ResolvedTarget> for TargetDto {
    /// 作用域解析结果 → DTO。
    fn from(value: ResolvedTarget) -> Self {
        Self {
            conn_id: value.id,
            conn_name: value.name,
            host: Some(value.host),
            port: Some(value.port),
            online: Some(value.online),
        }
    }
}

/// 线程快照。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ThreadSnapshotDto {
    /// 线程。
    pub thread: ThreadDto,
    /// 消息。
    pub messages: Vec<MessageDto>,
    /// 运行历史。
    pub runs: Vec<RunDto>,
    /// 待批准。
    pub pending: Vec<ApprovalDto>,
    /// 仍在进行的运行 ID。
    pub running: Vec<String>,
    /// 当前事件序号(订阅续接用)。
    pub latest_seq: i64,
}

impl From<crate::application::agent::ThreadSnapshot> for ThreadSnapshotDto {
    /// 应用层快照 → DTO。
    fn from(value: crate::application::agent::ThreadSnapshot) -> Self {
        Self {
            thread: value.thread.into(),
            messages: value.messages.into_iter().map(MessageDto::from).collect(),
            runs: value.runs.into_iter().map(RunDto::from).collect(),
            pending: value.pending.into_iter().map(ApprovalDto::from).collect(),
            running: value.running,
            latest_seq: value.latest_seq,
        }
    }
}

/// 模型接入点(不含密钥,只说明有没有)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDto {
    /// ID。
    pub id: String,
    /// 名称。
    pub label: String,
    /// 协议(API 格式)。
    pub protocol: ProtocolKind,
    /// 自定义端点;null = 官方默认地址。
    pub base_url: Option<String>,
    /// 协议是否已确认。
    pub responses_verified: bool,
    /// 是否启用。
    pub enabled: bool,
    /// 是否已保存密钥(永不回显密钥本体)。
    pub has_key: bool,
    /// 这个接入点上启用的模型(对话在输入框右下角按这份列表切换)。
    pub models: Vec<String>,
}

impl ProfileDto {
    /// 由存储记录与「是否已有密钥」构造。
    #[must_use]
    pub fn new(record: ProfileRecord, has_key: bool) -> Self {
        Self {
            id: record.id,
            label: record.label,
            protocol: record.protocol,
            base_url: record.base_url,
            responses_verified: record.responses_verified,
            enabled: record.enabled,
            has_key,
            models: record.models,
        }
    }
}

/// 共享记忆条目。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDto {
    /// ID。
    pub id: String,
    /// 作用域。
    pub scope: MemoryScope,
    /// 主机 ID。
    pub conn_id: Option<String>,
    /// 内容。
    pub content: String,
    /// 是否启用。
    pub enabled: bool,
}

impl From<AgentMemory> for MemoryDto {
    /// 领域对象 → DTO。
    fn from(value: AgentMemory) -> Self {
        Self {
            id: value.id.as_str().to_owned(),
            scope: value.scope,
            conn_id: value.conn_id,
            content: value.content,
            enabled: value.enabled,
        }
    }
}

/// 发起一轮的受理结果。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SendAcceptedDto {
    /// 运行 ID。
    pub run_id: String,
    /// 线程 ID。
    pub thread_id: String,
    /// 起始事件序号。
    pub started_seq: i64,
    /// 本次 `on_event` Channel 的订阅 ID。
    ///
    /// 受理时这条 Channel 已经是该线程的 sink,前端必须拿它的 ID 去退订;
    /// 若前端再单独 `attach_agent_thread`,同一批增量会被投两遍。
    pub subscription_id: String,
}

/// 界面候选枚举的单点来源(AGENTS.md §5:前端禁止自己抄一份取值)。
///
/// 一次取回候选,避免抽屉每次打开都发多条 IPC;审批模式档位不在这里,
/// 它由设置契约 `agent.approvalMode` 提供(校验与界面档位同源)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AgentEnumsDto {
    /// 可用协议(只有两种新协议)。
    pub protocols: Vec<ProtocolKind>,
    /// 逐台批准的可选决策。
    pub approval_decisions: Vec<ApprovalDecision>,
    /// 共享记忆作用域。
    pub memory_scopes: Vec<MemoryScope>,
    /// 内置提供商的分类(「选择提供商」左侧导航的分组与顺序)。
    pub preset_categories: Vec<crate::domain::agent::PresetCategory>,
    /// 模型服务报错说明里「原始返回」一行的前缀:界面据此把排查凭据(响应体摘要、
    /// 请求 ID)排成次要小字,前面的「发生了什么 / 怎么办」按正常字号给人读。
    pub error_raw_prefix: String,
}

/// 协议探测结果。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProbeDto {
    /// 是否支持要求的协议。
    pub supported: bool,
    /// 人话结论(失败原因同样用这一句)。
    pub message: String,
    /// 本次探测用量。
    pub usage: Option<AgentUsage>,
}

/// 测试接入点请求:直接对表单当前值探测,不落库。
///
/// 探测是「未验证自定义端点」变成「已验证」的唯一途径;若先落库再探测,
/// 未验证状态在领域构造时就会被拒(自定义 + Responses + 未验证 = 拒绝保存),
/// 探测请求永远发不出去 —— 因此这里携带待测事实本身,而不是已存配置的 ID。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TestProfileRequestDto {
    /// 已存配置的 ID;编辑态密钥留空时用它在后端取已保存的密钥,新建为空。
    #[serde(default)]
    pub id: Option<String>,
    /// 协议。
    pub protocol: ProtocolKind,
    /// 模型名。
    pub model: String,
    /// 自定义端点;空表示官方地址。
    #[serde(default)]
    pub base_url: Option<String>,
    /// 本轮填写的密钥(优先);空则回落已存密钥,两者都没有时拒绝。永不回显、不入日志。
    #[serde(default)]
    pub api_key: Option<String>,
}

/// 新建线程请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateThreadRequestDto {
    /// 标题(可空,默认"新对话")。
    #[serde(default)]
    pub title: String,
    /// 模型接入点 ID;与 `model` 成对出现。两者都不传 = 用默认模型。
    #[serde(default)]
    pub profile_id: Option<String>,
    /// 这次对话用的模型;与 `profile_id` 成对出现。
    #[serde(default)]
    pub model: Option<String>,
    /// 审批档位(不传用设置里的默认档)。
    #[serde(default)]
    pub approval_mode: Option<ApprovalMode>,
    /// 用户是否已在风险确认弹窗里同意开启自动模式;`approval_mode` 为 `auto` 时必须为 true,
    /// 否则后端拒绝(错误码 `AGENT_RISK_NOT_ACCEPTED`)。沿用默认档时可以不传。
    #[serde(default)]
    pub accept_risk: bool,
    /// 绑定会话。
    #[serde(default)]
    pub bound_session_id: Option<String>,
    /// 绑定的本机工作区;不传/null = 后端取最近使用的工作区,空字符串 = 显式不绑定。
    #[serde(default)]
    pub workspace_id: Option<String>,
}

/// 修改线程请求(全部可选,只改传入项)。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateThreadRequestDto {
    /// 线程 ID。
    pub thread_id: String,
    /// 标题。
    #[serde(default)]
    pub title: Option<String>,
    /// 审批档位。
    #[serde(default)]
    pub approval_mode: Option<ApprovalMode>,
    /// 用户是否已在风险确认弹窗里同意开启自动模式;把档位切到 `auto` 时必须为 true,
    /// 否则后端拒绝(错误码 `AGENT_RISK_NOT_ACCEPTED`)。
    #[serde(default)]
    pub accept_risk: bool,
    /// 绑定会话;传空字符串表示解绑。
    #[serde(default)]
    pub bound_session_id: Option<String>,
    /// 绑定的本机工作区;传空字符串表示解绑,不传不改。
    #[serde(default)]
    pub workspace_id: Option<String>,
    /// 模型接入点 ID;与 `model` 成对传入才换模型。
    #[serde(default)]
    pub profile_id: Option<String>,
    /// 这次对话改用的模型;与 `profile_id` 成对传入。
    #[serde(default)]
    pub model: Option<String>,
    /// 置顶(`true` = 置顶,`false` = 取消置顶);不传不改。
    #[serde(default)]
    pub pinned: Option<bool>,
}

/// 发起对话请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SendMessageRequestDto {
    /// 线程 ID。
    pub thread_id: String,
    /// 用户输入。
    pub prompt: String,
    /// 本轮临时绑定(不传则沿线程设置)。
    #[serde(default)]
    pub bound_session_id: Option<String>,
}

/// 线程 ID 请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThreadIdRequestDto {
    /// 线程 ID。
    pub thread_id: String,
}

/// 取消运行请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CancelRunRequestDto {
    /// 线程 ID。
    pub thread_id: String,
    /// 运行 ID。
    pub run_id: String,
}

/// 继续暂停运行请求(从断点上下文接着跑)。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResumeRunRequestDto {
    /// 线程 ID。
    pub thread_id: String,
    /// 暂停的运行 ID。
    pub run_id: String,
}

/// 单台主机的批准决策。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApprovalDecisionDto {
    /// 目标主机。
    pub conn_id: String,
    /// 决策。
    pub decision: ApprovalDecision,
}

/// 批准应答请求(逐台)。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RespondApprovalRequestDto {
    /// 请求 ID。
    pub request_id: String,
    /// 每台主机的决策。
    pub decisions: Vec<ApprovalDecisionDto>,
}

/// 保存模型接入点请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpsertProfileRequestDto {
    /// 已有时传 ID;新建留空。
    #[serde(default)]
    pub id: Option<String>,
    /// 名称。
    pub label: String,
    /// 协议(API 格式)。
    pub protocol: ProtocolKind,
    /// 自定义端点;预设端点也按地址原样传入(后端据此判定「命中预设 = 协议已确认」)。
    #[serde(default)]
    pub base_url: Option<String>,
    /// 是否已确认支持要求的协议。
    #[serde(default)]
    pub responses_verified: bool,
    /// 密钥(不传表示保持不变;永不回显)。
    #[serde(default)]
    pub api_key: Option<String>,
    /// 是否启用。
    #[serde(default)]
    pub enabled: bool,
    /// 这个接入点上启用的模型(至少一个;应用层去重、去空白)。
    #[serde(default)]
    pub models: Vec<String>,
}

/// 生效的默认模型(新对话用它起步)。
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DefaultModelDto {
    /// 模型接入点 ID。
    pub profile_id: String,
    /// 模型名。
    pub model: String,
}

/// 设置默认模型请求。
#[derive(Debug, Clone, Deserialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetDefaultModelRequestDto {
    /// 模型接入点 ID。
    pub profile_id: String,
    /// 模型名(必须在该接入点的启用列表里)。
    pub model: String,
}

impl From<crate::application::agent::types::ModelSelection> for DefaultModelDto {
    /// 应用层选择 → DTO。
    fn from(value: crate::application::agent::types::ModelSelection) -> Self {
        Self {
            profile_id: value.profile_id,
            model: value.model,
        }
    }
}

/// 联网搜索配置状态(界面只显示"已配置",永不回显密钥本体)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebSearchStatusDto {
    /// 是否已配置 Tavily 密钥(配置后对话里的助手即具备联网搜索工具)。
    pub configured: bool,
}

/// 保存联网搜索密钥请求;`apiKey` 传 null 或空白表示清除已存密钥。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveWebSearchKeyRequestDto {
    /// 密钥明文(只在写入方向传递,永不回显、不入日志)。
    #[serde(default)]
    pub api_key: Option<String>,
}

/// 测试联网搜索请求:密钥优先用本轮填写的,留空回落已存;两者都没有则拒绝。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TestWebSearchRequestDto {
    /// 本轮填写的密钥;空则回落已存密钥。永不回显、不入日志。
    #[serde(default)]
    pub api_key: Option<String>,
}

/// 联网搜索连通性测试结论。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WebSearchProbeDto {
    /// 是否可用。
    pub ok: bool,
    /// 人话结论(失败原因同样用这一句)。
    pub message: String,
}

impl From<crate::application::agent::WebSearchProbe> for WebSearchProbeDto {
    fn from(probe: crate::application::agent::WebSearchProbe) -> Self {
        Self {
            ok: probe.ok,
            message: probe.message,
        }
    }
}

/// 内置提供商里一种 API 格式的落点(界面据此预填地址、推荐模型与「能否拉模型列表」)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProviderEndpointDto {
    /// 接入点地址;`None` = 官方默认。
    pub base_url: Option<String>,
    /// 推荐模型(预选进模型列表;拉不到远端列表时的现成选项)。
    pub models: Vec<String>,
    /// 模型列表接口的完整地址;`None` = 这家不提供列表接口。
    pub models_url: Option<String>,
}

/// 某家提供商的一个版本(套餐 × 地区)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProviderVersionDto {
    /// 稳定标识。
    pub id: String,
    /// 套餐名;空串表示不分套餐。
    pub plan: String,
    /// 地区名;空串表示不分地区。
    pub region: String,
    /// 这个版本的官网(与厂商行不同时才有)。
    pub website: Option<String>,
    /// 这个版本的密钥页面(与厂商行不同时才有)。
    pub api_key_url: Option<String>,
    /// Anthropic Messages 格式的落点;`None` = 这家不提供该格式。
    pub anthropic: Option<ProviderEndpointDto>,
    /// OpenAI Responses 格式的落点;`None` = 这家不提供该格式。
    pub responses: Option<ProviderEndpointDto>,
}

/// 一家提供商(界面「选择提供商」里的一张卡片)。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProviderFamilyDto {
    /// 稳定标识。
    pub id: String,
    /// 中文显示名。
    pub label: String,
    /// 分类(左侧导航分组)。
    pub category: crate::domain::agent::PresetCategory,
    /// 官网。
    pub website: String,
    /// 获取 API 密钥的页面;本地服务没有时为空串。
    pub api_key_url: String,
    /// 搜索别名(小写、空格分隔)。
    pub aliases: String,
    /// 密钥说明(入口处就要讲清楚的事);没有为 `None`。
    pub key_hint: Option<String>,
    /// 版本(套餐 × 地区)。
    pub versions: Vec<ProviderVersionDto>,
}

impl From<crate::infrastructure::agent::ProviderFamily> for ProviderFamilyDto {
    /// 预设表条目 → DTO。
    fn from(family: crate::infrastructure::agent::ProviderFamily) -> Self {
        Self {
            id: family.id.to_owned(),
            label: family.label.to_owned(),
            category: family.category,
            website: family.website.to_owned(),
            api_key_url: family.api_key_url.to_owned(),
            aliases: family.aliases.to_owned(),
            key_hint: family.key_hint.map(str::to_owned),
            versions: family
                .versions
                .iter()
                .map(|version| ProviderVersionDto {
                    id: version.id.to_owned(),
                    plan: version.plan.to_owned(),
                    region: version.region.to_owned(),
                    website: version.website.map(str::to_owned),
                    api_key_url: version.api_key_url.map(str::to_owned),
                    anthropic: version
                        .anthropic
                        .map(|endpoint| endpoint_dto(endpoint, ProtocolKind::AnthropicMessages)),
                    responses: version
                        .responses
                        .map(|endpoint| endpoint_dto(endpoint, ProtocolKind::OpenAiResponses)),
                })
                .collect(),
        }
    }
}

/// 单个落点 → DTO(列表地址按该格式的推导规则解析成完整地址)。
fn endpoint_dto(
    endpoint: crate::infrastructure::agent::Endpoint,
    protocol: ProtocolKind,
) -> ProviderEndpointDto {
    ProviderEndpointDto {
        base_url: endpoint.base_url.map(str::to_owned),
        models: endpoint
            .models
            .iter()
            .map(|model| (*model).to_owned())
            .collect(),
        models_url: endpoint.resolved_models_url(protocol),
    }
}

/// 拉取远端模型列表请求:对表单当前值发起,不落库。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListModelsRequestDto {
    /// 已存配置的 ID;编辑态密钥留空时用它在后端取已保存的密钥,新建为空。
    #[serde(default)]
    pub id: Option<String>,
    /// 协议(决定鉴权头与候选地址)。
    pub protocol: ProtocolKind,
    /// 自定义端点;空表示官方地址,命中预设时用预设的列表地址。
    #[serde(default)]
    pub base_url: Option<String>,
    /// 本轮填写的密钥(优先);空则回落已存密钥,两者都没有时拒绝。永不回显、不入日志。
    #[serde(default)]
    pub api_key: Option<String>,
}

/// 远端模型列表里的一条。
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RemoteModelDto {
    /// 模型 ID(接入点里要填的名字)。
    pub id: String,
    /// 归属方(没有为 null)。
    pub owned_by: Option<String>,
}

impl From<crate::infrastructure::agent::RemoteModel> for RemoteModelDto {
    /// 基础设施模型 → DTO。
    fn from(model: crate::infrastructure::agent::RemoteModel) -> Self {
        Self {
            id: model.id,
            owned_by: model.owned_by,
        }
    }
}

/// ID 请求(profile / 记忆 / 订阅通用)。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentIdRequestDto {
    /// 目标 ID。
    pub id: String,
}

/// 退订请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DetachRequestDto {
    /// 线程 ID。
    pub thread_id: String,
    /// 订阅 ID。
    pub subscription_id: String,
}

/// 保存记忆请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpsertMemoryRequestDto {
    /// 已有则传 ID。
    #[serde(default)]
    pub id: Option<String>,
    /// 作用域。
    pub scope: MemoryScope,
    /// 主机 ID。
    #[serde(default)]
    pub conn_id: Option<String>,
    /// 内容。
    pub content: String,
    /// 是否启用。
    #[serde(default)]
    pub enabled: bool,
}

/// 作用域解析请求。
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResolveTargetsRequestDto {
    /// 作用域。
    pub scope: crate::domain::agent::TargetScope,
}

/// 事件出口类型别名(契约导出与前端生成物同名)。
pub type AgentEventDto = AgentEvent;
