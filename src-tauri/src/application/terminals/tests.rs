//! 后端 TerminalService 单元测试:尺寸校验、缩放去重、按会话清理与远端关闭事件。
use std::sync::{Arc, Mutex};

use crate::application::connections::ConnectionService;
use crate::application::ports::{
    PtyChannel, SessionEventSink, SftpChannel, SshConnectParams, SshConnection, SshTransport,
    TerminalClosedEvent, TerminalClosedReason, TerminalDataSink, TerminalEventSink, TransportError,
};
use crate::application::sessions::SessionService;
use crate::application::terminals::{TerminalError, TerminalService};
use crate::application::test_support::{draft, FakeSecretStore, FakeStore};

#[derive(Default)]
struct NoopSessionEvents;
impl SessionEventSink for NoopSessionEvents {
    fn auth_prompt(&self, _: &crate::application::ports::AuthPromptRequest) {}
    fn hostkey_confirm(&self, _: &crate::application::ports::HostKeyConfirmRequest) {}
    fn status_changed(&self, _: &crate::application::ports::SessionStatusEvent) {}
}

#[derive(Default)]
struct RecordingTerminalEvents {
    closed: Mutex<Vec<TerminalClosedEvent>>,
}
impl TerminalEventSink for RecordingTerminalEvents {
    fn closed(&self, event: &TerminalClosedEvent) {
        self.closed.lock().expect("closed 锁").push(event.clone());
    }
}

#[derive(Default)]
struct NoopSink;
impl TerminalDataSink for NoopSink {
    fn on_data(&self, _: &str, _: Vec<u8>) {}
}

#[derive(Default)]
struct FakePtyState {
    resizes: Mutex<Vec<(u32, u32)>>,
    closed_count: Mutex<usize>,
}

struct FakePty {
    state: Arc<FakePtyState>,
}

#[async_trait::async_trait]
impl PtyChannel for FakePty {
    async fn write(&self, _: Vec<u8>) -> Result<(), TransportError> {
        Ok(())
    }
    async fn resize(&self, cols: u32, rows: u32) -> Result<(), TransportError> {
        self.state
            .resizes
            .lock()
            .expect("resizes 锁")
            .push((cols, rows));
        Ok(())
    }
    async fn close(&self) -> Result<(), TransportError> {
        *self.state.closed_count.lock().expect("closed 锁") += 1;
        Ok(())
    }
}

#[derive(Default)]
struct FakeConnState {
    sinks: Mutex<Vec<(String, Arc<dyn TerminalDataSink>)>>,
    ptys: Mutex<Vec<Arc<FakePtyState>>>,
}

struct FakeConn {
    state: Arc<FakeConnState>,
}

#[async_trait::async_trait]
impl SshConnection for FakeConn {
    async fn disconnect(&self) -> Result<(), TransportError> {
        Ok(())
    }
    fn is_closed(&self) -> bool {
        false
    }
    async fn exec_once(&self, _: &str, _: std::time::Duration) -> Result<String, TransportError> {
        Ok(String::new())
    }
    async fn open_pty(
        &self,
        _cols: u32,
        _rows: u32,
        terminal_id: &str,
        sink: Arc<dyn TerminalDataSink>,
    ) -> Result<Box<dyn PtyChannel>, TransportError> {
        self.state
            .sinks
            .lock()
            .expect("sinks 锁")
            .push((terminal_id.to_owned(), sink));
        let pty = Arc::new(FakePtyState::default());
        self.state
            .ptys
            .lock()
            .expect("ptys 锁")
            .push(Arc::clone(&pty));
        Ok(Box::new(FakePty { state: pty }))
    }
    async fn open_sftp(&self) -> Result<Box<dyn SftpChannel>, TransportError> {
        Err(TransportError::RemoteFs("unused".into()))
    }
}

struct FakeTransport {
    conns: Mutex<Vec<Arc<FakeConnState>>>,
}

#[async_trait::async_trait]
impl SshTransport for FakeTransport {
    async fn connect(
        &self,
        _: &SshConnectParams,
    ) -> Result<Box<dyn SshConnection>, TransportError> {
        let state = Arc::new(FakeConnState::default());
        self.conns
            .lock()
            .expect("conns 锁")
            .push(Arc::clone(&state));
        Ok(Box::new(FakeConn { state }))
    }
}

async fn setup() -> (
    Arc<TerminalService>,
    Arc<RecordingTerminalEvents>,
    Arc<FakeTransport>,
    String,
    String,
) {
    let store = Box::new(FakeStore::default());
    let secrets = Arc::new(FakeSecretStore::default());
    let connections = Arc::new(ConnectionService::new(store, secrets));
    let mut d1 = draft("s1");
    d1.password = Some(crate::application::connections::CredentialInput {
        value: "pw".into(),
        save: crate::application::ports::SecretSaveMode::Session,
    });
    let mut d2 = draft("s2");
    d2.host = "10.0.0.2".into();
    d2.password = Some(crate::application::connections::CredentialInput {
        value: "pw".into(),
        save: crate::application::ports::SecretSaveMode::Session,
    });
    let c1 = connections.create_connection(d1).unwrap();
    let c2 = connections.create_connection(d2).unwrap();

    let transport = Arc::new(FakeTransport {
        conns: Mutex::new(Vec::new()),
    });
    let sessions = Arc::new(SessionService::new(
        transport.clone(),
        connections,
        Arc::new(NoopSessionEvents),
    ));
    let s1 = sessions.connect_by_conn(&c1.id).await.unwrap().session_id;
    let s2 = sessions.connect_by_conn(&c2.id).await.unwrap().session_id;
    let events = Arc::new(RecordingTerminalEvents::default());
    let terminals = Arc::new(TerminalService::new(sessions, events.clone()));
    (terminals, events, transport, s1, s2)
}

#[tokio::test]
async fn rejects_invalid_dimensions() {
    let (terminals, _, _, s1, _) = setup().await;
    for (cols, rows) in [(0, 24), (80, 0), (1001, 24), (80, 1001)] {
        let err = terminals
            .open(&s1, cols, rows, Arc::new(NoopSink))
            .await
            .unwrap_err();
        assert!(matches!(err, TerminalError::InvalidArgument(_)));
    }
}

#[tokio::test]
async fn resize_deduplicates_identical_dimensions() {
    let (terminals, _, transport, s1, _) = setup().await;
    let id = terminals
        .open(&s1, 80, 24, Arc::new(NoopSink))
        .await
        .unwrap();

    terminals.resize(&id, 80, 24).await.unwrap();
    terminals.resize(&id, 120, 40).await.unwrap();
    terminals.resize(&id, 120, 40).await.unwrap();

    let pty = transport.conns.lock().unwrap()[0].ptys.lock().unwrap()[0].clone();
    assert_eq!(*pty.resizes.lock().unwrap(), vec![(120, 40)]);
}

#[tokio::test]
async fn close_by_session_cleans_only_target_session() {
    let (terminals, events, _, s1, s2) = setup().await;
    let _t1 = terminals
        .open(&s1, 80, 24, Arc::new(NoopSink))
        .await
        .unwrap();
    let _t2 = terminals
        .open(&s1, 80, 24, Arc::new(NoopSink))
        .await
        .unwrap();
    let t3 = terminals
        .open(&s2, 80, 24, Arc::new(NoopSink))
        .await
        .unwrap();

    assert_eq!(terminals.active_count(), 3);
    terminals.close_by_session(&s1).await;
    assert_eq!(terminals.active_count(), 1);
    terminals.resize(&t3, 100, 30).await.unwrap();

    let closed = events.closed.lock().unwrap();
    assert_eq!(closed.len(), 2);
    assert!(closed
        .iter()
        .all(|e| e.session_id == s1 && e.reason == TerminalClosedReason::SessionClosed));
}

#[tokio::test]
async fn remote_closed_removes_entry_and_explicit_close_does_not_emit_remote_closed() {
    let (terminals, events, transport, s1, _) = setup().await;
    let t_remote = terminals
        .open(&s1, 80, 24, Arc::new(NoopSink))
        .await
        .unwrap();
    let t_local = terminals
        .open(&s1, 80, 24, Arc::new(NoopSink))
        .await
        .unwrap();

    let sinks = transport.conns.lock().unwrap()[0]
        .sinks
        .lock()
        .unwrap()
        .clone();
    let (_, remote_sink) = sinks.iter().find(|(id, _)| id == &t_remote).unwrap();
    let (_, local_sink) = sinks.iter().find(|(id, _)| id == &t_local).unwrap();

    // 远端关闭:自动清理注册表并发出 RemoteClosed。
    remote_sink.on_closed(&t_remote);
    assert_eq!(terminals.active_count(), 1);

    // 主动关闭:再收到输出泵收尾回调也不重复上报 RemoteClosed。
    terminals.close(&t_local).await.unwrap();
    local_sink.on_closed(&t_local);
    assert_eq!(terminals.active_count(), 0);

    let closed = events.closed.lock().unwrap();
    assert_eq!(closed.len(), 1);
    assert_eq!(closed[0].terminal_id, t_remote);
    assert_eq!(closed[0].reason, TerminalClosedReason::RemoteClosed);
}
