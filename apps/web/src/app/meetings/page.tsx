'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui';
import { CopyLink } from '@/components/CopyLink';
import { DeleteDialog, TrashButton, meetingDeleteCopy } from '@/components/DeleteDialog';
import { api } from '@/lib/api';
import { describeSeries, formatDate, formatTime, formatDateTime, MeetingListItem, SeriesListItem, statusInfo } from '@/lib/meetings';

type Tab = 'upcoming' | 'past' | 'classes';

export default function MeetingsPage() {
  return (
    <AppShell>
      <Suspense>
        <Meetings />
      </Suspense>
    </AppShell>
  );
}

function Meetings() {
  const router = useRouter();
  const params = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'upcoming';
  const setTab = (t: Tab) => router.replace(`/meetings?tab=${t}`);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Meetings & classes</h1>
          <p className="mt-1 text-sm text-slate-500">Create meetings, share links and manage recurring classes.</p>
        </div>
        <Link href="/meetings/new">
          <Button>New meeting</Button>
        </Link>
      </div>

      <div className="mt-6 flex gap-1 overflow-x-auto border-b border-slate-200 text-sm">
        {(
          [
            ['upcoming', 'Upcoming'],
            ['classes', 'Recurring classes'],
            ['past', 'Past'],
          ] as const
        ).map(([t, label]) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 font-medium sm:px-4 ${tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-5">{tab === 'classes' ? <ClassesList /> : <MeetingList view={tab} />}</div>
    </>
  );
}

function MeetingList({ view }: { view: 'upcoming' | 'past' }) {
  const [items, setItems] = useState<MeetingListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<MeetingListItem | null>(null);

  useEffect(() => {
    setItems(null);
    api<{ items: MeetingListItem[] }>(`/meetings?view=${view}&pageSize=100`)
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
  }, [view]);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!items) return <p className="text-slate-500">Loading…</p>;
  if (!items.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-slate-500">
        {view === 'upcoming' ? 'No upcoming meetings. Create one to get a shareable link.' : 'No past meetings yet.'}
      </div>
    );
  }

  // Group by calendar day.
  const groups = new Map<string, MeetingListItem[]>();
  for (const m of items) {
    const key = formatDate(m.scheduledStart);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }

  const copy = target ? meetingDeleteCopy(target) : null;

  return (
    <div className="space-y-6">
      <DeleteDialog
        open={!!target}
        title={copy?.title ?? ''}
        message={copy?.message}
        confirmLabel={copy?.confirm}
        onClose={() => setTarget(null)}
        onConfirm={async () => {
          const t = target!;
          await api(`/meetings/${t.id}`, { method: 'DELETE' });
          setItems((list) => list?.filter((x) => x.id !== t.id) ?? null);
          setTarget(null);
        }}
      />
      {[...groups.entries()].map(([day, list]) => (
        <section key={day}>
          <h2 className="mb-2 text-sm font-semibold text-slate-500">{day}</h2>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {list.map((m) => {
              const st = statusInfo(m);
              return (
                <Link
                  key={m.id}
                  href={`/meetings/${m.id}`}
                  className="flex items-center gap-3 border-b border-slate-100 px-3 py-3 last:border-0 hover:bg-slate-50 sm:gap-4 sm:px-4"
                >
                  <div className="w-16 shrink-0 text-sm font-medium tabular-nums sm:w-24">
                    {formatTime(m.scheduledStart)}
                    <div className="text-xs font-normal text-slate-500">to {formatTime(m.scheduledEnd)}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{m.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>{m.kind === 'CLASS' ? 'Class' : 'Meeting'}</span>
                      {m.series && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-700">Recurring</span>}
                      <span>· {m._count.invitees} expected</span>
                      <span>· Host {m.host.name}</span>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
                  {view === 'upcoming' && m.status !== 'CANCELLED' && (
                    <span className="hidden sm:inline">
                      <CopyLink code={m.series?.joinCode ?? m.joinCode} compact />
                    </span>
                  )}
                  <TrashButton
                    label={`Delete ${m.title}`}
                    disabled={m.status === 'LIVE'}
                    title={m.status === 'LIVE' ? 'End the meeting before deleting it' : m.seriesId && view === 'upcoming' ? 'Skip this session' : 'Delete'}
                    onClick={() => setTarget(m)}
                  />
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function ClassesList() {
  const [items, setItems] = useState<SeriesListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<SeriesListItem | null>(null);

  useEffect(() => {
    api<SeriesListItem[]>('/series').then(setItems).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!items) return <p className="text-slate-500">Loading…</p>;
  if (!items.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-slate-500">
        No recurring classes yet. Choose <b>Recurring class</b> when creating a meeting to get one permanent link for daily classes.
      </div>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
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
            <p>This cannot be undone. Download the attendance register first if you need it. To only stop new sessions, use <b>Stop class</b> instead.</p>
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
        <Link key={s.id} href={`/classes/${s.id}`} className="rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-brand-500 hover:shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">{s.title}</h3>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
              {s.isActive ? 'Active' : 'Stopped'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">{describeSeries(s)}</p>
          <p className="mt-1 text-xs text-slate-500">
            {s._count.invitees} students · Host {s.host.name}
            {s.endDate ? ` · until ${s.endDate}` : ''}
          </p>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              {s.nextSession ? `Next: ${formatDateTime(s.nextSession.scheduledStart)}` : 'No upcoming session'}
            </span>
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
