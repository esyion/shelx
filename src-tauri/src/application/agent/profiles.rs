//! 模型接入点与默认模型用例:保存校验、「命中预设即协议已确认」规则、默认模型读写。
//!
//! 从 `mod.rs` 拆出以守单文件行数约束(AGENTS.md §2)。接入点 = 端点 + 密钥 + 启用的
//! 模型列表;「默认用哪个模型」是一组(接入点, 模型),记在单行表 `agent_default_model` 里。

use super::types::{ModelSelection, ProfileDraft, ProfileRecord};
use super::{now_millis, AgentError, AgentService, ProfileKeyFault};

/// 单个接入点最多启用的模型数(挡住把整站目录几百个模型全勾上的误操作)。
pub const PROFILE_MODELS_MAX: usize = 200;

impl AgentService {
    /// 接入点列表(不含密钥)。
    pub fn profiles(&self) -> Result<Vec<ProfileRecord>, AgentError> {
        Ok(self.store.profiles()?)
    }

    /// 按 ID 查找接入点。
    pub fn profile(&self, id: &str) -> Option<ProfileRecord> {
        self.store
            .profiles()
            .ok()?
            .into_iter()
            .find(|item| item.id == id)
    }

    /// 该接入点是否已保存密钥(界面只显示"已保存",永不回显内容)。
    pub fn profile_key_present(&self, id: &str) -> bool {
        self.profile(id)
            .is_some_and(|record| self.profile_key(&record).is_some())
    }

    /// 保存接入点;密钥单独写入凭据存储(AGENTS.md §7)。
    ///
    /// 「命中内置预设端点 = 官方已知地址」的业务规则在这里执行:预设端点自动视为
    /// 协议已确认,免除「先测试再保存」;真正的自定义 Responses 地址仍由领域守卫
    /// 拦下(`to_domain` 校验)。前端同名规则只是交互层预检,本处才是最终约束。
    ///
    /// # Errors
    /// 模型列表为空或超限、领域校验失败、密钥写入失败或存储失败。
    pub fn save_profile(&self, draft: ProfileDraft) -> Result<ProfileRecord, AgentError> {
        let models = normalize_models(&draft.models)?;
        let id = draft
            .id
            .clone()
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let responses_verified = draft.responses_verified
            || self
                .presets
                .matches(draft.protocol, draft.base_url.as_deref());
        let record = ProfileRecord {
            secret_ref: format!("llm:{id}:api_key"),
            id: id.clone(),
            label: draft.label,
            protocol: draft.protocol,
            base_url: draft.base_url,
            responses_verified,
            enabled: draft.enabled,
            created_at: self
                .profile(&id)
                .map(|existing| existing.created_at)
                .unwrap_or_else(now_millis),
            models: models.clone(),
        };
        // 领域校验:自定义网关未确认协议时直接拒绝保存。
        record.to_domain(&models[0])?;
        if let Some(key) = draft.api_key.filter(|value| !value.trim().is_empty()) {
            self.secrets.put(&record.secret_ref, key.trim())?;
        }
        self.store.upsert_profile(&record)?;
        Ok(record)
    }

    /// 解析一次「表单当前值」动作要用的密钥:优先本轮填写的,编辑态留空时
    /// 回落已保存的;两者都没有则报错(探测与拉模型列表共用同一口径)。
    ///
    /// # Errors
    /// 见 [`ProfileKeyFault`];命令层按各自的动作文案翻译成 IPC 错误。
    pub fn resolve_profile_key(
        &self,
        id: Option<&str>,
        provided_key: Option<&str>,
    ) -> Result<String, ProfileKeyFault> {
        if let Some(key) = provided_key
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            return Ok(key.to_owned());
        }
        let Some(id) = id else {
            return Err(ProfileKeyFault::Missing);
        };
        let record = self.profile(id).ok_or(ProfileKeyFault::MissingProfile)?;
        self.profile_key(&record)
            .ok_or(ProfileKeyFault::NoStoredKey)
    }

    /// 删除接入点及其密钥。
    ///
    /// # Errors
    /// 存储或凭据删除失败。
    pub fn delete_profile(&self, id: &str) -> Result<(), AgentError> {
        if let Some(record) = self.profile(id) {
            self.secrets.delete(&record.secret_ref)?;
        }
        self.store.delete_profile(id)?;
        Ok(())
    }

    /// 读取接入点的密钥(仅在本机内存中流转,禁止进 IPC 响应与日志)。
    pub(crate) fn profile_key(&self, record: &ProfileRecord) -> Option<String> {
        self.secrets.get(&record.secret_ref).ok().flatten()
    }

    /// 生效的默认模型:用户设过的那一组仍然可用就用它,否则取第一个可用的
    /// (接入点, 模型)。一个可用模型都没有时返回 `None`(界面据此引导去设置)。
    ///
    /// # Errors
    /// 存储失败。
    pub fn default_model(&self) -> Result<Option<ModelSelection>, AgentError> {
        if let Some(stored) = self.store.default_model()? {
            if self.selection_fault(&stored).is_none() {
                return Ok(Some(stored));
            }
        }
        self.first_usable_model()
    }

    /// 设默认模型:必须是「已启用 + 已保存密钥」的接入点启用列表里的一个模型。
    ///
    /// # Errors
    /// 入参不满足上述条件或存储失败。
    pub fn set_default_model(
        &self,
        profile_id: &str,
        model: &str,
    ) -> Result<ModelSelection, AgentError> {
        let selection = ModelSelection {
            profile_id: profile_id.to_owned(),
            model: model.to_owned(),
        };
        if let Some(message) = self.selection_fault(&selection) {
            return Err(AgentError::Invalid(message.to_owned()));
        }
        self.store.set_default_model(&selection)?;
        Ok(selection)
    }

    /// 这组(接入点, 模型)现在能不能用;不能时返回给用户看的原因。
    ///
    /// 注意「接入点不存在」本身就是不能用的原因,不能借 `?` 把它说成「没问题」。
    fn selection_fault(&self, selection: &ModelSelection) -> Option<&'static str> {
        let Some(record) = self.profile(&selection.profile_id) else {
            return Some("该模型接入点已不存在");
        };
        if !record.enabled {
            return Some("该模型接入点已停用");
        }
        if !record.offers(&selection.model) {
            return Some("这个模型已不在接入点的启用列表里");
        }
        if self.profile_key(&record).is_none() {
            return Some("该模型接入点还没有保存 API 密钥");
        }
        None
    }

    /// 第一个可用的(接入点, 模型):接入点已启用且有密钥,取它启用列表的第一个模型。
    fn first_usable_model(&self) -> Result<Option<ModelSelection>, AgentError> {
        Ok(self
            .profiles()?
            .into_iter()
            .find(|record| {
                record.enabled && self.profile_key(record).is_some() && !record.models.is_empty()
            })
            .map(|record| ModelSelection {
                model: record.models[0].clone(),
                profile_id: record.id,
            }))
    }
}

/// 规整模型列表:去首尾空白、丢空项、保序去重;为空或超限时报错。
fn normalize_models(raw: &[String]) -> Result<Vec<String>, AgentError> {
    let mut models: Vec<String> = Vec::with_capacity(raw.len());
    for item in raw {
        let model = item.trim();
        if !model.is_empty() && !models.iter().any(|existing| existing == model) {
            models.push(model.to_owned());
        }
    }
    if models.is_empty() {
        return Err(AgentError::Invalid("至少选择一个模型".into()));
    }
    if models.len() > PROFILE_MODELS_MAX {
        return Err(AgentError::Invalid(format!(
            "单个接入点最多启用 {PROFILE_MODELS_MAX} 个模型"
        )));
    }
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::normalize_models;

    #[test]
    fn models_are_trimmed_deduped_and_keep_order() {
        let raw = vec![
            " glm-5.4 ".to_owned(),
            String::new(),
            "glm-5.3".to_owned(),
            "glm-5.4".to_owned(),
            "   ".to_owned(),
        ];
        assert_eq!(
            normalize_models(&raw).expect("合法列表"),
            vec!["glm-5.4".to_owned(), "glm-5.3".to_owned()]
        );
    }

    #[test]
    fn empty_model_list_is_rejected() {
        let err = normalize_models(&["  ".to_owned()]).expect_err("空列表必须拒绝");
        assert!(err.to_string().contains("至少选择一个模型"));
    }
}
