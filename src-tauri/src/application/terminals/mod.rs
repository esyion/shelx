//! 终端通道用例:同一 SSH 会话上的多 pty 注册、路由与生命周期收口
//! (PRD §6.3、设计文档 §7.3)。
//!
//! 数据面约定:输入/输出均为原始字节,后端不解析不转码
//! (PRD §7.7-1);输出批量由传输层输出泵经 [`TerminalDataSink`] 推送。
//! 远端 PTY 关闭时由输出泵回调 `on_closed`,自动摘除注册表并通过
//! [`TerminalEventSink`] 通知前端,避免“僵尸终端”和死句柄残留。

use std::collections::HashMap;
use std::sync::{Arc, RwLock, Weak};

use crate::application::ports::{
    PtyChannel, TerminalClosedEvent, TerminalClosedReason, TerminalDataSink, TerminalEventSink,
    TransportError,
};
use crate::application::sessions::{SessionError, SessionService};

/// 终端行列数的合理上限(防异常参数撑爆远端 pty)。
const MAX_DIMENSION: u32 = 1000;

/// 终端管理应用错误。
#[derive(Debug, thiserror::Error)]
pub enum TerminalError {
    /// 终端不存在(可能已关闭)。
    #[error("终端不存在或已关闭")]
    NotFound,
    /// 会话层错误(不存在/已断开)。
    #[error("{0}")]
    Session(#[from] SessionError),
    /// 传输层错误。
    #[error("{0}")]
    Transport(#[from] TransportError),
    /// 参数非法(行列越界等)。
    #[error("{0}")]
    InvalidArgument(String),
}

/// 注册表条目:绑定所属会话与最近一次已确认的终端尺寸。
struct TerminalEntry {
    session_id: String,
    channel: Arc<dyn PtyChannel>,
    last_size: (u32, u32),
}

/// 包装外部 sink:输出泵结束时自动摘除注册表并发出 `terminal-closed` 事件。
///
/// 使用 `Weak` 持有注册表,避免与 [`TerminalService`] 形成循环引用。
struct TrackedTerminalSink {
    session_id: String,
    inner: Arc<dyn TerminalDataSink>,
    registry: Weak<RwLock<HashMap<String, TerminalEntry>>>,
    events: Arc<dyn TerminalEventSink>,
}

impl TerminalDataSink for TrackedTerminalSink {
    fn on_data(&self, terminal_id: &str, bytes: Vec<u8>) {
        self.inner.on_data(terminal_id, bytes);
    }

    fn on_closed(&self, terminal_id: &str) {
        self.inner.on_closed(terminal_id);
        let removed = self
            .registry
            .upgrade()
            .and_then(|reg| reg.write().expect("终端注册表锁").remove(terminal_id));
        // 若条目已被 close / close_by_session 主动移除,不再重复上报远端退出。
        if removed.is_some() {
            tracing::info!(
                session_id = %self.session_id,
                %terminal_id,
                "终端 PTY 已由远端关闭"
            );
            self.events.closed(&TerminalClosedEvent {
                terminal_id: terminal_id.to_owned(),
                session_id: self.session_id.clone(),
                reason: TerminalClosedReason::RemoteClosed,
            });
        }
    }
}

/// 终端管理应用服务。
pub struct TerminalService {
    sessions: Arc<SessionService>,
    events: Arc<dyn TerminalEventSink>,
    registry: Arc<RwLock<HashMap<String, TerminalEntry>>>,
}

impl TerminalService {
    /// 构建终端服务(依赖会话服务取在线连接与生命周期事件出口)。
    pub fn new(sessions: Arc<SessionService>, events: Arc<dyn TerminalEventSink>) -> Self {
        Self {
            sessions,
            events,
            registry: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// 校验行列数。
    fn ensure_dimension(cols: u32, rows: u32) -> Result<(), TerminalError> {
        if cols == 0 || rows == 0 || cols > MAX_DIMENSION || rows > MAX_DIMENSION {
            return Err(TerminalError::InvalidArgument(format!(
                "终端尺寸非法: {cols}x{rows}"
            )));
        }
        Ok(())
    }

    /// 在会话上开辟 pty 通道并注册;输出批量经 sink 推送。
    pub async fn open(
        &self,
        session_id: &str,
        cols: u32,
        rows: u32,
        sink: Arc<dyn TerminalDataSink>,
    ) -> Result<String, TerminalError> {
        Self::ensure_dimension(cols, rows)?;
        let terminal_id = uuid::Uuid::new_v4().to_string();
        tracing::info!(%session_id, %terminal_id, cols, rows, "请求打开终端 PTY");
        let tracked = Arc::new(TrackedTerminalSink {
            session_id: session_id.to_owned(),
            inner: sink,
            registry: Arc::downgrade(&self.registry),
            events: Arc::clone(&self.events),
        });
        let channel = self
            .sessions
            .connection_of(session_id)?
            .open_pty(cols, rows, &terminal_id, tracked)
            .await?;
        self.registry.write().expect("终端注册表锁").insert(
            terminal_id.clone(),
            TerminalEntry {
                session_id: session_id.to_owned(),
                channel: Arc::from(channel),
                last_size: (cols, rows),
            },
        );
        Ok(terminal_id)
    }

    /// 写入用户输入字节(空数据为空操作)。
    pub async fn write(&self, terminal_id: &str, data: Vec<u8>) -> Result<(), TerminalError> {
        if data.is_empty() {
            return Ok(());
        }
        self.channel(terminal_id)?.write(data).await?;
        Ok(())
    }

    /// 通知远端窗口尺寸变化(相同尺寸自动去重,减少无意义 SIGWINCH)。
    pub async fn resize(
        &self,
        terminal_id: &str,
        cols: u32,
        rows: u32,
    ) -> Result<(), TerminalError> {
        Self::ensure_dimension(cols, rows)?;
        let channel = {
            let registry = self.registry.read().expect("终端注册表锁");
            let entry = registry.get(terminal_id).ok_or(TerminalError::NotFound)?;
            if entry.last_size == (cols, rows) {
                return Ok(());
            }
            Arc::clone(&entry.channel)
        };
        tracing::debug!(%terminal_id, cols, rows, "调整终端 PTY 尺寸");
        channel.resize(cols, rows).await?;
        if let Some(entry) = self
            .registry
            .write()
            .expect("终端注册表锁")
            .get_mut(terminal_id)
        {
            entry.last_size = (cols, rows);
        }
        Ok(())
    }

    /// 关闭终端通道并移出注册表(幂等)。
    pub async fn close(&self, terminal_id: &str) -> Result<(), TerminalError> {
        let entry = self
            .registry
            .write()
            .expect("终端注册表锁")
            .remove(terminal_id);
        match entry {
            Some(entry) => {
                tracing::debug!(
                    session_id = %entry.session_id,
                    %terminal_id,
                    "主动关闭终端 PTY"
                );
                entry.channel.close().await?;
                Ok(())
            }
            None => Ok(()),
        }
    }

    /// 关闭并清理指定会话下的全部终端通道(会话关闭/断开收尾时调用)。
    pub async fn close_by_session(&self, session_id: &str) {
        let drained: Vec<(String, Arc<dyn PtyChannel>)> = {
            let mut registry = self.registry.write().expect("终端注册表锁");
            let ids: Vec<String> = registry
                .iter()
                .filter(|(_, entry)| entry.session_id == session_id)
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter()
                .filter_map(|id| registry.remove(&id).map(|entry| (id, entry.channel)))
                .collect()
        };
        if drained.is_empty() {
            return;
        }
        tracing::info!(
            %session_id,
            count = drained.len(),
            "随会话关闭清理终端 PTY 通道"
        );
        for (terminal_id, channel) in drained {
            if let Err(err) = channel.close().await {
                tracing::warn!(%session_id, %terminal_id, "关闭会话关联终端失败: {err}");
            }
            self.events.closed(&TerminalClosedEvent {
                terminal_id,
                session_id: session_id.to_owned(),
                reason: TerminalClosedReason::SessionClosed,
            });
        }
    }

    /// 取已注册通道。
    fn channel(&self, terminal_id: &str) -> Result<Arc<dyn PtyChannel>, TerminalError> {
        self.registry
            .read()
            .expect("终端注册表锁")
            .get(terminal_id)
            .map(|entry| Arc::clone(&entry.channel))
            .ok_or(TerminalError::NotFound)
    }

    /// 测试辅助:返回当前注册表中的活跃终端数量。
    #[cfg(test)]
    pub fn active_count(&self) -> usize {
        self.registry.read().expect("终端注册表锁").len()
    }
}

#[cfg(test)]
mod tests;
