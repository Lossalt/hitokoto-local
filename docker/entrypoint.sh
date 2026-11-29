#!/bin/sh
#
# 以 PUID/PGID 运行容器里的进程：
#   1. 首次启动时，用镜像内置句库填充空的数据目录；
#   2. 把数据目录交给 PUID/PGID，宿主机上就能直接编辑 ./data；
#   3. 降权后 exec 主进程（node server.js）。
#
# 如果 compose 里已经指定了 user:，直接 exec，不再碰权限。
set -eu

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DATA_FILE="${DATA_FILE:-/app/data/hitokoto.json}"
DATA_DIR="$(dirname "$DATA_FILE")"

if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

mkdir -p "$DATA_DIR"

if [ ! -f "$DATA_FILE" ] && [ -f /app/seed/hitokoto.json ]; then
  echo "[entrypoint] 数据目录为空，复制内置句库到 $DATA_FILE"
  cp /app/seed/hitokoto.json "$DATA_FILE"
fi

chown -R "$PUID:$PGID" "$DATA_DIR" 2>/dev/null || true

exec su-exec "$PUID:$PGID" "$@"
