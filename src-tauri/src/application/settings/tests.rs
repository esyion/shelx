//! SettingsService 单元测试:内存 fake 驱动默认回填、深合并、边界校验与布局约束。

use std::sync::Mutex;

use serde_json::json;

use super::super::ports::{SettingsStore, StoreError};
use super::{ApprovalMode, SettingsError, SettingsService};

/// 内存版设置端口(端口要求 Send + Sync,用 Mutex)。
#[derive(Default)]
struct FakeSettingsStore {
    settings: Mutex<Option<String>>,
    layout: Mutex<Option<String>>,
}

impl SettingsStore for FakeSettingsStore {
    fn load_settings(&self) -> Result<Option<String>, StoreError> {
        Ok(self.settings.lock().expect("settings 锁").clone())
    }
    fn save_settings(&self, raw: &str) -> Result<(), StoreError> {
        *self.settings.lock().expect("settings 锁") = Some(raw.to_owned());
        Ok(())
    }
    fn load_layout(&self) -> Result<Option<String>, StoreError> {
        Ok(self.layout.lock().expect("layout 锁").clone())
    }
    fn save_layout(&self, raw: &str) -> Result<(), StoreError> {
        *self.layout.lock().expect("layout 锁") = Some(raw.to_owned());
        Ok(())
    }
}

/// 构建被测服务。
fn service() -> SettingsService {
    SettingsService::new(Box::new(FakeSettingsStore::default()))
}

/// 从未保存时返回文档化默认值。
#[test]
fn returns_defaults_when_never_saved() {
    let settings = service().get().unwrap();
    assert_eq!(settings.terminal.scrollback, 5000);
    assert_eq!(
        settings.terminal.color_scheme,
        super::TerminalColorScheme::GithubLight
    );
    assert_eq!(settings.connection.keepalive_interval_secs, 30);
    assert_eq!(settings.transfer.max_concurrent_tasks, 2);
    assert_eq!(settings.monitor.default_interval_secs, 5);
}

/// 部分更新深合并:仅改动嵌套字段,其余保留。
#[test]
fn patch_deep_merges_and_persists() {
    let svc = service();
    svc.update(json!({ "terminal": { "fontSize": 15 } }))
        .unwrap();
    let settings = svc.get().unwrap();
    assert_eq!(settings.terminal.font_size, 15);
    assert_eq!(settings.terminal.scrollback, 5000, "未触及字段保留默认");

    // 再改外观,终端字段保留上次修改。
    svc.update(json!({ "appearance": { "theme": "dark" } }))
        .unwrap();
    let settings = svc.get().unwrap();
    assert_eq!(settings.appearance.theme, super::ThemeMode::Dark);
    assert_eq!(settings.terminal.font_size, 15);
}

/// 越界值被拒绝且不落盘。
#[test]
fn out_of_range_values_are_rejected() {
    let svc = service();
    let err = svc
        .update(json!({ "terminal": { "scrollback": 999_999_999 } }))
        .unwrap_err();
    assert!(matches!(err, SettingsError::Invalid { .. }));
    assert_eq!(
        svc.get().unwrap().terminal.scrollback,
        5000,
        "拒绝后保持原值"
    );
}

/// 契约外字段被拒绝(过去"忽略未知字段"的宽容正是假开关的成因);类型错误同样被拒。
#[test]
fn unknown_fields_and_type_mismatch_are_rejected() {
    let svc = service();
    // 前端历史上把分块大小写成 chunkSizeKiB(大写 B),被 serde 静默丢弃 → 现在必须报错。
    let err = svc
        .update(json!({ "transfer": { "chunkSizeKiB": 64 } }))
        .unwrap_err();
    assert!(
        matches!(&err, SettingsError::Invalid { message, .. } if message == "设置项不存在:transfer.chunkSizeKiB")
    );
    assert_eq!(
        svc.get().unwrap().transfer.chunk_size_kib,
        32,
        "被拒的补丁不得落盘"
    );

    assert!(svc
        .update(json!({ "futureOption": { "anything": true } }))
        .is_err());
    assert!(svc
        .update(json!({ "terminal": { "fontSize": "大" } }))
        .is_err());
}

/// 违规错误携带结构化详情,前端可据此把错误定位到具体控件。
#[test]
fn violation_error_carries_structured_details() {
    let svc = service();
    let err = svc
        .update(json!({ "transfer": { "chunkSizeKib": 4096 } }))
        .unwrap_err();
    let SettingsError::Invalid { details, .. } = err else {
        panic!("应为 Invalid");
    };
    let details = details.expect("越界必须带详情");
    assert_eq!(details[0]["path"], "transfer.chunkSizeKib");
    // 区间以 f64 承载(int/float 共用一套违规结构),JSON 里是 4.0 形态。
    assert_eq!(details[0]["min"], 4.0);
    assert_eq!(details[0]["max"], 1024.0);
    assert_eq!(details[0]["unit"], "KiB");
}

/// 配色方案补丁持久化;未知取值被拒绝且不落盘。
#[test]
fn color_scheme_patch_persists_and_unknown_rejected() {
    let svc = service();
    svc.update(json!({ "terminal": { "colorScheme": "dracula" } }))
        .unwrap();
    assert_eq!(
        svc.get().unwrap().terminal.color_scheme,
        super::TerminalColorScheme::Dracula
    );
    assert!(svc
        .update(json!({ "terminal": { "colorScheme": "hotdog" } }))
        .is_err());
    assert_eq!(
        svc.get().unwrap().terminal.color_scheme,
        super::TerminalColorScheme::Dracula,
        "拒绝后保持原值"
    );
}

/// 旧版设置缺 colorScheme 或存有已移除的 "default"(跟随应用)时,回退 GitHub Light。
#[test]
fn legacy_settings_fall_back_to_github_light() {
    let store = FakeSettingsStore::default();
    *store.settings.lock().expect("settings 锁") =
        Some(r#"{"terminal":{"fontSize":14}}"#.to_owned());
    let svc = SettingsService::new(Box::new(store));
    let settings = svc.get().unwrap();
    assert_eq!(settings.terminal.font_size, 14);
    assert_eq!(
        settings.terminal.color_scheme,
        super::TerminalColorScheme::GithubLight
    );

    let store = FakeSettingsStore::default();
    *store.settings.lock().expect("settings 锁") =
        Some(r#"{"terminal":{"colorScheme":"default"}}"#.to_owned());
    let svc = SettingsService::new(Box::new(store));
    assert_eq!(
        svc.get().unwrap().terminal.color_scheme,
        super::TerminalColorScheme::GithubLight
    );
}

/// 已移除的 Agent token 预算不得阻断旧配置读取;后续保存自然从文件里清掉。
#[test]
fn legacy_token_budget_is_ignored() {
    let store = FakeSettingsStore::default();
    *store.settings.lock().expect("settings 锁") = Some(
        r#"{"agent":{"tokenBudget":200000,"contextMessages":30,"showReasoning":false}}"#.to_owned(),
    );
    let svc = SettingsService::new(Box::new(store));
    let settings = svc.get().unwrap();
    assert!(!settings.agent.show_reasoning);

    assert!(svc
        .update(json!({ "agent": { "tokenBudget": 1000000 } }))
        .is_err());
}

/// 旧版设置里的三档审批取值照常读出并收敛为手动,不能让整个设置文件读不出来。
#[test]
fn legacy_approval_modes_read_as_manual() {
    for legacy in ["read_only_auto", "all_confirm", "read_only_only"] {
        let store = FakeSettingsStore::default();
        *store.settings.lock().expect("settings 锁") =
            Some(format!(r#"{{"agent":{{"approvalMode":"{legacy}"}}}}"#));
        let svc = SettingsService::new(Box::new(store));
        let settings = svc.get().unwrap();
        assert_eq!(
            settings.agent.approval_mode,
            ApprovalMode::Manual,
            "{legacy}"
        );
    }
}

/// 默认档切到「自动」必须带用户的风险同意:只写档位的补丁被拒且不落盘;带上同意记录才保存。
#[test]
fn auto_default_requires_risk_consent() {
    let svc = service();
    let err = svc
        .update(json!({ "agent": { "approvalMode": "auto" } }))
        .unwrap_err();
    assert!(
        matches!(&err, SettingsError::Invalid { message, .. } if message.contains("开启自动模式前")),
        "{err:?}"
    );
    assert_eq!(
        svc.get().unwrap().agent.approval_mode,
        ApprovalMode::Manual,
        "被拒的补丁不得落盘"
    );

    svc.update(json!({ "agent": { "approvalMode": "auto", "autoRiskAccepted": true } }))
        .unwrap();
    let saved = svc.get().unwrap();
    assert_eq!(saved.agent.approval_mode, ApprovalMode::Auto);
    assert!(saved.agent.auto_risk_accepted);
}

/// 切回「手动」后同意记录作废:下次再开自动必须重新同意。
#[test]
fn switching_back_to_manual_expires_consent() {
    let svc = service();
    svc.update(json!({ "agent": { "approvalMode": "auto", "autoRiskAccepted": true } }))
        .unwrap();
    svc.update(json!({ "agent": { "approvalMode": "manual" } }))
        .unwrap();
    assert!(
        !svc.get().unwrap().agent.auto_risk_accepted,
        "同意记录应作废"
    );
    assert!(
        svc.update(json!({ "agent": { "approvalMode": "auto" } }))
            .is_err(),
        "没有重新同意就再切自动:仍然被拒"
    );
}

/// 文件里出现「自动却没有同意记录」(手改配置)时按手动处理,而不是让设置整体读不出来。
#[test]
fn unconsented_auto_in_file_falls_back_to_manual() {
    let store = FakeSettingsStore::default();
    *store.settings.lock().expect("settings 锁") =
        Some(r#"{"agent":{"approvalMode":"auto","autoRiskAccepted":false}}"#.to_owned());
    let svc = SettingsService::new(Box::new(store));
    assert_eq!(svc.get().unwrap().agent.approval_mode, ApprovalMode::Manual);
}

/// 布局:非对象拒绝;对象透传持久化并可读回。
#[test]
fn layout_round_trip_and_shape_check() {
    let svc = service();
    assert!(svc.save_layout(json!([1, 2])).is_err());
    svc.save_layout(json!({ "sidebarCollapsed": true }))
        .unwrap();
    assert_eq!(svc.layout().unwrap()["sidebarCollapsed"], true);
}
