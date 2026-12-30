//! The id namespace lets the existing runner bypass all additional reads for
//! legacy work. For project issues the durable release is always authoritative.
use super::*;
use crate::{core::git::GitProxy, models::change_request::ChangeRequest};
use anyhow::{bail, Result};
use sqlx::{Sqlite, Transaction};

pub(crate) fn project_issue(id: &str) -> bool {
    id.starts_with("inc-")
}
pub(crate) fn project_cr(id: &str) -> bool {
    id.starts_with("icr-")
}

async fn guard(conn: &mut SqliteConnection, issue: &str) -> Result<Link> {
    let pid: String =
        sqlx::query_scalar("SELECT project_id FROM incubation_releases WHERE issue_id=?")
            .bind(issue)
            .fetch_one(&mut *conn)
            .await
            .context("缺少发布记录")?;
    let (board, rev, links) = load(conn, &pid).await?;
    let row = View::make(board, rev, links)
        .rows
        .into_iter()
        .find(|r| r.link.as_ref().is_some_and(|l| l.issue_id == issue))
        .context("原包不存在")?;
    ensure!(
        row.reasons.is_empty(),
        "{} 暂停：{}",
        row.id,
        row.reasons.join("，")
    );
    row.link.context("原单不存在")
}
pub(crate) async fn admit(db: &Db, issue: &str) -> Result<()> {
    if project_issue(issue) {
        guard(&mut *db.acquire().await?, issue).await?;
    }
    Ok(())
}
pub(crate) async fn claim_analysis(db: &Db, id: &str, job: &str) -> Result<()> {
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let link = guard(&mut tx, id).await?;
    ensure!(
        link.status.as_deref() == Some("pending_analysis") && link.review_cr.is_none(),
        "原单不可分析"
    );
    let changed=sqlx::query("UPDATE incubation_releases SET analysis_job=? WHERE issue_id=? AND
        (analysis_job IS NULL OR NOT EXISTS(SELECT 1 FROM job_executions j WHERE j.id=analysis_job AND j.status IN ('running','waiting','pending')))")
        .bind(job).bind(id).execute(&mut *tx).await?;
    ensure!(changed.rows_affected() == 1, "已有分析在执行");
    tx.commit().await?;
    Ok(())
}
pub(crate) async fn check_analysis(conn: &mut SqliteConnection, id: &str, job: &str) -> Result<()> {
    if project_issue(id) {
        let l = guard(conn, id).await?;
        ensure!(
            l.status.as_deref() == Some("pending_analysis")
                && l.analysis_job.as_deref() == Some(job),
            "该轮分析已过期"
        );
    }
    Ok(())
}
pub(crate) async fn analysis_context(db: &Db, id: &str, job: &str) -> Result<String> {
    let mut conn = db.acquire().await?;
    check_analysis(&mut conn, id, job).await?;
    Ok(
        sqlx::query_scalar("SELECT snapshot FROM incubation_releases WHERE issue_id=?")
            .bind(id)
            .fetch_one(&mut *conn)
            .await?,
    )
}
async fn decision(
    tx: &mut Transaction<'_, Sqlite>,
    issue: &str,
    cr: &str,
    stage: &str,
    admin: &str,
    note: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO admin_decisions(id,project_id,issue_id,change_request_id,stage,decision,admin_id,suggestions)
        SELECT ?, project_id,id,?,?,'approved',?,? FROM issues WHERE id=?")
        .bind(Uuid::new_v4().to_string()).bind(cr).bind(stage).bind(admin).bind(note).bind(issue).execute(&mut **tx).await?;
    Ok(())
}
pub(crate) async fn approve(
    db: &Db,
    sender: &JobSender,
    id: &str,
    note: Option<&str>,
    admin: &str,
    seen: Option<&str>,
) -> Result<ChangeRequest> {
    clean(note.unwrap_or(""))?;
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let link = guard(&mut tx, id).await?;
    ensure!(
        link.status.as_deref() == Some("pending_issue_review") && link.review_cr.is_none(),
        "该版本不可审核通过，须先分析成功且未审批"
    );
    ensure!(
        seen == Some(basis(&mut tx, id, None).await?.stamp.as_str()),
        "分析或验收已变化，请重新核对一审依据"
    );
    let cr = format!("icr-{}", Uuid::new_v4());
    let (pid,branch,ac):(String,String,String)=sqlx::query_as(
        "SELECT i.project_id,p.branch_dev,i.acceptance_json FROM issues i JOIN projects p ON p.id=i.project_id JOIN issue_analyses a ON i.id=a.issue_id WHERE i.id=?")
        .bind(id).fetch_one(&mut *tx).await?;
    let context = format!(
        "项目包已确认范围（联验仅核对，不扩展职责）\n{}\n人工审核生效验收，不得删减原约束\n{ac}",
        link.snapshot
    );
    clean(&context)?;
    sqlx::query("INSERT INTO change_requests(id,project_id,issue_id,status,admin_id,admin_suggestions_1,target_branch,work_context)
        VALUES(?,?,?,'pending_execution',?,?,?,?)").bind(&cr).bind(&pid).bind(id).bind(admin).bind(note).bind(branch).bind(context).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO change_request_issues(change_request_id,issue_id,role,sort_order,bind_source) VALUES(?,?,'primary',0,'auto')")
        .bind(&cr).bind(id).execute(&mut *tx).await?;
    decision(&mut tx, id, &cr, "review_1", admin, note).await?;
    sqlx::query(
        "UPDATE issues SET status='pending_execution', updated_at=datetime('now') WHERE id=?",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE incubation_releases SET review_cr=? WHERE issue_id=?")
        .bind(&cr)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    enqueue(
        db,
        sender,
        "execution",
        &format!("execution:{cr}"),
        JobPayload::Execution {
            change_request_id: cr.clone(),
            project_id: pid,
        },
    )
    .await?;
    Ok(sqlx::query_as("SELECT * FROM change_requests WHERE id=?")
        .bind(cr)
        .fetch_one(db)
        .await?)
}
pub(crate) async fn edit_acceptance(db: &Db, id: &str, raw: &str) -> Result<()> {
    clean(raw)?;
    let proposed: Vec<serde_json::Value> = serde_json::from_str(raw)?;
    ensure!(
        raw.chars().count() <= 12000
            && proposed.iter().all(|v| v["statement"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty())),
        "验收项需含 statement，且总长度不得超过 12000 字"
    );
    let _: Vec<crate::agents::analysis::AcceptanceCriterion> = serde_json::from_str(raw)?;
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let link = guard(&mut tx, id).await?;
    ensure!(
        link.status.as_deref() == Some("pending_issue_review") && link.review_cr.is_none(),
        "仅允许一审前补充验收"
    );
    let old: String = sqlx::query_scalar("SELECT acceptance_json FROM issues WHERE id=?")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    ensure!(
        proposed.starts_with(&serde_json::from_str::<Vec<serde_json::Value>>(&old)?),
        "只可在现有验收后追加，请刷新后核对"
    );
    let snapshot: serde_json::Value = serde_json::from_str(&link.snapshot)?;
    let pack: Package = serde_json::from_value(snapshot["package"].clone())?;
    let items: Vec<Requirement> = serde_json::from_value(snapshot["requirements"].clone())?;
    for item in items.iter().filter(|r| pack.requirements.contains(&r.id)) {
        ensure!(
            proposed.iter().any(|v| v["id"] == item.id
                && v["statement"] == item.ac
                && v["verify"] == item.negative),
            "不能删改原始验收 {}，请追加补充项或另建增量",
            item.id
        );
    }
    sqlx::query("UPDATE issues SET acceptance_json=?,updated_at=datetime('now') WHERE id=?")
        .bind(raw)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn check_cr(db: &Db, cr: &str, merged_gate: bool) -> Result<()> {
    if !project_cr(cr) {
        return Ok(());
    }
    let mut conn = db.acquire().await?;
    let (id, head): (String, Option<String>) =
        sqlx::query_as("SELECT issue_id,approved_head FROM incubation_releases WHERE review_cr=?")
            .bind(cr)
            .fetch_one(&mut *conn)
            .await?;
    let link = guard(&mut conn, &id).await?;
    let bound:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM change_request_issues WHERE change_request_id=? AND issue_id=? AND role='primary')").bind(cr).bind(&id).fetch_one(&mut *conn).await?;
    ensure!(
        bound && link.cr_status.is_some() && link.review_cr.as_deref() == Some(cr),
        "CR 关联丢失"
    );
    if merged_gate {
        ensure!(
            head.is_some()
                && matches!(
                    link.cr_status.as_deref(),
                    Some(
                        "pending_merge"
                            | "merge_testing"
                            | "merge_ready"
                            | "merge_failed"
                            | "merge_conflict"
                    )
                ),
            "未经有效二审，不能合并"
        );
    }
    Ok(())
}

async fn head(db: &Db, cr: &str) -> Result<String> {
    let (path,branch):(String,String)=sqlx::query_as("SELECT worktree_path,branch_name FROM worktree_sessions WHERE change_request_id=? ORDER BY rowid DESC LIMIT 1")
        .bind(cr).fetch_one(db).await.context("缺少待审工作树")?;
    let git = GitProxy::new(&path);
    ensure!(
        git.run_str(&["branch", "--show-current"]).await? == branch,
        "待审分支已变更"
    );
    ensure!(
        git.run_str(&["status", "--porcelain", "--untracked-files=no"])
            .await?
            .is_empty(),
        "工作树有未提交修改，请重新核对"
    );
    git.run_str(&["rev-parse", "HEAD"]).await
}
pub(crate) async fn second(
    db: &Db,
    cr: &str,
    id: &str,
    admin: &str,
    note: Option<&str>,
    message: &Option<String>,
    seen: Option<&str>,
) -> Result<()> {
    let sha = head(db, cr).await?;
    record_second(db, cr, id, admin, note, message, seen, sha).await
}
pub(super) async fn record_second(
    db: &Db,
    cr: &str,
    id: &str,
    admin: &str,
    note: Option<&str>,
    message: &Option<String>,
    seen: Option<&str>,
    sha: String,
) -> Result<()> {
    clean(note.unwrap_or(""))?;
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let l = guard(&mut tx, id).await?;
    ensure!(
        seen == Some(basis(&mut tx, cr, Some(sha.clone())).await?.stamp.as_str()),
        "代码或验收已变化，请重新核对二审依据"
    );
    ensure!(l.review_cr.as_deref() == Some(cr), "缺少一审关联");
    let result=sqlx::query("UPDATE change_requests SET status='pending_merge', admin_suggestions_2=?,merge_commit_message=?,admin_id=?,approved_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='pending_code_review'")
        .bind(note).bind(message).bind(admin).bind(cr).execute(&mut *tx).await?;
    ensure!(
        result.rows_affected() == 1,
        "变更版本已过期，不可重复审核通过"
    );
    sqlx::query("UPDATE incubation_releases SET approved_head=? WHERE review_cr=?")
        .bind(sha)
        .bind(cr)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE issues SET status='pending_merge' WHERE id=?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    decision(&mut tx, id, cr, "review_2", admin, note).await?;
    tx.commit().await?;
    Ok(())
}
pub(crate) async fn verify_head(db: &Db, cr: &str) -> Result<Option<String>> {
    if !project_cr(cr) {
        return Ok(None);
    }
    check_cr(db, cr, true).await?;
    let approved: Option<String> =
        sqlx::query_scalar("SELECT approved_head FROM incubation_releases WHERE review_cr=?")
            .bind(cr)
            .fetch_one(db)
            .await?;
    if approved.as_deref() != Some(&head(db, cr).await?) {
        return_to_review(db, cr).await?;
        bail!("代码已变化，请重新进行代码审核")
    }
    Ok(approved)
}
async fn return_to_review(db: &Db, cr: &str) -> Result<()> {
    let mut t = db.begin_with("BEGIN IMMEDIATE").await?;
    let update=sqlx::query("UPDATE change_requests SET status='pending_code_review', approved_at=NULL WHERE id=? AND status IN ('pending_merge','merge_testing','merge_ready','merge_failed','merge_conflict')")
        .bind(cr).execute(&mut *t).await?;
    if update.rows_affected() > 0 {
        sqlx::query("UPDATE issues SET status='pending_code_review' WHERE id=(SELECT issue_id FROM incubation_releases WHERE review_cr=?)").bind(cr).execute(&mut *t).await?;
    }
    t.commit().await?;
    Ok(())
}
pub(super) async fn resume(db: &Db, tx: &JobSender, pid: &str, package: &str) -> Result<String> {
    let view = get(db, pid).await?;
    let l = view
        .rows
        .iter()
        .find(|r| r.id == package)
        .and_then(|r| r.link.as_ref())
        .context("请先确认发布")?;
    admit(db, &l.issue_id).await?;
    match l.cr_status.as_deref() {
        Some("pending_execution") => {
            let cr = l.review_cr.as_ref().context("关联缺失")?;
            let lock = crate::state::cr_lock(cr);
            let _guard = lock.lock().await;
            let live:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM job_executions WHERE job_type='execution' AND status IN ('pending','waiting','running') AND json_extract(payload,'$.payload.change_request_id')=?)")
                .bind(cr).fetch_one(db).await?;
            ensure!(!live, "原变更已在执行队列");
            enqueue(
                db,
                tx,
                "execution",
                &format!("execution:{cr}:resume:{}", Uuid::new_v4()),
                JobPayload::Execution {
                    change_request_id: cr.clone(),
                    project_id: pid.into(),
                },
            )
            .await?;
        }
        Some(
            "pending_merge" | "merge_testing" | "merge_ready" | "merge_failed" | "merge_conflict",
        ) => {
            let cr = l.review_cr.as_ref().context("关联缺失")?;
            if check_cr(db, cr, true).await.is_err() {
                return_to_review(db, cr).await?;
                return Ok("已退回代码审核".into());
            }
            if matches!(
                l.cr_status.as_deref(),
                Some("merge_failed" | "merge_conflict")
            ) {
                bail!("请在审核页处理合并失败或冲突")
            }
            let lock = crate::state::cr_lock(cr);
            let _guard = lock.lock().await;
            let live:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM job_executions WHERE job_type IN ('merge','premerge') AND status IN ('pending','waiting','running') AND json_extract(payload,'$.payload.change_request_id')=?)")
                .bind(cr).fetch_one(db).await?;
            ensure!(!live, "合并任务仍在队列中");
            verify_head(db, cr).await?;
            let key = format!("merge:{cr}:resume:{}", Uuid::new_v4());
            if l.cr_status.as_deref() == Some("merge_ready")
                || !crate::core::gate::parallel_premerge_enabled(db).await
            {
                enqueue(
                    db,
                    tx,
                    "merge",
                    &key,
                    JobPayload::Merge {
                        change_request_id: cr.clone(),
                    },
                )
                .await?;
            } else {
                enqueue(
                    db,
                    tx,
                    "premerge",
                    &key,
                    JobPayload::Premerge {
                        change_request_id: cr.clone(),
                    },
                )
                .await?;
            }
        }
        None if l.status.as_deref() == Some("pending_analysis") => {
            enqueue(
                db,
                tx,
                "analysis",
                &format!("incubation:resume:{}", Uuid::new_v4()),
                JobPayload::Analysis {
                    issue_id: l.issue_id.clone(),
                },
            )
            .await?;
        }
        _ => bail!("请在审核页处理原单，无需补调度"),
    }
    Ok("已补调度原单".into())
}

pub(crate) async fn decline(
    db: &Db,
    id: &str,
    cr: Option<&str>,
    admin: &str,
    note: Option<&str>,
    revision: bool,
) -> Result<()> {
    clean(note.unwrap_or(""))?;
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    let status = if revision {
        "pending_execution"
    } else {
        "rejected"
    };
    if let Some(cr) = cr {
        if revision {
            guard(&mut tx, id).await?;
        }
        let affected=sqlx::query("UPDATE change_requests SET status=?,admin_suggestions_2=?,admin_id=?,updated_at=datetime('now') WHERE id=? AND issue_id=? AND status='pending_code_review'")
            .bind(status).bind(note).bind(admin).bind(cr).bind(id).execute(&mut *tx).await?;
        ensure!(affected.rows_affected() == 1, "变更已离开审核阶段");
    }
    let changed=sqlx::query("UPDATE issues SET status=?,updated_at=datetime('now') WHERE id=? AND (? IS NOT NULL OR status IN ('pending_issue_review','analysis_failed'))")
        .bind(status).bind(id).bind(cr).execute(&mut *tx).await?;
    ensure!(changed.rows_affected() == 1, "需求状态已变化");
    sqlx::query("INSERT INTO admin_decisions(id,project_id,issue_id,change_request_id,stage,decision,admin_id,suggestions)
        SELECT ?, project_id,id,?,?,?,?,? FROM issues WHERE id=?")
        .bind(Uuid::new_v4().to_string()).bind(cr).bind(if cr.is_some(){"review_2"}else{"review_1"}).bind(if revision{"revision"}else{"rejected"}).bind(admin).bind(note).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

#[derive(Serialize)]
pub struct ReviewBasis {
    id: String,
    title: String,
    package: String,
    acceptance: String,
    analysis: String,
    commit: Option<String>,
    pub(super) stamp: String,
}
pub(super) async fn basis(
    conn: &mut SqliteConnection,
    key: &str,
    sha: Option<String>,
) -> Result<ReviewBasis> {
    let (issue,package,title,analysis_id,analysis,acceptance,snapshot,cr):(String,String,String,String,String,String,String,Option<String>)=
        sqlx::query_as("SELECT i.id,r.package_id,i.title,a.id,a.analysis_summary,i.acceptance_json,r.snapshot,r.review_cr
            FROM incubation_releases r JOIN issues i ON r.issue_id=i.id JOIN issue_analyses a ON a.issue_id=i.id
            WHERE r.issue_id=? OR r.review_cr=?").bind(key).bind(key).fetch_one(&mut *conn).await?;
    let stamp = hash(&serde_json::to_string(&(
        &issue,
        &analysis_id,
        &acceptance,
        &snapshot,
        &cr,
        &sha,
    ))?);
    Ok(ReviewBasis {
        id: key.into(),
        title,
        package,
        analysis,
        acceptance,
        commit: sha,
        stamp,
    })
}

#[autoforge_macros::command]
pub async fn incubation_review_basis(
    ids: Vec<String>,
    state: &AppState,
) -> Result<Vec<ReviewBasis>, String> {
    let mut out = vec![];
    for key in ids {
        let sha = if project_cr(&key) {
            Some(head(&state.db, &key).await.map_err(error)?)
        } else if project_issue(&key) {
            None
        } else {
            continue;
        };
        let mut conn = state.db.acquire().await.map_err(|e| e.to_string())?;
        out.push(basis(&mut conn, &key, sha).await.map_err(error)?);
    }
    Ok(out)
}
