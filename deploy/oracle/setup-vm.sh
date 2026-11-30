#!/usr/bin/env bash
# Run ONCE on the Oracle VM after cloud-init finished:  sudo bash /opt/ledgerfx/deploy/oracle/setup-vm.sh <git-url>
# Creates a read-only deploy key for the private repository and prints the PUBLIC key for you to add on GitHub.
set -euo pipefail
repo="${1:?usage: setup-vm.sh git@github.com:TheRaptar/LedgerFX-MT5-Trading-Journal.git}"
install -d -m 700 /root/.ssh
[ -f /root/.ssh/ledgerfx_deploy ] || ssh-keygen -t ed25519 -N '' -C "ledgerfx-oracle-deploy" -f /root/.ssh/ledgerfx_deploy >/dev/null
ssh-keyscan -t ed25519 github.com >> /root/.ssh/known_hosts 2>/dev/null
cat > /root/.ssh/config <<CFG
Host github.com
  IdentityFile /root/.ssh/ledgerfx_deploy
  IdentitiesOnly yes
CFG
echo
echo "Add this PUBLIC key at GitHub > repository > Settings > Deploy keys > Add deploy key (leave 'Allow write access' OFF):"
echo; cat /root/.ssh/ledgerfx_deploy.pub; echo
read -r -p "Press Enter once the key is added... " _
if [ ! -d /opt/ledgerfx/.git ]; then git clone "$repo" /opt/ledgerfx; fi
cd /opt/ledgerfx/deploy/oracle
[ -f .env ] || { cp .env.example .env; chmod 600 .env; }
systemctl daemon-reload
systemctl enable --now ledgerfx-update.timer
echo "Now edit /opt/ledgerfx/deploy/oracle/.env, then run: docker compose up -d --build"
