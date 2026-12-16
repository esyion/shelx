//! 接入点 / 默认模型 / 对话选模的用例测试(内存库 + 端口 fake,不碰网络与真实文件)。

use std::sync::Arc;

use super::semantic::{SemanticError, SemanticHit, SemanticIndex, SemanticRecord, SemanticStatus};
use super::tool_host_tests::{FixedSearch, MemorySecrets, NoopSink};
use super::types::{
    AgentStore, LlmGateway, ModelSelection, NewThread, ProfileDraft, RunContext, RunOutcome,
    RunRecord,
};
use super::{AgentError, AgentService, ThreadPatch};
use crate::application::agent::hub::{ApprovalCenter, ThreadEventHub};
use crate::application::agent::tools::ToolHost;
use crate::application::local_ports::{
    LocalExec, LocalExecFault, LocalExecOutcome, WorkspaceFs, WorkspaceListing,
};
use crate::application::ports::{SettingsStore, SshTransport, StoreError};
use crate::application::sessions::SessionService;
use crate::application::settings::SettingsService;
use crate::application::sftp::SftpService;
use crate::application::test_support::{connection_service, FakeTransport};
use crate::application::workspaces::{WorkspaceRecord, WorkspaceService, WorkspaceStore};
use crate::domain::agent::{ApprovalMode, ProtocolKind, RunState};

struct NoopExec;

#[async_trait::async_trait]
impl LocalExec for NoopExec {
    async fn run(
        &self,
        _command: &str,
        _cwd: &std::path::Path,
        _timeout: std::time::Duration,
        _max_output_bytes: usize,
    ) -> Result<LocalExecOutcome, LocalExecFault> {
        Ok(LocalExecOutcome {
            exit_code: Some(0),
            stdout: String::new(),
            stderr: String::new(),
            truncated: false,
            timed_out: false,
        })
    }
}

struct NoopFs;

impl WorkspaceFs for NoopFs {
    fn resolve_root(&self, raw: &str) -> Result<String, String> {
        Ok(raw.to_owned())
    }
    fn read_text(&self, _root: &str, _path: &str, _max: u64) -> Result<(String, bool), String> {
        Ok((String::new(), false))
    }
    fn list(&self, _root: &str, _path: &str) -> Result<Vec<WorkspaceListing>, String> {
        Ok(Vec::new())
    }
    fn write(
        &self,
        _root: &str,
        _path: &str,
        _content: &str,
        _append: bool,
    ) -> Result<u64, String> {
        Ok(0)
    }
    fn remove(&self, _root: &str, _path: &str) -> Result<(), String> {
        Ok(())
    }
    fn rename(&self, _root: &str, _old: &str, _new: &str) -> Result<(), String> {
        Ok(())
    }
}

struct MemSettings;

impl SettingsStore for MemSettings {
    fn load_settings(&self) -> Result<Option<String>, StoreError> {
        Ok(None)
    }
    fn save_settings(&self, _raw: &str) -> Result<(), StoreError> {
        Ok(())
    }
    fn load_layout(&self) -> Result<Option<String>, StoreError> {
        Ok(None)
    }
    fn save_layout(&self, _raw: &str) -> Result<(), StoreError> {
        Ok(())
    }
}

struct NoopWorkspaceStore;

impl WorkspaceStore for NoopWorkspaceStore {
    fn list(&self) -> Result<Vec<WorkspaceRecord>, super::types::StoreFault> {
        Ok(Vec::new())
    }
    fn get(&self, _id: &str) -> Result<Option<WorkspaceRecord>, super::types::StoreFault> {
        Ok(None)
    }
    fn insert(&self, _workspace: &WorkspaceRecord) -> Result<(), super::types::StoreFault> {
        Ok(())
    }
    fn delete(&self, _id: &str) -> Result<(), super::types::StoreFault> {
        Ok(())
    }
    fn touch_last_used(&self, _id: &str, _at: i64) -> Result<(), super::types::StoreFault> {
        Ok(())
    }
}

struct NoopSemantic;

impl SemanticIndex for NoopSemantic {
    fn status(&self) -> SemanticStatus {
        SemanticStatus::NotReady
    }
    fn prepare(&self) {}
    fn upsert(&self, _record: SemanticRecord) -> Result<(), SemanticError> {
        Ok(())
    }
    fn delete(&self, _id: &str) -> Result<(), SemanticError> {
        Ok(())
    }
    fn search(
        &self,
        _query: &str,
        _kind: &str,
        _top_k: usize,
    ) -> Result<Vec<SemanticHit>, SemanticError> {
        Err(SemanticError::NotReady)
    }
}

struct NoopGateway;

#[async_trait::async_trait]
impl LlmGateway for NoopGateway {
    async fn execute(
        &self,
        _plan: Arc<super::types::RunPlan>,
        _context: Arc<RunContext>,
        _host: Arc<dyn ToolHost>,
        _hub: Arc<ThreadEventHub>,
        _approvals: Arc<ApprovalCenter>,
    ) -> RunOutcome {
        RunOutcome {
            state: RunState::Completed,
            final_text: String::new(),
            usage: Default::default(),
            turns: 0,
            error: None,
            title: None,
            resume_history: None,
        }
    }
}

/// 组装被测件:真实用例 + 内存库,外部依赖全部是 fake。
pub(super) fn service() -> AgentService {
    service_with(Arc::new(
        crate::infrastructure::sqlite::agent_repo::SqliteAgentStore::open_in_memory()
            .expect("内存库"),
    ))
}

/// 同 [`service`],库由调用方给出(要先摆好数据再用)。
fn service_with(store: Arc<dyn super::types::AgentStore>) -> AgentService {
    let connections = Arc::new(connection_service());
    let transport = Arc::new(FakeTransport::always_ok());
    let sessions = Arc::new(SessionService::new(
        Arc::clone(&transport) as Arc<dyn SshTransport>,
        Arc::clone(&connections),
        Arc::new(NoopSink),
    ));
    let sftp = Arc::new(SftpService::new(Arc::clone(&sessions)));
    AgentService::new(
        store,
        Arc::new(NoopGateway),
        connections,
        sessions,
        sftp,
        Arc::new(SettingsService::new(Box::new(MemSettings))),
        Arc::new(MemorySecrets::default()),
        Arc::new(FixedSearch),
        Arc::new(crate::infrastructure::agent::BuiltinPresetCatalog),
        Arc::new(WorkspaceService::new(
            Arc::new(NoopWorkspaceStore),
            Arc::new(NoopFs),
        )),
        Arc::new(NoopExec),
        Arc::new(NoopFs),
        Arc::new(NoopSemantic),
    )
}

/// 一个带密钥、带两个模型的 Anthropic 接入点(走智谱预设端点)。
pub(super) fn draft(id: &str, label: &str, key: Option<&str>) -> ProfileDraft {
    ProfileDraft {
        id: Some(id.to_owned()),
        label: label.to_owned(),
        protocol: ProtocolKind::AnthropicMessages,
        base_url: Some("https://open.bigmodel.cn/api/anthropic".to_owned()),
        responses_verified: false,
        api_key: key.map(str::to_owned),
        enabled: true,
        models: vec!["glm-5.4".to_owned(), "glm-5.3".to_owned()],
    }
}

/// 「接入点 + 模型」二元组。
pub(super) fn selection(profile_id: &str, model: &str) -> ModelSelection {
    ModelSelection {
        profile_id: profile_id.to_owned(),
        model: model.to_owned(),
    }
}

/// 新建线程的入参:手动档、显式不绑定工作区。
pub(super) fn new_thread(selection: Option<ModelSelection>) -> NewThread {
    NewThread {
        title: String::new(),
        selection,
        approval: ApprovalMode::Manual,
        accept_risk: false,
        bound_session_id: None,
        workspace_id: Some(None),
    }
}

#[test]
fn saving_dedupes_models_and_trusts_preset_endpoints() {
    let service = service();
    let mut input = draft("p-dup", "智谱", Some("secret-a"));
    input.models = vec![
        " glm-5.4 ".into(),
        "glm-5.3".into(),
        "glm-5.4".into(),
        "  ".into(),
    ];
    let saved = service.save_profile(input).expect("保存成功");
    assert_eq!(saved.models, vec!["glm-5.4", "glm-5.3"], "去空白、保序去重");
    assert!(saved.responses_verified, "命中预设端点 = 协议已确认");

    // 没有任何模型 → 拒绝(对话无模型可选)。
    let mut empty = draft("p-empty", "空", Some("secret-a"));
    empty.models = Vec::new();
    assert!(matches!(
        service.save_profile(empty),
        Err(AgentError::Invalid(message)) if message.contains("至少选择一个模型")
    ));
}

#[test]
fn custom_responses_endpoint_still_needs_verification() {
    let service = service();
    let unverified = ProfileDraft {
        id: None,
        label: "自建网关".to_owned(),
        protocol: ProtocolKind::OpenAiResponses,
        base_url: Some("https://gateway.example.test/v1".to_owned()),
        responses_verified: false,
        api_key: Some("secret-a".to_owned()),
        enabled: true,
        models: vec!["m1".to_owned()],
    };
    assert!(
        service.save_profile(unverified).is_err(),
        "自定义 Responses 地址未经协议确认不能保存"
    );
}

#[test]
fn default_model_falls_back_to_first_usable_and_can_be_set() {
    let service = service();
    service
        .save_profile(draft("p-a", "A", Some("key-a")))
        .expect("保存 A");
    service
        .save_profile(draft("p-b", "B", Some("key-b")))
        .expect("保存 B");
    // 没设过默认:取第一个可用接入点的第一个模型。
    assert_eq!(
        service.default_model().expect("读取"),
        Some(selection("p-a", "glm-5.4"))
    );
    // 显式设默认。
    let set = service
        .set_default_model("p-b", "glm-5.3")
        .expect("设置为合法模型");
    assert_eq!(set, selection("p-b", "glm-5.3"));
    assert_eq!(
        service.default_model().expect("读取"),
        Some(selection("p-b", "glm-5.3"))
    );
    // 不在启用列表里的模型、没有密钥的接入点都不能当默认。
    assert!(service.set_default_model("p-b", "glm-4").is_err());
    service
        .save_profile(draft("p-nokey", "无密钥", None))
        .expect("保存");
    assert!(service.set_default_model("p-nokey", "glm-5.4").is_err());
}

#[test]
fn default_model_drops_back_when_its_profile_disappears() {
    let service = service();
    service
        .save_profile(draft("p-a", "A", Some("key-a")))
        .expect("保存 A");
    service
        .save_profile(draft("p-b", "B", Some("key-b")))
        .expect("保存 B");
    service.set_default_model("p-b", "glm-5.3").expect("设默认");
    service.delete_profile("p-b").expect("删除");
    assert_eq!(
        service.default_model().expect("读取"),
        Some(selection("p-a", "glm-5.4")),
        "默认模型指向的接入点没了,回落到第一个可用"
    );
}

#[test]
fn new_threads_remember_the_model_they_started_with() {
    let service = service();
    service
        .save_profile(draft("p-a", "A", Some("key-a")))
        .expect("保存 A");
    service
        .save_profile(draft("p-b", "B", Some("key-b")))
        .expect("保存 B");

    // 显式选模:草稿记住这一组。
    let picked = service
        .create_thread(new_thread(Some(selection("p-b", "glm-5.3"))))
        .expect("建草稿");
    assert_eq!(
        (picked.profile_id.as_str(), picked.model.as_str()),
        ("p-b", "glm-5.3")
    );
    // 已有草稿时再点「新对话」:原样返回,不覆盖用户在草稿里选好的模型。
    let again = service.create_thread(new_thread(None)).expect("取草稿");
    assert_eq!(
        (again.id.as_str(), again.model.as_str()),
        (picked.id.as_str(), "glm-5.3")
    );

    // 换模型必须成对,且模型要在接入点的启用列表里。
    assert!(service
        .update_thread(
            &picked.id,
            ThreadPatch {
                selection: Some(selection("p-a", "glm-4")),
                ..ThreadPatch::default()
            },
        )
        .is_err());
    let switched = service
        .update_thread(
            &picked.id,
            ThreadPatch {
                selection: Some(selection("p-a", "glm-5.4")),
                ..ThreadPatch::default()
            },
        )
        .expect("换成 A 的 5.4");
    assert_eq!(
        (switched.profile_id.as_str(), switched.model.as_str()),
        ("p-a", "glm-5.4")
    );

    // 草稿选的模型被移出接入点后:下一次「新对话」把它自愈到默认模型。
    let mut narrowed = draft("p-a", "A", None);
    narrowed.models = vec!["glm-5.3".to_owned()];
    service.save_profile(narrowed).expect("收窄 A 的模型");
    assert_eq!(switched.model, "glm-5.4");
    let healed = service.create_thread(new_thread(None)).expect("自愈");
    assert_eq!(
        (healed.profile_id.as_str(), healed.model.as_str()),
        ("p-a", "glm-5.3"),
        "默认是 A 的第一个模型 glm-5.3;草稿里失效的 glm-5.4 被换掉"
    );
}

#[test]
fn create_thread_without_any_model_is_a_clear_error() {
    let service = service();
    let err = service
        .create_thread(new_thread(None))
        .expect_err("没有接入点");
    assert!(err.to_string().contains("还没有可用的模型"), "{err}");
}

/// 续跑前先验模型:模型已不可用时明确拒绝并保住断点,换好模型还能继续
/// (回归:以前先取走断点再验模型,断点一去这一轮就回不来了)。
#[tokio::test]
async fn resume_keeps_the_checkpoint_until_the_model_is_usable() {
    let store: Arc<dyn AgentStore> = Arc::new(
        crate::infrastructure::sqlite::agent_repo::SqliteAgentStore::open_in_memory()
            .expect("内存库"),
    );
    let service = Arc::new(service_with(store.clone()));
    service
        .save_profile(draft("p-a", "A", Some("key-a")))
        .expect("保存 A");
    let thread = service
        .create_thread(new_thread(Some(selection("p-a", "glm-5.3"))))
        .expect("建草稿");
    let checkpoint = "resume:run-1";
    store
        .upsert_run(&RunRecord {
            run_id: "run-1".into(),
            thread_id: thread.id.clone(),
            state: RunState::Paused,
            prompt: "继续排查".into(),
            final_text: String::new(),
            error: None,
            usage: None,
            turns: 0,
            created_at: 1,
            updated_at: 1,
            timeline: Vec::new(),
        })
        .expect("写暂停的运行");
    store
        .store_put(&thread.id, checkpoint, b"[checkpoint]")
        .expect("写断点");

    // 对话选的 glm-5.3 被移出接入点:点「继续」要被挡住,并说明去哪里重新选。
    let mut narrowed = draft("p-a", "A", None);
    narrowed.models = vec!["glm-5.4".to_owned()];
    service.save_profile(narrowed).expect("收窄模型");
    let err = service
        .resume_run(&thread.id, "run-1")
        .expect_err("模型已不可用");
    assert!(err.to_string().contains("输入框右下角"), "{err}");
    assert_eq!(
        store
            .store_get(&thread.id, checkpoint)
            .expect("读断点")
            .as_deref(),
        Some(&b"[checkpoint]"[..]),
        "断点必须还在"
    );
    let runs = store.runs(&thread.id).expect("运行");
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].state, RunState::Paused, "这一轮仍停在暂停态");

    // 换回可用模型后再继续:这次受理,断点取出即销毁,新一轮跑到结束。
    service
        .update_thread(
            &thread.id,
            ThreadPatch {
                selection: Some(selection("p-a", "glm-5.4")),
                ..ThreadPatch::default()
            },
        )
        .expect("换模型");
    service.resume_run(&thread.id, "run-1").expect("继续");
    assert_eq!(
        store.store_get(&thread.id, checkpoint).expect("读断点"),
        None,
        "断点取出即销毁"
    );
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let runs = store.runs(&thread.id).expect("运行");
        let resumed = runs
            .iter()
            .find(|run| run.run_id != "run-1")
            .is_some_and(|run| run.state.is_terminal());
        if resumed {
            assert_eq!(runs.len(), 2);
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "续跑没有结束:{runs:?}"
        );
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
}
