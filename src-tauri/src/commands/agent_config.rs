//! Agent 配置类 command:模型接入点、默认模型、共享记忆与作用域解析(AGENTS.md §4.2)。

use tauri::State;

use crate::domain::agent::{ApprovalDecision, MemoryScope, ProtocolKind};
use crate::dto::agent::{
    AgentEnumsDto, AgentIdRequestDto, DefaultModelDto, ListModelsRequestDto, MemoryDto, ProbeDto,
    ProfileDto, ProviderFamilyDto, RemoteModelDto, ResolveTargetsRequestDto,
    SaveWebSearchKeyRequestDto, SetDefaultModelRequestDto, TargetDto, TestProfileRequestDto,
    TestWebSearchRequestDto, UpsertMemoryRequestDto, UpsertProfileRequestDto, WebSearchProbeDto,
    WebSearchStatusDto,
};
use crate::dto::common::IpcResult;
use crate::shared::error::{IpcError, IpcErrorCode};
use crate::state::AppState;

use super::agent::{map_err, to_ipc_error};

/// 把一条接入点记录映射成 DTO(补上「是否已有密钥」)。
fn profile_dto(
    state: &AppState,
    record: crate::application::agent::types::ProfileRecord,
) -> ProfileDto {
    let has_key = state.agent.profile_key_present(&record.id);
    ProfileDto::new(record, has_key)
}

/// 列出模型接入点(不含密钥,只说明是否已保存)。
#[tauri::command]
pub fn list_agent_profiles(state: State<AppState>) -> IpcResult<Vec<ProfileDto>> {
    map_err(state.agent.profiles().map(|items| {
        items
            .into_iter()
            .map(|record| profile_dto(&state, record))
            .collect()
    }))
}

/// 生效的默认模型:用户设过且仍可用就用它,否则是第一个可用的;一个都没有时为 null。
#[tauri::command]
pub fn get_default_model(state: State<AppState>) -> IpcResult<Option<DefaultModelDto>> {
    map_err(
        state
            .agent
            .default_model()
            .map(|selection| selection.map(DefaultModelDto::from)),
    )
}

/// 设置默认模型(必须是已启用、已保存密钥的接入点启用列表里的一个模型)。
#[tauri::command]
pub fn set_default_model(
    state: State<AppState>,
    request: SetDefaultModelRequestDto,
) -> IpcResult<DefaultModelDto> {
    map_err(
        state
            .agent
            .set_default_model(&request.profile_id, &request.model)
            .map(DefaultModelDto::from),
    )
}

/// 保存模型接入点。
#[tauri::command]
pub fn upsert_agent_profile(
    state: State<AppState>,
    request: UpsertProfileRequestDto,
) -> IpcResult<ProfileDto> {
    if request.label.trim().is_empty() {
        return IpcResult::err(IpcError::new(IpcErrorCode::InvalidArgument, "名称不能为空"));
    }
    // 「命中预设 = 协议已确认」的规则在应用层 save_profile 执行(AGENTS.md §4.2)。
    let saved = state
        .agent
        .save_profile(crate::application::agent::types::ProfileDraft {
            id: request.id,
            label: request.label,
            protocol: request.protocol,
            base_url: request.base_url,
            responses_verified: request.responses_verified,
            api_key: request.api_key,
            enabled: request.enabled,
            models: request.models,
        });
    map_err(saved.map(|record| profile_dto(&state, record)))
}

/// 删除模型接入点(同时清除其密钥)。
#[tauri::command]
pub fn delete_agent_profile(state: State<AppState>, request: AgentIdRequestDto) -> IpcResult<()> {
    map_err(state.agent.delete_profile(&request.id))
}

/// 测试接入点:对表单当前值真发一次最小补全("ping"),支持即确认协议。
///
/// 不落库:探测是未验证端点变已验证的唯一途径,先落库会被领域守卫
/// (自定义 + Responses + 未验证 = 拒绝保存)挡住,请求永远发不出去。
/// 密钥解析(本轮填写优先、编辑态回落已存)走应用层 `resolve_profile_key`。
#[tauri::command]
pub async fn test_agent_profile(
    state: State<'_, AppState>,
    request: TestProfileRequestDto,
) -> Result<IpcResult<ProbeDto>, String> {
    let model = request.model.trim().to_owned();
    if model.is_empty() {
        return Ok(IpcResult::err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "先填模型名才能测试",
        )));
    }
    let base_url = request
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let api_key = match state
        .agent
        .resolve_profile_key(request.id.as_deref(), request.api_key.as_deref())
    {
        Ok(key) => key,
        Err(fault) => return Ok(IpcResult::err(profile_key_ipc_error(fault, "测试"))),
    };
    let verdict = crate::infrastructure::agent::ProtocolProbe::shared()
        .probe(request.protocol, &model, base_url.as_deref(), &api_key)
        .await;
    let verdict = match verdict {
        Ok(verdict) => verdict,
        Err(err) => {
            return Ok(IpcResult::err(to_ipc_error(
                crate::application::agent::AgentError::from(ProbeFault(err)),
            )));
        }
    };
    if !verdict.outcome.is_supported() {
        // 只记结论与状态,不记响应体(里面可能有服务商回显的请求信息)。
        tracing::warn!(
            protocol = ?request.protocol,
            outcome = ?verdict.outcome,
            "接入点测试连接未通过"
        );
    }
    Ok(IpcResult::ok(ProbeDto {
        supported: verdict.outcome.is_supported(),
        message: verdict.message(&model),
        usage: None,
    }))
}

/// 密钥解析失败 → IPC 错误(动作文案随调用方:「测试」「获取模型列表」)。
fn profile_key_ipc_error(
    fault: crate::application::agent::ProfileKeyFault,
    action: &str,
) -> IpcError {
    use crate::application::agent::ProfileKeyFault;
    match fault {
        ProfileKeyFault::Missing => IpcError::new(
            IpcErrorCode::AgentKeyMissing,
            format!("先填 API 密钥才能{action}"),
        ),
        ProfileKeyFault::MissingProfile => {
            IpcError::new(IpcErrorCode::NotFound, "模型配置不存在,取不到已保存的密钥")
        }
        ProfileKeyFault::NoStoredKey => {
            IpcError::new(IpcErrorCode::AgentKeyMissing, "该接入点还没有保存 API 密钥")
        }
    }
}

/// 内置提供商预设列表(界面「选择提供商」用;结构照 cc-switch:厂商一家一行,
/// 套餐 × 地区是版本,每个版本各自声明两种 API 格式的落点)。
#[tauri::command]
pub fn list_provider_presets() -> IpcResult<Vec<ProviderFamilyDto>> {
    IpcResult::ok(
        crate::infrastructure::agent::preset_families()
            .iter()
            .map(|family| ProviderFamilyDto::from(*family))
            .collect(),
    )
}

/// 拉取远端模型列表(接入点表单「获取模型列表」;对表单当前值发起,不落库)。
///
/// 命中预设端点时用预设的列表地址;自定义地址按协议生成候选依次尝试。
/// 密钥优先用本轮填写的,编辑态留空回落已保存的密钥(与协议探测同一口径)。
#[tauri::command]
pub async fn list_profile_models(
    state: State<'_, AppState>,
    request: ListModelsRequestDto,
) -> Result<IpcResult<Vec<RemoteModelDto>>, String> {
    let api_key = match state
        .agent
        .resolve_profile_key(request.id.as_deref(), request.api_key.as_deref())
    {
        Ok(key) => key,
        Err(fault) => return Ok(IpcResult::err(profile_key_ipc_error(fault, "获取模型列表"))),
    };
    let fetcher = crate::infrastructure::agent::ModelListFetcher::shared();
    match fetcher
        .fetch(request.protocol, request.base_url.as_deref(), &api_key)
        .await
    {
        Ok(models) => Ok(IpcResult::ok(models.into_iter().map(Into::into).collect())),
        // 失败按分类映射稳定错误码:密钥被拒 ≠ 网络不可达(AGENTS.md §5)。
        Err(err) => Ok(IpcResult::err(IpcError::new(
            match err.kind {
                crate::infrastructure::agent::ModelFetchKind::AuthRejected => {
                    IpcErrorCode::AuthFailed
                }
                crate::infrastructure::agent::ModelFetchKind::Timeout => IpcErrorCode::NetTimeout,
                crate::infrastructure::agent::ModelFetchKind::Network => {
                    IpcErrorCode::NetUnreachable
                }
                // 预设声明不提供列表:属于调用方不该发起的请求(界面不给出入口)。
                crate::infrastructure::agent::ModelFetchKind::NoList => {
                    IpcErrorCode::InvalidArgument
                }
            },
            err.message,
        ))),
    }
}

/// 解析目标作用域 → 主机清单(界面显示"这次打到哪些机器")。
#[tauri::command]
pub fn resolve_agent_targets(
    state: State<AppState>,
    request: ResolveTargetsRequestDto,
) -> IpcResult<Vec<TargetDto>> {
    map_err(
        state
            .agent
            .resolve_targets(request.scope)
            .map(|items| items.into_iter().map(Into::into).collect()),
    )
}

/// 共享记忆列表。
#[tauri::command]
pub fn list_agent_memories(state: State<AppState>) -> IpcResult<Vec<MemoryDto>> {
    map_err(
        state
            .agent
            .memories()
            .map(|items| items.into_iter().map(Into::into).collect()),
    )
}

/// 保存记忆。
#[tauri::command]
pub fn upsert_agent_memory(
    state: State<AppState>,
    request: UpsertMemoryRequestDto,
) -> IpcResult<MemoryDto> {
    let saved = state.agent.upsert_memory(
        request.id,
        request.scope,
        request.conn_id,
        request.content,
        request.enabled,
    );
    map_err(saved.map(Into::into))
}

/// 删除记忆。
#[tauri::command]
pub fn delete_agent_memory(state: State<AppState>, request: AgentIdRequestDto) -> IpcResult<()> {
    map_err(state.agent.delete_memory(&request.id))
}

/// 界面候选枚举(协议、批准决策、记忆作用域与提供商分类)与报错说明的排版约定
/// 一次取回,避免前端抄一份取值(AGENTS.md §5)。
#[tauri::command]
pub fn list_agent_enums() -> IpcResult<AgentEnumsDto> {
    IpcResult::ok(AgentEnumsDto {
        protocols: ProtocolKind::ALL.to_vec(),
        approval_decisions: ApprovalDecision::ALL.to_vec(),
        memory_scopes: MemoryScope::ALL.to_vec(),
        preset_categories: crate::domain::agent::PresetCategory::ALL.to_vec(),
        error_raw_prefix: crate::infrastructure::agent::RAW_PREFIX.to_owned(),
    })
}

/// 联网搜索配置状态(只报"是否已配置",永不回显密钥)。
#[tauri::command]
pub fn get_web_search_status(state: State<AppState>) -> IpcResult<WebSearchStatusDto> {
    IpcResult::ok(WebSearchStatusDto {
        configured: state.agent.web_search_key_present(),
    })
}

/// 保存或清除联网搜索密钥(密钥只写系统安全存储;null/空白 = 清除)。
#[tauri::command]
pub fn save_web_search_key(
    state: State<AppState>,
    request: SaveWebSearchKeyRequestDto,
) -> IpcResult<WebSearchStatusDto> {
    map_err(
        state
            .agent
            .save_web_search_key(request.api_key.as_deref())
            .map(|configured| WebSearchStatusDto { configured }),
    )
}

/// 测试联网搜索:真发一次最小搜索验证密钥(消耗 1 次额度);
/// 密钥优先用本轮填写的,留空回落已存。
#[tauri::command]
pub async fn test_web_search_key(
    state: State<'_, AppState>,
    request: TestWebSearchRequestDto,
) -> Result<IpcResult<WebSearchProbeDto>, String> {
    let probe = match state
        .agent
        .probe_web_search(request.api_key.as_deref())
        .await
    {
        Ok(probe) => probe,
        Err(err) => return Ok(IpcResult::err(to_ipc_error(err))),
    };
    Ok(IpcResult::ok(WebSearchProbeDto::from(probe)))
}

/// provider 构造/探测失败的包装:借道应用层错误,保持错误码单一口径。
struct ProbeFault(crate::infrastructure::agent::ProviderError);

/// 探测失败 → 应用层错误语义。
impl From<ProbeFault> for crate::application::agent::AgentError {
    fn from(value: ProbeFault) -> Self {
        use crate::infrastructure::agent::ProviderError as Inner;
        match value.0 {
            Inner::MissingApiKey => crate::application::agent::AgentError::KeyMissing,
            Inner::Call(message) => crate::application::agent::AgentError::Invalid(message),
        }
    }
}
