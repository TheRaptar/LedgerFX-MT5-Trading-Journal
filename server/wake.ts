// Best-effort "run the sync worker now" nudge after an account is added or Sync now is pressed.
// Works with a GitHub Actions workflow_dispatch (fine-grained token limited to Actions: write) or any webhook
// (for example a self-hosted worker). If neither is configured the scheduled run picks the account up anyway.
let lastWake = 0;
let dayKey = '';
let wakesToday = 0;
const MAX_WAKES_PER_DAY = 12; // protects the free GitHub Actions allowance from button-mashing or loops (per server instance)

export async function wakeWorker(fromCron = false): Promise<void> {
  if (Date.now() - lastWake < (fromCron ? 30 * 60_000 : 5 * 60_000)) return;
  const today = new Date().toISOString().slice(0, 10);
  if (today !== dayKey) { dayKey = today; wakesToday = 0; }
  if (wakesToday >= MAX_WAKES_PER_DAY) return;
  wakesToday++;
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
