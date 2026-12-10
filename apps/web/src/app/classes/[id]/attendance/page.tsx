'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { inputClass } from '@/components/ui';
import { api } from '@/lib/api';

type Cell = 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED' | null;

interface Register {
  series: { id: string; title: string; timezone: string };
  sessions: { id: string; status: 'LIVE' | 'ENDED'; scheduledStart: string }[];
  students: {
    participant: { id: string; name: string; email: string; isActive: boolean };
    guest?: boolean;
    cells: Cell[];
    joined: boolean[];
    totals: {
      expected: number;
      present: number;
      absent: number;
      unmarked: number;
      percent: number | null;
    };
  }[];
}

/** Attendance below this is highlighted. */
const LOW_PERCENT = 75;

export default function ClassAttendancePage() {
  return (
    <AppShell allow={['TRAINER']}>
      <RegisterView />
    </AppShell>
  );
}

function RegisterView() {
  const { id } = useParams<{ id: string }>();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<Register | null>(null);
  const [error, setError] = useState<string | null>(null);

  const qs = new URLSearchParams({
    ...(from && { from }),
    ...(to && { to }),
  }).toString();

  useEffect(() => {
    setError(null);
    api<Register>(`/series/${id}/attendance${qs ? `?${qs}` : ''}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [id, qs]);

  const tz = data?.series.timezone;
  const day = (iso: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      day: 'numeric',
      month: 'short',
    }).format(new Date(iso));
  const weekday = (iso: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      weekday: 'short',
    }).format(new Date(iso));

  return (
    <div>
      <Link href={`/classes/${id}`} className="text-sm text-slate-500 hover:text-ink">
        ← {data?.series.title ?? 'Class'}
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Attendance register</h1>
          <p className="mt-1 text-sm text-slate-500">
            P = present, A = absent, – = not marked, blank = not on the list that day. Below {LOW_PERCENT}% is highlighted.
          </p>
        </div>
        <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
          <label className="min-w-0 text-sm">
            <span className="mb-1 block font-medium">From</span>
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
          </label>
          <label className="min-w-0 text-sm">
            <span className="mb-1 block font-medium">To</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputClass} />
          </label>
          <a
            href={`/api/series/${id}/attendance/export.csv${qs ? `?${qs}` : ''}`}
            className="col-span-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-center text-sm font-medium hover:bg-slate-50"
          >
            Download CSV
          </a>
        </div>
      </div>

      {error && <p className="mt-6 text-red-600">{error}</p>}
      {!data && !error && <p className="mt-6 text-slate-500">Loading…</p>}
      {data && data.sessions.length === 0 && <p className="mt-6 text-slate-500">No sessions have been held{qs ? ' in this period' : ' yet'}.</p>}

      {data && data.sessions.length > 0 && (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-xs text-slate-500">
                <th scope="col" className="sticky left-0 z-10 border-b border-slate-200 bg-white px-4 py-2 text-left font-medium">
                  Student
                </th>
                {data.sessions.map((s) => (
                  <th key={s.id} scope="col" className="border-b border-slate-200 px-1.5 py-2 text-center font-medium">
                    <Link href={`/meetings/${s.id}`} className="block hover:text-brand-600" title="Open this session">
                      <span className="block">{weekday(s.scheduledStart)}</span>
                      <span className="block whitespace-nowrap text-ink">{day(s.scheduledStart)}</span>
                      {s.status === 'LIVE' && <span className="block text-[10px] font-semibold text-red-600">LIVE</span>}
                    </Link>
                  </th>
                ))}
                <th scope="col" className="border-b border-l border-slate-200 px-3 py-2 text-right font-medium">
                  Present
                </th>
                <th scope="col" className="border-b border-slate-200 px-3 py-2 text-right font-medium">
                  Absent
                </th>
                <th scope="col" className="border-b border-slate-200 px-3 py-2 text-right font-medium">
                  Not marked
                </th>
                <th scope="col" className="border-b border-slate-200 px-4 py-2 text-right font-medium">
                  %
                </th>
              </tr>
            </thead>
            <tbody>
              {data.students.map((st) => {
                const low = st.totals.percent !== null && st.totals.percent < LOW_PERCENT;
                return (
                  <tr key={st.participant.id} className="hover:bg-slate-50">
                    <th scope="row" className="sticky left-0 z-10 max-w-[9.5rem] border-b border-slate-100 bg-white px-3 py-2 text-left font-normal shadow-[1px_0_0_#e2e8f0] sm:max-w-xs sm:px-4">
                      <div className="truncate font-medium">
                        {st.participant.name}
                        {st.guest && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800" title="Joined without being on the list">Guest</span>}
                      </div>
                      <div className="truncate text-xs text-slate-500" title={st.participant.email}>
                        {st.participant.email}
                        {!st.participant.isActive && ' · inactive'}
                      </div>
                    </th>
                    {st.cells.map((c, i) => (
                      <td key={data.sessions[i].id} className="border-b border-slate-100 px-1.5 py-2 text-center">
                        <Mark cell={c} joined={st.joined[i]} />
                      </td>
                    ))}
                    <td className="border-b border-l border-slate-100 px-3 py-2 text-right tabular-nums">{st.totals.present}</td>
                    <td className="border-b border-slate-100 px-3 py-2 text-right tabular-nums">{st.totals.absent}</td>
                    <td className="border-b border-slate-100 px-3 py-2 text-right tabular-nums text-slate-500">{st.totals.unmarked}</td>
                    <td className={`border-b border-slate-100 px-4 py-2 text-right font-semibold tabular-nums ${low ? 'text-amber-700' : ''}`}>
                      {st.totals.percent === null ? '—' : `${st.totals.percent}%`}
                      {low && <span className="sr-only"> (below {LOW_PERCENT}%)</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Mark({ cell, joined }: { cell: Cell; joined: boolean }) {
  if (cell === null) return <span className="sr-only">Not on the list</span>;
  if (cell === 'PRESENT')
    return (
      <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-emerald-100 text-xs font-bold text-emerald-800" title="Present">
        P
      </span>
    );
  if (cell === 'CUSTOM')
    return (
      <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-violet-100 text-xs font-bold text-violet-700" title="Custom">
        C
      </span>
    );
  if (cell === 'ABSENT')
    return (
      <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-red-100 text-xs font-bold text-red-700" title="Absent">
        A
      </span>
    );
  return (
    <span
      className="inline-flex h-6 w-6 items-center justify-center rounded bg-slate-100 text-xs text-slate-500"
      title={joined ? 'Not marked (joined)' : 'Not marked'}
    >
      {joined ? '•' : '–'}
    </span>
  );
}
