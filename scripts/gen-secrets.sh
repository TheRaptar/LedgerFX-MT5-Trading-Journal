#!/usr/bin/env bash
# Generates the three Worker secrets and the backup encryption key pair ON YOUR COMPUTER. Nothing is sent anywhere.
# Usage: bash scripts/gen-secrets.sh   (needs openssl; age-keygen is optional: sudo apt install age / brew install age)
set -euo pipefail
r() { openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_'; }
echo "CREDENTIAL_ENCRYPTION_KEY=$(r)"
echo "SESSION_SIGNING_SECRET=$(r)"
echo "WORKER_TOKEN=$(r)      # sync runner (GitHub + Cloudflare)"
echo "BACKUP_TOKEN=$(r)      # backup job only (Oracle VM + Cloudflare); never put it in GitHub"
echo
echo "Set each one with:  npx wrangler secret put NAME   (paste the value when asked). Keep a copy in a password manager:"
echo "LOSING CREDENTIAL_ENCRYPTION_KEY makes every stored MT5 password unreadable (users would reconnect)."
if command -v age-keygen >/dev/null; then
  echo; echo "Backup key pair (store backup-private.key OFFLINE, e.g. password manager; put only the age1... line in the VM .env):"
  age-keygen -o backup-private.key 2>&1 | sed 's/^/  /'
fi
