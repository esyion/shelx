//! 版本化迁移:按 `PRAGMA user_version` 顺序应用嵌入的 SQL(设计文档 §7.2)。

use rusqlite::Connection;

/// (目标版本, SQL) 有序清单;新增迁移只允许追加,不得修改历史条目。
const MIGRATIONS: &[(i64, &str)] = &[
    (1, include_str!("../../../migrations/0001_init.sql")),
    (2, include_str!("../../../migrations/0002_agent.sql")),
    (
        3,
        include_str!("../../../migrations/0003_agent_audit_detail.sql"),
    ),
    (
        4,
        include_str!("../../../migrations/0004_agent_run_timeline.sql"),
    ),
    (
        5,
        include_str!("../../../migrations/0005_agent_profile_window.sql"),
    ),
    (
        6,
        include_str!("../../../migrations/0006_agent_run_paused.sql"),
    ),
    (
        7,
        include_str!("../../../migrations/0007_agent_thread_pinned.sql"),
    ),
    (
        8,
        include_str!("../../../migrations/0008_agent_thread_lifecycle.sql"),
    ),
    (
        9,
        include_str!("../../../migrations/0009_agent_workspace.sql"),
    ),
    (
        10,
        include_str!("../../../migrations/0010_vector_documents.sql"),
    ),
    (
        11,
        include_str!("../../../migrations/0011_agent_profile_models.sql"),
    ),
];

/// 将数据库迁移到最新版本;已是最新时为空操作。
///
/// # Errors
/// 版本读取或 SQL 执行失败(失败时数据库停留在上一个完整版本)。
pub fn migrate(conn: &Connection) -> Result<(), rusqlite::Error> {
    let mut current: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    for (target, sql) in MIGRATIONS {
        if current < *target {
            conn.execute_batch(sql)?;
            current = *target;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    use super::{migrate, MIGRATIONS};

    /// 全新库迁移后版本号必须是清单里最大的那个:每个迁移文件都要自己盖上
    /// `PRAGMA user_version`,否则库里记的版本永远停在上一版,后面的迁移每次启动重跑。
    /// (0010 漏盖版本戳即由此回归测试守住:它之后的 0011 把版本一次带到位。)
    #[test]
    fn fresh_database_ends_at_the_latest_version_and_rerun_is_noop() {
        let conn = Connection::open_in_memory().expect("内存库");
        migrate(&conn).expect("迁移");
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("版本");
        let (latest, _) = MIGRATIONS[MIGRATIONS.len() - 1];
        assert_eq!(version, latest);
        // 再跑一遍必须什么都不做(已经最新)。
        migrate(&conn).expect("重复迁移");
    }

    /// 0.5.0 的库(单模型接入点 + 手填窗口)升到 0.5.1:每个接入点的模型变成一项列表,
    /// 对话记住自己用的模型,旧列移除;接入点 ID 不变(钥匙串引用继续有效)。
    #[test]
    fn v050_database_upgrades_without_losing_profiles_or_threads() {
        let conn = Connection::open_in_memory().expect("内存库");
        for (_, sql) in MIGRATIONS.iter().take(MIGRATIONS.len() - 1) {
            conn.execute_batch(sql).expect("历史迁移");
        }
        conn.execute_batch(
            "INSERT INTO agent_profiles (id,label,protocol,model,base_url,responses_verified,secret_ref,enabled,created_at,context_window,max_output_tokens)
             VALUES ('p1','智谱','openai_responses','glm-5.4','https://open.bigmodel.cn/api/v1',1,'llm:p1:api_key',1,1,200000,8000);
             INSERT INTO agent_threads (id,title,profile_id,approval_mode,bound_session_id,created_at,updated_at,archived_at,pinned_at,lifecycle,workspace_id)
             VALUES ('t1','对话','p1','read_only_auto',NULL,1,1,NULL,NULL,'active',NULL);",
        )
        .expect("0.5.0 形态的数据");

        migrate(&conn).expect("升级");

        let models: String = conn
            .query_row(
                "SELECT models FROM agent_profiles WHERE id = 'p1'",
                [],
                |row| row.get(0),
            )
            .expect("模型列表");
        assert_eq!(models, r#"["glm-5.4"]"#);
        let model: String = conn
            .query_row(
                "SELECT model FROM agent_threads WHERE id = 't1'",
                [],
                |row| row.get(0),
            )
            .expect("对话的模型");
        assert_eq!(model, "glm-5.4");
        let legacy_columns: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('agent_profiles')
                  WHERE name IN ('model','context_window','max_output_tokens')",
                [],
                |row| row.get(0),
            )
            .expect("列清单");
        assert_eq!(legacy_columns, 0, "旧列必须移除,不留死字段");
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("版本");
        assert_eq!(version, 11);
    }
}
