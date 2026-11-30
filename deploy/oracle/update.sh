#!/usr/bin/env bash
# Pull-based deploy: only the reviewed `main` branch is ever deployed. Nothing is pushed to this VM from outside.
set -euo pipefail
cd /opt/ledgerfx
git fetch -q origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  git reset -q --hard origin/main
  cd deploy/oracle
  profiles=""; grep -q '^ENABLE_STANDBY=1' .env 2>/dev/null && profiles="--profile standby"
  docker compose $profiles up -d --build
  docker image prune -f >/dev/null
fi
