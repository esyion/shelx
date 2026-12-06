//! Agent 基础设施层:rig SDK 的唯一落点(防腐层,docs/AGENT_DESIGN.md §5.2)。
//!
//! 上层(`domain`/`application`)只见 shelx 自己的类型;rig 的类型只在 `provider`、
//! `probe`、`rig_bridge`、`catalog` 与 `web_search`(复用 rig 的 `http_client` 传输端口)
//! 这几个模块内出现。rig 为 0.x 且逐版破坏 API,升级时的改动面被压在本目录内,
//! 业务层不受波及。
//!
//! 不再用 rig 记忆(`rig_memory::Store`):它只在运行成功后保存对话,中断轮次整体失忆。
//! 历史由 shelx 自己的消息表承载,窗口与断点在 [`rig_bridge`] 装配。

pub mod catalog;
pub mod error_hints;
#[cfg(test)]
mod error_hints_tests;
#[cfg(test)]
mod http_stub;
pub mod model_fetch;
pub mod presets;
pub mod probe;
#[cfg(test)]
mod probe_tests;
#[cfg(test)]
mod protocol_guard;
pub mod provider;
#[cfg(test)]
mod provider_tests;
pub mod rig_bridge;
pub mod web_search;

pub use catalog::lookup_window;
pub use error_hints::{explain, RAW_PREFIX};
pub use model_fetch::{ModelFetchError, ModelFetchKind, ModelListFetcher, RemoteModel};
pub use presets::{
    families as preset_families, match_preset, BuiltinPresetCatalog, Endpoint, ModelsUrl,
    ProviderFamily, ProviderVersion,
};
pub use probe::{ProbeOutcome, ProbeVerdict, ProtocolProbe};
pub use provider::{build_model, expected_path, ProviderError};
pub use rig_bridge::RigGateway;
pub use web_search::TavilySearch;
