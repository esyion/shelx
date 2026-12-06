//! 内置提供商预设数据 · 本地推理服务(地址是本机回环,密钥页为空;事实来源见 `mod.rs`)。

use super::{Endpoint, ProviderFamily, ProviderVersion};
use crate::domain::agent::PresetCategory;

/// 各家本地服务的默认推荐模型(服务端拉得到列表时以列表为准)。
const OLLAMA: &[&str] = &["qwen3.5"];
const OLLAMA_RESPONSES: &[&str] = &["gpt-oss:20b", "gpt-oss:120b", "qwen3.5"];
const LMSTUDIO: &[&str] = &["openai/gpt-oss-20b"];
const LLAMACPP: &[&str] = &["ggml-org/Qwen3-Coder-30B-A3B-Instruct-Q8_0-GGUF"];
const VLLM: &[&str] = &["Qwen/Qwen3.6-27B"];

pub(super) const FAMILIES: &[ProviderFamily] = &[
    ProviderFamily::new(
        "ollama",
        "Ollama",
        PresetCategory::Local,
        "https://ollama.com",
        "",
        &[ProviderVersion::new(
            "ollama",
            "",
            "",
            Some(Endpoint::base("http://localhost:11434").models(OLLAMA)),
            Some(Endpoint::base("http://localhost:11434/v1").models(OLLAMA_RESPONSES)),
        )],
    ),
    ProviderFamily::new(
        "lmstudio",
        "LM Studio",
        PresetCategory::Local,
        "https://lmstudio.ai",
        "",
        &[ProviderVersion::new(
            "lmstudio",
            "",
            "",
            Some(Endpoint::base("http://localhost:1234").models(LMSTUDIO)),
            Some(Endpoint::base("http://localhost:1234/v1").models(LMSTUDIO)),
        )],
    ),
    ProviderFamily::new(
        "llamacpp",
        "llama.cpp",
        PresetCategory::Local,
        "https://github.com/ggml-org/llama.cpp",
        "",
        &[ProviderVersion::new(
            "llamacpp",
            "",
            "",
            Some(Endpoint::base("http://127.0.0.1:9931").models(LLAMACPP)),
            Some(Endpoint::base("http://127.0.0.1:9931/v1").models(LLAMACPP)),
        )],
    ),
    ProviderFamily::new(
        "vllm",
        "vLLM",
        PresetCategory::Local,
        "https://vllm.ai",
        "",
        &[ProviderVersion::new(
            "vllm",
            "",
            "",
            Some(Endpoint::base("http://localhost:8000").models(VLLM)),
            Some(Endpoint::base("http://localhost:8000/v1").models(VLLM)),
        )],
    ),
];
