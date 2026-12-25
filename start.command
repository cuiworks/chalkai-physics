#!/bin/sh
cd "$(dirname "$0")" || exit 1
if [ ! -f scripts/start.mjs ]; then
  echo "请先完整解压 ChalkAI Physics，再双击解压目录中的 start.command。"
  exit 1
fi
if [ -x ./runtime/node ]; then
  exec ./runtime/node scripts/start.mjs
fi
# Finder may launch Terminal without the Homebrew path.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null; then
  echo "没有找到 Node.js。请从 https://nodejs.org/ 安装 Node.js 24，再双击 start.command。"
  echo "也可以使用自带运行环境的本机版，或直接打开单文件示范课。"
  exit 1
fi
exec node scripts/start.mjs
