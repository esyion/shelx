//! 审批档位的领域规则:助手执行操作前要不要请用户批准(AGENTS.md §4.4,纯 Rust)。
//!
//! 只有两档:**手动**(只读自动,其余逐次批准)与**自动**(助手自动完成任务,不再询问)。
//! 「自动」是放权 —— 进入它必须带上用户的明确同意。这条不变量由 [`ApprovalMode::switched`]
//! 判定:改对话、建对话、改设置里的默认档,每条写入路径都要经过它,不允许只靠界面上的确认弹窗。

use serde::{Deserialize, Serialize};

use super::command_policy::ToolCategory;
use super::AgentDomainError;

/// 审批档位(枚举带行为,不做自由文本,AGENTS.md §13)。
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalMode {
    /// 手动(默认):只读工具自动执行;执行命令、改动文件、新建连接之前逐次请用户批准。
    /// 0.5.3 及更早保存的三档取值(`read_only_auto`、`all_confirm`、`read_only_only`)
    /// 读出来都落到这一档 —— 它是剩下两档里更严的那一档,旧对话不会因此多出任何未经批准的能力。
    #[default]
    #[serde(
        alias = "read_only_auto",
        alias = "all_confirm",
        alias = "read_only_only"
    )]
    Manual,
    /// 自动:助手自动完成任务,任何工具都不再请求批准;用户知情同意后才可进入。
    Auto,
}

impl ApprovalMode {
    /// 全部取值(供契约与下拉候选;顺序即界面顺序)。
    pub const ALL: [Self; 2] = [Self::Manual, Self::Auto];

    /// 稳定字面量(与 serde 序列化一致)。
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Auto => "auto",
        }
    }

    /// 该模式下这一类工具是否需要用户确认。
    pub fn requires_approval(self, category: ToolCategory) -> bool {
        match self {
            Self::Manual => category != ToolCategory::ReadOnly,
            Self::Auto => false,
        }
    }

    /// 从当前档位切到 `next`:进入「自动」必须带上用户的明确同意。
    ///
    /// 已经是「自动」时再次提交不需要同意(没有发生新的放权);切回或保持「手动」永远允许。
    ///
    /// # Errors
    /// 从「手动」进入「自动」而 `risk_accepted` 为 false → [`AgentDomainError::RiskNotAccepted`]。
    pub fn switched(self, next: Self, risk_accepted: bool) -> Result<Self, AgentDomainError> {
        if next == Self::Auto && self != Self::Auto && !risk_accepted {
            return Err(AgentDomainError::RiskNotAccepted);
        }
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manual_asks_for_everything_beyond_read_only() {
        assert!(!ApprovalMode::Manual.requires_approval(ToolCategory::ReadOnly));
        assert!(ApprovalMode::Manual.requires_approval(ToolCategory::Mutating));
        assert!(ApprovalMode::Manual.requires_approval(ToolCategory::Connect));
    }

    #[test]
    fn auto_asks_for_nothing() {
        assert!(!ApprovalMode::Auto.requires_approval(ToolCategory::ReadOnly));
        assert!(!ApprovalMode::Auto.requires_approval(ToolCategory::Mutating));
        assert!(!ApprovalMode::Auto.requires_approval(ToolCategory::Connect));
    }

    #[test]
    fn entering_auto_requires_consent() {
        assert_eq!(
            ApprovalMode::Manual
                .switched(ApprovalMode::Auto, false)
                .unwrap_err(),
            AgentDomainError::RiskNotAccepted
        );
        assert_eq!(
            ApprovalMode::Manual
                .switched(ApprovalMode::Auto, true)
                .expect("用户已同意"),
            ApprovalMode::Auto
        );
    }

    #[test]
    fn staying_or_leaving_auto_never_needs_consent() {
        // 已经是自动:重复提交不算新的放权。
        assert_eq!(
            ApprovalMode::Auto
                .switched(ApprovalMode::Auto, false)
                .expect("已是自动"),
            ApprovalMode::Auto
        );
        // 收回权限永远允许。
        assert_eq!(
            ApprovalMode::Auto
                .switched(ApprovalMode::Manual, false)
                .expect("切回手动"),
            ApprovalMode::Manual
        );
        assert_eq!(
            ApprovalMode::Manual
                .switched(ApprovalMode::Manual, false)
                .expect("保持手动"),
            ApprovalMode::Manual
        );
    }

    #[test]
    fn legacy_three_levels_read_as_manual() {
        for legacy in ["read_only_auto", "all_confirm", "read_only_only"] {
            assert_eq!(
                serde_json::from_str::<ApprovalMode>(&format!("\"{legacy}\""))
                    .expect("旧取值必须还能读出来,否则升级后设置文件与对话全部读不出"),
                ApprovalMode::Manual,
                "{legacy}"
            );
        }
        assert_eq!(
            serde_json::from_str::<ApprovalMode>("\"auto\"").expect("新取值"),
            ApprovalMode::Auto
        );
    }

    #[test]
    fn wire_values_are_stable() {
        assert_eq!(
            serde_json::to_string(&ApprovalMode::Manual).expect("序列化"),
            "\"manual\""
        );
        assert_eq!(
            serde_json::to_string(&ApprovalMode::Auto).expect("序列化"),
            "\"auto\""
        );
        assert_eq!(ApprovalMode::Manual.as_str(), "manual");
        assert_eq!(ApprovalMode::Auto.as_str(), "auto");
    }
}
