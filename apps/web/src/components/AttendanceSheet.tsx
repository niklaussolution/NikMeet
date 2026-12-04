'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatTime } from '@/lib/meetings';

export type AttStatus = 'PRESENT' | 'ABSENT' | 'UNMARKED';

export interface AttendanceRow {
  participant: { id: string; name: string; email: string };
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
  summary: { total: number; present: number; absent: number; unmarked: number };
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
    const byId = new Map(changes.map((c) => [c.participantId, c.status]));
    setData({ ...data, rows: data.rows.map((r) => (byId.has(r.participant.id) ? { ...r, status: byId.get(r.participant.id)! } : r)) });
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
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or email"
              aria-label="Search attendance"
              className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-1.5 outline-none focus:border-brand-500"
            />
          )}

          <ul className="mt-3 divide-y divide-slate-100">
            {rows.map((r) => (
              <li key={r.participant.id} className={`flex ${compact ? 'flex-col gap-1.5' : 'flex-wrap items-center gap-3'} py-2.5`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{r.participant.name}</span>
                    {r.editedAfterMeeting && <span className="rounded bg-amber-50 px-1.5 text-[11px] text-amber-800" title="Changed after the meeting ended">edited later</span>}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    <Evidence r={r} />
                    {r.markedByName && r.status !== 'UNMARKED' && <> · by {r.markedByName}{r.markedByType === 'COHOST' ? ' (co-host)' : ''}</>}
                  </div>
                </div>
                <StatusToggle value={r.status} disabled={!data.canEdit || busy} name={r.participant.name} onChange={(s) => mark([{ participantId: r.participant.id, status: s }])} />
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
      Joined {e.firstJoinedAt ? formatTime(e.firstJoinedAt) : ''} · {e.minutes} min{e.reconnects > 0 ? ` · ${e.reconnects} reconnect${e.reconnects === 1 ? '' : 's'}` : ''}
    </span>
  );
}

function StatusToggle({ value, disabled, name, onChange }: { value: AttStatus; disabled: boolean; name: string; onChange: (s: AttStatus) => void }) {
  const opt = (s: AttStatus, label: string, on: string, spoken = label) => (
    <button
      type="button"
      role="radio"
      aria-checked={value === s}
      aria-label={`${spoken}: ${name}`}
      disabled={disabled}
      onClick={() => value !== s && onChange(s)}
      className={`px-2.5 py-1 text-xs font-semibold transition disabled:cursor-not-allowed ${value === s ? on : 'bg-white text-slate-500 hover:bg-slate-50'} ${disabled && value !== s ? 'opacity-50' : ''}`}
    >
      {label}
    </button>
  );
  return (
    <div role="radiogroup" aria-label={`Attendance for ${name}`} className="inline-flex shrink-0 self-start overflow-hidden rounded-lg border border-slate-300">
      {opt('PRESENT', 'Present', 'bg-emerald-600 text-white')}
      {opt('ABSENT', 'Absent', 'bg-red-600 text-white')}
      {opt('UNMARKED', '–', 'bg-slate-200 text-slate-700', 'Not marked')}
    </div>
  );
}

function Chip({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${cls}`}>{children}</span>;
}
