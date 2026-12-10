'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDataChannel } from '@livekit/components-react';
import { FiCheckCircle, FiCornerDownRight, FiSend, FiThumbsUp, FiTrash2 } from 'react-icons/fi';
import { PanelShell } from './RoomPanels';
import { useMyRole, useRoomApi, useThrottled } from './roomHooks';

export interface Question {
  id: string;
  body: string;
  askedBy: string;
  mine: boolean;
  votes: number;
  votedByMe: boolean;
  answered: boolean;
  answer: string | null;
  answeredByName: string | null;
  answeredAt: string | null;
  createdAt: string;
}

/** What the server says happened, for pop-ups. */
export type QaEvent =
  | { kind: 'asked'; id: string; name: string; body: string }
  | { kind: 'answered'; id: string; question: string; answer: string; by: string; askerId: string | null };

/** Questions of this meeting, refreshed when the server pings the "qa" topic. */
export function useQuestions(onEvent?: (e: QaEvent) => void) {
  const api = useRoomApi();
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const eventRef = useRef(onEvent);
  eventRef.current = onEvent;
  const load = useCallback(() => {
    api
      .call<Question[]>('/qa')
      .then(setQuestions)
      .catch(() => {});
  }, [api]);
  const reload = useThrottled(load, 400);
  useEffect(load, [load]);
  useDataChannel('qa', (msg) => {
    if (msg.from) return; // only the server
    try {
      const m = JSON.parse(new TextDecoder().decode(msg.payload));
      if (typeof m.asked === 'string') eventRef.current?.({ kind: 'asked', id: m.asked, name: String(m.name ?? ''), body: String(m.body ?? '') });
      if (typeof m.answered === 'string')
        eventRef.current?.({
          kind: 'answered',
          id: m.answered,
          question: String(m.question ?? ''),
          answer: String(m.answer ?? ''),
          by: String(m.by ?? ''),
          askerId: typeof m.askerId === 'string' ? m.askerId : null,
        });
    } catch {
      /* ignore */
    }
    reload();
  });
  const open = questions?.filter((q) => !q.answered).length ?? 0;
  return { questions, reload: load, open };
}

type Filter = 'open' | 'all' | 'answered';
type Sort = 'top' | 'new';

/**
 * Students ask questions and vote up others' questions; the host and co-hosts
 * mark them answered (with an optional typed answer) without stopping the class.
 */
export function QaPanel({ questions, reload, onClose, notify }: { questions: Question[] | null; reload: () => void; onClose: () => void; notify: (t: string) => void }) {
  const api = useRoomApi();
  const role = useMyRole();
  const staff = role === 'HOST' || role === 'COHOST';
  const [filter, setFilter] = useState<Filter>('open');
  const [sort, setSort] = useState<Sort>('top');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const list = (questions ?? []).filter((q) => (filter === 'all' ? true : filter === 'open' ? !q.answered : q.answered));
    return list.sort((a, b) => (sort === 'top' ? b.votes - a.votes || a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
  }, [questions, filter, sort]);

  async function run(path: string, init: RequestInit) {
    try {
      await api.call(path, init);
      reload();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed');
    }
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      await api.call('/qa', { method: 'POST', body: JSON.stringify({ body }) });
      setText('');
      setFilter((f) => (f === 'answered' ? 'open' : f));
      reload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send your question.');
    } finally {
      setBusy(false);
    }
  }

  const counts = {
    open: questions?.filter((q) => !q.answered).length ?? 0,
    answered: questions?.filter((q) => q.answered).length ?? 0,
    all: questions?.length ?? 0,
  };
  const chip = (on: boolean) => `rounded-full px-2.5 py-1 text-xs font-medium ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`;

  return (
    <PanelShell title="Q&A" onClose={onClose}>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-2">
        {(
          [
            ['open', 'Unanswered'],
            ['answered', 'Answered'],
            ['all', 'All'],
          ] as const
        ).map(([f, label]) => (
          <button key={f} className={chip(filter === f)} onClick={() => setFilter(f)} aria-pressed={filter === f}>
            {label} {counts[f] > 0 && <span className="opacity-75">{counts[f]}</span>}
          </button>
        ))}
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="Sort questions"
          className="ml-auto rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-600"
        >
          <option value="top">Most votes</option>
          <option value="new">Newest</option>
        </select>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {questions === null ? (
          <p className="text-slate-500">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="text-slate-500">
            {filter === 'answered' ? 'No answered questions yet.' : filter === 'open' && counts.all ? 'All questions are answered.' : staff ? 'No questions yet. Students ask them here.' : 'No questions yet. Ask one below.'}
          </p>
        ) : (
          shown.map((q) => <QuestionCard key={q.id} q={q} staff={staff} run={run} />)
        )}
      </div>
      <form onSubmit={ask} className="flex gap-2 border-t border-slate-200 p-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask(e);
            }
          }}
          rows={1}
          maxLength={500}
          placeholder="Ask a question"
          aria-label="Your question"
          className="min-h-10 flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-base focus:border-brand-500 focus:outline-none sm:text-sm"
        />
        <button type="submit" disabled={busy || !text.trim()} aria-label="Ask" className="rounded-lg bg-brand-600 px-3 text-white hover:bg-brand-700 disabled:opacity-50">
          <FiSend aria-hidden />
        </button>
      </form>
    </PanelShell>
  );
}

function QuestionCard({ q, staff, run }: { q: Question; staff: boolean; run: (path: string, init: RequestInit) => Promise<void> }) {
  const [answering, setAnswering] = useState(false);
  const [answer, setAnswer] = useState(q.answer ?? '');
  return (
    <div className={`rounded-xl border p-3 ${q.answered ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-white'}`}>
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => !q.mine && run(`/qa/${q.id}/vote`, { method: 'POST', body: JSON.stringify({ up: !q.votedByMe }) })}
          disabled={q.mine}
          aria-pressed={q.votedByMe}
          aria-label={q.votedByMe ? 'Remove my vote' : 'Vote up'}
          title={q.mine ? 'Your question' : q.votedByMe ? 'Remove my vote' : 'I want to know this too'}
          className={`flex shrink-0 flex-col items-center rounded-lg px-2 py-1 text-xs font-semibold ring-1 ${
            q.votedByMe ? 'bg-brand-600 text-white ring-brand-600' : 'text-slate-600 ring-slate-200 hover:bg-slate-50 disabled:hover:bg-transparent'
          }`}
        >
          <FiThumbsUp aria-hidden />
          <span className="tabular-nums">{q.votes}</span>
        </button>
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-wrap break-words">{q.body}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {q.mine ? 'You' : q.askedBy} · {new Date(q.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
          </p>
          {q.answered && (
            <p className="mt-1.5 flex items-start gap-1 text-xs text-emerald-800">
              <FiCheckCircle className="mt-0.5 shrink-0" aria-hidden />
              <span className="whitespace-pre-wrap break-words">
                {q.answer ? q.answer : 'Answered'}
                {q.answeredByName && <span className="text-emerald-700/70"> · {q.answeredByName}</span>}
              </span>
            </p>
          )}
        </div>
      </div>
      {staff && (
        <div className="mt-2 flex flex-wrap items-center gap-1 pl-11">
          {answering ? (
            <form
              className="flex w-full gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void run(`/qa/${q.id}/answer`, { method: 'POST', body: JSON.stringify({ answered: true, answer }) }).then(() => setAnswering(false));
              }}
            >
              <input
                autoFocus
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                maxLength={1000}
                placeholder="Type an answer (optional)"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-xs focus:border-brand-500 focus:outline-none"
              />
              <button type="submit" className="rounded-lg bg-emerald-600 px-2 py-1 text-xs font-semibold text-white">
                Save
              </button>
              <button type="button" onClick={() => setAnswering(false)} className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100">
                Cancel
              </button>
            </form>
          ) : (
            <>
              {q.answered ? (
                <button
                  onClick={() => run(`/qa/${q.id}/answer`, { method: 'POST', body: JSON.stringify({ answered: false }) })}
                  className="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  Mark unanswered
                </button>
              ) : (
                <button
                  onClick={() => run(`/qa/${q.id}/answer`, { method: 'POST', body: JSON.stringify({ answered: true }) })}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <FiCheckCircle aria-hidden /> Answered
                </button>
              )}
              <button onClick={() => setAnswering(true)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50">
                <FiCornerDownRight aria-hidden /> {q.answer ? 'Edit answer' : 'Type answer'}
              </button>
            </>
          )}
          {!answering && (
            <button
              onClick={() => confirm('Remove this question?') && run(`/qa/${q.id}`, { method: 'DELETE' })}
              aria-label="Remove question"
              className="ml-auto rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
            >
              <FiTrash2 aria-hidden />
            </button>
          )}
        </div>
      )}
      {!staff && q.mine && !q.answered && (
        <div className="mt-1 pl-11">
          <button onClick={() => confirm('Remove your question?') && run(`/qa/${q.id}`, { method: 'DELETE' })} className="text-[11px] text-slate-400 hover:text-red-600">
            Remove
          </button>
        </div>
      )}
    </div>
  );
}
