mod agents;
mod commands;
mod core;
mod db;
mod intake;
mod knowledge;
mod models;
mod state;
mod tasks;

pub use state::AppState;

pub use commands::artifacts::delivery_artifact_path;
pub use commands::backup::backup_path;
pub use commands::conflicts::open_conflict_workspace;
pub use commands::issues::{export_issues, ExportIssuesQuery, IssueExportResult};
pub use core::event::{AppEvent, EventSink, SharedSink};
pub use core::rpc::{global_registry, Ctx, Principal, RpcError};
pub use intake::bulk::template_bytes;

use anyhow::Context;
use core::event::Events;
use std::{
    path::Path,
    sync::{Arc, OnceLock},
};

pub fn init_logging() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info,rmcp=warn")),
        )
        .init();
}

/// Paths, secrets and resource budgets are process-wide. Retain the lock until
/// process exit so a second runner cannot reap or requeue live jobs.
static DATA_LOCK: OnceLock<std::fs::File> = OnceLock::new();

pub async fn start(data_dir: &Path, output: SharedSink) -> anyhow::Result<Ctx> {
    std::fs::create_dir_all(data_dir)?;
    let data_dir = data_dir.canonicalize()?;
    let lock = std::fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(data_dir.join("runtime.lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock)
        .context("AutoForge data directory already in use or cannot be locked")?;
    DATA_LOCK
        .set(lock)
        .map_err(|_| anyhow::anyhow!("AutoForge Core already initialized"))?;
    let db_path = data_dir.join("autoforge.db").to_string_lossy().to_string();
    let path = |name: &str| data_dir.join(name).to_string_lossy().into_owned();
    state::init_worktrees_base(path("worktrees"));
    state::init_attachments_base(path("attachments"));
    state::init_materials_base(path("materials"));
    state::init_kb_base(path("kb"));
    state::init_backups_base(path("backups"));
    state::init_opendesign_base(path("opendesign"));
    core::secrets::init_secrets(path("master.key"));
    core::secrets::warm_up();

    let db = db::init(&db_path).await?;
    if let Err(error) = core::secrets::migrate_plaintext_secrets(&db).await {
        tracing::warn!("明文密钥迁移失败: {error}");
    }
    commands::projects::backfill_project_identities(&db).await;
    let (max_slots, pause_threshold, queue_strategy) =
        commands::system::load_concurrency_settings(&db)
            .await
            .map_err(anyhow::Error::msg)?;
    let concurrency = core::concurrency::ConcurrencyManager::new(max_slots, pause_threshold);
    concurrency.update_config(None, None, Some(queue_strategy));
    // In-flight executions are requeued below and will acquire their own slots.
    let pending: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM change_requests WHERE status='pending_code_review'",
    )
    .fetch_one(&db)
    .await?;
    concurrency.backfill(0, pending as usize);

    core::cpu_permits::init(commands::system::load_cpu_permits(&db).await);
    core::cpubudget::init(commands::system::load_cpu_budget_pct(&db).await);
    agents::llm::set_llm_concurrency(commands::system::load_llm_concurrency(&db).await);

    let sink: SharedSink = Arc::new(Events {
        db: db.clone(),
        output,
    });
    let job_tx = tasks::runner::start(db.clone(), sink.clone(), concurrency.clone());

    let webhook_handle = Arc::new(tokio::sync::Mutex::new(None));
    let autosupply_running = Arc::new(std::sync::atomic::AtomicBool::new(false));

    let state = Arc::new(AppState {
        db: db.clone(),
        job_tx: job_tx.clone(),
        concurrency,
        dev_servers: Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new())),
        webhook_handle: webhook_handle.clone(),
        asr_sessions: Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new())),
        autosupply_running: autosupply_running.clone(),
    });

    // Finish recovery before accepting new RPCs. Otherwise fresh jobs could be
    // reaped or requeued as if they belonged to the previous process.
    core::reaper::reap_orphans_under(&state::worktrees_base());
    commands::orchestration::fail_orphaned_conversation_tasks(&db).await;
    tasks::runner::recover_orphaned_reverts(&db).await;
    tasks::runner::requeue_orphaned_merges(&db, &job_tx).await;
    tasks::runner::requeue_orphaned_executions(&db, &job_tx).await;
    tasks::runner::requeue_orphaned_analyses(&db, &job_tx).await;

    // 主动巡检调度器（design §6.2 mode B）：每 24h 对活跃项目跑全量巡检
    let db_for_scan = db.clone();
    let tx_for_scan = job_tx.clone();
    let sink_for_scan = sink.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
            if let Ok(projects) =
                sqlx::query_as::<_, (String,)>("SELECT id FROM projects WHERE status='active'")
                    .fetch_all(&db_for_scan)
                    .await
            {
                for (pid,) in projects {
                    let _ = tasks::scan::run_proactive(
                        &db_for_scan,
                        &tx_for_scan,
                        sink_for_scan.as_ref(),
                        &pid,
                        "scheduled",
                    )
                    .await;
                }
            }
        }
    });

    // 工厂自喂料调度（design 阶段 C）：按 autosupply.interval_min 对活跃项目跑
    // 扫描 + proposer，产物全部进 triage 池（永不自动进流水线）。默认关闭。
    let db_for_supply = db.clone();
    let tx_for_supply = job_tx.clone();
    let sink_for_supply = sink.clone();
    let running_for_supply = autosupply_running;
    tokio::spawn(async move {
        use tasks::autosupply;
        loop {
            let cfg = autosupply::AutosupplyConfig::load(&db_for_supply).await;
            if !cfg.enabled {
                // 关闭时每分钟复查一次是否被重新开启（不睡满整个间隔）。
                tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                continue;
            }
            // 按「距上次实际运行已过多久」计算到下次触发的剩余时间，而非每次重启
            // 都重新睡满一个完整间隔——这样 dev 热重载/频繁重启不再清零计时器。
            let interval_secs = cfg.interval_min.max(5) * 60;
            let wait_secs = match autosupply::last_run_unix(&db_for_supply).await {
                Some(last) => {
                    let elapsed = (autosupply::now_unix() - last).max(0);
                    (interval_secs - elapsed).max(0)
                }
                None => 0, // 从未运行过 → 尽快补跑
            };
            // 即便已到期，也给启动留 20s 缓冲，避免开机瞬间与初始化抢资源。
            let secs = if wait_secs == 0 { 20 } else { wait_secs as u64 };
            tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
            // 醒来后重载配置（睡眠期间可能被关闭或改了间隔）。
            let cfg = autosupply::AutosupplyConfig::load(&db_for_supply).await;
            if cfg.enabled {
                // run_cycle 内部会在成功运行后写入 last_run_at。
                let _ = autosupply::run_cycle(
                    &db_for_supply,
                    &tx_for_supply,
                    sink_for_supply.as_ref(),
                    &cfg,
                    &running_for_supply,
                )
                .await;
            }
        }
    });

    // Innate 自成长驱动器：启动时同步事件阈值，并按间隔对活跃项目跑 evolve（蒸馏 + 整理）作为兜底。
    let db_for_kb = db.clone();
    tokio::spawn(async move {
        let settings = commands::knowledge::load_knowledge_settings(&db_for_kb).await;
        knowledge::set_evolve_threshold(settings.capture_threshold);
        // 启动时把统一配置（蒸馏 LLM + embedding）载入 in-process Innate，
        // 确保即使只在 DB 改过配置、未手动保存，Innate 也用上最新模型。
        knowledge::refresh_kb_models(&db_for_kb).await;
        loop {
            let hours = commands::knowledge::load_knowledge_settings(&db_for_kb)
                .await
                .evolve_interval_hours;
            if hours == 0 {
                // 定时器关闭：每小时复查一次配置是否被重新开启。
                tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
                continue;
            }
            tokio::time::sleep(std::time::Duration::from_secs(hours as u64 * 3600)).await;
            if let Ok(projects) =
                sqlx::query_as::<_, (String,)>("SELECT id FROM projects WHERE status='active'")
                    .fetch_all(&db_for_kb)
                    .await
            {
                for (pid,) in projects {
                    knowledge::kb_evolve(&pid).await;
                }
            }
            // 通用（跨项目）库也定期整理。
            knowledge::kb_evolve_shared().await;
        }
    });

    // 启动 webhook server（若配置中已启用）
    let db_for_wh = db.clone();
    let sink_for_wh = sink.clone();
    tokio::spawn(async move {
        if let Ok(cfg) = sqlx::query_as::<_, models::intake::IntakeConfig>(
            "SELECT * FROM intake_configs WHERE id='singleton'",
        )
        .fetch_one(&db_for_wh)
        .await
        {
            if cfg.webhook_enabled {
                let port = cfg.webhook_port as u16;
                let db_clone = db_for_wh.clone();
                let sink_clone = sink_for_wh.clone();
                let handle = tokio::spawn(async move {
                    if let Err(e) =
                        intake::webhook::start(port, db_clone, job_tx.clone(), sink_clone).await
                    {
                        tracing::error!("[webhook] server error: {}", e);
                    }
                });
                *webhook_handle.lock().await = Some(handle);
            }
        }
    });

    Ok(Ctx::new(state, sink, Principal::local_owner()))
}

pub fn shutdown() {
    core::reaper::kill_all();
}
