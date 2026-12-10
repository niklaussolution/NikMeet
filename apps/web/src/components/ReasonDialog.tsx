'use client';

import { useEffect, useState } from 'react';
import { Button, Modal, inputClass } from './ui';

export const MIN_REASON = 3;

/** The "Reason" box used when cancelling or moving a session. */
export function ReasonField({ value, onChange, label = 'Reason' }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink">
        {label} <span className="text-red-600">*</span>
      </span>
      <textarea
        className={inputClass}
        rows={3}
        maxLength={500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="For example: trainer on leave, public holiday"
        required
      />
      <span className="mt-0.5 block text-xs text-slate-500">Shown in the class history.</span>
    </label>
  );
}

/** Asks for a reason, then runs `onConfirm(reason)`. Used for cancelling a meeting or session. */
export function ReasonDialog({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={title} onClose={() => !busy && onClose()}>
      <form onSubmit={run} className="space-y-4">
        <div className="space-y-3 text-sm text-slate-600">{message}</div>
        <ReasonField value={reason} onChange={setReason} />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Keep it
          </Button>
          <Button type="submit" variant="danger" disabled={busy || reason.trim().length < MIN_REASON}>
            {busy ? 'Cancelling…' : confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
