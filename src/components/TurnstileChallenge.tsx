import { useEffect, useRef, useState } from 'react';

type Turnstile = {
  render: (mount: HTMLElement, options: {
    sitekey: string;
    size: 'flexible';
    'response-field': false;
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': () => void;
  }) => string;
  remove: (id: string) => void;
};

const getTurnstile = () => (window as Window & { turnstile?: Turnstile }).turnstile;
let loading: Promise<Turnstile> | undefined;
function loadTurnstile(): Promise<Turnstile> {
  const existing = getTurnstile();
  if (existing) return Promise.resolve(existing);
  if (!loading) {
    loading = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      script.onload = () => {
        const widget = getTurnstile();
        if (widget) resolve(widget); else { script.remove(); reject(new Error('Turnstile unavailable')); }
      };
      script.onerror = () => { script.remove(); reject(new Error('Turnstile unavailable')); };
      document.head.append(script);
    }).catch((err: unknown) => {
      loading = undefined;
      throw err;
    });
  }
  return loading;
}

export function TurnstileChallenge({ siteKey, onToken }: {
  siteKey: string; onToken: (token: string | null) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let widget: { api: Turnstile; id: string } | undefined;
    onToken(null);
    void loadTurnstile().then((api) => {
      if (cancelled || !mount.current) return;
      const id = api.render(mount.current, {
        sitekey: siteKey,
        size: 'flexible',
        'response-field': false,
        callback: (token) => { if (!cancelled) { setFailed(false); onToken(token); } },
        'expired-callback': () => { if (!cancelled) onToken(null); },
        'error-callback': () => { if (!cancelled) { setFailed(true); onToken(null); } },
      });
      widget = { api, id };
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (widget) widget.api.remove(widget.id);
    };
  }, [siteKey, onToken, attempt]);

  return (
    <div>
      <div ref={mount} aria-label="Human verification" />
      {failed && (
        <button type="button" className="text-sm text-orchid-200 underline" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>
          Human verification didn’t load. Try again
        </button>
      )}
    </div>
  );
}
