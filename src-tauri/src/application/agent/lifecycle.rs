//! 线程生命周期用例:取或建唯一草稿、归档与恢复(docs/AGENT_DESIGN.md §10)。
//!
//! 状态机 `draft → active → archived`(archived 可回 active):
//! - 草稿全库至多一个 —— 存储层部分唯一索引兜底,这里的 `create_thread` 取或建;
//! - 升级(active)只发生在首条消息落库成功之后(run.rs),失败方向都能自愈;
//! - 运行态(进行中/等你批准)不落盘,由快照派生,本模块不碰。
//!
//! 从 `mod.rs` 拆出以守单文件行数约束(AGENTS.md §2)。

use super::types::{ModelSelection, NewThread, ThreadRecord};
use super::{now_millis, AgentError, AgentService, DEFAULT_THREAD_TITLE};
use crate::domain::agent::{ApprovalMode, ThreadLifecycle};

/// 修改线程的补丁:每一项 `None` 表示不改。
#[derive(Debug, Clone, Default)]
pub struct ThreadPatch {
    /// 新标题。
    pub title: Option<String>,
    /// 审批档位。
    pub approval: Option<ApprovalMode>,
    /// 用户是否已在界面上确认过自动模式的风险;把档位切到「自动」时必须为 true,
    /// 否则领域层拒绝这次切换(进入自动是放权,不能只靠界面弹窗把关)。
    pub accept_risk: bool,
    /// 绑定会话(外层 `Some` 表示要改;内层 `None` 表示解绑)。
    pub bound_session_id: Option<Option<String>>,
    /// 绑定工作区(外层 `Some` 表示要改;内层 `None` 表示解绑)。
    pub workspace_id: Option<Option<String>>,
    /// 换模型(接入点 + 模型成对给)。
    pub selection: Option<ModelSelection>,
    /// 置顶 / 取消置顶。
    pub pinned: Option<bool>,
}

impl AgentService {
    /// 已归档线程列表(按归档时间倒序)。
    ///
    /// # Errors
    /// 存储失败时返回 [`AgentError::Store`]。
    pub fn list_archived_threads(&self) -> Result<Vec<ThreadRecord>, AgentError> {
        Ok(self.store.archived_threads()?)
    }

    /// 取或建唯一草稿:「新对话」的唯一入口。
    ///
    /// 已有草稿(全库至多一个,部分唯一索引兜底)时原样返回,不覆盖用户在草稿里
    /// 选好的模型/审批档/绑定会话;唯一例外是模型自愈 —— 草稿选的那组(接入点, 模型)
    /// 已不可用时换成这次请求里的那一组,避免用户面对"模型不存在"的死错。
    ///
    /// # Errors
    /// 入参的模型不可用、没有任何可用模型、未同意风险却要求自动档或存储失败。
    pub fn create_thread(&self, draft: NewThread) -> Result<ThreadRecord, AgentError> {
        // 新对话从「手动」出发:指定「自动」必须带用户的明确同意(沿用设置里的默认档时,
        // 接口层已把用户在设置页给过的那份同意带过来)。
        ApprovalMode::Manual.switched(draft.approval, draft.accept_risk)?;
        let selection = match draft.selection {
            Some(selection) => {
                self.require_selection(&selection)?;
                selection
            }
            None => self.default_model()?.ok_or_else(|| {
                AgentError::Invalid(
                    "还没有可用的模型,请先在「设置 → AI 助手」里添加接入点并选择模型".into(),
                )
            })?,
        };
        // 工作区三态:显式绑定(校验存在) / 显式不绑定 / 未指定 → 回落最近使用。
        let workspace_id = match draft.workspace_id {
            Some(Some(id)) => {
                if self.workspaces.get(&id)?.is_none() {
                    return Err(AgentError::NotFound("工作区"));
                }
                Some(id)
            }
            Some(None) => None,
            None => self.workspaces.most_recent().map(|ws| ws.id),
        };
        let now = now_millis();
        let thread = self.store.find_or_create_draft(&ThreadRecord {
            id: uuid::Uuid::new_v4().to_string(),
            title: if draft.title.trim().is_empty() {
                DEFAULT_THREAD_TITLE.to_owned()
            } else {
                draft.title.trim().chars().take(80).collect()
            },
            profile_id: selection.profile_id.clone(),
            model: selection.model.clone(),
            approval: draft.approval,
            bound_session_id: draft.bound_session_id,
            workspace_id,
            created_at: now,
            updated_at: now,
            archived_at: None,
            pinned_at: None,
            lifecycle: ThreadLifecycle::Draft,
        })?;
        Ok(self.heal_draft_model(thread, &selection))
    }

    /// 这组(接入点, 模型)是否可用:接入点存在且启用,模型在它的启用列表里。
    fn require_selection(&self, selection: &ModelSelection) -> Result<(), AgentError> {
        let record = self
            .profile(&selection.profile_id)
            .ok_or(AgentError::NotFound("模型接入点"))?;
        if !record.enabled {
            return Err(AgentError::Invalid("该模型接入点已停用".into()));
        }
        if !record.offers(&selection.model) {
            return Err(AgentError::Invalid(
                "这个模型不在该接入点的启用列表里,请重新选择".into(),
            ));
        }
        Ok(())
    }

    /// 草稿选的模型不可用时换成 `fallback`(调用方已校验可用);其余草稿内容一律不动。
    fn heal_draft_model(
        &self,
        mut thread: ThreadRecord,
        fallback: &ModelSelection,
    ) -> ThreadRecord {
        let current = ModelSelection {
            profile_id: thread.profile_id.clone(),
            model: thread.model.clone(),
        };
        if self.require_selection(&current).is_ok() {
            return thread;
        }
        tracing::info!(
            thread_id = %thread.id,
            stale_profile = %thread.profile_id,
            stale_model = %thread.model,
            healed_profile = %fallback.profile_id,
            healed_model = %fallback.model,
            "草稿选的模型已不可用,已切换为这次请求的模型"
        );
        thread.profile_id = fallback.profile_id.clone();
        thread.model = fallback.model.clone();
        thread.updated_at = now_millis();
        if let Err(err) = self.store.upsert_thread(&thread) {
            tracing::warn!("草稿模型自愈落库失败,保留内存态: {err}");
        }
        thread
    }

    /// 按补丁修改线程:标题、审批模式、绑定会话、工作区、模型、置顶。
    ///
    /// 置顶只改 `pinned_at`,不动 `updated_at`:取消置顶后线程按原更新时间
    /// 回到"最近"组,不会因为置过一次顶就窜到列表最前。
    ///
    /// # Errors
    /// 线程不存在、工作区/模型接入点不存在、入参非法、未同意风险却切到自动档或存储失败。
    pub fn update_thread(
        &self,
        thread_id: &str,
        patch: ThreadPatch,
    ) -> Result<ThreadRecord, AgentError> {
        let mut thread = self
            .store
            .thread(thread_id)?
            .ok_or(AgentError::NotFound("对话线程"))?;
        let touched = patch.title.is_some()
            || patch.approval.is_some()
            || patch.bound_session_id.is_some()
            || patch.workspace_id.is_some()
            || patch.selection.is_some();
        if let Some(title) = patch.title {
            if title.trim().is_empty() {
                return Err(AgentError::Invalid("标题不能为空".into()));
            }
            thread.title = title.trim().chars().take(80).collect();
        }
        if let Some(mode) = patch.approval {
            // 进入「自动」是放权:没有用户的明确同意,领域层直接拒绝(AGENTS.md §7)。
            thread.approval = thread.approval.switched(mode, patch.accept_risk)?;
            if mode == ApprovalMode::Auto {
                tracing::info!(thread_id = %thread.id, "用户已确认风险,对话切换到自动模式");
            }
        }
        if let Some(bound) = patch.bound_session_id {
            thread.bound_session_id = bound;
        }
        if let Some(workspace) = patch.workspace_id {
            if let Some(id) = workspace.as_deref() {
                if self.workspaces.get(id)?.is_none() {
                    return Err(AgentError::NotFound("工作区"));
                }
            }
            thread.workspace_id = workspace;
        }
        if let Some(selection) = patch.selection {
            self.require_selection(&selection)?;
            thread.profile_id = selection.profile_id;
            thread.model = selection.model;
        }
        if let Some(pinned) = patch.pinned {
            thread.pinned_at = pinned.then(now_millis);
        }
        if touched {
            thread.updated_at = now_millis();
        }
        self.store.upsert_thread(&thread)?;
        Ok(thread)
    }

    /// 归档对话(收起有内容的对话,数据全保留)。
    ///
    /// 草稿拒绝归档(空对话的出口是删除或用掉);这一轮还在进行时拒绝,
    /// 否则会把"等你批准"的对话藏进归档列表,制造死状态。
    ///
    /// # Errors
    /// 线程不存在、是草稿、有进行中运行或存储失败。
    pub fn archive_thread(&self, thread_id: &str) -> Result<ThreadRecord, AgentError> {
        let thread = self
            .store
            .thread(thread_id)?
            .ok_or(AgentError::NotFound("对话线程"))?;
        match thread.lifecycle {
            ThreadLifecycle::Draft => Err(AgentError::Invalid(
                "空对话没有内容可归档,可直接删除".into(),
            )),
            ThreadLifecycle::Archived => Ok(thread),
            ThreadLifecycle::Active => {
                if !self.runs.running_of_thread(thread_id).is_empty() {
                    return Err(AgentError::AlreadyRunning);
                }
                self.store
                    .transition_thread_lifecycle(
                        thread_id,
                        ThreadLifecycle::Active,
                        ThreadLifecycle::Archived,
                        Some(now_millis()),
                    )?
                    .ok_or(AgentError::NotFound("对话线程"))
            }
        }
    }

    /// 恢复归档对话(数据一直在,恢复即可继续)。
    ///
    /// # Errors
    /// 线程不在归档里或存储失败。
    pub fn restore_thread(&self, thread_id: &str) -> Result<ThreadRecord, AgentError> {
        self.store
            .transition_thread_lifecycle(
                thread_id,
                ThreadLifecycle::Archived,
                ThreadLifecycle::Active,
                None,
            )?
            .ok_or_else(|| AgentError::Invalid("这个对话不在归档里".into()))
    }
}
