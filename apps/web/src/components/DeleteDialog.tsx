'use client';

import { useEffect, useState } from 'react';
import { Button, Modal, inputClass } from './ui';

/**
 * Confirmation for deleting something. With `typeToConfirm`, the button only
 * works after the person types that word (for deletes that erase attendance).
 */
export function DeleteDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  typeToConfirm,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  typeToConfirm?: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTyped('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const ready = !typeToConfirm || typed.trim().toUpperCase() === typeToConfirm.toUpperCase();

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete.');
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={title} onClose={() => !busy && onClose()}>
      <div className="space-y-3 text-sm text-slate-600">{message}</div>
      {typeToConfirm && (
        <label className="mt-4 block text-sm">
          <span className="mb-1 block font-medium text-ink">
            Type <b>{typeToConfirm}</b> to confirm
          </span>
          <input className={inputClass} value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" autoFocus />
        </label>
      )}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Keep it
        </Button>
        <Button variant="danger" onClick={run} disabled={busy || !ready}>
          {busy ? 'Deleting…' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function TrashButton({ label, onClick, disabled, title }: { label: string; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={(e) => {
        // Rows are links: don't open the meeting.
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className="shrink-0 rounded-lg p-2 text-slate-400 transition hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-400"
    >
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
        <path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.8 10.6a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.6M8.5 9v5M11.5 9v5" />
      </svg>
    </button>
  );
}

/** What deleting this meeting will do, in words. */
export function meetingDeleteCopy(m: { title: string; status: string; seriesId: string | null; scheduledEnd: string }) {
  const upcoming = new Date(m.scheduledEnd).getTime() >= Date.now();
  if (m.seriesId && upcoming) {
    return {
      title: 'Cancel this session?',
      confirm: 'Cancel session',
      message: (
        <p>
          This session of <b>{m.title}</b> will not take place. The class carries on with its other sessions, the class link keeps working, and the
          cancellation shows in the class history.
        </p>
      ),
    };
  }
  if (m.status === 'ENDED') {
    return {
      title: 'Delete past meeting?',
      confirm: 'Delete meeting',
      message: (
        <>
          <p>
            <b>{m.title}</b> will be deleted together with its <b>attendance, join history and chat</b>.
          </p>
          <p>This cannot be undone. Download the attendance CSV first if you need it.</p>
        </>
      ),
    };
  }
  return {
    title: 'Delete meeting?',
    confirm: 'Delete meeting',
    message: (
      <>
        <p>
          <b>{m.title}</b> will be deleted and its link will stop working.
        </p>
        <p>This cannot be undone.</p>
      </>
    ),
  };
}
