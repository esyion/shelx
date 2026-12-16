//! Agent 对话 command(AGENTS.md §4.2 薄适配器)。
//!
//! 只做参数接收、边界校验、调用用例与错误映射;工具执行、批准、模型循环都在应用层。
//! 流式事件走 `onEvent` ipc Channel,与终端/传输/监控同一形状(§6 长任务不阻塞 UI)。

use std::sync::Arc;

use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

use crate::application::agent::events::AgentEvent;
use crate::application::agent::hub::AgentEventSink;
use crate::application::agent::{AgentError, PendingApprovalView};
use crate::domain::agent::{AgentDomainError, ApprovalDecision, ThreadId};
use crate::dto::agent::{
    ApprovalDecisionDto, CancelRunRequestDto, CreateThreadRequestDto, DetachRequestDto,
    RespondApprovalRequestDto, ResumeRunRequestDto, SendAcceptedDto, SendMessageRequestDto,
    ThreadIdRequestDto, ThreadSnapshotDto, UpdateThreadRequestDto,
};
use crate::dto::common::IpcResult;
use crate::shared::error::{IpcError, IpcErrorCode};
use crate::state::AppState;

/// Channel → 事件出口适配(与 `ChannelProgressSink` 同一手法)。
struct ChannelEventSink(Channel<InvokeResponseBody>);

impl AgentEventSink for ChannelEventSink {
    fn emit(&self, event: &AgentEvent) {
        match serde_json::to_string(event) {
            Ok(json) => {
                if let Err(err) = self.0.send(InvokeResponseBody::Json(json)) {
                    tracing::warn!("Agent 事件推送失败: {err}");
                }
            }
            Err(err) => tracing::error!("Agent 事件序列化失败: {err}"),
        }
    }
}

/// Agent 错误 → 稳定 IPC 错误码(前端按 code 精确分支)。
pub(crate) fn to_ipc_error(err: AgentError) -> IpcError {
    let message = err.to_string();
    match err {
        AgentError::NotFound(_) => IpcError::new(IpcErrorCode::NotFound, message),
        // 进入自动模式必须经用户同意:给独立错误码,调用方漏掉风险确认时能被精确识别,
        // 而不是混在「参数不合法」里让人以为是取值写错。
        AgentError::Domain(AgentDomainError::RiskNotAccepted) => {
            IpcError::new(IpcErrorCode::AgentRiskNotAccepted, message)
        }
        AgentError::Invalid(_) | AgentError::Domain(_) | AgentError::Connections(_) => {
            IpcError::new(IpcErrorCode::InvalidArgument, message)
        }
        AgentError::KeyMissing => IpcError::new(IpcErrorCode::AgentKeyMissing, message),
        AgentError::ProtocolUnsupported => {
            IpcError::new(IpcErrorCode::AgentProtocolUnsupported, message)
        }
        AgentError::AlreadyRunning => IpcError::new(IpcErrorCode::AgentBusy, message),
        AgentError::ThreadArchived => IpcError::new(IpcErrorCode::AgentThreadArchived, message),
        AgentError::Secret(store) => {
            IpcError::new(IpcErrorCode::KeyringUnavailable, store.to_string())
        }
        AgentError::Store(fault) => IpcError::with_details(
            IpcErrorCode::Internal,
            message,
            serde_json::json!({ "cause": fault.to_string() }),
        ),
    }
}

/// 结果包装。
pub(crate) fn map_err<T>(result: Result<T, AgentError>) -> IpcResult<T> {
    match result {
        Ok(value) => IpcResult::ok(value),
        Err(err) => IpcResult::err(to_ipc_error(err)),
    }
}

/// 把请求里的「接入点 + 模型」两项收成一组选择:都不传 = `None`(沿用默认/当前模型);
/// 成对传入才换模型,只传其中一个属于入参错误。
fn model_selection(
    profile_id: Option<String>,
    model: Option<String>,
) -> Result<Option<crate::application::agent::types::ModelSelection>, IpcError> {
    match (profile_id, model) {
        (None, None) => Ok(None),
        (Some(profile_id), Some(model)) => {
            Ok(Some(crate::application::agent::types::ModelSelection {
                profile_id,
                model,
            }))
        }
        _ => Err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "接入点与模型必须成对传入(都不传表示不改)",
        )),
    }
}

/// 列出线程。
#[tauri::command]
pub fn list_agent_threads(state: State<AppState>) -> IpcResult<Vec<crate::dto::agent::ThreadDto>> {
    // 不吞存储错误:列表是主导航,故障必须如实报给界面而不是伪装成"全没了"。
    map_err(
        state
            .agent
            .list_threads()
            .map(|items| items.into_iter().map(Into::into).collect()),
    )
}

/// 已归档线程列表(归档弹窗用;按归档时间倒序)。
#[tauri::command]
pub fn list_archived_agent_threads(
    state: State<AppState>,
) -> IpcResult<Vec<crate::dto::agent::ThreadDto>> {
    map_err(
        state
            .agent
            .list_archived_threads()
            .map(|items| items.into_iter().map(Into::into).collect()),
    )
}

/// 归档对话(收起有内容的对话;草稿与进行中的对话会被拒绝)。
#[tauri::command]
pub fn archive_agent_thread(
    state: State<AppState>,
    request: ThreadIdRequestDto,
) -> IpcResult<crate::dto::agent::ThreadDto> {
    map_err(
        state
            .agent
            .archive_thread(&request.thread_id)
            .map(Into::into),
    )
}

/// 恢复归档对话(数据保留,恢复后可继续)。
#[tauri::command]
pub fn restore_agent_thread(
    state: State<AppState>,
    request: ThreadIdRequestDto,
) -> IpcResult<crate::dto::agent::ThreadDto> {
    map_err(
        state
            .agent
            .restore_thread(&request.thread_id)
            .map(Into::into),
    )
}

/// 读取线程快照(消息、运行、待批准、事件序号)。
#[tauri::command]
pub async fn get_agent_thread(
    state: State<'_, AppState>,
    request: ThreadIdRequestDto,
) -> Result<IpcResult<ThreadSnapshotDto>, String> {
    Ok(map_err(
        state
            .agent
            .snapshot(&request.thread_id)
            .await
            .map(ThreadSnapshotDto::from),
    ))
}

/// 新建线程。
#[tauri::command]
pub fn create_agent_thread(
    state: State<AppState>,
    request: CreateThreadRequestDto,
) -> IpcResult<crate::dto::agent::ThreadDto> {
    let settings_default = state.agent.agent_settings().approval_mode;
    // 工作区三态归一:不传 = 后端取最近使用;空串 = 显式不绑定;其余 = 绑定该 ID。
    let workspace = match request.workspace_id {
        None => None,
        Some(value) if value.trim().is_empty() => Some(None),
        Some(value) => Some(Some(value)),
    };
    let selection = match model_selection(request.profile_id, request.model) {
        Ok(selection) => selection,
        Err(err) => return IpcResult::err(err),
    };
    let (approval, accept_risk) = match request.approval_mode {
        Some(approval) => (approval, request.accept_risk),
        // 沿用设置里的默认档:默认档能是「自动」,说明用户已在设置页同意过风险。
        None => (settings_default, true),
    };
    let draft = crate::application::agent::types::NewThread {
        title: request.title,
        selection,
        approval,
        accept_risk,
        bound_session_id: request.bound_session_id,
        workspace_id: workspace,
    };
    map_err(state.agent.create_thread(draft).map(Into::into))
}

/// 修改线程(标题 / 审批档 / 绑定 / 工作区 / 模型 / 置顶)。
#[tauri::command]
pub fn update_agent_thread(
    state: State<AppState>,
    request: UpdateThreadRequestDto,
) -> IpcResult<crate::dto::agent::ThreadDto> {
    let bound = request.bound_session_id.map(|value| {
        if value.trim().is_empty() {
            None
        } else {
            Some(value)
        }
    });
    let workspace = request.workspace_id.map(|value| {
        if value.trim().is_empty() {
            None
        } else {
            Some(value)
        }
    });
    // 换模型必须成对:接入点与模型一起换,避免「换了接入点却留着旧模型名」的半截状态。
    let selection = match model_selection(request.profile_id, request.model) {
        Ok(selection) => selection,
        Err(err) => return IpcResult::err(err),
    };
    map_err(
        state
            .agent
            .update_thread(
                &request.thread_id,
                crate::application::agent::ThreadPatch {
                    title: request.title,
                    approval: request.approval_mode,
                    accept_risk: request.accept_risk,
                    bound_session_id: bound,
                    workspace_id: workspace,
                    selection,
                    pinned: request.pinned,
                },
            )
            .map(Into::into),
    )
}

/// 删除线程(级联删除消息、运行、审计与记忆日志)。
#[tauri::command]
pub fn delete_agent_thread(state: State<AppState>, request: ThreadIdRequestDto) -> IpcResult<()> {
    map_err(state.agent.delete_thread(&request.thread_id))
}

/// 发起一轮:立即返回受理结果,循环在后台任务里跑。
#[tauri::command]
pub async fn send_agent_message(
    state: State<'_, AppState>,
    request: SendMessageRequestDto,
    on_event: Channel<InvokeResponseBody>,
) -> Result<IpcResult<SendAcceptedDto>, String> {
    // 边界校验:线程 ID 非空,输入长度上限由用例判定。
    let Ok(thread_id) = ThreadId::new(request.thread_id.clone()) else {
        return Ok(IpcResult::err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "缺少对话标识",
        )));
    };
    if request.prompt.trim().is_empty() {
        return Ok(IpcResult::err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "请输入内容",
        )));
    }
    let accepted = state
        .agent
        .send_message(crate::application::agent::types::SendRequest {
            thread_id,
            prompt: request.prompt,
            bound_session_id: request.bound_session_id,
        });
    match accepted {
        Ok(accepted) => {
            // 订阅必须先于后续增量,否则首包可能丢;由 service 统一持有 sink。
            // 这条 Channel 就是本轮唯一的 sink,订阅号回给前端用于退订 —— 前端不得再 attach 第二条。
            let subscription_id = state.agent.attach(
                &accepted.thread_id,
                Arc::new(ChannelEventSink(on_event)),
                accepted.started_seq,
            );
            Ok(IpcResult::ok(SendAcceptedDto {
                run_id: accepted.run_id,
                thread_id: accepted.thread_id,
                started_seq: accepted.started_seq,
                subscription_id,
            }))
        }
        Err(err) => Ok(IpcResult::err(to_ipc_error(err))),
    }
}

/// 继续一轮暂停的运行:断点上下文由后端保存,这里只带运行标识;事件照常走 `onEvent`。
#[tauri::command]
pub async fn resume_agent_run(
    state: State<'_, AppState>,
    request: ResumeRunRequestDto,
    on_event: Channel<InvokeResponseBody>,
) -> Result<IpcResult<SendAcceptedDto>, String> {
    let Ok(thread_id) = ThreadId::new(request.thread_id.clone()) else {
        return Ok(IpcResult::err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "缺少对话标识",
        )));
    };
    if request.run_id.trim().is_empty() {
        return Ok(IpcResult::err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "缺少运行标识",
        )));
    }
    match state.agent.resume_run(thread_id.as_str(), &request.run_id) {
        Ok(accepted) => {
            // 与发起一轮同一手法:这条 Channel 是本轮唯一订阅,订阅号回给前端退订。
            let subscription_id = state.agent.attach(
                &accepted.thread_id,
                Arc::new(ChannelEventSink(on_event)),
                accepted.started_seq,
            );
            Ok(IpcResult::ok(SendAcceptedDto {
                run_id: accepted.run_id,
                thread_id: accepted.thread_id,
                started_seq: accepted.started_seq,
                subscription_id,
            }))
        }
        Err(err) => Ok(IpcResult::err(to_ipc_error(err))),
    }
}

/// 订阅线程事件流(重新进入页面时续接)。
#[tauri::command]
pub fn attach_agent_thread(
    state: State<AppState>,
    request: ThreadIdRequestDto,
    since_seq: i64,
    on_event: Channel<InvokeResponseBody>,
) -> IpcResult<String> {
    IpcResult::ok(state.agent.attach(
        &request.thread_id,
        Arc::new(ChannelEventSink(on_event)),
        since_seq,
    ))
}

/// 退订(离开页面时调用;不影响后台运行)。
#[tauri::command]
pub fn detach_agent_thread(state: State<AppState>, request: DetachRequestDto) -> IpcResult<()> {
    state
        .agent
        .detach(&request.thread_id, &request.subscription_id);
    IpcResult::ok(())
}

/// 取消一轮(已发出的远端命令不会自动撤回,界面须如实说明)。
#[tauri::command]
pub async fn cancel_agent_run(
    state: State<'_, AppState>,
    request: CancelRunRequestDto,
) -> Result<IpcResult<bool>, String> {
    Ok(map_err(
        state
            .agent
            .cancel_run(&request.thread_id, &request.run_id)
            .await,
    ))
}

/// 逐台应答批准。未应答的主机由后端按拒绝处理。
#[tauri::command]
pub async fn respond_tool_approval(
    state: State<'_, AppState>,
    request: RespondApprovalRequestDto,
) -> Result<IpcResult<bool>, String> {
    if request.decisions.is_empty() {
        return Ok(IpcResult::err(IpcError::new(
            IpcErrorCode::InvalidArgument,
            "缺少批准结果",
        )));
    }
    let decisions: Vec<(String, ApprovalDecision)> = request
        .decisions
        .into_iter()
        .map(|ApprovalDecisionDto { conn_id, decision }| (conn_id, decision))
        .collect();
    Ok(IpcResult::ok(
        state
            .agent
            .respond_approval(&request.request_id, decisions)
            .await,
    ))
}

/// 当前待批准列表(全局可见,防止"看不见的等待")。
#[tauri::command]
pub async fn list_pending_approvals(
    state: State<'_, AppState>,
) -> Result<IpcResult<Vec<crate::dto::agent::ApprovalDto>>, String> {
    let pending: Vec<PendingApprovalView> = state
        .agent
        .approvals
        .pending()
        .await
        .into_iter()
        .map(|request| PendingApprovalView {
            request_id: request.id,
            thread_id: request.thread_id,
            run_id: request.run_id,
            tool_name: request.tool_name,
            category: request.category,
            args_json: request.args_json,
            reason: request.reason,
            targets: request
                .targets
                .into_iter()
                .map(
                    |(conn_id, conn_name)| crate::application::agent::TargetView {
                        conn_id,
                        conn_name,
                    },
                )
                .collect(),
        })
        .collect();
    Ok(IpcResult::ok(pending.into_iter().map(Into::into).collect()))
}

/// 工具审计列表。
#[tauri::command]
pub fn list_agent_audit(
    state: State<AppState>,
    request: ThreadIdRequestDto,
) -> IpcResult<Vec<crate::dto::agent::AuditDto>> {
    map_err(
        state
            .agent
            .audit(&request.thread_id)
            .map(|items| items.into_iter().map(Into::into).collect()),
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// 未同意风险 → 独立错误码:调用方漏掉风险确认时能被精确识别,不混进「参数不合法」。
    #[test]
    fn missing_risk_consent_maps_to_its_own_ipc_code() {
        let err = to_ipc_error(AgentError::Domain(AgentDomainError::RiskNotAccepted));
        assert_eq!(err.code, IpcErrorCode::AgentRiskNotAccepted);
        assert!(err.message.contains("开启自动模式前"), "{}", err.message);
    }

    /// 接口层如实接收风险同意标记:不传就是没同意,传 true 才算同意。
    #[test]
    fn request_dtos_carry_risk_consent() {
        let update: UpdateThreadRequestDto = serde_json::from_value(json!({
            "threadId": "t1",
            "approvalMode": "auto",
            "acceptRisk": true,
        }))
        .expect("解析修改请求");
        assert!(update.accept_risk);
        assert_eq!(
            update.approval_mode,
            Some(crate::domain::agent::ApprovalMode::Auto)
        );

        let create: CreateThreadRequestDto =
            serde_json::from_value(json!({ "approvalMode": "auto" })).expect("解析新建请求");
        assert!(!create.accept_risk, "不传同意标记就是没同意");
    }
}
