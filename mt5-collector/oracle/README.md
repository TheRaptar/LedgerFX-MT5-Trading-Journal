# Oracle / Linux host probe for MT5 under Wine

`mt5_host_probe.sh` is a **read-only** check that answers one question: can this Linux machine
realistically host one MT5 terminal under Wine?

It installs nothing, uses no `sudo`, reads no passwords or tokens and sends no data anywhere.
The only network traffic is two HTTP HEAD requests, to the MetaQuotes and WineHQ download hosts,
to confirm they are reachable.

```bash
# on the Oracle VM
curl -fsSLO https://raw.githubusercontent.com/TheRaptar/LedgerFX-MT5-Trading-Journal/main/mt5-collector/oracle/mt5_host_probe.sh
less mt5_host_probe.sh      # read it first
bash mt5_host_probe.sh
```

The full report includes process and container names. For a minimal report, run `bash mt5_host_probe.sh --summary` instead: this skips process/container names and external connectivity checks. Share only architecture, CPU sample, memory/swap, disk capacity and verdict. No passwords or tokens.

## One-terminal pilot (not yet validated on Oracle)

The Ubuntu image size is not the VM's free disk space. Use the `Disk` and
`Memory and swap` sections of the host probe. On the 1 GB x86 Micro, keep
the current managed collector running and treat the Wine terminal as a trial,
not as a replacement. Do not stop backups or add a second terminal to make the
trial pass. A 500 MB available-memory warning in the probe is a heuristic.

1. Run the host probe while the VM is doing its usual work. If already short
   on RAM or regularly swapping, stop here. Do not install anything just to run
   the host probe.
2. Only after a healthy preflight, set up one isolated Wine prefix with the
   broker's MT5 desktop and x64 Windows Python. MetaQuotes publishes
   [Linux installation guidance](https://www.metatrader5.com/en/terminal/help/start_advanced/install_linux).
   Use Windows Python in that same prefix for the collector requirements, not
   Ubuntu Python. Open MT5 on the same Wine user/display and sign in with an
   Investor Password directly in MT5. Never paste MT5 or ingest credentials
   into an issue, terminal command or chat.
3. Run the credential-free IPC gate with the same prefix and display. For
   example, in Bash from the collector checkout, substitute the actual paths:

   ```bash
   export WINEPREFIX="$HOME/.mt5-pilot"
   PYTHON_EXE="$WINEPREFIX/drive_c/path/to/python.exe"
   MT5_EXE='C:\Program Files\MetaTrader 5\terminal64.exe'
   wine "$PYTHON_EXE" "$(winepath -w "$PWD/mt5-collector/oracle/wine_ipc_probe.py")" \
     --terminal-path "$MT5_EXE"
   ```

   This can start the named terminal, but does not send orders, read history,
   export account details, or push records. If it fails, keep managed sync.
   A passing result reports a disabled trading flag, not proof of the password
   type; confirm the Investor Password in the MT5 UI before continuing.
4. With manual investor confirmation, start the existing `collect_mt5.py`
   with `--session-policy investor_only --watch 30 --confirm-investor-session`
   and the existing per-account HTTPS ingest URL/token-file setup. Use a
   test account or staging target first. Observe available RAM, swap and CPU
   through initial history load and normal operation. Compare broker deal
   times with journal arrival and check for duplicates after a restart.
   The 30 seconds is the poll interval, not an arrival guarantee. Roll back
   by stopping the pilot collector and terminal only; keep managed sync.

## If the pilot is too tight

- Keep scheduled managed sync as the no-PC fallback; it is not real time.
- If available within your Always Free quota and storage, an isolated second
  x86 Micro can separate the pilot from backups, but it still has 1 GB RAM.
  Use Ampere A1 for native ARM services if helpful, not as a drop-in Wine host
  for Windows x86 MT5.
- If your broker provides supported read-only deal events or a streaming API
  for your account, evaluate that before writing an EA or buying Windows
  hosting. An event-driven EA also still needs a reliably running terminal.

## Local check (no terminal or broker)

```bash
python3 -m unittest discover -s mt5-collector/oracle -p 'test_*.py' -v
```

The IPC tests use a fake MT5 module. A passing test suite does not validate a
real Wine installation or live broker connection.
