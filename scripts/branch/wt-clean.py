"""Only retire a linked checkout with a receipt from a successful land."""
import os
from pathlib import Path
import subprocess
import sys


def git(repo, *args):
    return subprocess.check_output(["git", "-C", repo, *args]).decode().removesuffix("\n")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def check_checkout(path, branch, sha):
    require(path.parent == root and path.resolve() == path and path.is_dir()
            and path != main and branch == "feat/" + path.name, "范围外工作树")
    require(Path(git(path, "rev-parse", "--path-format=absolute", "--git-common-dir")) == common
            and Path(git(path, "rev-parse", "--show-toplevel")) == path, "仓库不匹配")
    require(git(path, "branch", "--show-current") == branch
            and git(path, "rev-parse", "HEAD") == sha, "分支或提交已变动")
    admin = Path(git(path, "rev-parse", "--absolute-git-dir"))
    require(admin.parent == common / "worktrees" and admin.resolve() == admin, "无法确认工作树归属")
    return admin


def clean(path, branch, sha, admin, upstream):
    # An interactive shell, editor or preview can still be using an otherwise clean tree.
    busy = subprocess.run(["lsof", "-nP", "+D", path], capture_output=True, timeout=20)
    require(busy.returncode == 1 and not busy.stdout and not busy.stderr, "仍有进程占用或无法确认占用状态")
    require(check_checkout(path, branch, sha) == admin, "工作树注册已变")
    require(not any((admin / f).exists() for f in (
        "locked", "index.lock", "rebase-apply", "rebase-merge", "MERGE_HEAD", "sequencer",
        "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_START", "ORIG_HEAD.lock")), "已锁定或 Git 操作中")
    git(main, "merge-base", "--is-ancestor", sha, upstream)
    require(all(entry.startswith("H ") for entry in git(path, "ls-files", "-v", "-z").split("\0") if entry),
            "存在隐藏的索引变更或稀疏检出")
    status = git(path, "status", "--porcelain=v1", "-z", "--untracked-files=all",
                 "--ignored=matching", "--ignore-submodules=none")
    for item in status.split("\0"):
        if not item:
            continue
        rel = item[3:]
        require(item.startswith("!! ") and rel in ("node_modules", "src-tauri/target")
                and (path / rel).is_symlink() and os.readlink(path / rel) == str(main / rel),
                f"需保留本地文件 {item!r}")
    require(check_checkout(path, branch, sha) == admin, "清理前工作树已变")
    git(main, "worktree", "remove", "--", str(path))
    print(f"已清理 {path}")
    if git(main, "rev-parse", "refs/heads/" + branch) == sha:
        git(main, "branch", "-d", "--", branch)


common = Path(git(".", "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()
main = common.parent
dev = os.environ.get("AUTOFORGE_DEV_BRANCH") or "dev"
root = Path(os.environ.get("AUTOFORGE_WT_DIR") or str(main) + "-wt").absolute()
os.chdir(main)
records = git(main, "worktree", "list", "--porcelain", "-z").split("\0\0")
targets = []
for record in records:
    fields = dict(line.partition(" ")[::2] for line in record.split("\0"))
    path = Path(fields.get("worktree", ""))
    branch = fields.get("branch", "").removeprefix("refs/heads/")
    sha = fields.get("HEAD", "")
    if path.parent != root or branch != "feat/" + path.name or path == main:
        continue
    if len(sys.argv) > 1 and sys.argv[1:] != [str(path), branch, sha]:
        continue
    try:
        admin = check_checkout(path, branch, sha)
        receipt = admin / "autoforge-landed"
        proof = f"{dev}\0{branch}\0{sha}".encode()
        if len(sys.argv) > 1:
            receipt.unlink(missing_ok=True)
            with receipt.open("xb") as f:
                f.write(proof)
        if receipt.is_file() and not receipt.is_symlink() and receipt.read_bytes() == proof:
            targets.append((path, branch, sha, admin))
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print(f"保留 {path}，{error}", file=sys.stderr)

if targets:
    # Fetch failures never fall back to a stale remote-tracking ref.
    remote = "refs/remotes/origin/" + dev
    try:
        git(main, "fetch", "origin", "refs/heads/" + dev + ":" + remote)
        upstream = git(main, "rev-parse", "--verify", remote + "^{commit}")
    except (OSError, subprocess.SubprocessError):
        sys.exit("无法核实远端分支，已保留工作树")
    for target in targets:
        try:
            clean(*target, upstream)
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            print(f"清理未完成 {target[0]}，{error}", file=sys.stderr)
