'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { FiUserPlus } from 'react-icons/fi';
import { Button, Modal, inputClass } from '@/components/ui';
import { CopyLink } from '@/components/CopyLink';
import { ClassStudents } from '@/components/ClassStudents';
import { PastSessions } from '@/components/PastSessions';
import { DeleteDialog } from '@/components/DeleteDialog';
import { AddParticipantsForm } from '@/components/AddParticipantsForm';
import { MIN_REASON, ReasonDialog, ReasonField } from '@/components/ReasonDialog';
import { api } from '@/lib/api';
import {
  describeMonths,
  describeSeries,
  isHackathon,
  isScheduled,
  formatDate,
  formatDateTime,
  formatHm,
  formatTime,
  SeriesDetail,
  statusInfo,
  todayYmd,
  toLocalInput,
} from '@/lib/meetings';

type UpcomingSession = SeriesDetail['upcomingSessions'][number];

/** Pick a new day (and time) for one upcoming session. */
function RescheduleDialog({
  session,
  defaultTime,
  onClose,
  onDone,
}: {
  session: UpcomingSession | null;
  defaultTime: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [date, setDate] = useState('');
  const [time, setTime] = useState(defaultTime);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    const local = toLocalInput(session.scheduledStart);
    setDate(local.slice(0, 10));
    setTime(local.slice(11, 16));
    setReason('');
    setError(null);
    setBusy(false);
  }, [session]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ pushedBack: number; endDate: string | null }>(`/meetings/${session!.id}/reschedule`, {
        method: 'POST',
        body: JSON.stringify({ date, time, reason: reason.trim() }),
      });
      const moved = `Session moved to ${formatDate(`${date}T${time}`)}, ${formatHm(time)}.`;
      const pushed = r.pushedBack
        ? ` ${r.pushedBack} later session${r.pushedBack === 1 ? ' was' : 's were'} moved back by one class day.`
        : '';
      const ends = r.endDate ? ` The class now ends on ${formatDate(`${r.endDate}T12:00`)}.` : '';
      onDone(moved + pushed + ends);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reschedule');
      setBusy(false);
    }
  }

  return (
    <Modal open={!!session} title="Reschedule session" onClose={() => !busy && onClose()}>
      {session && (
        <form onSubmit={save} className="space-y-4 text-sm">
          <p className="text-slate-600">
            Now: <b>{formatDateTime(session.scheduledStart)}</b>
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-medium text-ink">New date</span>
              <input type="date" className={inputClass} value={date} min={todayYmd()} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-ink">Time</span>
              <input type="time" className={inputClass} value={time} onChange={(e) => setTime(e.target.value)} required />
            </label>
          </div>
          <ReasonField value={reason} onChange={setReason} />
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600">
            If that day already has a session, it and the sessions after it each move back by one class day, and the class ends one class day later.
          </p>
          {error && <p className="text-red-600">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !date || !time || reason.trim().length < MIN_REASON}>
              {busy ? 'Moving…' : 'Reschedule'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function ClassPage() {
  return (
    <AppShell allow={['TRAINER']}>
      <Suspense>
        <ClassView />
      </Suspense>
    </AppShell>
  );
}

function ClassView() {
  const { id } = useParams<{ id: string }>();
  const justCreated = useSearchParams().get('created') === '1';
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [s, setS] = useState<SeriesDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<UpcomingSession | null>(null);
  const [cancelling, setCancelling] = useState<UpcomingSession | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    api<SeriesDetail>(`/series/${id}`)
      .then(setS)
      .catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  async function action(path: string, confirmText: string) {
    if (!confirm(confirmText)) return;
    setBusy(true);
    try {
      setS(await api<SeriesDetail>(`/series/${id}/${path}`, { method: 'POST' }));
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-red-600">{error}</p>;
  if (!s) return <p className="text-slate-500">Loading…</p>;

  // The trainer hosts every session: start (or rejoin) the live or next one from here.
  const next = s.upcomingSessions[0];
  const canStart = next && (next.status === 'LIVE' || new Date(next.scheduledStart).getTime() - Date.now() < 12 * 3600 * 1000);

  return (
    <div>
      <Link href="/classes" className="text-sm text-slate-500 hover:text-ink">
        ← Classes
      </Link>

      {!isScheduled(s) && s.isActive && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>This class was created by your admin. Set its days, months and times; sessions start once you save.</span>
          <Link href={`/classes/${s.id}/edit`}>
            <Button>Set schedule</Button>
          </Link>
        </div>
      )}

      {justCreated && (
        <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Class created. Share the link below once; students use the same link for every class.
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold">{s.title}</h1>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
              {s.isActive ? 'Active' : 'Stopped'}
            </span>
          </div>
          <p className="mt-1 text-slate-600">{describeSeries(s)}</p>
          <p className="mt-0.5 text-sm text-slate-500">
            {describeMonths(s) && `${describeMonths(s)} · `}
            {s.timezone} · Host {s.host.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canStart && (
            <Link href={`/meetings/${next.id}/live`}>
              <Button>{next.status === 'LIVE' ? 'Rejoin as host' : `Start class (${formatTime(next.scheduledStart)})`}</Button>
            </Link>
          )}
          <Link href={`/classes/${s.id}/attendance`}>
            <Button variant={canStart ? 'secondary' : 'primary'}>Attendance register</Button>
          </Link>
          {s.isActive && (
            <>
              <Link href={`/classes/${s.id}/edit`}>
                <Button variant="secondary">Edit</Button>
              </Link>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  action(
                    'stop',
                    'Stop this class? All upcoming sessions will be cancelled and the link will stop opening new sessions. Past attendance is kept.',
                  )
                }
              >
                Stop class
              </Button>
            </>
          )}
          <Button variant="secondary" className="text-red-600" disabled={busy} onClick={() => setDeleting(true)}>
            Delete class
          </Button>
        </div>
      </div>
      <DeleteDialog
        open={deleting}
        title="Delete recurring class?"
        confirmLabel="Delete class"
        typeToConfirm="DELETE"
        message={
          <>
            <p>
              <b>{s.title}</b> will be deleted with <b>all its sessions, past attendance and chat</b>. The class link stops working.
            </p>
            <p>
              This cannot be undone. Download the attendance register first if you need it.
              {s.isActive ? ' To only stop new sessions, use Stop class instead.' : ''}
            </p>
          </>
        }
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          await api(`/series/${s.id}`, { method: 'DELETE' });
          router.replace('/classes');
        }}
      />


      {/* Phones: one column (link, sessions, students, history). Laptops: sessions left, link and students right. */}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section className="order-2 min-w-0 lg:col-start-1 lg:row-start-1">
        <h2 className="mb-3 font-semibold">Upcoming sessions</h2>
        {s.upcomingSessions.length === 0 ? (
          <p className="text-sm text-slate-500">No upcoming sessions.</p>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {s.upcomingSessions.map((m) => {
              const st = statusInfo(m);
              const canMove = s.isActive && m.status === 'SCHEDULED' && new Date(m.scheduledStart).getTime() > Date.now();
              return (
                <div key={m.id} className="flex items-center gap-2 border-b border-slate-100 pr-2 text-sm last:border-0 hover:bg-slate-50">
                  <Link href={`/meetings/${m.id}`} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="flex flex-wrap items-center gap-2">
                      {formatDateTime(m.scheduledStart)} – {formatTime(m.scheduledEnd)}
                      {isHackathon(m.scheduledStart) && (
                        <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700">Hackathon</span>
                      )}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
                    {m.rescheduledFrom && (
                      <span className="w-full text-xs text-amber-800">
                        Rescheduled from {formatDateTime(m.rescheduledFrom)}
                        {m.rescheduleReason ? ` · ${m.rescheduleReason}` : ''}
                      </span>
                    )}
                  </Link>
                  {canMove && (
                    <>
                      <button
                        type="button"
                        onClick={() => setMoving(m)}
                        className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50"
                      >
                        Reschedule
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelling(m)}
                        className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">Sessions are created automatically two weeks ahead.</p>
        {notice && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
        {s.isActive && (
          <div className="mt-4">
            {adding ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="mb-3 font-semibold">Add students to {s.title}</h3>
                <AddParticipantsForm
                  classes={[]}
                  endpoint={`/participants/class/${s.id}`}
                  noun="student"
                  onCancel={() => setAdding(false)}
                  onSaved={(msg) => {
                    setAdding(false);
                    setNotice(msg);
                    load();
                  }}
                />
              </div>
            ) : (
              <Button variant="secondary" onClick={() => setAdding(true)}>
                <FiUserPlus aria-hidden /> Add students
              </Button>
            )}
          </div>
        )}
      </section>
      <section className="order-5 min-w-0 lg:col-start-1 lg:row-start-2">
        <h2 className="mb-3 font-semibold">Ended and cancelled sessions</h2>
        <PastSessions key={historyKey} seriesId={s.id} />
      </section>
      <aside className="contents lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:block lg:space-y-6">
      {s.isActive && (
        <section className="order-1 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Permanent class link</h2>
          <p className="mt-0.5 mb-3 text-sm text-slate-500">Students use this same link every day. It opens the session that is live or coming up next.</p>
          <CopyLink code={s.joinCode} />
        </section>
      )}
      {s.description && <p className="order-3 whitespace-pre-line rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">{s.description}</p>}
      <section className="order-4 min-w-0">
        <h2 className="mb-3 font-semibold">Students · {s.invitees.length}</h2>
        <ClassStudents people={s.invitees} />
      </section>
      </aside>
      </div>
      <RescheduleDialog
        session={moving}
        defaultTime={s.startTimeLocal}
        onClose={() => setMoving(null)}
        onDone={(msg) => {
          setMoving(null);
          setNotice(msg);
          load();
        }}
      />
      <ReasonDialog
        open={!!cancelling}
        title="Cancel this session?"
        confirmLabel="Cancel session"
        message={
          <p>
            The session on <b>{cancelling ? formatDateTime(cancelling.scheduledStart) : ''}</b> will not take place. The class carries on with its other
            sessions, and the cancellation shows under Ended and cancelled sessions.
          </p>
        }
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          await api(`/meetings/${cancelling!.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
          setNotice(`Session on ${formatDateTime(cancelling!.scheduledStart)} cancelled.`);
          setCancelling(null);
          setHistoryKey((k) => k + 1);
          load();
        }}
      />



    </div>
  );
}
