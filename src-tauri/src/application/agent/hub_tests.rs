//! 运行登记表(`RunRegistry`)的回归:一轮结束后必须把对话让出来。

use super::hub::RunRegistry;
use crate::domain::agent::RunState;

#[test]
fn finished_runs_stop_occupying_their_thread() {
    let registry = RunRegistry::new();
    for (run, final_state) in [
        ("run-completed", RunState::Completed),
        ("run-failed", RunState::Failed),
        ("run-cancelled", RunState::Cancelled),
        ("run-paused", RunState::Paused),
    ] {
        registry.register(run, "thread-1");
        assert_eq!(registry.running_of_thread("thread-1"), vec![run.to_owned()]);
        registry.finish(run, final_state);
        assert!(
            registry.running_of_thread("thread-1").is_empty(),
            "{final_state:?} 之后对话仍被占着"
        );
    }
}

#[test]
fn finish_does_not_rewrite_a_state_that_already_settled() {
    let registry = RunRegistry::new();
    registry.register("run-1", "thread-1");
    registry.cancel("run-1");
    registry.finish("run-1", RunState::Completed);
    assert_eq!(registry.state_of("run-1"), Some(RunState::Cancelled));
}
