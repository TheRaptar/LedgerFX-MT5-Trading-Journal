import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, X } from 'lucide-react';
import { api, type ScreenshotMeta } from '../lib/api.ts';
import { compressImage } from '../lib/imageCompress.ts';

interface Props {
  accountId: string;
  positionId: number;
}

/** Screenshots attached to one trade. Images are shrunk in the browser and stored in the user's own database. */
export function TradeScreenshots({ accountId, positionId }: Props) {
  const [items, setItems] = useState<ScreenshotMeta[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const { screenshots } = await api.listScreenshots(accountId, positionId);
      setItems(screenshots);
      const entries = await Promise.all(screenshots.map(async (s) => {
        const full = await api.getScreenshot(s.id);
        return [s.id, `data:${full.mime};base64,${full.data}`] as const;
      }));
      setThumbs(Object.fromEntries(entries));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load screenshots.');
    }
  }, [accountId, positionId]);

  useEffect(() => { void load(); }, [load]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const packed = await compressImage(file);
        await api.uploadScreenshot(accountId, positionId, packed);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the screenshot.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await api.deleteScreenshot(id);
      setItems((cur) => cur.filter((s) => s.id !== id));
      setOpen((cur) => (cur === id ? null : cur));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the screenshot.');
    }
  }

  return (
    <div data-testid="trade-screenshots">
      <div className="flex items-center justify-between mb-1">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">Screenshots</span>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-60">
          <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />{busy ? 'Adding...' : 'Add screenshot'}
        </button>
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden aria-label="Upload screenshots" onChange={(e) => void add(e.target.files)} />
      {items.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">Attach your chart at entry and exit to review the setup later.</p>
      ) : (
        <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {items.map((s) => (
            <li key={s.id} className="relative group">
              <button type="button" onClick={() => setOpen(s.id)} className="block w-full aspect-video overflow-hidden rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950">
                {thumbs[s.id] && <img src={thumbs[s.id]} alt={s.caption || 'Trade screenshot'} className="w-full h-full object-cover" />}
              </button>
              <button type="button" onClick={() => void remove(s.id)} aria-label="Delete screenshot" className="absolute top-1 right-1 p-1 rounded bg-white/90 dark:bg-slate-900/90 text-red-700 shadow">
                <Trash2 className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-400 mt-1">{error}</p>}
      {open && thumbs[open] && (
        <div role="dialog" aria-label="Screenshot" className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4" onClick={() => setOpen(null)}>
          <button type="button" aria-label="Close screenshot" className="absolute top-4 right-4 p-2 rounded-full bg-white/90 text-slate-900"><X className="w-4 h-4" /></button>
          <img src={thumbs[open]} alt="Trade screenshot, full size" className="max-h-full max-w-full rounded-md" />
        </div>
      )}
    </div>
  );
}
