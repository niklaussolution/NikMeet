'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiMoreVertical } from 'react-icons/fi';

export interface MenuAction {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Why it is disabled (shown under the label). */
  note?: string;
}

/**
 * A "⋮" button that opens a small menu of actions. The menu floats above
 * everything (so a scrolling list cannot cut it off) and opens upward when
 * there is no room below.
 */
export function ActionMenu({ label, actions, disabled }: { label: string; actions: MenuAction[]; disabled?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 });

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    const roomBelow = window.innerHeight - r.bottom;
    setPos(roomBelow < 56 * actions.length + 24 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
  }, [open, actions.length]);

  useLayoutEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  if (actions.length === 0) return null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title="More options"
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-ink disabled:opacity-40 ${open ? 'bg-slate-100 text-ink' : ''}`}
      >
        <FiMoreVertical aria-hidden />
      </button>
      {open &&
        createPortal(
          <>
            <button className="fixed inset-0 z-[80] cursor-default" aria-label="Close menu" onClick={() => setOpen(false)} />
            <div
              role="menu"
              aria-label={label}
              style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, right: pos.right }}
              className={`z-[90] min-w-52 overflow-hidden rounded-xl bg-white py-1 text-sm text-ink shadow-2xl ring-1 ring-slate-200 ${pos.bottom !== undefined ? 'nm-menu-up' : 'nm-menu-down'}`}
            >
              {actions.map((a) => (
                <button
                  key={a.key}
                  role="menuitem"
                  disabled={a.disabled}
                  onClick={() => {
                    setOpen(false);
                    a.onClick();
                  }}
                  className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-45 ${a.danger ? 'text-red-600 hover:bg-red-50' : 'hover:bg-slate-50'}`}
                >
                  {a.icon && <span className={`mt-0.5 text-base ${a.danger ? '' : 'text-slate-500'}`}>{a.icon}</span>}
                  <span>
                    {a.label}
                    {a.note && <span className="block text-[11px] text-slate-500">{a.note}</span>}
                  </span>
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
