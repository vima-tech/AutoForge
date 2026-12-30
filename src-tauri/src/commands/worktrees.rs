use crate::core::{git::GitProxy, worktrees};
use crate::state::{worktrees_base, AppState};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct WorktreeInfo {
    path: String,
    branch: String,
    internal: bool,
    task: Option<String>,
    session: Option<String>,
    state: String,
    ahead: Option<u64>,
    bytes: Option<u64>,
}

/// Read-only. The caller selects a registered project, never a filesystem path.
#[autoforge_macros::command]
pub async fn list_project_worktrees(
    project_id: String,
    state: &AppState,
) -> Result<Vec<WorktreeInfo>, String> {
    let (path, dev): (String, String) = sqlx::query_as(
        "SELECT repo_path, branch_dev FROM projects WHERE id=? AND archived_at IS NULL",
    )
    .bind(&project_id)
    .fetch_one(&state.db)
    .await
    .map_err(|e| e.to_string())?;
    if path.trim().is_empty() {
        return Err("项目还没有本地仓库".into());
    }
    let git = GitProxy::new(&path);
    let entries = worktrees::linked(&git)
        .await
        .map_err(|e| format!("无法读取 Git 工作树，{e}"))?;
    let remote = format!("refs/remotes/origin/{dev}");
    let base = git.run_str(&["rev-parse", "--verify", &remote]).await.ok();
    let mut rows = Vec::new();
    for entry in entries {
        let root = Path::new(&entry.path);
        let session: Option<(String, String)> = sqlx::query_as(
            "SELECT i.title, w.status FROM worktree_sessions w
             JOIN change_requests c ON c.id=w.change_request_id
             JOIN issues i ON i.id=c.issue_id
             WHERE c.project_id=? AND w.worktree_path=? ORDER BY w.rowid DESC LIMIT 1",
        )
        .bind(&project_id)
        .bind(&entry.path)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| e.to_string())?;
        let internal = session.is_some() || root.starts_with(worktrees_base());
        let (task, session) = session.unzip();
        let present = !entry.stale
            && root.symlink_metadata().is_ok_and(|m| m.is_dir())
            && root
                .join(".git")
                .symlink_metadata()
                .is_ok_and(|m| m.is_file());
        let status = if !present {
            "目录不可用"
        } else if entry.locked {
            "已锁定"
        } else {
            match worktrees::changes(&git, &entry.path).await {
                Ok(Some(reason)) => reason,
                Ok(None) => "干净",
                Err(_) => "状态未知",
            }
        };
        let bytes = if present {
            let dir = root.to_owned();
            tokio::task::spawn_blocking(move || worktrees::file_bytes(dir))
                .await
                .ok()
                .and_then(Result::ok)
        } else {
            None
        };
        let ahead = if let Some(base) = &base {
            git.run_str(&["rev-list", "--count", &format!("{base}..{}", entry.head)])
                .await
                .ok()
                .and_then(|s| s.parse().ok())
        } else {
            None
        };
        rows.push(WorktreeInfo {
            path: entry.path,
            branch: entry.branch,
            internal,
            task,
            session,
            state: status.to_owned(),
            ahead,
            bytes,
        });
    }
    Ok(rows)
}
