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
    (
        12,
        include_str!("../../../migrations/0012_agent_approval_mode.sql"),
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

    /// 清单里最大的目标版本(每个迁移文件都要自己盖上 `PRAGMA user_version` 到这一版)。
    fn latest_version() -> i64 {
        MIGRATIONS[MIGRATIONS.len() - 1].0
    }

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
        assert_eq!(version, latest_version());
        // 再跑一遍必须什么都不做(已经最新)。
        migrate(&conn).expect("重复迁移");
    }

    /// 0.5.0 的库(单模型接入点 + 手填窗口)升到 0.5.1:每个接入点的模型变成一项列表,
    /// 对话记住自己用的模型,旧列移除;接入点 ID 不变(钥匙串引用继续有效)。
    #[test]
    fn v050_database_upgrades_without_losing_profiles_or_threads() {
        let conn = Connection::open_in_memory().expect("内存库");
        // 先升到 0.5.0 收尾(迁移 10):之后清单里新增的迁移不影响这条用例的起点。
        for (_, sql) in MIGRATIONS.iter().filter(|(target, _)| *target < 11) {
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
        assert_eq!(version, latest_version());
    }

    /// 0.5.3 的库(三档审批)升到两档:三档旧值都收敛为「手动」,新的「自动」可写、旧取值被拒;
    /// 重建父表时外键是开着的,对话的消息、运行、审计、日志一条都不能少
    /// (开着外键直接 DROP 父表会级联清空它们),搬完外键必须还开着。
    #[test]
    fn v053_database_converges_approval_modes_without_cascading() {
        let conn = Connection::open_in_memory().expect("内存库");
        for (_, sql) in MIGRATIONS.iter().filter(|(target, _)| *target < 12) {
            conn.execute_batch(sql).expect("历史迁移");
        }
        // 与生产连接同口径:外键开着再升级。
        conn.pragma_update(None, "foreign_keys", "ON")
            .expect("打开外键");
        conn.execute_batch(
            "INSERT INTO agent_profiles (id,label,protocol,base_url,responses_verified,secret_ref,enabled,created_at,models)
               VALUES ('p1','智谱','openai_responses','https://open.bigmodel.cn/api/v1',1,'llm:p1:api_key',1,1,'[\"glm-5.4\"]');
             INSERT INTO agent_threads (id,title,profile_id,approval_mode,bound_session_id,created_at,updated_at,archived_at,pinned_at,lifecycle,workspace_id,model) VALUES
               ('t1','只读自动','p1','read_only_auto',NULL,1,1,NULL,NULL,'active',NULL,'glm-5.4'),
               ('t2','全部确认','p1','all_confirm',NULL,1,1,NULL,7,'active',NULL,'glm-5.4'),
               ('t3','仅只读','p1','read_only_only',NULL,1,1,9,NULL,'archived',NULL,'glm-5.4');
             INSERT INTO agent_messages (id,thread_id,role,content,created_at)
               VALUES ('m1','t1','user','看看磁盘',1), ('m2','t2','user','看看内存',1);
             INSERT INTO agent_runs (run_id,thread_id,state,prompt,created_at,updated_at)
               VALUES ('r1','t1','completed','看看磁盘',1,1);
             INSERT INTO agent_tool_calls (id,thread_id,run_id,tool_name,category,conn_id,args_json,status,created_at)
               VALUES ('c1','t1','r1','exec','read_only','p1','{}','ok',1);
             INSERT INTO agent_store (space,name,kind,bytes,updated_at)
               VALUES ('t1','log','log',x'00',1);",
        )
        .expect("0.5.3 形态的数据");

        migrate(&conn).expect("升级");

        let modes: Vec<(String, String)> = conn
            .prepare("SELECT id, approval_mode FROM agent_threads ORDER BY id")
            .expect("查询")
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("行")
            .map(|row| row.expect("取值"))
            .collect();
        assert_eq!(
            modes,
            vec![
                ("t1".to_owned(), "manual".to_owned()),
                ("t2".to_owned(), "manual".to_owned()),
                ("t3".to_owned(), "manual".to_owned()),
            ]
        );
        // 置顶与归档状态跟着搬过来,没有被搬表抹掉。
        let kept: (Option<i64>, Option<i64>) = conn
            .query_row(
                "SELECT pinned_at, archived_at FROM agent_threads WHERE id IN ('t2','t3')
                   AND pinned_at IS NOT NULL",
                [],
                |row| Ok((row.get(0)?, row.get::<_, Option<i64>>(1)?)),
            )
            .expect("置顶行");
        assert_eq!(kept, (Some(7), None));
        let archived: Option<i64> = conn
            .query_row(
                "SELECT archived_at FROM agent_threads WHERE id = 't3'",
                [],
                |row| row.get(0),
            )
            .expect("归档行");
        assert_eq!(archived, Some(9));

        for (table, expected) in [
            ("agent_messages", 2),
            ("agent_runs", 1),
            ("agent_tool_calls", 1),
            ("agent_store", 1),
        ] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .expect("行数");
            assert_eq!(count, expected, "{table} 的行必须原样保留");
        }

        // 新取值可写、旧取值被拒:CHECK 约束确实换成了两档。
        conn.execute(
            "UPDATE agent_threads SET approval_mode = 'auto' WHERE id = 't1'",
            [],
        )
        .expect("自动档可写");
        assert!(
            conn.execute(
                "UPDATE agent_threads SET approval_mode = 'read_only_auto' WHERE id = 't1'",
                [],
            )
            .is_err(),
            "旧取值必须被拒绝"
        );
        // 单一草稿不变量随表重建:第二条草稿仍被拒。
        conn.execute(
            "UPDATE agent_threads SET lifecycle = 'draft' WHERE id IN ('t1','t2')",
            [],
        )
        .expect_err("只允许一条草稿");

        let foreign_keys: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .expect("外键状态");
        assert_eq!(foreign_keys, 1, "搬完表外键必须回到开启");
        let broken: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .expect("外键自检");
        assert_eq!(broken, 0, "搬表后不得留下外键违例");
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("版本");
        assert_eq!(version, latest_version());
    }
}
