#!/usr/bin/env bash
# 真正执行 land，只使用隔离的本地 bare 远端。
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
unset AUTOFORGE_DEV_BRANCH AUTOFORGE_WT_DIR AUTOFORGE_PRELAND_CMD CARGO_TARGET_DIR AUTOFORGE_SHARE_CACHE
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.org
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.org
repo="$root/my repo"
git init -q --bare "$root/origin"
git init -q -b dev "$repo"
mkdir -p "$repo/scripts" "$repo/node_modules" "$repo/src-tauri/target"
cp -R "$(dirname "$0")" "$repo/scripts/branch"
cd "$repo"
git remote add origin "$root/origin"
printf 'node_modules\nsrc-tauri/target\n.env\n' >.gitignore
touch package.json package-lock.json src-tauri/Cargo.lock node_modules/keep src-tauri/target/keep
git add .
git commit -qm initial
git push -q -u origin dev
new_tree() { bash scripts/branch/wt-new.sh "$1"; }
land_tree() { (cd "$1"; exec bash scripts/branch/land.sh); }
retry_clean() { bash scripts/branch/wt-clean.sh; }
other=$(new_tree untouched)
one=$(new_tree done)
test -L "$one/node_modules" && test -L "$one/src-tauri/target" || exit 1
git -C "$one" commit --allow-empty -qm done
land_tree "$one"
test ! -e "$one"
test -d "$other"
test -e node_modules/keep
test -e src-tauri/target/keep
test -z "$(git branch --list feat/done)"
two=$(new_tree protected)
echo secret >"$two/.env"
land_tree "$two"
test -f "$two/.env"
mv "$two/.env" "$two/file"
retry_clean
test -f "$two/file"
rm "$two/file"
mkdir -p "$two/dist"
echo unique >"$two/dist/experiment.rs"
echo dist/ >>"$(git rev-parse --git-common-dir)/info/exclude"
retry_clean
test -f "$two/dist/experiment.rs"
rm "$two/dist/experiment.rs"
rmdir "$two/dist"
echo modified >>"$two/package.json"
retry_clean
git -C "$two" restore package.json
git worktree lock "$two"
retry_clean
git worktree unlock "$two"
(cd "$two"; exec sleep 30) &
holder=$!
retry_clean
kill "$holder" || true
wait "$holder" || true
test -d "$two"
mv "$root/origin" "$root/offline"
if retry_clean; then exit 1; fi
test -d "$two"
mv "$root/offline" "$root/origin"
git -C "$two" commit --allow-empty -qm unpushed
retry_clean
test -d "$two"
land_tree "$two"
test ! -e "$two"
echo changed >>package-lock.json
echo changed >>src-tauri/Cargo.lock
three=$(new_tree different)
test ! -e "$three/node_modules"
test ! -e "$three/src-tauri/target"
test -d "$other"
echo "worktree checks passed"
