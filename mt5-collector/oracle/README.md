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

Paste the output back into the chat. It reports architecture, CPU steal, RAM and swap, what Docker
is already using, Wine availability, and a rule-of-thumb verdict.

## Status

- Tested only for shell syntax and on a generic Linux sandbox. **Not yet run on the Oracle VM.**
- The verdict is a heuristic. The real test is memory use during MT5's first history download.
- Next step, only if the verdict allows a trial: install Wine and MT5 in an isolated prefix, log in
  with an **investor** (read-only) password, and run the existing collector in `--watch` mode with
  Windows Python in the same Wine prefix. That is not implemented or tested yet.
