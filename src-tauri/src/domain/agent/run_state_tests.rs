//! [`super::RunState`] 终态口径的回归。

use super::RunState;

#[test]
fn failed_is_terminal_like_every_other_finished_state() {
    // 回归:Failed 曾被漏在终态之外。运行登记用终态判断「这一轮还占不占着对话」,
    // 于是失败的运行永远算进行中 —— 对话的输入框一直禁用,下一条消息发不出去。
    for state in [
        RunState::Completed,
        RunState::Failed,
        RunState::Cancelled,
        RunState::Paused,
    ] {
        assert!(state.is_terminal(), "{state:?} 应是终态");
    }
    for state in [RunState::Running, RunState::AwaitingApproval] {
        assert!(!state.is_terminal(), "{state:?} 还在进行中");
    }
}
