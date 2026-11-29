// Best-effort "run the sync worker now" nudge after an account is added or Sync now is pressed.
// Works with a GitHub Actions workflow_dispatch (fine-grained token limited to Actions: write) or any webhook
// (for example a self-hosted worker). If neither is configured the scheduled run picks the account up anyway.
let lastWake = 0;

export async function wakeWorker(): Promise<void> {
  if (Date.now() - lastWake < 120_000) return;
  const url = process.env.WORKER_WAKE_URL?.trim();
  const ghToken = process.env.GH_DISPATCH_TOKEN?.trim();
  const repo = process.env.GH_REPO?.trim();
  try {
    if (url) {
      lastWake = Date.now();
      await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${process.env.WORKER_TOKEN ?? ''}` } });
    } else if (ghToken && repo) {
      lastWake = Date.now();
      await fetch(`https://api.github.com/repos/${repo}/actions/workflows/mt5-sync.yml/dispatches`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'ledgerfx',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({ ref: process.env.GH_REF?.trim() || 'main', inputs: { mode: 'queue' } }),
      });
    }
  } catch {
    // never block the user's request on the nudge
  }
}
