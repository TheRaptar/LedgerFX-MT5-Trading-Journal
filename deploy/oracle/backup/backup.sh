#!/usr/bin/env bash
# Export every user from LedgerFX, encrypt with the PUBLIC age key, upload to Oracle Object Storage, prune old copies.
# Dumps contain trading data and still-encrypted MT5 credentials; without the offline private key they are unreadable.
set -euo pipefail
: "${LEDGERFX_URL:?}" "${BACKUP_TOKEN:?}" "${BACKUP_AGE_RECIPIENT:?}" "${OCI_BUCKET:?}" "${OCI_NAMESPACE:?}"
KEEP="${BACKUP_KEEP_DAYS:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="$(mktemp -d /work/run.XXXXXX)"; trap 'rm -rf "$WORK"' EXIT
api() { curl -fsS --max-time 120 -H "Authorization: Bearer $BACKUP_TOKEN" "${LEDGERFX_URL%/}$1"; }

users_json="$(api /api/worker/backup/users)"
count=0
echo "$users_json" | jq -c '.users[]' | while read -r u; do
  store="$(echo "$u" | jq -r .storeName)"
  api "/api/worker/backup/export/$store" \
    | jq -c --argjson u "$u" '{user:$u, dump:.}' > "$WORK/$store.json"
  count=$((count+1))
done
tar -C "$WORK" -czf "$WORK/all.tgz" $(cd "$WORK" && ls *.json 2>/dev/null) || { echo "no users to back up"; exit 0; }
age -r "$BACKUP_AGE_RECIPIENT" -o "$WORK/ledgerfx-$STAMP.tgz.age" "$WORK/all.tgz"
oci os object put --namespace-name "$OCI_NAMESPACE" --bucket-name "$OCI_BUCKET" \
  --name "daily/ledgerfx-$STAMP.tgz.age" --file "$WORK/ledgerfx-$STAMP.tgz.age" --force >/dev/null
echo "uploaded daily/ledgerfx-$STAMP.tgz.age ($(stat -c%s "$WORK/ledgerfx-$STAMP.tgz.age") bytes)"

# prune: delete objects older than KEEP days
cutoff="$(date -u -d "-$KEEP days" +%Y%m%dT%H%M%SZ)"
oci os object list --namespace-name "$OCI_NAMESPACE" --bucket-name "$OCI_BUCKET" --prefix daily/ --all 2>/dev/null \
  | jq -r '.data[]?.name' | while read -r name; do
      ts="${name#daily/ledgerfx-}"; ts="${ts%.tgz.age}"
      if [[ "$ts" < "$cutoff" ]]; then oci os object delete --namespace-name "$OCI_NAMESPACE" --bucket-name "$OCI_BUCKET" --name "$name" --force; fi
    done
