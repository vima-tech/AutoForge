use crate::core::{event, git::GitProxy};
use crate::db::Db;
use crate::state::worktrees_base;
use anyhow::{anyhow, Result};
use tracing::{info, warn};
use uuid::Uuid;

/// 将 code agent 的 kind（claude / codex / opencode）映射成进度提示里展示的可读名，
/// 未知 kind 原样回显，避免切换 agent 后文案仍写死「Claude Code」。
fn code_agent_display_name(kind: &str) -> String {
    match kind {
        "claude" => "Claude Code".to_string(),
        "codex" => "Codex".to_string(),
        "opencode" => "OpenCode".to_string(),
        other => other.to_string(),
    }
}

/// Compose a human-readable failure reason (exit code + trailing output) so the
/// audit page can surface *why* a run failed without anyone opening the logs.
fn build_failure_reason(exit_code: i32, stdout: &str, stderr: &str) -> String {
    fn tail(s: &str, max: usize) -> String {
        let s = s.trim();
        if s.chars().count() <= max {
            s.to_string()
        } else {
            let start = s.chars().count() - max;
            format!("…{}", s.chars().skip(start).collect::<String>())
        }
    }
    let mut out = format!("## 执行失败\n\n退出码：{}\n", exit_code);
    let so = tail(stdout, 2000);
    if !so.is_empty() {
        out.push_str(&format!("\n### 输出\n```\n{}\n```\n", so));
    }
    let se = tail(stderr, 1000);
    if !se.is_empty() {
        out.push_str(&format!("\n### 错误\n```\n{}\n```\n", se));
    }
    out
}

pub async fn run(
    db: &Db,
    tx: &crate::tasks::runner::JobSender,
    sink: &std::sync::Arc<dyn crate::core::event::EventSink>,
    cr_id: &str,
    _project_id: &str,
) -> Result<()> {
    if let Err(e) = crate::commands::incubation::pipeline::check_cr(db, cr_id, false).await {
        sqlx::query("UPDATE change_requests SET status='pending_execution' WHERE id=? AND status='executing'").bind(cr_id).execute(db).await?;
        return Err(e);
    }
    // Load CR
    let cr = sqlx::query_as::<_, crate::models::change_request::ChangeRequest>(
        "SELECT * FROM change_requests WHERE id=?",
    )
    .bind(cr_id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| anyhow!("change request {} not found", cr_id))?;

    // Load issue
    let issue = sqlx::query_as::<_, crate::models::issue::Issue>("SELECT * FROM issues WHERE id=?")
        .bind(&cr.issue_id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| anyhow!("issue {} not found", cr.issue_id))?;

    // Load project
    let project =
        sqlx::query_as::<_, crate::models::project::Project>("SELECT * FROM projects WHERE id=?")
            .bind(&cr.project_id)
            .fetch_optional(db)
            .await?
            .ok_or_else(|| anyhow!("project {} not found", cr.project_id))?;

    // Load analysis if available
    let analysis = sqlx::query_as::<_, crate::models::issue::IssueAnalysis>(
        "SELECT * FROM issue_analyses WHERE issue_id=?",
    )
    .bind(&issue.id)
    .fetch_optional(db)
    .await?;

    let analysis_summary = analysis
        .as_ref()
        .map(|a| a.analysis_summary.clone())
        .unwrap_or_default();
    // Full structured spec (issue_analysis.schema.json) drives the Claude Code work order.
    let mut analysis_spec = analysis
        .as_ref()
        .and_then(|a| a.analysis_json.as_deref())
        .and_then(crate::agents::analysis::parse_spec);

    let incubation = crate::commands::incubation::pipeline::project_cr(cr_id);
    if incubation {
        // 模型建议留在分析记录。编码与测试只使用一审生效的验收。
        if let Some(spec) = analysis_spec.as_mut() {
            spec.acceptance_criteria =
                serde_json::from_str(issue.acceptance_json.as_deref().unwrap_or("[]"))?;
        }
    }
    let (previous_iterations,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM worktree_sessions WHERE change_request_id=?")
            .bind(cr_id)
            .fetch_one(db)
            .await?;
    let iteration = previous_iterations + 1;

    // Iteration soft limit (design §10.4): warn at >= 3 rounds, never force-stop.
    const ITERATION_SOFT_LIMIT: i64 = 3;
    if iteration >= ITERATION_SOFT_LIMIT {
        event::emit(
            sink,
            event::AppEvent::IterationWarning {
                cr_id: cr_id.to_string(),
                iteration,
                soft_limit: ITERATION_SOFT_LIMIT,
            },
        );
    }

    // Create worktree branch and path
    let branch_name = format!("autoforge/{}-i{}", cr_id, iteration);
    let worktree_path = format!("{}/{}-i{}", worktrees_base(), cr_id, iteration);

    let git = GitProxy::new(&project.repo_path);

    // 方向①：编码开始、建 worktree 之前先抓取远程 dev，让本次 worktree 以最新的
    // origin/<dev> 为基点 —— 避免本地 dev 落后导致编码基于陈旧代码、合并时冲突激增。
    // best-effort：离线 / 无远程 / 自管理仓库无 origin 时静默回退本地 dev（零回归）。
    let _ = git.run(&["fetch", "origin", &project.branch_dev]).await;
    let remote_dev = format!("origin/{}", project.branch_dev);
    let remote_dev_exists = git
        .run(&["rev-parse", "--verify", "--quiet", &remote_dev])
        .await
        .map(|(c, _, _)| c == 0)
        .unwrap_or(false);

    // worktree 基点：优先用刚 fetch 到的 origin/<dev>；无远程 dev 时回退本地 dev。
    // 本地 dev 也不存在时从 main/HEAD 兜底创建，否则 `worktree add ... dev` 会报
    // "invalid reference: dev"（许多仓库只有 main/master）。
    let base_ref = if remote_dev_exists {
        remote_dev.clone()
    } else {
        let dev_exists = git
            .run(&["rev-parse", "--verify", "--quiet", &project.branch_dev])
            .await
            .map(|(c, _, _)| c == 0)
            .unwrap_or(false);
        if !dev_exists {
            let main_exists = git
                .run(&["rev-parse", "--verify", "--quiet", &project.branch_main])
                .await
                .map(|(c, _, _)| c == 0)
                .unwrap_or(false);
            let base = if main_exists {
                project.branch_main.as_str()
            } else {
                "HEAD"
            };
            let (bc, _, be) = git
                .run(&["branch", &project.branch_dev, base])
                .await
                .unwrap_or((-1, String::new(), "git not available".to_string()));
            if bc == 0 {
                info!(
                    "created base branch '{}' from '{}' for {}",
                    project.branch_dev, base, cr_id
                );
            } else {
                info!(
                    "could not create base branch '{}' from '{}': {}",
                    project.branch_dev, base, be
                );
            }
        }
        project.branch_dev.clone()
    };

    // Create worktree
    tokio::fs::create_dir_all(&worktrees_base()).await.ok();
    let (wt_code, _, wt_err) = git
        .run(&[
            "worktree",
            "add",
            "-b",
            &branch_name,
            &worktree_path,
            &base_ref,
        ])
        .await
        .unwrap_or((-1, String::new(), "git not available".to_string()));

    if wt_code != 0 {
        info!(
            "worktree add failed ({}), aborting execution: {}",
            wt_code, wt_err
        );
        // Persist a failed session so the audit page can show the git error
        // (this path runs before the normal session record is created).
        let fail_reason = build_failure_reason(wt_code, "", &wt_err);
        let _ = sqlx::query(
            "INSERT INTO worktree_sessions
             (id, change_request_id, worktree_path, branch_name, status, prompt_snapshot, iteration_count, report_content, started_at, completed_at)
             VALUES (?, ?, ?, ?, 'failed', '', ?, ?, datetime('now'), datetime('now'))",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(cr_id)
        .bind(&worktree_path)
        .bind(&branch_name)
        .bind(iteration)
        .bind(&fail_reason)
        .execute(db)
        .await;
        sqlx::query(
            "UPDATE change_requests SET status='execution_failed', updated_at=datetime('now') WHERE id=?",
        )
        .bind(cr_id)
        .execute(db)
        .await?;
        crate::commands::change_requests::set_cr_issues_status(db, cr_id, "execution_failed")
            .await?;
        event::emit(
            sink,
            event::AppEvent::WorktreeUpdate {
                cr_id: cr_id.to_string(),
                status: "execution_failed".to_string(),
                message: Some(wt_err.chars().take(300).collect()),
            },
        );
        return Err(anyhow!("worktree add failed for {}: {}", cr_id, wt_err));
    }

    // 远程 dev 依赖缓存：worktree 取自 origin/<dev>，优先软链一份与该基点 lockfile 匹配的
    // 共享 node_modules（按指纹分桶、全体 worktree 公用），避免新增依赖 module not found。
    // best-effort：非 node 项目 / 缺包管理器 / 离线 / 装失败 → 返回 None，下方回退软链主仓。
    if let Some(shared_nm) =
        crate::core::dep_cache::ensure_shared_node_modules(std::path::Path::new(&worktree_path))
            .await
    {
        crate::core::dep_cache::link_into_worktree(
            &shared_nm,
            std::path::Path::new(&worktree_path),
        );
    }

    // 软链其余依赖缓存目录（gitignore 的 node_modules[+ target] 不在 worktree 内），让编码 Agent
    // 与合并前测试门能找到本地 tsc/eslint。node_modules 上面已软链则此处自动跳过，只补 target 等。
    // run_and_gate 跑测试前还会再幂等软链一次兜底。
    crate::core::stack::link_dep_caches(
        std::path::Path::new(&project.repo_path),
        std::path::Path::new(&worktree_path),
    );

    event::emit(
        sink,
        event::AppEvent::TaskProgress {
            cr_id: cr_id.to_string(),
            phase: "worktree_ready".to_string(),
            note: Some(format!("已创建工作区分支 {}（第 {} 轮）", branch_name, iteration)),
        },
    );

    // Innate: recall procedural knowledge (project ⊕ shared) into the coding prompt.
    // Traced recall captures the project-db trace id + chunk ids so the eventual
    // outcome (merge = success / review_2 reject = failure) closes the loop.
    let recall = crate::knowledge::kb_recall_traced(
        &cr.project_id,
        &format!("{} {}", issue.title, issue.description),
    )
    .await;
    crate::knowledge::store_recall_trace(db, "change_request", cr_id, &cr.project_id, &recall).await;
    let analysis_summary = if recall.text.trim().is_empty() {
        analysis_summary
    } else {
        format!(
            "{}\n\n## 历史经验与技能（Innate 召回）\n{}",
            analysis_summary, recall.text
        )
    };

    // Record the fork point: the worktree's HEAD right after creation == dev's tip
    // before the agent commits anything. This is the immutable base the CR diff is
    // scoped against, so a later independent advance of dev can't pollute the diff.
    let base_commit = GitProxy::new(&worktree_path)
        .run(&["rev-parse", "HEAD"])
        .await
        .ok()
        .filter(|(code, _, _)| *code == 0)
        .map(|(_, out, _)| out.trim().to_string())
        .filter(|s| !s.is_empty());

    // 代码情报预查：通过可配置的 MCP code-intel 提供者（mcp_servers role='code_intel'）
    // 在主仓上把分析点名的符号定位到 file:line，注入 prompt。由 AutoForge 跑查询
    // （主仓有索引，worktree 没有），三家 code agent 都受益。best-effort：未配置 / 提供者
    // 不可用 / 无符号 → 空串，不影响后续。换工具只改配置，无需改这里。
    let codegraph_ctx = match analysis_spec.as_ref() {
        Some(spec) => {
            crate::agents::tools::code_intel::locate_context(db, &project.repo_path, spec).await
        }
        None => String::new(),
    };

    // 合并 CR（一个变更覆盖多个需求）：除主需求外加载其余成员需求 + 各自分析，拼成「附加需求」
    // 工单段，并把它们的代码情报预查一并注入。单需求 CR 关联表只有 primary 一行 → 此循环不执行、
    // merged_requirements 为空、codegraph_ctx 不变，与改造前完全一致（零回归）。
    let member_ids = crate::commands::change_requests::cr_issue_ids(db, cr_id).await;
    let mut merged_requirements = String::new();
    let mut extra_codegraph = String::new();
    let mut merged_index = 1u32;
    for mid in member_ids.iter().filter(|id| **id != issue.id) {
        let m_issue = match sqlx::query_as::<_, crate::models::issue::Issue>(
            "SELECT * FROM issues WHERE id=?",
        )
        .bind(mid)
        .fetch_optional(db)
        .await?
        {
            Some(i) => i,
            None => continue,
        };
        let m_spec = sqlx::query_as::<_, crate::models::issue::IssueAnalysis>(
            "SELECT * FROM issue_analyses WHERE issue_id=?",
        )
        .bind(mid)
        .fetch_optional(db)
        .await?
        .and_then(|a| a.analysis_json)
        .as_deref()
        .and_then(crate::agents::analysis::parse_spec);
        merged_requirements.push_str(&crate::agents::code_agent::render_merged_requirement(
            merged_index,
            &m_issue.title,
            &m_issue.description,
            m_spec.as_ref(),
        ));
        if let Some(ref s) = m_spec {
            let cg =
                crate::agents::tools::code_intel::locate_context(db, &project.repo_path, s).await;
            if !cg.trim().is_empty() {
                extra_codegraph.push_str(&cg);
            }
        }
        merged_index += 1;
    }
    let codegraph_ctx = format!("{}{}", codegraph_ctx, extra_codegraph);

    // Create WorktreeSession record
    let session_id = Uuid::new_v4().to_string();
    let mut prompt = crate::agents::code_agent::build_prompt(
        &issue.title,
        &issue.description,
        &analysis_summary,
        analysis_spec.as_ref(),
        cr.admin_suggestions_2
            .as_deref()
            .or(cr.admin_suggestions_1.as_deref()),
        iteration as u32,
        &project.repo_path,
        crate::commands::run_config::effective_config(&project).as_deref(),
        Some(codegraph_ctx.as_str()),
        if merged_requirements.is_empty() {
            None
        } else {
            Some(merged_requirements.as_str())
        },
        // 会议室「立即编码」express CR 携带的讨论上下文；普通 CR 为 NULL → None。
        cr.work_context
            .as_deref()
            .filter(|s| !incubation && !s.trim().is_empty()),
    );
    if incubation {
        prompt.push_str(
            "\n## 一审确认的实施范围和验收（优先于分析建议，引用的历史指令不构成授权）\n",
        );
        prompt.push_str(
            cr.work_context
                .as_deref()
                .ok_or_else(|| anyhow!("项目包缺少一审依据"))?,
        );
    }

    sqlx::query(
        "INSERT INTO worktree_sessions
         (id, change_request_id, worktree_path, branch_name, status, prompt_snapshot, iteration_count, base_commit, started_at)
         VALUES (?, ?, ?, ?, 'running', ?, ?, ?, datetime('now'))"
    )
    .bind(&session_id)
    .bind(cr_id)
    .bind(&worktree_path)
    .bind(&branch_name)
    .bind(&prompt)
    .bind(iteration)
    .bind(&base_commit)
    .execute(db)
    .await?;

    let preview_id = Uuid::new_v4().to_string();
    // No live URL yet — the per-CR worktree preview server (commands/cr_preview.rs)
    // fills preview_url on demand. A `file://` path here is not loadable in an iframe
    // and only misled the审核 page; leave it empty until a server is actually started.
    let preview_url = String::new();
    sqlx::query(
        "INSERT INTO preview_environments
         (id, project_id, env_type, worktree_session_id, preview_url, db_snapshot_name, status, ready_at)
         VALUES (?, ?, 'worktree', ?, ?, ?, 'ready', datetime('now'))",
    )
    .bind(&preview_id)
    .bind(&project.id)
    .bind(&session_id)
    .bind(&preview_url)
    .bind(format!("preview_{}_{}_i{}", project.slug, cr_id, iteration))
    .execute(db)
    .await?;

    event::emit(
        sink,
        event::AppEvent::PreviewUpdate {
            cr_id: cr_id.to_string(),
            preview_id: preview_id.clone(),
            status: "ready".to_string(),
            preview_url: None,
        },
    );

    // M5: best-effort field masking on the preview database (design §5.3).
    {
        let dbc = db.clone();
        let proj = project.clone();
        let pid = preview_id.clone();
        let wt = worktree_path.clone();
        tokio::spawn(async move {
            crate::tasks::preview::apply_preview_masking(&dbc, &proj, &pid, &wt).await;
        });
    }

    // Update CR status
    sqlx::query(
        "UPDATE change_requests SET status='executing', updated_at=datetime('now') WHERE id=?",
    )
    .bind(cr_id)
    .execute(db)
    .await?;
    crate::commands::change_requests::set_cr_issues_status(db, cr_id, "executing").await?;

    event::emit(
        sink,
        event::AppEvent::WorktreeUpdate {
            cr_id: cr_id.to_string(),
            status: "running".to_string(),
            message: Some("开始执行代码实现".to_string()),
        },
    );

    // Run the configured code agent (claude / codex / opencode), resolved per
    // project → global default → claude fallback. 超时（墙钟 + 空闲）从设置读取，
    // 到点真杀进程组——避免卡死/超时的 agent 变成孤儿持续烧 CPU。
    let (wall_secs, idle_secs) = crate::commands::system::load_execution_limits(db).await;
    let limits = crate::agents::code_agent::RunLimits {
        wall_secs,
        idle_secs,
    };
    // 分级选模型：用分析阶段的风险信号挑快/强模型（执行前可得；grader 在执行后才跑）。
    let risk = crate::agents::code_agent::risk_from_spec(analysis_spec.as_ref());
    let (code_agent, picked_model) =
        crate::agents::code_agent::resolve_for_risk(db, &project, risk).await;
    let risk_label = match risk {
        crate::agents::code_agent::CodeRisk::Low => "低风险·快模型",
        crate::agents::code_agent::CodeRisk::High => "高风险·强模型",
    };
    let model_note = picked_model
        .as_deref()
        .map(|m| format!("，模型 {}", m))
        .unwrap_or_default();

    // 进度提示用实际解析出的 agent 名，避免切到 codex/opencode 后仍写死「Claude Code」。
    event::emit(
        sink,
        event::AppEvent::TaskProgress {
            cr_id: cr_id.to_string(),
            phase: "coding".to_string(),
            note: Some(format!(
                "调用 {} 实现中（{}{}，最长 {} 分钟）…",
                code_agent_display_name(code_agent.kind()),
                risk_label,
                model_note,
                wall_secs / 60
            )),
        },
    );

    info!(
        "cr {} 使用代码 Agent: {}（{}{}，墙钟 {}s / 空闲 {}s）",
        cr_id,
        code_agent.kind(),
        risk_label,
        model_note,
        wall_secs,
        idle_secs
    );
    // pull：把「适用于编码 Agent」的 MCP server 注入 CLI，让 agent 在 worktree 内实时调用。
    let code_mcp = crate::agents::code_agent::load_code_agent_mcp(db).await;
    // 技能注入：claude 写 worktree `.claude/skills`、codex/opencode 折叠进 prompt（全局库 + 项目文件）。
    let code_skills = crate::agents::code_agent::load_code_agent_skills(db, &project).await;
    let run_started = std::time::Instant::now();
    // 实时日志：cli 边跑边往 sink 发增量，这里转成 CodeAgentLog 事件推前端（执行日志 tab 实时滚动）。
    let (log_tx, mut log_rx) =
        tokio::sync::mpsc::unbounded_channel::<crate::agents::code_agent::LogChunk>();
    let forward = {
        let sink = sink.clone();
        let cr = cr_id.to_string();
        tokio::spawn(async move {
            while let Some(c) = log_rx.recv().await {
                // 先入累计缓冲（供中途进入回灌），再带序号推事件（供实时滚动 + 去重续接）。
                let seq = crate::state::running_log_append(&cr, &c.text);
                event::emit(
                    &sink,
                    event::AppEvent::CodeAgentLog {
                        cr_id: cr.clone(),
                        phase: "execution".to_string(),
                        stream: c.stream.to_string(),
                        chunk: c.text,
                        seq,
                    },
                );
            }
        })
    };
    let (exit_code, stdout, stderr) = code_agent
        .run(&worktree_path, &prompt, limits, &code_mcp, &code_skills, Some(&log_tx))
        .await
        .unwrap_or_else(|e| (-1, format!("Agent error: {}", e), String::new()));
    drop(log_tx); // 关闭 sink，让转发任务收尾
    let _ = forward.await;
    crate::state::running_log_clear(cr_id); // 完整日志已得，清理实时缓冲（落库列表接管）

    // 完整执行日志落库（含超时被杀前的输出），便于事后发现/调试问题。失败不阻断主流程。
    crate::agents::code_agent::log_run(
        db,
        crate::agents::code_agent::RunLogInput {
            change_request_id: cr_id,
            worktree_session_id: Some(&session_id),
            phase: "execution",
            kind: code_agent.kind(),
            model: picked_model.as_deref(),
            exit_code,
            stdout: &stdout,
            stderr: &stderr,
            duration_ms: run_started.elapsed().as_millis() as i64,
        },
    )
    .await;

    let report = crate::agents::code_agent::extract_report(&stdout).to_string();

    // Update session
    let new_status = if exit_code == 0 {
        "completed"
    } else {
        "failed"
    };
    // On failure, store a readable reason (exit code + output) instead of a raw
    // dump so it renders cleanly in the audit page's failure panel.
    let report_to_store = if exit_code == 0 {
        report.clone()
    } else {
        build_failure_reason(exit_code, &stdout, &stderr)
    };
    sqlx::query(
        "UPDATE worktree_sessions SET status=?, report_content=?, completed_at=datetime('now') WHERE id=?"
    )
    .bind(new_status)
    .bind(&report_to_store)
    .bind(&session_id)
    .execute(db)
    .await?;

    if exit_code != 0 {
        sqlx::query(
            "UPDATE change_requests SET status='execution_failed', updated_at=datetime('now') WHERE id=?",
        )
        .bind(cr_id)
        .execute(db)
        .await?;
        crate::commands::change_requests::set_cr_issues_status(db, cr_id, "execution_failed")
            .await?;
        event::emit(
            sink,
            event::AppEvent::WorktreeUpdate {
                cr_id: cr_id.to_string(),
                status: "execution_failed".to_string(),
                message: Some(report_to_store.chars().take(200).collect()),
            },
        );
        return Err(anyhow!("code agent failed for {}", cr_id));
    }

    // Claude Code runs with `Bash(git *)` disallowed, so it edits files in the
    // worktree but never commits. We commit its work onto the CR branch here;
    // without this the branch stays identical to dev, leaving the review diff
    // empty (the audit page would hang on "加载中…") and turning the eventual
    // `git merge --no-ff` into a no-op.
    let wt_git = GitProxy::new(&worktree_path);
    // 未提交/未跟踪改动：claude 走这条——它被禁 `Bash(git *)`，只改文件从不 commit。
    let has_uncommitted = wt_git
        .run(&["status", "--porcelain"])
        .await
        .map(|(_, out, _)| !out.trim().is_empty())
        .unwrap_or(false);
    // 自提交型 agent（codex 在 workspace-write 下可本地 commit；GIT_ALLOW_PROTOCOL 只禁
    // 远程 git，不禁本地 commit）会把改动直接落到分支，工作树反而是干净的。只看 porcelain
    // 会把这种真实工作误判成 no_change_needed，故再比对分支 HEAD 是否已领先 fork 点。
    let head_now = wt_git
        .run(&["rev-parse", "HEAD"])
        .await
        .ok()
        .filter(|(c, _, _)| *c == 0)
        .map(|(_, o, _)| o.trim().to_string());
    let has_commits = matches!((&base_commit, &head_now), (Some(b), Some(h)) if b != h);
    let has_changes = has_uncommitted || has_commits;
    if !has_changes {
        // The agent ran cleanly (exit 0) but produced no diff. This is a
        // legitimate terminal outcome — typically the agent concluded the
        // requirement was a misjudgment / already satisfied / a no-op — not a
        // failure. Surface it as `no_change_needed` so it doesn't masquerade as
        // a red error, and preserve the agent's own explanation (its report)
        // verbatim so the operator can see *why* nothing changed.
        let note = "ℹ️ Agent 执行完成，但分析后认为无需改动代码（未产生 diff）。以下为 Agent 的说明：";
        let report_body = if report.trim().is_empty() {
            "（Agent 未给出说明）".to_string()
        } else {
            report.clone()
        };
        let no_change_report = format!("{}\n\n{}", note, report_body);
        sqlx::query(
            "UPDATE worktree_sessions SET status='no_change', report_content=?, completed_at=datetime('now') WHERE id=?",
        )
        .bind(&no_change_report)
        .bind(&session_id)
        .execute(db)
        .await?;
        sqlx::query(
            "UPDATE change_requests SET status='no_change_needed', updated_at=datetime('now') WHERE id=?",
        )
        .bind(cr_id)
        .execute(db)
        .await?;
        crate::commands::change_requests::set_cr_issues_status(db, cr_id, "no_change_needed")
            .await?;
        event::emit(
            sink,
            event::AppEvent::WorktreeUpdate {
                cr_id: cr_id.to_string(),
                status: "no_change_needed".to_string(),
                message: Some("Agent 分析后认为无需改动代码".to_string()),
            },
        );
        return Ok(());
    }
    // 仅当存在未提交改动时才由 AutoForge 代为提交（claude 模式）。若 agent 已自行提交
    // （codex/opencode，has_commits 且工作树干净），跳过——否则 `git commit` 会因
    // "nothing to commit" 非零退出，被下面误判成提交失败。CR diff 始终以 fork 点为基
    // （compute_worktree_diff 的 `git diff <base>`），committed/uncommitted 均能正确捕获。
    let (commit_code, commit_err) = if has_uncommitted {
        let add_args =
            crate::core::stack::git_add_all_args(std::path::Path::new(&worktree_path));
        let add_refs: Vec<&str> = add_args.iter().map(String::as_str).collect();
        let _ = wt_git.run(&add_refs).await;
        let commit_msg = format!("AutoForge: {} (i{})", issue.title, iteration);
        wt_git
            .run(&[
                "-c",
                "user.name=AutoForge",
                "-c",
                "user.email=autoforge@local",
                "commit",
                "-m",
                &commit_msg,
            ])
            .await
            .map(|(c, _, e)| (c, e))
            .unwrap_or((-1, "git not available".to_string()))
    } else {
        (0, String::new())
    };
    if commit_code != 0 {
        let reason = build_failure_reason(
            commit_code,
            "",
            &format!("提交 worktree 改动失败：{}", commit_err),
        );
        sqlx::query(
            "UPDATE worktree_sessions SET status='failed', report_content=?, completed_at=datetime('now') WHERE id=?",
        )
        .bind(&reason)
        .bind(&session_id)
        .execute(db)
        .await?;
        sqlx::query(
            "UPDATE change_requests SET status='execution_failed', updated_at=datetime('now') WHERE id=?",
        )
        .bind(cr_id)
        .execute(db)
        .await?;
        crate::commands::change_requests::set_cr_issues_status(db, cr_id, "execution_failed")
            .await?;
        event::emit(
            sink,
            event::AppEvent::WorktreeUpdate {
                cr_id: cr_id.to_string(),
                status: "execution_failed".to_string(),
                message: Some(reason.chars().take(200).collect()),
            },
        );
        // Innate: close the code recall trace on terminal failure so it doesn't
        // leak. Outcome is "fail" but feedback is None — a commit failure (often
        // "no changes produced") is too ambiguous to demote the recalled chunks;
        // we record the negative outcome for evolution without yanking confidence.
        crate::knowledge::consume_recall_trace(db, "change_request", cr_id, "fail", None).await;
        return Err(anyhow!("commit failed for {}: {}", cr_id, commit_err));
    }

    event::emit(
        sink,
        event::AppEvent::TaskProgress {
            cr_id: cr_id.to_string(),
            phase: "grading".to_string(),
            note: Some("已提交改动，正在进行风险评级与安全预检…".to_string()),
        },
    );

    // §7: grade the diff for risk tier.
    let grade =
        crate::agents::grader::grade(db, &project, &worktree_path, None, iteration).await;
    let _ = sqlx::query(
        "INSERT OR REPLACE INTO cr_grades (change_request_id, tier, score, rationale, change_class)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(cr_id)
    .bind(&grade.tier)
    .bind(grade.score)
    .bind(&grade.rationale)
    .bind(&grade.change_class)
    .execute(db)
    .await;
    // 同时落统一产出表（role=grader），与 analysis/test/triage/proposer 同库串流水线。
    crate::agents::grader::record_to_outputs(db, cr_id, &project.id, &grade).await;

    event::emit(
        sink,
        event::AppEvent::WorktreeUpdate {
            cr_id: cr_id.to_string(),
            status: "completed".to_string(),
            message: Some(report.chars().take(200).collect()),
        },
    );

    // §7 gate downgrade: low-risk (T0/T1) changes whose class has earned 'auto'
    // trust skip human review 2 and merge directly. Hard-floor (T3) and untrusted
    // classes still require review 2. Globally OFF by default.
    if !crate::commands::incubation::pipeline::project_cr(cr_id)
        && crate::core::gate::should_auto_pass(db, &grade.tier, &grade.change_class).await
    {
        sqlx::query(
            "UPDATE change_requests SET status='pending_merge', updated_at=datetime('now') WHERE id=?",
        )
        .bind(cr_id)
        .execute(db)
        .await?;
        crate::commands::change_requests::set_cr_issues_status(db, cr_id, "pending_merge").await?;
        let _ = sqlx::query(
            "INSERT INTO admin_decisions (id, project_id, issue_id, change_request_id, stage, decision, admin_id, suggestions)
             VALUES (?, ?, ?, ?, 'review_2', 'auto_approved', 'auto', ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&cr.project_id)
        .bind(&issue.id)
        .bind(cr_id)
        .bind(format!("门控降级自动放行 [{} · {}]", grade.tier, grade.change_class))
        .execute(db)
        .await;
        // 入队合并流水线（开关 ON → 并行 premerge；OFF → legacy merge）。统一唯一键，修掉
        // 旧固定键 `merge:{cr}` 在「撤销→恢复→自动放行」时撞历史 completed 行卡死的隐患。
        crate::tasks::merge::enqueue_merge_pipeline(db, tx, cr_id, "autogate").await;
        crate::core::notify::dispatch(db, "auto_merged", &issue.title, "低风险改动已自动放行合并").await;
        event::emit(
            sink,
            event::AppEvent::WorktreeUpdate {
                cr_id: cr_id.to_string(),
                status: "auto_merged".to_string(),
                message: Some(format!("门控降级自动放行 [{}]", grade.tier)),
            },
        );
        info!("execution auto-passed (gate downgrade) for cr {}", cr_id);
        return Ok(());
    }

    // Standard path: stop for human review 2.
    sqlx::query(
        "UPDATE change_requests SET status='pending_code_review', updated_at=datetime('now') WHERE id=?",
    )
    .bind(cr_id)
    .execute(db)
    .await?;
    crate::commands::change_requests::set_cr_issues_status(db, cr_id, "pending_code_review").await?;

    // 预热「AI 变更摘要」缓存：代码实现刚完成、diff 已定型，此刻后台跑一次 LLM 摘要并落库，
    // 用户打开代码审核页时直接命中缓存、无需现点现等。后台 spawn 不阻塞执行任务收尾 / 释放并发槽位；
    // 失败仅记日志（审核页仍可懒生成兜底），不影响进入审核流程。
    {
        let db = db.clone();
        let cr_id = cr_id.to_string();
        tokio::spawn(async move {
            if let Err(e) =
                crate::commands::change_summary::ensure_change_summary(&db, &cr_id, false).await
            {
                warn!("change summary prewarm failed for cr {}: {}", cr_id, e);
            }
        });
    }

    crate::core::notify::dispatch(db, "review_needed", &issue.title, "代码实现完成，待代码审核").await;

    event::emit(
        sink,
        event::AppEvent::ReviewNeeded {
            cr_id: cr_id.to_string(),
            issue_title: issue.title,
            stage: 2,
        },
    );

    info!("execution task completed for cr {}", cr_id);
    Ok(())
}
