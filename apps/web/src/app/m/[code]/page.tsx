'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '@/lib/api';
import { describeSeries, formatDateTime, formatTime, MeetingKind, MeetingStatus } from '@/lib/meetings';

interface PublicMeeting {
  id: string;
  title: string;
  description: string | null;
  kind: MeetingKind;
  status: MeetingStatus;
  scheduledStart: string;
  scheduledEnd: string;
  host: { name: string };
}

interface Resolved {
  type: 'meeting' | 'series';
  meeting: PublicMeeting | null;
  series: { title: string; isActive: boolean; daysOfWeek: number[]; startTime: string; durationMinutes: number; timezone: string } | null;
}

/**
 * Public page participants reach from a shared link. Phase 3 shows what the
 * link points to; the join form (email + waiting room) arrives in Phase 4.
 */
export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const [data, setData] = useState<Resolved | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Resolved>(`/public/join/${encodeURIComponent(code)}`).then(setData).catch((e) => setError(e.message));
  }, [code]);

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-sm font-bold text-white">NM</div>
          <span className="text-lg font-semibold">Niklaus Meet</span>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {error && (
            <div className="text-center">
              <h1 className="text-lg font-semibold">Link not available</h1>
              <p className="mt-2 text-sm text-slate-500">{error}</p>
            </div>
          )}
          {!error && !data && <p className="text-center text-slate-500">Loading…</p>}
          {data && <Details data={data} />}
        </div>
      </div>
    </main>
  );
}

function Details({ data }: { data: Resolved }) {
  const { meeting: m, series: s } = data;

  if (s && !s.isActive) {
    return <Message title={s.title} text="This class has ended. Contact your host for a new link." />;
  }
  if (!m) {
    return <Message title={s?.title ?? 'Class'} text={s ? `No upcoming session is scheduled. Usual schedule: ${describeSeries({ daysOfWeek: s.daysOfWeek, startTimeLocal: s.startTime, durationMinutes: s.durationMinutes })}.` : 'Nothing scheduled.'} />;
  }
  if (m.status === 'CANCELLED') return <Message title={m.title} text="This meeting was cancelled." />;
  if (m.status === 'ENDED') return <Message title={m.title} text="This meeting has ended." />;

  return (
    <div className="text-center">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{m.kind === 'CLASS' ? 'Class' : 'Meeting'}</p>
      <h1 className="mt-1 text-xl font-semibold">{m.title}</h1>
      <p className="mt-2 text-slate-600">
        {formatDateTime(m.scheduledStart)} – {formatTime(m.scheduledEnd)}
      </p>
      <p className="mt-0.5 text-sm text-slate-500">Host: {m.host.name}</p>
      {s && <p className="mt-0.5 text-sm text-slate-500">{describeSeries({ daysOfWeek: s.daysOfWeek, startTimeLocal: s.startTime, durationMinutes: s.durationMinutes })}</p>}
      <div className="mt-6 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
        {m.status === 'LIVE' ? 'This meeting is live.' : 'This meeting has not started yet.'} Joining from this page is coming in the next update.
      </div>
    </div>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-slate-500">{text}</p>
    </div>
  );
}
