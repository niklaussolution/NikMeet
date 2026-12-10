'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataChannel } from '@livekit/components-react';
import { FiCheck, FiX } from 'react-icons/fi';
import { PollResults, StaffPolls, type Poll } from '@/components/polls/Polls';
import { PanelShell } from './RoomPanels';
import { useMyRole, useRoomApi, useThrottled } from './roomHooks';

/**
 * Polls & quizzes in the room, kept fresh: the server pings the "polls"
 * topic whenever something changes and everyone fetches the list again.
 * `onOpened` fires (for participants) when the host starts a question.
 */
export function usePolls(onOpened?: (question: string) => void) {
  const api = useRoomApi();
  const [polls, setPolls] = useState<Poll[] | null>(null);
  const openedRef = useRef(onOpened);
  openedRef.current = onOpened;
  const load = useCallback(() => {
    api
      .call<Poll[]>('/polls')
      .then(setPolls)
      .catch(() => {});
  }, [api]);
  const reload = useThrottled(load, 400);
  useEffect(load, [load]);
  useDataChannel('polls', (msg) => {
    if (msg.from) return; // only the server
    try {
      const m = JSON.parse(new TextDecoder().decode(msg.payload));
      if (m.opened && typeof m.question === 'string') openedRef.current?.(m.question);
    } catch {
      /* ignore */
    }
    reload();
  });
  const waiting = polls?.filter((p) => p.status === 'OPEN' && !p.myChoices).length ?? 0;
  return { polls, reload: load, waiting };
}

export function PollsPanel({ polls, reload, onClose, notify }: { polls: Poll[] | null; reload: () => void; onClose: () => void; notify: (t: string) => void }) {
  const api = useRoomApi();
  const role = useMyRole();
  const staff = role === 'HOST' || role === 'COHOST';
  return (
    <PanelShell title="Polls & quiz" onClose={onClose}>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {staff ? (
          <StaffPolls call={api.call} polls={polls} live reload={reload} onError={notify} />
        ) : polls === null ? (
          <p className="text-slate-500">Loading…</p>
        ) : polls.length === 0 ? (
          <p className="text-slate-500">No questions yet. They appear here when the host starts one.</p>
        ) : (
          [...polls].reverse().map((p) => <AnswerCard key={p.id} poll={p} onSent={reload} notify={notify} />)
        )}
      </div>
    </PanelShell>
  );
}

/** A participant answering one question, then seeing results and the right answer. */
function AnswerCard({ poll, onSent, notify }: { poll: Poll; onSent: () => void; notify: (t: string) => void }) {
  const api = useRoomApi();
  const [picked, setPicked] = useState<number[]>(poll.myChoices ?? []);
  const [busy, setBusy] = useState(false);
  const open = poll.status === 'OPEN';
  const sent = !!poll.myChoices;
  const changed = JSON.stringify([...picked].sort()) !== JSON.stringify(poll.myChoices ?? []);
  useEffect(() => setPicked(poll.myChoices ?? []), [poll.myChoices]);

  function pick(i: number) {
    if (!open) return;
    setPicked((p) => (poll.kind === 'MULTIPLE' ? (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]) : [i]));
  }

  async function send() {
    setBusy(true);
    try {
      await api.call(`/polls/${poll.id}/answer`, { method: 'POST', body: JSON.stringify({ choices: picked }) });
      onSent();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send your answer.');
    } finally {
      setBusy(false);
    }
  }

  const right =
    poll.status === 'CLOSED' && poll.correct?.length && poll.myChoices
      ? JSON.stringify([...poll.myChoices].sort()) === JSON.stringify([...poll.correct].sort())
      : null;

  return (
    <div className={`rounded-xl border p-3 ${open ? 'border-brand-300 bg-brand-50/30' : 'border-slate-200'}`}>
      <div className="mb-2 flex items-start gap-2">
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words font-medium">{poll.question}</p>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${open ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
          {open ? 'Live' : 'Closed'}
        </span>
      </div>
      {open && (!sent || changed || !poll.results) ? (
        <>
          <p className="mb-1.5 text-[11px] text-slate-500">{poll.kind === 'MULTIPLE' ? 'Choose all that apply' : 'Choose one'}</p>
          <div className="space-y-1.5">
            {poll.options.map((o, i) => {
              const on = picked.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => pick(i)}
                  aria-pressed={on}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left ring-1 transition ${on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white ring-slate-200 hover:bg-slate-50'}`}
                >
                  <span className={`flex h-4 w-4 shrink-0 items-center justify-center ${poll.kind === 'MULTIPLE' ? 'rounded' : 'rounded-full'} ring-1 ${on ? 'bg-white text-brand-600 ring-white' : 'ring-slate-400'}`}>
                    {on && <FiCheck className="text-[11px]" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{o}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-slate-500">{sent && !changed ? 'Answer sent. You can change it until it closes.' : ''}</span>
            <button
              onClick={send}
              disabled={busy || picked.length === 0 || (sent && !changed)}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {busy ? 'Sending…' : sent ? 'Change answer' : 'Send'}
            </button>
          </div>
        </>
      ) : poll.results ? (
        <PollResults poll={poll} highlight={poll.myChoices} />
      ) : (
        <p className="text-xs text-slate-500">{sent ? 'Answer sent. Results appear when the host shows them.' : 'You did not answer this one.'}</p>
      )}
      {open && sent && poll.results && !changed && (
        <button onClick={() => setPicked([])} className="mt-2 text-xs font-medium text-brand-600 hover:underline">
          Change my answer
        </button>
      )}
      {right !== null && (
        <p className={`mt-2 flex items-center gap-1 text-xs font-semibold ${right ? 'text-emerald-700' : 'text-red-600'}`}>
          {right ? <FiCheck aria-hidden /> : <FiX aria-hidden />} {right ? 'You got it right' : 'Not quite: the right answer is ticked'}
        </p>
      )}
    </div>
  );
}
