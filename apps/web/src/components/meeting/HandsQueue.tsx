'use client';

import { useState } from 'react';
import { useParticipants } from '@livekit/components-react';
import { FaHand } from 'react-icons/fa6';
import { FiChevronDown, FiChevronUp } from 'react-icons/fi';
import { MdPanToolAlt } from 'react-icons/md';
import { useAttributeMap, useMyRole, useRoomApi } from './roomHooks';

export interface RaisedHand {
  identity: string;
  attendeeId: string | undefined;
  name: string;
  since: number;
}

/** Everyone with a hand up, earliest first. */
export function useRaisedHands(): RaisedHand[] {
  const people = useParticipants();
  const hands = useAttributeMap('hand');
  return people
    .filter((p) => hands[p.identity])
    .map((p) => ({ identity: p.identity, attendeeId: p.attributes?.attendeeId, name: p.name || 'Guest', since: Number(hands[p.identity]) || 0 }))
    .sort((a, b) => a.since - b.since);
}

function ago(since: number) {
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  return `${m} min`;
}

/**
 * Host and co-hosts: a separate list of raised hands floating over the
 * video, in the order they went up, with "Lower hand" for each.
 */
export function HandsQueue({ notify, top = false }: { notify: (t: string) => void; top?: boolean }) {
  const role = useMyRole();
  const api = useRoomApi();
  const hands = useRaisedHands();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const staff = role === 'HOST' || role === 'COHOST';
  if (!staff || hands.length === 0) return null;

  async function lower(list: RaisedHand[]) {
    const ids = list.map((h) => h.attendeeId).filter((x): x is string => !!x);
    setBusy((s) => new Set([...s, ...ids]));
    try {
      await Promise.all(ids.map((id) => api.call(`/live/attendees/${id}/lower-hand`, { method: 'POST' })));
      if (list.length > 1) notify(`Lowered ${list.length} hands.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not lower the hand.');
    } finally {
      setBusy((s) => new Set([...s].filter((x) => !ids.includes(x))));
    }
  }

  return (
    <div
      className={`nm-pop absolute right-2 z-30 w-[min(17rem,calc(100%-1rem))] overflow-hidden rounded-2xl bg-slate-900/85 text-sm text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md ${top ? 'top-20' : 'top-2'}`}
      onClick={(e) => e.stopPropagation()}
      role="region"
      aria-label="Raised hands"
    >
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-white/5">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-400 text-slate-900">
          <FaHand className="nm-wave" aria-hidden />
        </span>
        <span className="flex-1 font-semibold">Raised hands · {hands.length}</span>
        {open ? <FiChevronUp aria-hidden /> : <FiChevronDown aria-hidden />}
      </button>
      {open && (
        <>
          <ol className="max-h-56 overflow-y-auto border-t border-white/10">
            {hands.map((h, i) => (
              <li key={h.identity} className="flex items-center gap-2 px-3 py-2">
                <span className="w-4 text-xs text-white/50">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{h.name}</span>
                  <span className="block text-[11px] text-white/50">{ago(h.since)}</span>
                </span>
                <button
                  onClick={() => lower([h])}
                  disabled={!h.attendeeId || busy.has(h.attendeeId)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium hover:bg-white/25 disabled:opacity-50"
                >
                  <MdPanToolAlt className="rotate-180" aria-hidden /> Lower hand
                </button>
              </li>
            ))}
          </ol>
          {hands.length > 1 && (
            <button onClick={() => lower(hands)} className="w-full border-t border-white/10 py-2 text-xs font-semibold text-amber-300 hover:bg-white/5">
              Lower all hands
            </button>
          )}
        </>
      )}
    </div>
  );
}
