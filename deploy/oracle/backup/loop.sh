#!/usr/bin/env bash
# Runs a backup shortly after start, then once every 24 hours.
set -u
while true; do
  /usr/local/bin/backup.sh || echo "backup failed at $(date -u +%FT%TZ)"
  sleep 86400
done
