"""Linux host for CurrencyFied investor-only MT5 sessions.

The host control API never retrieves unrestricted worker/backup credentials.
Claims and renewals are control-plane health checks; there is no MT5 history
polling here. One cleaned Wine prefix per lease; never reuse it for another user.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import shutil
import signal
import subprocess
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

ID = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
CODE = Path(__file__).resolve().parent.parent
STOP = False


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Api:
    def __init__(self, origin: str, token: str):
        parsed = urlsplit(origin)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
                or parsed.path not in ("", "/") or parsed.query or parsed.fragment or not TOKEN.fullmatch(token)):
            raise ValueError("Set a valid HTTPS origin and a separate 43-character host token.")
        self.origin = origin.rstrip("/")
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect())

    def post(self, path: str, body: dict, token: str, host=False):
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                   "User-Agent": "CurrencyFied/1.0 (+https://currencyfied.com)"}
        if host:
            headers["X-CurrencyFied-Live-Host"] = self.token
        request = urllib.request.Request(self.origin + "/api/worker/live/" + path,
                                         json.dumps(body).encode(), headers, method="POST")
        with self.opener.open(request, timeout=15) as response:
            return json.load(response)

    def claim(self):
        return self.post("claim", {}, self.token)["job"]

    def control(self, action, job, healthy=False):
        return self.post(f'{action}/{job["storeName"]}/{job["accountId"]}',
                         {"healthy": healthy}, job["sessionToken"], host=True)


def validate_job(job):
    if not isinstance(job, dict):
        raise ValueError("Invalid job")
    for key, regex in (("storeName", ID), ("accountId", ID), ("sessionToken", TOKEN)):
        if not isinstance(job.get(key), str) or not regex.fullmatch(job[key]):
            raise ValueError("Invalid job")
    if not str(job.get("login", "")).isdigit() or not isinstance(job.get("server"), str) or not job["server"]:
        raise ValueError("Invalid job")
    if not isinstance(job.get("password"), str) or not job["password"]:
        raise ValueError("Invalid job")
    if job.get("leaseSeconds") != 180:
        raise ValueError("Unexpected lease")


def memory_available_mb():
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) // 1024
    return 0


def wine_env(prefix: Path, display: str):
    # Explicit allowlist; NEVER inherit the supervisor's API credentials.
    env = {k: os.environ[k] for k in ("PATH", "HOME", "USER", "LANG", "LC_ALL", "XAUTHORITY") if k in os.environ}
    env.update(WINEPREFIX=str(prefix), WINEDEBUG="-all", DISPLAY=display,
               HOME=str(prefix), WINEDLLOVERRIDES="mscoree,mshtml=")
    return env


def stop_prefix(prefix: Path, display: str, process=None):
    if process is not None and process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=5)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            pass
    env = wine_env(prefix, display)
    subprocess.run(["wineserver", "-k"], env=env, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=15, check=False)
    subprocess.run(["wineserver", "-w"], env=env, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=20, check=True)
    if process is not None and process.poll() is None:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


@dataclass
class Session:
    job: dict  # password removed immediately after delivery
    path: Path
    display: str
    process: subprocess.Popen
    created: float
    renew_at: float
    deadline: float

    def healthy(self):
        marker = self.path / "drive_c/CurrencyFied/runtime/healthy"
        try:
            return time.time() - marker.stat().st_mtime < 90
        except OSError:
            return False

    def dispose(self):
        clear_login(self.path)
        stop_prefix(self.path, self.display, self.process)
        shutil.rmtree(self.path)


def login_dir(path):
    return Path("/dev/shm") / ("currencyfied-" + path.name)


def clear_login(path):
    folder = login_dir(path)
    if folder.exists():
        shutil.rmtree(folder)


def map_login(path):
    # Never fall back to writing the startup password to the persistent prefix.
    if subprocess.check_output(["stat", "-f", "-c", "%T", "/dev/shm"]).strip() != b"tmpfs":
        raise RuntimeError("Demo startup requires tmpfs")
    folder = login_dir(path)
    folder.mkdir(mode=0o700)
    (path / "dosdevices/r:").symlink_to(folder)


def prepare_prefix(root, template):
    """Create a fresh, credential-free copy before requesting a short lease."""
    # Random directory name, never include user ID or login in a filesystem path.
    path = Path(os.path.join(root, "lease-" + os.urandom(16).hex()))
    try:
        shutil.copytree(template, path, symlinks=True)
        path.chmod(0o700)
        (path / "dosdevices/z:").unlink(missing_ok=True)
        base = path / "drive_c/CurrencyFied"
        runtime = base / "runtime"
        if runtime.exists():
            shutil.rmtree(runtime)
        runner = base / "runner"
        if runner.exists():
            shutil.rmtree(runner)
        runner.mkdir()
        for filename in ("collect_mt5.py", "ledgerfx_worker.py"):
            shutil.copy2(CODE / filename, runner / filename)
        shutil.copytree(CODE / "collector", runner / "collector",
                        ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy2(Path(__file__).with_name("live_session.py"), runner / "live_session.py")
        return path
    except Exception:
        if path.exists():
            shutil.rmtree(path)
        raise


def launch(api, root, template, display, job, claim_started, *, prepared=None):
    validate_job(job)
    process = None
    path = prepared if prepared is not None else prepare_prefix(root, template)
    try:
        if time.monotonic() - claim_started > 90:
            raise RuntimeError("Exceeded safe lease startup interval")
        payload = dict(job, pushUrl=api.origin + f'/api/worker/live/ingest/{job["storeName"]}/{job["accountId"]}')
        if job["server"] == "MetaQuotes-Demo" and os.environ.get("CF_DEMO_STARTUP") == "1":
            map_login(path)
            payload["demoStartup"] = True
        else:
            payload.pop("demoStartup", None)
        process = subprocess.Popen(["wine", r"C:\CurrencyFied\Python\python.exe",
                                    r"C:\CurrencyFied\runner\live_session.py"],
                                   stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   env=wine_env(path, display), cwd=path / "drive_c", start_new_session=True)
        try:
            process.stdin.write((json.dumps(payload) + "\n").encode())
            process.stdin.close()
        finally:
            payload.pop("password", None)
        return Session({k: v for k, v in job.items() if k != "password"}, path, display, process,
                       time.monotonic(), time.monotonic() + 20, claim_started + 150)
    except Exception:
        if path.exists():
            # Do NOT release a lease if cleanup fails. Stop admitting accounts.
            clear_login(path)
            stop_prefix(path, display, process)
            shutil.rmtree(path)
        raise
    finally:
        job.pop("password", None)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--template", type=Path, required=True)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--display", required=True)
    parser.add_argument("--capacity", type=int, default=1, choices=range(1, 5))
    parser.add_argument("--min-available-mb", type=int, default=400)
    args = parser.parse_args()
    os.umask(0o077)
    root = args.state.resolve()
    template = args.template.resolve()
    if root == template or root in template.parents or template in root.parents:
        raise ValueError("Template and runtime directories must be separate.")
    for file in ("drive_c/CurrencyFied/MT5/terminal64.exe",
                 "drive_c/CurrencyFied/MT5/MQL5/Experts/CurrencyFiedTradeEvents.ex5",
                 "drive_c/CurrencyFied/Python/python.exe"):
        if not (template / file).is_file():
            raise ValueError("Prepare the clean Wine template before starting the host.")
    # Explicit, operator-created marker means a successful single-account demo test was performed.
    if not (template / ".currencyfied-template-validated").is_file():
        raise ValueError("Template requires operator validation with a demo account, then credentials removed.")
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    root.chmod(0o700)
    with (root / "supervisor.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return supervise(args, root, template)


def supervise(args, root, template):
    token_file = Path(os.environ["CF_LIVE_HOST_TOKEN_FILE"])
    if token_file.stat().st_mode & 0o077:
        raise ValueError("Host token file must be private (0600).")
    api = Api(os.environ["CF_ORIGIN"], token_file.read_text().strip())
    for stale in root.glob("lease-*"):
        if stale.is_dir() and not stale.is_symlink():
            clear_login(stale)
            stop_prefix(stale, args.display)
            shutil.rmtree(stale)
    sessions = []
    prepared = None
    next_claim = 0.0
    try:
        while not STOP:
            now = time.monotonic()
            for session in sessions[:]:
                healthy = session.healthy()
                # Stop before the remote lease expires if renewals cannot be confirmed.
                expired = now >= session.deadline
                startup_timeout = now - session.created >= 360 and not healthy
                failed = session.process.poll() is not None or expired or startup_timeout
                if not failed and now >= session.renew_at:
                    try:
                        started = time.monotonic()
                        result = api.control("renew", session.job, healthy)
                        if result.get("leaseSeconds") != 180:
                            failed = True
                        else:
                            session.deadline = started + 150
                            session.renew_at = started + 30
                    except urllib.error.HTTPError as err:
                        failed = err.code in (401, 403, 409, 503)
                        session.renew_at = now + 10
                    except (OSError, ValueError):
                        session.renew_at = now + 10
                if failed:
                    session.dispose()
                    sessions.remove(session)
                    try:
                        api.control("release", session.job)
                    except Exception:
                        pass  # lease expires on the server
            if (now >= next_claim and len(sessions) < args.capacity
                    and memory_available_mb() >= max(300, args.min_available_mb)
                    and shutil.disk_usage(root).free >= 6 * 1024**3):
                # On a single-slot Micro, cold copies can exceed the lease budget.
                # Keep one unused copy across empty claims. Never recycle a used one.
                if args.capacity == 1 and prepared is None:
                    prepared = prepare_prefix(root, template)
                    continue  # recheck STOP and resources after the slow copy
                next_claim = now + 60
                try:
                    started = time.monotonic()
                    job = api.claim()
                    print("CurrencyFied account claimed" if job else "CurrencyFied queue ready", flush=True)
                except urllib.error.HTTPError as err:
                    print("CurrencyFied queue HTTP", err.code, flush=True)
                    job = None
                except (OSError, ValueError, KeyError):
                    print("CurrencyFied queue unavailable", flush=True)
                    job = None
                if job:
                    # On unexpected setup failure stop this supervisor rather than risk reusing a dirty prefix.
                    ready, prepared = prepared, None
                    sessions.append(launch(api, root, template, args.display, job, started, prepared=ready))
            time.sleep(2)
    finally:
        if prepared is not None:
            shutil.rmtree(prepared)
        for session in sessions:
            session.dispose()
            try:
                api.control("release", session.job)
            except Exception:
                pass
    return 0


def request_stop(*_):
    global STOP
    STOP = True


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    try:
        raise SystemExit(main())
    except Exception:
        print("CurrencyFied live supervisor stopped safely; check template, free resources and configuration.", flush=True)
        raise SystemExit(1)
