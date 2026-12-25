#!/bin/sh
cd "$(dirname "$0")" || exit 1
if [ -x ./runtime/node ]; then
  exec ./runtime/node scripts/start.mjs
fi
if ! command -v node >/dev/null; then
  echo "源码启动需要 Node.js 22.13+。也可以使用包含运行环境的本地发行包。"
  exit 1
fi
exec node scripts/start.mjs
