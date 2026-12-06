-- 0011_agent_profile_models:接入点从「单模型」改为「模型列表」,对话记住自己用的模型。
-- 背景(0.5.1):用户要的是「接入点拉一份模型列表,对话里随时切换」,而不是每个模型
-- 建一条配置;「上下文窗口 / 单次回复上限」两个手填项一并移除 —— 窗口是模型的事实,
-- 由随包的模型目录带出,不该让用户填。
--
-- 整批包在一个事务里:任何一步失败都整体回滚,数据库停在迁移前的完整状态,
-- 下次启动重新执行(AGENTS.md §10 可重复执行)。
--
-- 数据去向(都可恢复成原值之前的形态,不丢用户配置):
-- * 每个接入点原来的 model 变成它的模型列表里唯一一项;
-- * 每个对话的 model 取自它所绑定的接入点原来的 model(行为与迁移前完全一致);
-- * 接入点 ID 不变,钥匙串里的 `llm:<id>:api_key` 引用继续有效。
BEGIN;

ALTER TABLE agent_profiles ADD COLUMN models TEXT NOT NULL DEFAULT '[]';
-- 模型名里不会出现双引号;不走 JSON 函数,避免对 SQLite JSON1 的依赖。
UPDATE agent_profiles
   SET models = '["' || model || '"]'
 WHERE models = '[]';

ALTER TABLE agent_threads ADD COLUMN model TEXT NOT NULL DEFAULT '';
UPDATE agent_threads
   SET model = COALESCE(
     (SELECT p.model FROM agent_profiles p WHERE p.id = agent_threads.profile_id),
     '');

ALTER TABLE agent_profiles DROP COLUMN model;
ALTER TABLE agent_profiles DROP COLUMN context_window;
ALTER TABLE agent_profiles DROP COLUMN max_output_tokens;

-- 默认模型(新对话起步用的「接入点 + 模型」):单行表。刻意不对 agent_profiles 建外键 ——
-- 删除接入点时这一行留着,由应用层读取时判定失效并回落到第一个可用模型。
CREATE TABLE IF NOT EXISTS agent_default_model (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  profile_id TEXT NOT NULL,
  model      TEXT NOT NULL
);

COMMIT;

PRAGMA user_version = 11;
