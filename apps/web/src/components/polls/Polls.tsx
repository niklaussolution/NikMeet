'use client';

import { useState } from 'react';
import { FiChevronDown, FiCheck, FiDownload, FiEdit2, FiEye, FiEyeOff, FiPlay, FiPlus, FiSquare, FiTrash2, FiX } from 'react-icons/fi';

/** Calls /meetings/:id/... (host cookie on the meeting page, join session in the room). */
export type Call = <T>(path: string, init?: RequestInit) => Promise<T>;

export type PollKind = 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE';
export type PollStatus = 'DRAFT' | 'OPEN' | 'CLOSED';

export interface Poll {
  id: string;
  question: string;
  kind: PollKind;
  options: string[];
  status: PollStatus;
  showResults: boolean;
  isQuiz: boolean;
  openedAt: string | null;
  closedAt: string | null;
  correct: number[] | null;
  results: { counts: number[]; total: number } | null;
  myChoices: number[] | null;
  /** Host/co-hosts only: who answered what. */
  responses?: PollResponse[] | null;
}

export interface PollResponse {
  name: string;
  email: string;
  choices: number[];
  right: boolean | null;
  answeredAt: string;
}

export const KIND_LABEL: Record<PollKind, string> = {
  SINGLE: 'One answer',
  MULTIPLE: 'Multiple answers',
  TRUE_FALSE: 'True / false',
};

const STATUS: Record<PollStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Not started', cls: 'bg-slate-100 text-slate-600' },
  OPEN: { label: 'Live', cls: 'bg-emerald-50 text-emerald-700' },
  CLOSED: { label: 'Closed', cls: 'bg-slate-100 text-slate-600' },
};

const MAX_OPTIONS = 6;
const field = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20';

/** Create or edit one poll / quiz question. */
export function PollEditor({ call, poll, onDone, onCancel }: { call: Call; poll?: Poll; onDone: () => void; onCancel: () => void }) {
  const [kind, setKind] = useState<PollKind>(poll?.kind ?? 'SINGLE');
  const [question, setQuestion] = useState(poll?.question ?? '');
  const [options, setOptions] = useState<string[]>(poll && poll.kind !== 'TRUE_FALSE' ? poll.options : ['', '']);
  const [correct, setCorrect] = useState<number[]>(poll?.correct ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = kind === 'TRUE_FALSE' ? ['True', 'False'] : options;

  function toggleRight(i: number) {
    setCorrect((c) => (c.includes(i) ? c.filter((x) => x !== i) : kind === 'MULTIPLE' ? [...c, i].sort() : [i]));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = JSON.stringify({ question, kind, options: kind === 'TRUE_FALSE' ? undefined : options, correct });
      await call(poll ? `/polls/${poll.id}` : '/polls', { method: poll ? 'PATCH' : 'POST', body });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-sm">
      <div className="flex flex-wrap gap-1">
        {(Object.keys(KIND_LABEL) as PollKind[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setKind(k);
              setCorrect((c) => (k === 'MULTIPLE' ? c : c.slice(0, 1)).filter((i) => i < (k === 'TRUE_FALSE' ? 2 : options.length)));
            }}
            aria-pressed={kind === k}
            className={`rounded-full px-3 py-1 text-xs font-medium ${kind === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'}`}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <textarea className={field} rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Question" maxLength={300} required autoFocus />
      <div className="space-y-1.5">
        {shown.map((o, i) => (
          <div key={i} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleRight(i)}
              aria-pressed={correct.includes(i)}
              title={correct.includes(i) ? 'Right answer' : 'Mark as the right answer'}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ring-1 ${correct.includes(i) ? 'bg-emerald-500 text-white ring-emerald-500' : 'bg-white text-slate-300 ring-slate-300 hover:text-emerald-500'}`}
            >
              <FiCheck aria-hidden />
            </button>
            {kind === 'TRUE_FALSE' ? (
              <span className="flex-1 rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200">{o}</span>
            ) : (
              <input
                className={field}
                value={o}
                onChange={(e) => setOptions((list) => list.map((x, j) => (j === i ? e.target.value : x)))}
                placeholder={`Answer ${i + 1}`}
                maxLength={150}
                required
              />
            )}
            {kind !== 'TRUE_FALSE' && options.length > 2 && (
              <button
                type="button"
                onClick={() => {
                  setOptions((list) => list.filter((_, j) => j !== i));
                  setCorrect((c) => c.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)));
                }}
                aria-label={`Remove answer ${i + 1}`}
                className="rounded p-1 text-slate-400 hover:text-red-600"
              >
                <FiX aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {kind !== 'TRUE_FALSE' && options.length < MAX_OPTIONS && (
        <button type="button" onClick={() => setOptions((l) => [...l, ''])} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
          <FiPlus aria-hidden /> Add an answer
        </button>
      )}
      <p className="text-xs text-slate-500">
        Tick the right answer{kind === 'MULTIPLE' ? 's' : ''} to make it a quiz question (scored). Leave none ticked for a poll.
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
        <button type="submit" disabled={busy || !question.trim()} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? 'Saving…' : poll ? 'Save' : 'Add question'}
        </button>
      </div>
    </form>
  );
}

/** Bars with the percentage for each answer; right answers ticked. */
export function PollResults({ poll, highlight }: { poll: Poll; highlight?: number[] | null }) {
  const r = poll.results;
  return (
    <ul className="space-y-1.5">
      {poll.options.map((o, i) => {
        const n = r?.counts[i] ?? 0;
        const pct = r && r.total ? Math.round((n / r.total) * 100) : 0;
        const right = poll.correct?.includes(i);
        const mine = highlight?.includes(i);
        return (
          <li key={i} className={`relative overflow-hidden rounded-lg px-3 py-1.5 ring-1 ${right ? 'ring-emerald-300' : mine ? 'ring-brand-300' : 'ring-slate-200'}`}>
            <span className={`absolute inset-y-0 left-0 transition-all duration-500 ${right ? 'bg-emerald-100' : 'bg-brand-50'}`} style={{ width: `${pct}%` }} aria-hidden />
            <span className="relative flex items-center gap-2 text-sm">
              {right && <FiCheck className="shrink-0 text-emerald-600" aria-label="Right answer" />}
              <span className="min-w-0 flex-1 break-words">
                {o}
                {mine && <span className="ml-1 text-xs text-brand-600">(you)</span>}
              </span>
              {r && (
                <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-600">
                  {pct}% <span className="font-normal text-slate-400">({n})</span>
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A poll as the host or a co-host sees it: results, and buttons to start,
 * close, show results to participants, edit and delete. `live`: inside the
 * meeting (starting needs a live meeting).
 */
export function StaffPollCard({ poll, call, live, over, onChanged, onError }: { poll: Poll; call: Call; live: boolean; over?: boolean; onChanged: () => void; onError: (m: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = STATUS[poll.status];
  const answered = poll.results?.total ?? 0;

  async function run(path: string, init: RequestInit = { method: 'POST' }) {
    setBusy(true);
    try {
      await call(path, init);
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  if (editing)
    return (
      <PollEditor
        call={call}
        poll={poll}
        onCancel={() => setEditing(false)}
        onDone={() => {
          setEditing(false);
          onChanged();
        }}
      />
    );

  const small = 'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium disabled:opacity-50';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-start gap-2">
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words font-medium">{poll.question}</p>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
      </div>
      <p className="mb-2 text-[11px] text-slate-500">
        {KIND_LABEL[poll.kind]} · {poll.isQuiz ? 'Quiz' : 'Poll'} · {answered} answered
      </p>
      <PollResults poll={poll} />
      {poll.responses && poll.responses.length > 0 && <Responses poll={poll} responses={poll.responses} />}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {over ? null : poll.status !== 'OPEN' ? (
          <button
            className={`${small} bg-emerald-600 text-white hover:bg-emerald-700`}
            disabled={busy || !live}
            title={live ? undefined : 'Start it from inside the meeting'}
            onClick={() => run(`/polls/${poll.id}/open`)}
          >
            <FiPlay aria-hidden /> {poll.status === 'CLOSED' ? 'Reopen' : 'Start'}
          </button>
        ) : (
          <button className={`${small} bg-slate-800 text-white hover:bg-slate-900`} disabled={busy} onClick={() => run(`/polls/${poll.id}/close`)}>
            <FiSquare aria-hidden /> Close
          </button>
        )}
        {poll.status === 'OPEN' && (
          <button
            className={`${small} text-slate-700 hover:bg-slate-100`}
            disabled={busy}
            onClick={() => run(`/polls/${poll.id}/results`, { method: 'POST', body: JSON.stringify({ show: !poll.showResults }) })}
            title={poll.showResults ? 'Participants see the live results' : 'Only you and co-hosts see the results until you close it'}
          >
            {poll.showResults ? <FiEyeOff aria-hidden /> : <FiEye aria-hidden />} {poll.showResults ? 'Hide results' : 'Show results'}
          </button>
        )}
        <span className="flex-1" />
        {answered === 0 && !over && (
          <button className={`${small} text-slate-600 hover:bg-slate-100`} disabled={busy} onClick={() => setEditing(true)} aria-label="Edit">
            <FiEdit2 aria-hidden />
          </button>
        )}
        <button
          className={`${small} text-slate-500 hover:bg-red-50 hover:text-red-600`}
          disabled={busy}
          onClick={() => confirm(answered ? `Delete this question and its ${answered} answers?` : 'Delete this question?') && run(`/polls/${poll.id}`, { method: 'DELETE' })}
          aria-label="Delete"
        >
          <FiTrash2 aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Who answered, with name, email and what they picked (right or wrong for quiz questions). */
function Responses({ poll, responses }: { poll: Poll; responses: PollResponse[] }) {
  const [open, setOpen] = useState(false);
  const right = responses.filter((r) => r.right).length;
  return (
    <div className="mt-2 rounded-lg bg-slate-50 ring-1 ring-slate-200">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700"
      >
        <span className="flex-1">
          Who answered ({responses.length}){poll.isQuiz && <span className="ml-1 font-normal text-slate-500">· {right} right</span>}
        </span>
        <FiChevronDown className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <ul className="max-h-72 divide-y divide-slate-200 overflow-y-auto border-t border-slate-200">
          {responses.map((r) => (
            <li key={r.email} className="flex items-start gap-2 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{r.name}</span>
                <span className="block truncate text-slate-500">{r.email}</span>
              </span>
              <span className="min-w-0 max-w-[50%] text-right">
                <span className="block break-words text-slate-700">{r.choices.map((c) => poll.options[c] ?? '?').join(', ')}</span>
                {r.right !== null && (
                  <span className={`font-semibold ${r.right ? 'text-emerald-700' : 'text-red-600'}`}>{r.right ? 'Right' : 'Wrong'}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Downloads everyone's answers and quiz scores as a CSV file. */
export async function exportScores(call: Call) {
  const r = await call<{ filename: string; csv: string }>('/polls/export');
  const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = r.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The host's list: add questions, see results, export scores. */
export function StaffPolls({ call, polls, live, over, reload, onError }: { call: Call; polls: Poll[] | null; live: boolean; over?: boolean; reload: () => void; onError: (m: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const anyAnswers = polls?.some((p) => (p.results?.total ?? 0) > 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {!adding && !over && (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700"
          >
            <FiPlus aria-hidden /> New question
          </button>
        )}
        {anyAnswers && (
          <button
            onClick={async () => {
              setExporting(true);
              try {
                await exportScores(call);
              } catch (e) {
                onError(e instanceof Error ? e.message : 'Could not export.');
              } finally {
                setExporting(false);
              }
            }}
            disabled={exporting}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium text-brand-600 ring-1 ring-brand-200 hover:bg-brand-50 disabled:opacity-50"
          >
            <FiDownload aria-hidden /> {exporting ? 'Exporting…' : 'Export scores'}
          </button>
        )}
      </div>
      {adding && (
        <PollEditor
          call={call}
          onCancel={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {polls === null ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : polls.length === 0 && !adding ? (
        <p className="text-sm text-slate-500">No questions yet. Add polls or quiz questions{live ? '' : ' now, then start them during the meeting'}.</p>
      ) : (
        polls.map((p) => <StaffPollCard key={p.id} poll={p} call={call} live={live} over={over} onChanged={reload} onError={onError} />)
      )}
    </div>
  );
}
