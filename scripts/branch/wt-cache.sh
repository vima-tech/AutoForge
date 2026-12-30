#!/usr/bin/env bash
# 由 wt-new 调用。已有文件、其他仓库或依赖不匹配时不改动。
set -eu
main=$1
wt=$2
[ "${AUTOFORGE_SHARE_CACHE:-1}" = 1 ] || exit 0
link_cache() {
  local rel=$1
  [ -d "$main/$rel" ] && [ ! -L "$main/$rel" ] || return 0
  [ ! -e "$wt/$rel" ] && [ ! -L "$wt/$rel" ] || return 0
  git -C "$wt" check-ignore -q -- "$rel" || return 0
  ln -s "$main/$rel" "$wt/$rel" && echo "  复用 $rel" >&2
}
if cmp -s "$main/package-lock.json" "$wt/package-lock.json" &&
   cmp -s "$main/package.json" "$wt/package.json"; then
  link_cache node_modules
fi
if [ -z "${CARGO_TARGET_DIR:-}" ] && [ ! -L "$wt/src-tauri" ] &&
   cmp -s "$main/src-tauri/Cargo.lock" "$wt/src-tauri/Cargo.lock"; then
  link_cache src-tauri/target
fi
