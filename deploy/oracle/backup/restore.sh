#!/usr/bin/env bash
# Restore ALL users from a backup into LedgerFX. Run on your own computer or the VM.
#   ./restore.sh <backup-file.tgz.age> <path-to-age-private-key> [store_name ...]
# The private key never leaves your machine. With no store names, every user in the backup is restored.
# Credentials only keep working when restored into the SAME store name (they are bound to it) - which is what this does.
set -euo pipefail
: "${LEDGERFX_URL:?}" "${WORKER_TOKEN:?}"
file="$1"; key="$2"; shift 2
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
age -d -i "$key" -o "$work/all.tgz" "$file"
tar -C "$work" -xzf "$work/all.tgz"
for f in "$work"/*.json; do
  store="$(basename "$f" .json)"
  if [ "$#" -gt 0 ] && ! printf '%s\n' "$@" | grep -qx "$store"; then continue; fi
  body="$(jq -c '{email: .user.emailNorm, userId: .user.userId, dump: .dump}' "$f")"
  printf '%s' "$body" | curl -fsS --max-time 300 -X POST -H "Authorization: Bearer $WORKER_TOKEN" -H 'Content-Type: application/json' \
    --data-binary @- "${LEDGERFX_URL%/}/api/worker/backup/import/$store" && echo " restored $store"
done
