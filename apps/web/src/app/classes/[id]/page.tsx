'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui';
import { CopyLink } from '@/components/CopyLink';
import { ClassStudents } from '@/components/ClassStudents';
import { PastSessions } from '@/components/PastSessions';
import { DeleteDialog } from '@/components/DeleteDialog';
import { api } from '@/lib/api';
import { describeMonths, describeSeries, isScheduled, formatDateTime, formatTime, SeriesDetail, statusInfo } from '@/lib/meetings';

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
    <div className="mx-auto max-w-4xl">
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

      {s.isActive && (
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Permanent class link</h2>
          <p className="mt-0.5 mb-3 text-sm text-slate-500">Students use this same link every day. It opens the session that is live or coming up next.</p>
          <CopyLink code={s.joinCode} />
          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
            <a href={`/m/${s.joinCode}`} target="_blank" rel="noreferrer" className="font-medium text-brand-600 hover:underline">
              Open join page ↗
            </a>
            <button
              disabled={busy}
              onClick={() =>
                action('regenerate-link', 'Create a new class link? The current link will stop working immediately and you will need to share the new one.')
              }
              className="text-slate-500 hover:text-red-600"
            >
              Reset link
            </button>
          </div>
        </section>
      )}

      <section className="mt-6">
        <h2 className="mb-3 font-semibold">Upcoming sessions</h2>
        {s.upcomingSessions.length === 0 ? (
          <p className="text-sm text-slate-500">No upcoming sessions.</p>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {s.upcomingSessions.map((m) => {
              const st = statusInfo(m);
              return (
                <Link
                  key={m.id}
                  href={`/meetings/${m.id}`}
                  className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-sm last:border-0 hover:bg-slate-50"
                >
                  <span>
                    {formatDateTime(m.scheduledStart)} – {formatTime(m.scheduledEnd)}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
                </Link>
              );
            })}
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">Sessions are created automatically two weeks ahead.</p>
      </section>

      {s.description && <p className="mt-6 whitespace-pre-line text-slate-700">{s.description}</p>}

      <section className="mt-6">
        <h2 className="mb-3 font-semibold">Students · {s.invitees.length}</h2>
        {notice && <p className="mb-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
        <ClassStudents
          seriesId={s.id}
          people={s.invitees}
          onMoved={(msg) => {
            setNotice(msg);
            load();
          }}
        />
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-semibold">Ended sessions</h2>
        <PastSessions seriesId={s.id} />
      </section>
    </div>
  );
}
