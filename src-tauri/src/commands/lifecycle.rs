use crate::db::Db;
use crate::models::lifecycle::{DeliveryServer, ReleaseRecord, WorkItem};
use crate::state::AppState;
use uuid::Uuid;

#[autoforge_macros::command]
pub async fn list_delivery_servers(state: &AppState) -> Result<Vec<DeliveryServer>, String> {
    sqlx::query_as(
        "SELECT s.* FROM delivery_servers s JOIN projects p ON p.id=s.project_id
        WHERE p.archived_at IS NULL ORDER BY s.environment,s.purpose,s.host",
    )
    .fetch_all(&state.db)
    .await
    .map_err(|e| e.to_string())
}

fn valid_host(host: &str) -> bool {
    if host.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    host.len() <= 253
        && host.bytes().any(|c| c.is_ascii_alphabetic())
        && host.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
}

async fn save_server(db: &Db, mut server: DeliveryServer) -> Result<(), String> {
    for field in [
        &mut server.environment,
        &mut server.purpose,
        &mut server.host,
        &mut server.owner,
    ] {
        *field = field.trim().to_owned();
        if field.is_empty() || field.chars().count() > 253 || field.contains(char::is_control) {
            return Err("请填写完整的服务器信息，每项最多 253 个字符".into());
        }
    }
    if !valid_host(&server.host) || !(1..=65535).contains(&server.port) {
        return Err("请填写主机名或 IP 地址及 1–65535 的端口，不能包含连接串或凭据".into());
    }
    let new = server.id.is_empty();
    if new {
        server.id = Uuid::new_v4().to_string();
    }
    let sql = if new {
        "INSERT INTO delivery_servers(environment,purpose,host,port,owner,id,project_id)
         SELECT ?,?,?,?,?,?,id FROM projects WHERE id=? AND archived_at IS NULL"
    } else {
        "UPDATE delivery_servers SET environment=?,purpose=?,host=?,port=?,owner=?
         WHERE id=? AND project_id=? AND project_id IN (SELECT id FROM projects WHERE archived_at IS NULL)"
    };
    let result = sqlx::query(sql)
        .bind(server.environment)
        .bind(server.purpose)
        .bind(server.host)
        .bind(server.port)
        .bind(server.owner)
        .bind(server.id)
        .bind(server.project_id)
        .execute(db)
        .await
        .map_err(|e| e.to_string())?;
    if result.rows_affected() != 1 {
        return Err("项目或服务器记录已不可用".into());
    }
    Ok(())
}

#[autoforge_macros::command]
pub async fn save_delivery_server(server: DeliveryServer, state: &AppState) -> Result<(), String> {
    save_server(&state.db, server).await
}

async fn remove_server(db: &Db, project_id: &str, id: &str) -> Result<(), String> {
    let result = sqlx::query(
        "DELETE FROM delivery_servers WHERE project_id=? AND id=?
        AND project_id IN (SELECT id FROM projects WHERE archived_at IS NULL)",
    )
    .bind(project_id)
    .bind(id)
    .execute(db)
    .await
    .map_err(|e| e.to_string())?;
    if result.rows_affected() != 1 {
        return Err("服务器记录已不可用".into());
    }
    Ok(())
}

#[autoforge_macros::command]
pub async fn remove_delivery_server(
    project_id: String,
    id: String,
    state: &AppState,
) -> Result<(), String> {
    remove_server(&state.db, &project_id, &id).await
}

// 每个环境只读最近一次尝试和最后成功记录，不向项目目录传输脚本、日志或凭据。
async fn releases(db: &Db) -> Result<Vec<ReleaseRecord>, String> {
    sqlx::query_as("WITH ranked AS (
        SELECT d.id, d.project_id,d.target_env,d.version,d.status,d.completed_at,d.confirmed_at,
        row_number() OVER (PARTITION BY d.project_id,d.target_env ORDER BY d.confirmed_at DESC,d.rowid DESC) attempt,
        row_number() OVER (PARTITION BY d.project_id,d.target_env,d.status ORDER BY d.completed_at DESC,d.rowid DESC) last_status
        FROM deployments d JOIN projects p ON d.project_id=p.id
        WHERE p.archived_at IS NULL AND d.status IN ('running','failed','deployed')
    ) SELECT * FROM ranked WHERE attempt=1 OR (status='deployed' AND last_status=1)
      ORDER BY project_id,target_env,attempt")
        .fetch_all(db).await.map_err(|e| e.to_string())
}

#[autoforge_macros::command]
pub async fn list_release_records(state: &AppState) -> Result<Vec<ReleaseRecord>, String> {
    releases(&state.db).await
}

// 需求审核按需求计，执行阶段按 CR 计，合并需求包不会放大待办数。
const WORK_SQL: &str = "SELECT i.project_id,i.id issue_id,NULL cr_id,i.title,i.status,i.updated_at AS updated_at
 FROM issues i JOIN projects p ON p.id=i.project_id
 WHERE p.status='active' AND p.archived_at IS NULL
 AND i.status IN ('analysis_failed','pending_analysis','pending_issue_review')
 UNION ALL
 SELECT c.project_id,c.issue_id,c.id,i.title,c.status,c.updated_at
 FROM change_requests c JOIN issues i ON i.id=c.issue_id JOIN projects p ON p.id=c.project_id
 WHERE p.status='active' AND p.archived_at IS NULL AND c.status IN
 ('pending_execution','executing','pending_code_review','execution_failed','merge_conflict','merge_failed',
  'pending_merge','merge_testing','merge_ready','reverting')";

#[autoforge_macros::command]
pub async fn list_work_items(state: &AppState) -> Result<Vec<WorkItem>, String> {
    sqlx::query_as(&format!("{WORK_SQL} ORDER BY updated_at DESC"))
        .fetch_all(&state.db)
        .await
        .map_err(|e| e.to_string())
}

pub async fn pending_count(db: &Db) -> Result<i64, String> {
    sqlx::query_scalar(&format!("SELECT count(*) FROM ({WORK_SQL}) WHERE status IN
       ('analysis_failed','pending_issue_review','pending_code_review','execution_failed','merge_conflict','merge_failed')"))
        .fetch_one(db).await.map_err(|e|e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn database() -> Db {
        let db = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("../migrations").run(&db).await.unwrap();
        sqlx::query("INSERT INTO projects(id,name,slug) VALUES('a','A','qa-a'),('b','B','qa-b')")
            .execute(&db)
            .await
            .unwrap();
        db
    }
    fn server(id: &str, pid: &str) -> DeliveryServer {
        DeliveryServer {
            id: id.into(),
            project_id: pid.into(),
            host: "dev.example.org".into(),
            purpose: "web".into(),
            environment: "测试".into(),
            port: 443,
            owner: "平台组".into(),
        }
    }
    #[tokio::test]
    async fn scoped_inventory_and_validation() {
        let db = database().await;
        for host in [
            "ssh://user@example.org",
            "a@b",
            "999.9.9.9",
            "",
            "a..b",
            "a/b",
        ] {
            assert!(!valid_host(host));
        }
        for host in ["localhost", "127.0.0.1", "::1", "db-1.example.org"] {
            assert!(valid_host(host));
        }
        let mut bad = server("", "a");
        bad.port = 65536;
        assert!(save_server(&db, bad).await.is_err());
        save_server(&db, server("", "a")).await.unwrap();
        let id: String = sqlx::query_scalar("SELECT id FROM delivery_servers WHERE project_id='a'")
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(save_server(&db, server(&id, "b")).await.is_err());
        assert!(remove_server(&db, "b", &id).await.is_err());
        let mut changed = server(&id, "a");
        changed.port = 8443;
        save_server(&db, changed).await.unwrap();
        let port: i64 = sqlx::query_scalar("SELECT port FROM delivery_servers")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(port, 8443);
        remove_server(&db, "a", &id).await.unwrap();
        assert!(remove_server(&db, "a", &id).await.is_err());
    }
    #[tokio::test]
    async fn failed_attempt_preserves_success_per_environment() {
        let db = database().await;
        sqlx::query("INSERT INTO deployments(id,project_id,target_env,version,status,confirmed_at,completed_at) VALUES
            ('d1','a','staging','v1','deployed','01','01'),
            ('d2','a','staging','v2','failed','02','02'),
            ('d3','a','production',NULL,'deployed','01','01'),
            ('d4','a','production','v3','pending_confirm',NULL,NULL),
            ('d5','b','staging','v5','deployed','02','02')").execute(&db).await.unwrap();
        let rows = releases(&db).await.unwrap();
        assert_eq!(
            rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            vec!["d3", "d2", "d1", "d5"]
        );
        sqlx::query("UPDATE deployments SET status='deployed',confirmed_at='03',completed_at='03' WHERE id='d4'").execute(&db).await.unwrap();
        let rows = releases(&db).await.unwrap();
        assert_eq!(rows[0].id, "d4");
        assert_eq!(rows.len(), 4);
    }
    #[tokio::test]
    async fn work_counts_changes_once_and_excludes_inactive() {
        let db = database().await;
        sqlx::query("INSERT INTO issues(id,project_id,title,status) VALUES ('i1','a','需求','pending_issue_review'),('i2','a','主单','pending_code_review'),('i3','a','子单','pending_code_review'),('i4','a','异常','analysis_failed'),('i5','b','停用','pending_issue_review')").execute(&db).await.unwrap();
        sqlx::query("INSERT INTO change_requests(id,project_id,issue_id,status) VALUES('c','a','i2','pending_code_review')").execute(&db).await.unwrap();
        sqlx::query("UPDATE projects SET status='inactive' WHERE id='b'")
            .execute(&db)
            .await
            .unwrap();
        assert_eq!(pending_count(&db).await.unwrap(), 3);
        let items = sqlx::query_as::<_, WorkItem>(&format!("{WORK_SQL} ORDER BY updated_at DESC"))
            .fetch_all(&db)
            .await
            .unwrap();
        assert_eq!(items.iter().filter(|i| i.cr_id.is_some()).count(), 1);
    }
}
