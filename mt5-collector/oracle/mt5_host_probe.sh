#!/usr/bin/env bash
# CurrencyFied / LedgerFX: read-only host probe for "MT5 under Wine on Linux".
#
# Purpose: decide whether this machine (e.g. the Oracle Always Free VM) can realistically host
# one MT5 terminal under Wine, BEFORE anything is installed.
#
# What it does NOT do: install anything, change any setting, use sudo, read passwords or tokens,
# or send data anywhere. It only reads system information and makes two HEAD requests to check
# that the MetaQuotes and WineHQ download hosts are reachable.
#
# Usage:  bash mt5_host_probe.sh            (prints a report; safe to paste back into chat)
set -u

# Summary mode avoids process/container names and external reachability requests.
SUMMARY=0
case "${1:-}" in
  '') ;;
  --summary) SUMMARY=1 ;;
  *) echo 'Usage: bash mt5_host_probe.sh [--summary]' >&2; exit 2 ;;
esac

hr() { printf '\n== %s ==\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

echo "CurrencyFied MT5 host probe  $(date -u +%Y-%m-%dT%H:%M:%SZ)  (read-only)"

hr "OS and CPU"
. /etc/os-release 2>/dev/null && echo "OS: ${PRETTY_NAME:-unknown}"
ARCH=$(uname -m); echo "Architecture: $ARCH"
CORES=$(nproc 2>/dev/null || echo "?"); echo "Visible CPU cores: $CORES"
if [ "$SUMMARY" -eq 0 ]; then grep -m1 'model name' /proc/cpuinfo 2>/dev/null || true; fi
echo "Load average (1/5/15 min): $(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null)"
if have vmstat; then
  # 'st' (steal) shows CPU taken by the hypervisor; high values mean a throttled fractional OCPU.
  echo "CPU sample (3 x 1s; 'st' = steal):"; vmstat 1 3 | tail -4
fi

hr "Memory and swap"
MEM_TOTAL_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
MEM_AVAIL_MB=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
SWAP_TOTAL_MB=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
SWAP_FREE_MB=$(awk '/SwapFree/ {print int($2/1024)}' /proc/meminfo)
echo "RAM total: ${MEM_TOTAL_MB} MB   available now: ${MEM_AVAIL_MB} MB"
echo "Swap total: ${SWAP_TOTAL_MB} MB   free: ${SWAP_FREE_MB} MB"
if [ "$SUMMARY" -eq 0 ]; then
  echo "Top 8 processes by memory:"
  ps -eo pid,rss,comm --sort=-rss 2>/dev/null | head -9 | awk 'NR==1 {print; next} {printf "%s %6d MB %s\n", $1, $2/1024, $3}'
fi

hr "Disk"
if [ "$SUMMARY" -eq 1 ]; then
  df -h --output=size,used,avail,pcent / 2>/dev/null
else
  df -h / 2>/dev/null | tail -2
fi

if [ "$SUMMARY" -eq 0 ]; then

hr "Docker (what is already using this host)"
if have docker; then
  if docker ps >/dev/null 2>&1; then
    docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' 2>/dev/null
    echo "Running containers: $(docker ps -q | wc -l)"
  else
    echo "docker is installed but this user cannot talk to it (try: sudo docker stats --no-stream)"
  fi
else
  echo "docker not installed"
fi

hr "Wine availability (nothing is installed by this script)"
if have wine; then echo "wine already installed: $(wine --version 2>/dev/null)"; else echo "wine: not installed"; fi
if have dpkg; then
  echo "i386 architecture enabled: $(dpkg --print-foreign-architectures 2>/dev/null | grep -qx i386 && echo yes || echo no)"
fi
if have apt-cache; then
  echo "Ubuntu wine package candidate: $(apt-cache policy wine 2>/dev/null | awk '/Candidate/ {print $2}')"
fi
if have apt-get; then
  echo "Simulated install size (apt-get -s, no changes made):"
  apt-get -s install --no-install-recommends wine64 2>/dev/null | grep -E '^[0-9]+ upgraded|Need to get|After this operation' || echo "  (could not simulate; run with sudo if needed)"
fi
if have xvfb-run || have Xvfb; then echo "Xvfb (virtual display): installed"; else echo "Xvfb (virtual display): not installed"; fi

hr "Network reachability (HEAD requests only)"
if have curl; then
  for u in https://download.mql5.com/cdn/web/metaquotes.software.corp/mt5/mt5setup.exe https://dl.winehq.org/; do
    code=$(curl -sI -o /dev/null -m 15 -w '%{http_code}' "$u" 2>/dev/null)
    case "$code" in 2*|3*) echo "$u -> reachable ($code)";; *) echo "$u -> NOT reachable (${code:-no response})";; esac
  done
else
  echo "curl not installed; skipped"
fi

fi  # full probe only

hr "Verdict (rule of thumb, not a guarantee)"
VERDICT_OK=1
if [ "$ARCH" != "x86_64" ]; then
  echo "- NOT x86-64 ($ARCH): the Windows MT5 terminal needs x86 emulation on top of Wine. Treat as unproven."
  VERDICT_OK=0
fi
if [ "$MEM_TOTAL_MB" -lt 1900 ]; then
  echo "- RAM is ${MEM_TOTAL_MB} MB: one MT5 terminal is borderline, two are unlikely. Do not run a second terminal here."
  VERDICT_OK=0
fi
if [ "$MEM_AVAIL_MB" -lt 500 ]; then
  echo "- Only ${MEM_AVAIL_MB} MB available right now: do not start the trial yet. Keep existing backup and sync services running."
  VERDICT_OK=0
fi
if [ "$SWAP_TOTAL_MB" -gt 0 ] && [ "$MEM_TOTAL_MB" -lt 1900 ]; then
  echo "- Swap helps a first history download survive but will not make a slow CPU fast."
fi
if [ "$VERDICT_OK" -eq 1 ]; then
  echo "- No blocking limits found. A single-terminal trial is reasonable."
else
  echo "- Resource limits above mean a trial is a test, not a plan. Measure RAM during the first history sync."
fi
echo
echo "Done. Share only the architecture, memory/swap, CPU sample, disk capacity and verdict. Never share credentials."
