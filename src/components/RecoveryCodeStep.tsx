import React, { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';

/** The recovery code is shown once after signup or a password reset. */
export function RecoveryCodeStep({ code, onDone, actionLabel = 'Continue to my journal', verificationReminder = false }: {
  code: string; onDone: () => void; actionLabel?: string; verificationReminder?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <KeyRound className="w-5 h-5 mt-0.5 text-blue-600 shrink-0" aria-hidden="true" />
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">Save your recovery code</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
            Use this code if you forget your password and can’t recover it another way. It is shown once.
          </p>
          {verificationReminder && (
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Verify your email to enable email recovery. You can resend the verification link from Settings.</p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <code data-testid="recovery-code" className="flex-1 select-all break-all rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-3 text-sm font-mono tracking-wide text-slate-900 dark:text-slate-100">{code}</code>
        <button
          type="button"
          onClick={() => { void navigator.clipboard?.writeText(code).then(() => setCopied(true)).catch(() => undefined); }}
          className="px-3 py-3 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Copy recovery code"
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-1" />
        I stored this code somewhere safe.
      </label>
      <button
        type="button"
        disabled={!saved}
        onClick={onDone}
        className="w-full px-4 py-3 rounded-xl text-sm font-semibold bg-slate-900 text-white disabled:opacity-50"
      >
        {actionLabel}
      </button>
    </div>
  );
}
