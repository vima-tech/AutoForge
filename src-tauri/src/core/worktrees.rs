//! Git is the source of truth for linked checkouts, including those created outside the app.
use super::git::GitProxy;
use anyhow::{ensure, Result};
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub struct Checkout {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub locked: bool,
    pub stale: bool,
}

fn parse_list(raw: &str) -> Vec<Checkout> {
    // Git emits the primary checkout first. With -z even newlines are legal in paths.
    raw.split("\0\0")
        .skip(1)
        .filter_map(|record| {
            let mut fields = record.split('\0');
            let path = fields.next()?.strip_prefix("worktree ")?;
            let mut item = Checkout {
                path: path.into(),
                branch: String::new(),
                head: String::new(),
                locked: false,
                stale: false,
            };
            for field in fields {
                let (key, val) = field.split_once(' ').unwrap_or((field, ""));
                match key {
                    "HEAD" => item.head = val.into(),
                    "branch" => item.branch = val.strip_prefix("refs/heads/").unwrap_or(val).into(),
                    "locked" => item.locked = true,
                    "prunable" => item.stale = true,
                    _ => {}
                }
            }
            Some(item)
        })
        .collect()
}

pub async fn linked(repo: &GitProxy) -> Result<Vec<Checkout>> {
    let raw = repo
        .run_str(&["worktree", "list", "--porcelain", "-z"])
        .await?;
    Ok(parse_list(&raw))
}

// A real directory under target can contain local experiments. Only skip a known
// cache *link*, never an ignored subtree or an arbitrary symlink.
fn cache_link(repo: &Path, root: &Path, rel: &str) -> bool {
    if !matches!(
        rel,
        "node_modules" | "src-tauri/target" | "target" | "vendor"
    ) {
        return false;
    }
    let Ok(to) = root.join(rel).read_link() else {
        return false;
    };
    to == repo.join(rel)
        || (rel == "node_modules"
            && to.starts_with(crate::state::dep_cache_base())
            && to.ends_with("node_modules"))
}

pub async fn changes(repo: &GitProxy, path: &str) -> Result<Option<&'static str>> {
    let wt = GitProxy::new(path);
    let status = wt
        .run_str(&[
            "--no-optional-locks",
            "status",
            "--porcelain=v1",
            "-z",
            "--ignored=matching",
            "--untracked-files=normal",
            "--ignore-submodules=none",
        ])
        .await?;
    let mut ignored = false;
    for entry in status.split('\0').filter(|s| !s.is_empty()) {
        let Some(rel) = entry.strip_prefix("!! ") else {
            return Ok(Some("有未提交改动"));
        };
        if !cache_link(Path::new(&repo.repo_path), Path::new(path), rel) {
            ignored = true;
        }
    }
    Ok(ignored.then_some("有本地忽略文件"))
}

pub fn file_bytes(root: PathBuf) -> std::io::Result<u64> {
    let mut stack = vec![root];
    let mut total = 0;
    while let Some(dir) = stack.pop() {
        if !dir.symlink_metadata()?.is_dir() {
            continue;
        }
        for child in std::fs::read_dir(dir)? {
            let entry = child?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                stack.push(entry.path());
            } else if kind.is_file() {
                total += entry.metadata()?.len();
            }
        }
    }
    Ok(total)
}

#[cfg(unix)]
async fn ensure_idle(path: &Path) -> Result<()> {
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(15),
        tokio::process::Command::new("lsof")
            .args(["-nP", "+D"])
            .arg(path)
            .kill_on_drop(true)
            .output(),
    )
    .await??;
    ensure!(
        output.status.code() == Some(1) && output.stdout.is_empty() && output.stderr.is_empty(),
        "工作树被占用或无法确认占用状态"
    );
    Ok(())
}

#[cfg(not(unix))]
async fn ensure_idle(path: &Path) -> Result<()> {
    let root = path.to_path_buf();
    let busy = tokio::task::spawn_blocking(move || {
        sysinfo::System::new_all().processes().values().any(|p| {
            p.cwd().is_some_and(|cwd| cwd.starts_with(&root))
                || p.exe().is_some_and(|exe| exe.starts_with(&root))
        })
    })
    .await?;
    ensure!(!busy, "工作树被占用");
    Ok(())
}

// Only remove the checkout for the exact landed commit, or a retry still at the
// original fork point. Keep the original branch (squash does not preserve its ancestry).
pub async fn retire(repo: &GitProxy, path: &str, branch: &str, expected: &str) -> Result<()> {
    let root = Path::new(path);
    ensure!(
        root.parent() == Some(Path::new(&crate::state::worktrees_base()))
            && branch.starts_with("autoforge/")
            && !expected.is_empty()
            && root.symlink_metadata()?.is_dir(),
        "无法确认工作树归属"
    );
    ensure_idle(root).await?;
    ensure!(
        linked(repo).await?.iter().any(|w| w.path == path
            && w.branch == branch
            && w.head == expected
            && !w.locked
            && !w.stale),
        "工作树锁定或提交已改变"
    );
    let wt = GitProxy::new(path);
    let admin = PathBuf::from(wt.run_str(&["rev-parse", "--absolute-git-dir"]).await?);
    for name in [
        "index.lock",
        "rebase-apply",
        "rebase-merge",
        "MERGE_HEAD",
        "sequencer",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_START",
    ] {
        ensure!(!admin.join(name).try_exists()?, "Git 操作尚未结束");
    }
    let files = wt.run_str(&["ls-files", "-v", "-z"]).await?;
    ensure!(
        files.split_terminator('\0').all(|s| s.starts_with("H ")),
        "存在隐藏的索引状态"
    );
    if let Some(reason) = changes(repo, path).await? {
        anyhow::bail!(reason);
    }
    ensure!(
        wt.run_str(&["rev-parse", "HEAD"]).await? == expected,
        "提交已改变"
    );
    repo.run_str(&["worktree", "remove", "--", path]).await?;
    Ok(())
}

/// Only temporary integration branches are deleted. A failed check preserves both
/// the checkout and the branch, even if the push itself succeeded.
pub async fn retire_pushed(repo: &GitProxy, path: &str, branch: &str, pushed: &str) {
    if let Err(err) = retire(repo, path, branch, pushed).await {
        tracing::info!("推送完成，保留工作树 {path}: {err}");
        return;
    }
    let current = repo
        .run_str(&["rev-parse", "--verify", &format!("refs/heads/{branch}")])
        .await;
    if current.as_deref().ok() == Some(pushed) {
        if let Err(err) = repo.run_str(&["branch", "-d", "--", branch]).await {
            tracing::info!("保留临时分支 {branch}: {err}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[tokio::test]
    async fn refuse_changes_and_only_remove_the_pinned_checkout() -> Result<()> {
        use std::fs;
        let id = uuid::Uuid::new_v4();
        let main = std::env::temp_dir().join(format!("worktree-test-{id}"));
        let linked = PathBuf::from(crate::state::worktrees_base()).join(format!("test-{id}"));
        let path = linked.to_str().unwrap();
        fs::create_dir_all(&main)?;
        let repo = GitProxy::new(main.to_str().unwrap());
        repo.run_str(&["init", "-b", "dev"]).await?;
        fs::write(main.join(".gitignore"), ".env\nnode_modules\n")?;
        repo.run_str(&["add", ".gitignore"]).await?;
        repo.run_str(&[
            "-c",
            "user.name=test",
            "-c",
            "user.email=test@local",
            "commit",
            "-m",
            "base",
        ])
        .await?;
        let branch = "autoforge/test";
        let sha = repo.run_str(&["rev-parse", "HEAD"]).await?;
        repo.run_str(&["worktree", "add", "-b", branch, path])
            .await?;
        fs::create_dir(main.join("node_modules"))?;
        let shared = main.join("node_modules/file");
        fs::write(&shared, vec![0; 4096])?;
        std::os::unix::fs::symlink(main.join("node_modules"), linked.join("node_modules"))?;
        assert!(file_bytes(linked.clone())? < 4096);
        assert_eq!(changes(&repo, path).await?, None);
        assert!(retire(&repo, path, branch, "wrong").await.is_err());
        fs::write(linked.join(".env"), "local")?;
        assert!(retire(&repo, path, branch, &sha).await.is_err());
        fs::rename(linked.join(".env"), linked.join("draft"))?;
        assert_eq!(changes(&repo, path).await?, Some("有未提交改动"));
        fs::remove_file(linked.join("draft"))?;
        if crate::core::platform::has_executable("lsof") {
            retire(&repo, path, branch, &sha).await?;
            assert!(!linked.exists());
            assert!(shared.exists());
            assert_eq!(repo.run_str(&["rev-parse", branch]).await?, sha);
        } else {
            assert!(retire(&repo, path, branch, &sha).await.is_err());
            repo.run_str(&["worktree", "remove", path]).await?;
        }
        fs::remove_dir_all(main)?;
        Ok(())
    }

    #[test]
    fn paths_and_flags() {
        let items = parse_list("worktree /main\0HEAD a\0\0worktree /task one\n2\0HEAD b\0branch refs/heads/feat/foo\0locked reason\0\0worktree /missing\0HEAD c\0detached\0prunable stale\0\0");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].path, "/task one\n2");
        assert_eq!(items[0].branch, "feat/foo");
        assert!(items[0].locked && items[1].stale);
        assert!(items[1].branch.is_empty());
    }
}
