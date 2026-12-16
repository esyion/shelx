-- 0012_agent_approval_mode:审批档位从三档收敛为「手动 / 自动」两档。
-- 背景:用户要的是两档 —— 手动(只读自动、改动逐次批准)与自动(助手自动完成任务、
-- 不再询问,开启前须经风险确认)。「全部确认」「仅只读」两档随之移除。
--
-- SQLite 的 CHECK 约束无法 ALTER,只能建新表搬运后改名(与 0006 同一手法),索引随表重建。
-- agent_threads 是 agent_messages / agent_runs / agent_tool_calls / agent_store 外键引用的父表:
-- 开着外键 DROP 它会先做隐式 DELETE,级联把全部对话数据清空 —— 所以必须先关外键,
-- 搬完再把外键打开(这个 PRAGMA 在事务里不生效,只能写在 BEGIN 之前)。
-- 整批包在一个事务里,任何一步失败都整体回滚(AGENTS.md §10)。
--
-- 数据去向:三档旧值全部落到「手动」(剩下两档里更严的那一档,旧对话不会因此多出
-- 任何未经批准的能力);ID、时间戳、绑定关系、置顶与归档状态原样保留。
PRAGMA foreign_keys = OFF;

BEGIN;

CREATE TABLE agent_threads_new (
  id               TEXT PRIMARY KEY,
  title            TEXT NOT NULL,
  profile_id       TEXT NOT NULL,
  approval_mode    TEXT NOT NULL CHECK(approval_mode IN ('manual','auto')),
  bound_session_id TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  archived_at      INTEGER,
  pinned_at        INTEGER,
  lifecycle        TEXT NOT NULL DEFAULT 'active'
    CHECK(lifecycle IN ('draft','active','archived')),
  workspace_id     TEXT REFERENCES agent_workspaces(id) ON DELETE SET NULL,
  model            TEXT NOT NULL DEFAULT ''
);

INSERT INTO agent_threads_new
  (id, title, profile_id, approval_mode, bound_session_id, created_at, updated_at,
   archived_at, pinned_at, lifecycle, workspace_id, model)
SELECT id, title, profile_id, 'manual', bound_session_id, created_at, updated_at,
       archived_at, pinned_at, lifecycle, workspace_id, model
  FROM agent_threads;

DROP TABLE agent_threads;
ALTER TABLE agent_threads_new RENAME TO agent_threads;

CREATE INDEX idx_agent_threads_updated ON agent_threads(updated_at DESC);
-- 单一草稿不变量的物理层(0008):随表重建。
CREATE UNIQUE INDEX idx_agent_threads_one_draft
  ON agent_threads(lifecycle) WHERE lifecycle = 'draft';

COMMIT;

PRAGMA foreign_keys = ON;
PRAGMA user_version = 12;
