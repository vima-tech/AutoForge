#!/usr/bin/env bash
# 手动重试已成功落地、上次因占用或本地文件而保留的工作树。
set -eu
exec python3 "$(dirname "$0")/wt-clean.py"
