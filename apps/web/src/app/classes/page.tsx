'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui';
import { CopyLink } from '@/components/CopyLink';
import { DeleteDialog, TrashButton } from '@/components/DeleteDialog';
import { api } from '@/lib/api';
import { describeDays, describeTimes, formatDateTime, isScheduled, monthLabel, monthOf, SeriesListItem } from '@/lib/meetings';

/** Trainer's home: their recurring classes. */
export default function ClassesPage() {
  return (
    <AppShell allow={['TRAINER']}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Classes</h1>
          <p className="mt-1 text-sm text-slate-500">Your recurring classes. Each has one permanent link for every session.</p>
        </div>
        <Link href="/classes/new">
          <Button>New class</Button>
        </Link>
      </div>
      <div className="mt-6">
        <ClassesList />
      </div>
    </AppShell>
  );
}

function ClassesList() {
  const [items, setItems] = useState<SeriesListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<SeriesListItem | null>(null);

  useEffect(() => {
    api<SeriesListItem[]>('/series')
      .then(setItems)
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!items) return <p className="text-slate-500">Loading…</p>;
  if (!items.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-slate-500">
        No classes yet. Create one to get a single permanent link your students use every day.
      </div>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <DeleteDialog
        open={!!target}
        title="Delete recurring class?"
        confirmLabel="Delete class"
        typeToConfirm="DELETE"
        message={
          <>
            <p>
              <b>{target?.title}</b> will be deleted with <b>all its sessions, past attendance and chat</b>. The class link stops working.
            </p>
            <p>
              This cannot be undone. Download the attendance register first if you need it. To only stop new sessions, use <b>Stop class</b> instead.
            </p>
          </>
        }
        onClose={() => setTarget(null)}
        onConfirm={async () => {
          const t = target!;
          await api(`/series/${t.id}`, { method: 'DELETE' });
          setItems((list) => list?.filter((x) => x.id !== t.id) ?? null);
          setTarget(null);
        }}
      />
      {items.map((s) => (
        <Link
          key={s.id}
          href={`/classes/${s.id}`}
          className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 transition before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-brand-500 before:opacity-0 before:transition hover:border-brand-500 hover:shadow-[0_8px_24px_rgba(255,122,26,0.12)] hover:before:opacity-100"
        >
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">{s.title}</h3>
            {!isScheduled(s) && s.isActive ? (
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Set schedule</span>
            ) : (
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${s.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
              >
                {s.isActive ? 'Active' : 'Stopped'}
              </span>
            )}
          </div>
          {isScheduled(s) ? (
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-slate-500">Days</dt>
              <dd className="text-slate-700">{describeDays(s.daysOfWeek)}</dd>
              <dt className="text-slate-500">Starts</dt>
              <dd className="text-slate-700">{monthLabel(monthOf(s.startDate))}</dd>
              <dt className="text-slate-500">Ends</dt>
              <dd className="text-slate-700">{s.endDate ? monthLabel(monthOf(s.endDate)) : 'When stopped'}</dd>
              <dt className="text-slate-500">Time</dt>
              <dd className="text-slate-700">{describeTimes(s)}</dd>
              <dt className="text-slate-500">Students</dt>
              <dd className="text-slate-700">{s._count.invitees}</dd>
            </dl>
          ) : (
            <p className="mt-3 text-sm text-slate-600">Created by your admin · {s._count.invitees} students. Open it to set the days, months and times.</p>
          )}
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">{s.nextSession ? `Next: ${formatDateTime(s.nextSession.scheduledStart)}` : 'No upcoming session'}</span>
            <span className="flex items-center gap-1">
              {s.isActive && <CopyLink code={s.joinCode} compact />}
              <TrashButton
                label={`Delete class ${s.title}`}
                disabled={s.nextSession?.status === 'LIVE'}
                title={s.nextSession?.status === 'LIVE' ? 'A session is live. End it before deleting the class' : 'Delete class'}
                onClick={() => setTarget(s)}
              />
            </span>
          </div>
        </Link>
      ))}
    </div>
  );
}
