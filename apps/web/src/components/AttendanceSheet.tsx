'use client';

import { useCallback, useEffect, useState } from 'react';
import { FiCheck, FiEdit3, FiMinus, FiSearch, FiX } from 'react-icons/fi';
import { formatTime } from '@/lib/meetings';

export type AttStatus = 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED';

export interface AttendanceRow {
  participant: { id: string; name: string; email: string };
  /** Joined without being on the list. */
  guest?: boolean;
  status: AttStatus;
  remarks: string | null;
  markedByName: string | null;
  markedByType: 'HOST' | 'COHOST' | null;
  markedAt: string | null;
  editedAfterMeeting: boolean;
  evidence: { joined: boolean; connected: boolean; firstJoinedAt: string | null; lastLeftAt: string | null; minutes: number; reconnects: number };
}

export interface MeetingAttendance {
  meeting: { id: string; title: string; status: 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED' };
  canEdit: boolean;
  editNote: string | null;
  summary: { total: number; present: number; absent: number; custom?: number; unmarked: number };
  rows: AttendanceRow[];
}

type Call = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Attendance for one meeting. Marking is always a person's decision; join
 * data (time online, still connected) is shown beside each name to help.
 * `call` is relative to /meetings/:id (host cookie or co-host token).
 */
export function AttendanceSheet({ call, pollMs, compact = false }: { call: Call; pollMs?: number; compact?: boolean }) {
  const [data, setData] = useState<MeetingAttendance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    call<MeetingAttendance>('/attendance')
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load attendance.'));
  }, [call]);

  useEffect(() => {
    load();
    if (!pollMs) return;
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [load, pollMs]);

  async function mark(changes: { participantId: string; status: AttStatus; remarks?: string }[]) {
    if (!data || changes.length === 0) return;
    let reason: string | undefined;
    if (data.meeting.status === 'ENDED') {
      const r = prompt('This meeting is over. Reason for the change (optional):');
      if (r === null) return; // cancelled
      reason = r;
    }
    setBusy(true);
    // Optimistic: show the change at once; the server's answer replaces it.
    const byId = new Map(changes.map((c) => [c.participantId, c]));
    setData({
      ...data,
      rows: data.rows.map((r) => {
        const c = byId.get(r.participant.id);
        return c ? { ...r, status: c.status, remarks: c.remarks !== undefined ? c.remarks : r.remarks } : r;
      }),
    });
    try {
      setData(
        await call<MeetingAttendance>('/attendance', {
          method: 'POST',
          body: JSON.stringify({ changes, reason, requestId: crypto.randomUUID() }),
        }),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      load();
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <p className={error ? 'text-sm text-red-600' : 'text-sm text-slate-500'}>{error ?? 'Loading attendance…'}</p>;

  const q = query.trim().toLowerCase();
  const rows = q ? data.rows.filter((r) => r.participant.name.toLowerCase().includes(q) || r.participant.email.includes(q)) : data.rows;
  const joinedUnmarked = data.rows.filter((r) => r.evidence.joined && r.status === 'UNMARKED');
  const notJoinedUnmarked = data.rows.filter((r) => !r.evidence.joined && r.status === 'UNMARKED');

  return (
    <div className="text-sm">
      <div className="flex flex-wrap gap-2">
        <Chip cls="bg-emerald-50 text-emerald-800">Present {data.summary.present}</Chip>
        <Chip cls="bg-red-50 text-red-700">Absent {data.summary.absent}</Chip>
        {!!data.summary.custom && <Chip cls="bg-violet-50 text-violet-700">Custom {data.summary.custom}</Chip>}
        <Chip cls="bg-slate-100 text-slate-700">Not marked {data.summary.unmarked}</Chip>
        <Chip cls="bg-white text-slate-500 ring-1 ring-slate-200">Total {data.summary.total}</Chip>
      </div>

      {data.editNote && <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-slate-600">{data.editNote}</p>}
      {error && <p className="mt-3 text-red-600">{error}</p>}

      {data.rows.length === 0 ? (
        <p className="mt-4 text-slate-500">No one is on this meeting’s list, so there is no attendance to take. Unlisted guests never get attendance.</p>
      ) : (
        <>
          {data.canEdit && (joinedUnmarked.length > 0 || notJoinedUnmarked.length > 0) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {joinedUnmarked.length > 0 && (
                <button
                  disabled={busy}
                  onClick={() => mark(joinedUnmarked.map((r) => ({ participantId: r.participant.id, status: 'PRESENT' })))}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Mark {joinedUnmarked.length} who joined as present
                </button>
              )}
              {notJoinedUnmarked.length > 0 && (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Mark ${notJoinedUnmarked.length} people who have not joined as absent?`))
                      mark(notJoinedUnmarked.map((r) => ({ participantId: r.participant.id, status: 'ABSENT' })));
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50 disabled:opacity-50"
                >
                  Mark {notJoinedUnmarked.length} not joined as absent
                </button>
              )}
            </div>
          )}

          {data.rows.length > 8 && (
            <div className="relative mt-3">
              <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name or email"
                aria-label="Search attendance"
                className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 outline-none focus:border-brand-500"
              />
            </div>
          )}

          <ul className="mt-3 divide-y divide-slate-100">
            {rows.map((r) => (
              <li key={r.participant.id} className={`flex ${compact ? 'flex-col gap-1.5' : 'flex-wrap items-center gap-3'} py-2.5`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{r.participant.name}</span>
                    {r.guest && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800" title="Joined without being on the list">Guest</span>}
                    {r.status === 'CUSTOM' && r.remarks && (
                      <span className="truncate rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">{r.remarks}</span>
                    )}
                    {r.editedAfterMeeting && (
                      <span className="rounded bg-amber-50 px-1.5 text-[11px] text-amber-800" title="Changed after the meeting ended">
                        edited later
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    <Evidence r={r} />
                    {r.markedByName && r.status !== 'UNMARKED' && (
                      <>
                        {' '}
                        · by {r.markedByName}
                        {r.markedByType === 'COHOST' ? ' (co-host)' : ''}
                      </>
                    )}
                  </div>
                </div>
                <StatusToggle
                  value={r.status}
                  remarks={r.remarks}
                  disabled={!data.canEdit || busy}
                  name={r.participant.name}
                  onChange={(s, remarks) => mark([{ participantId: r.participant.id, status: s, ...(remarks !== undefined ? { remarks } : {}) }])}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Evidence({ r }: { r: AttendanceRow }) {
  const e = r.evidence;
  if (e.connected) return <span className="text-emerald-700">● In the meeting · {e.minutes} min</span>;
  if (!e.joined) return <span>Did not join</span>;
  return (
    <span>
      Joined {e.firstJoinedAt ? formatTime(e.firstJoinedAt) : ''} · {e.minutes} min
      {e.reconnects > 0 ? ` · ${e.reconnects} reconnect${e.reconnects === 1 ? '' : 's'}` : ''}
    </span>
  );
}

/** Present / Absent / Custom (your own word, e.g. "Late") / not marked. */
function StatusToggle({
  value,
  remarks,
  disabled,
  name,
  onChange,
}: {
  value: AttStatus;
  remarks: string | null;
  disabled: boolean;
  name: string;
  onChange: (s: AttStatus, remarks?: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const opt = (s: AttStatus, label: string, icon: React.ReactNode, on: string, onClick?: () => void) => (
    <button
      type="button"
      role="radio"
      aria-checked={value === s}
      aria-label={`${label}: ${name}`}
      title={label}
      disabled={disabled}
      onClick={onClick ?? (() => value !== s && onChange(s))}
      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold transition disabled:cursor-not-allowed ${value === s ? on : 'bg-white text-slate-500 hover:bg-slate-50'} ${disabled && value !== s ? 'opacity-50' : ''}`}
    >
      {icon}
      {s !== 'UNMARKED' && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
  function save(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t) return;
    setEditing(false);
    onChange('CUSTOM', t);
  }
  return (
    <div className="flex shrink-0 flex-col items-end gap-1.5 self-start">
      <div role="radiogroup" aria-label={`Attendance for ${name}`} className="inline-flex overflow-hidden rounded-lg border border-slate-300">
        {opt('PRESENT', 'Present', <FiCheck aria-hidden />, 'bg-emerald-600 text-white')}
        {opt('ABSENT', 'Absent', <FiX aria-hidden />, 'bg-red-600 text-white')}
        {opt('CUSTOM', 'Custom', <FiEdit3 aria-hidden />, 'bg-violet-600 text-white', () => {
          setText(value === 'CUSTOM' ? (remarks ?? '') : '');
          setEditing((o) => !o);
        })}
        {opt('UNMARKED', 'Not marked', <FiMinus aria-hidden />, 'bg-slate-200 text-slate-700')}
      </div>
      {editing && !disabled && (
        <form onSubmit={save} className="flex items-center gap-1.5">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
            maxLength={60}
            placeholder="e.g. Late, Leave"
            aria-label={`Custom attendance for ${name}`}
            className="w-36 rounded-lg border border-violet-300 px-2.5 py-1 text-xs outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100"
          />
          <button type="submit" disabled={!text.trim()} className="rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">
            Save
          </button>
        </form>
      )}
    </div>
  );
}

function Chip({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${cls}`}>{children}</span>;
}
