//! 审批档位的用例测试:进入「自动」的每条写入路径都强制用户同意;
//! 自动档下原本需要批准的类别也不再询问。

use std::sync::Arc;
use std::time::Duration;

use serde_json::json;

use super::profile_tests::{draft, new_thread, selection, service};
use super::tool_host_tests::{context as manual_context, harness};
use super::tools::ToolHost;
use super::types::{NewThread, RunContext};
use super::{AgentError, AgentService, ThreadPatch};
use crate::domain::agent::{AgentDomainError, ApprovalMode};

/// 带一个可用接入点的被测件(建对话前必须先有模型)。
fn service_with_model() -> AgentService {
    let service = service();
    service
        .save_profile(draft("p-a", "A", Some("key-a")))
        .expect("保存接入点");
    service
}

/// 断言失败原因确实是"未同意风险"(而不是别的失败碰巧也让用例通过)。
fn risk_not_accepted<T>(result: Result<T, AgentError>) -> bool {
    matches!(
        result,
        Err(AgentError::Domain(AgentDomainError::RiskNotAccepted))
    )
}

/// 新建对话就指定「自动」:没有同意标记被拒,且不落下任何对话;带上同意才建得出来。
#[test]
fn creating_an_auto_thread_requires_consent() {
    let service = service_with_model();
    let mut request: NewThread = new_thread(Some(selection("p-a", "glm-5.4")));
    request.approval = ApprovalMode::Auto;

    assert!(risk_not_accepted(service.create_thread(request.clone())));
    assert!(
        service.list_threads().expect("列表").is_empty(),
        "被拒的请求不得留下对话"
    );

    request.accept_risk = true;
    let thread = service.create_thread(request).expect("用户已同意");
    assert_eq!(thread.approval, ApprovalMode::Auto);
}

/// 把已有对话切到「自动」:没有同意标记被拒且档位不变;带上同意才切换;切回手动不需要同意。
#[test]
fn switching_a_thread_to_auto_requires_consent() {
    let service = service_with_model();
    let thread = service
        .create_thread(new_thread(Some(selection("p-a", "glm-5.4"))))
        .expect("建草稿");
    assert_eq!(thread.approval, ApprovalMode::Manual, "新对话从手动出发");

    let to_auto = |accept_risk| ThreadPatch {
        approval: Some(ApprovalMode::Auto),
        accept_risk,
        ..ThreadPatch::default()
    };
    assert!(risk_not_accepted(
        service.update_thread(&thread.id, to_auto(false))
    ));
    assert_eq!(
        service
            .store
            .thread(&thread.id)
            .expect("读取对话")
            .expect("对话存在")
            .approval,
        ApprovalMode::Manual,
        "被拒的切换不得改动档位"
    );

    let switched = service
        .update_thread(&thread.id, to_auto(true))
        .expect("用户已同意");
    assert_eq!(switched.approval, ApprovalMode::Auto);

    let back = service
        .update_thread(
            &thread.id,
            ThreadPatch {
                approval: Some(ApprovalMode::Manual),
                ..ThreadPatch::default()
            },
        )
        .expect("收回权限永远允许");
    assert_eq!(back.approval, ApprovalMode::Manual);
}

/// 自动档下原本要批准的类别也不再询问:建连直接执行,全程没有待批准请求
/// (否则界面上会留一个永远没人处理的"等你批准")。
#[tokio::test]
async fn auto_mode_connects_without_asking() {
    let harness = harness();
    let context = Arc::new(RunContext {
        approval: ApprovalMode::Auto,
        ..(*manual_context()).clone()
    });
    let outcome = tokio::time::timeout(Duration::from_secs(3), async {
        harness
            .host
            .invoke(
                Arc::clone(&context),
                "ensure_session",
                json!({ "connId": harness.conn_id }),
            )
            .await
    })
    .await
    .expect("自动档不得等待审批");

    assert!(outcome.ok, "应成功:{}", outcome.summary);
    assert!(
        harness.transport.connect_started() >= 1,
        "必须真正发起过建连"
    );
    assert!(
        harness.approvals.pending().await.is_empty(),
        "自动档不得留下待批准请求"
    );
}
