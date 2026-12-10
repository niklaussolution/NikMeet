'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell, useSessionUser } from '@/components/AppShell';
import { Button } from '@/components/ui';
import { CopyLink } from '@/components/CopyLink';
import { DeleteDialog, TrashButton, meetingDeleteCopy } from '@/components/DeleteDialog';
import { ReasonDialog } from '@/components/ReasonDialog';
import { api } from '@/lib/api';
import { formatDate, formatTime, MeetingListItem, statusInfo } from '@/lib/meetings';

type Tab = 'upcoming' | 'past';

export default function MeetingsPage() {
  return (
    <AppShell allow={['ADMIN', 'TRAINER']}>
      <Suspense>
        <Meetings />
      </Suspense>
    </AppShell>
  );
}

function Meetings() {
  const router = useRouter();
  const params = useSearchParams();
  const tab: Tab = params.get('tab') === 'past' ? 'past' : 'upcoming';
  const setTab = (t: Tab) => router.replace(`/meetings?tab=${t}`);
  const isTrainer = useSessionUser()?.role === 'TRAINER';

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{isTrainer ? 'General meetings' : 'Meetings'}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {isTrainer
              ? 'Meetings outside your classes. Create one, then send its link to the people you want. Attendance covers everyone who joins.'
              : 'Create meetings and share their links. Recurring classes are run by trainers.'}
          </p>
        </div>
        <Link href="/meetings/new">
          <Button>New meeting</Button>
        </Link>
      </div>

      <div className="mt-6 flex gap-1 border-b border-slate-200 text-sm">
        {(
          [
            ['upcoming', 'Upcoming'],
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

      <div className="mt-5">
        <MeetingList view={tab} />
      </div>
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
  // An upcoming class session is cancelled with a reason, not deleted.
  const skipping = !!target?.seriesId && new Date(target.scheduledEnd).getTime() >= Date.now();

  return (
    <div className="space-y-6">
      <ReasonDialog
        open={!!target && skipping}
        title="Cancel this session?"
        confirmLabel="Cancel session"
        message={copy?.message}
        onClose={() => setTarget(null)}
        onConfirm={async (reason) => {
          const t = target!;
          await api(`/meetings/${t.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
          setItems((list) => list?.filter((x) => x.id !== t.id) ?? null);
          setTarget(null);
        }}
      />
      <DeleteDialog
        open={!!target && !skipping}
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
                    <div className="line-clamp-2 font-medium sm:truncate">{m.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      {/* Phones: the status sits here, under the title. */}
                      <span className={`rounded-full px-2 py-0.5 font-medium sm:hidden ${st.cls}`}>{st.label}</span>
                      <span>{m.kind === 'CLASS' ? 'Class' : 'Meeting'}</span>
                      {m.series && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-700">Recurring</span>}
                      <span>· {m._count.invitees} expected</span>
                      <span className="hidden sm:inline">· Host {m.host.name}</span>
                    </div>
                  </div>
                  <span className={`hidden shrink-0 rounded-full px-2 py-0.5 text-xs font-medium sm:inline ${st.cls}`}>{st.label}</span>
                  {view === 'upcoming' && m.status !== 'CANCELLED' && (
                    <span className="hidden sm:inline">
                      <CopyLink code={m.series?.joinCode ?? m.joinCode} compact />
                    </span>
                  )}
                  <TrashButton
                    label={`Delete ${m.title}`}
                    disabled={m.status === 'LIVE'}
                    title={m.status === 'LIVE' ? 'End the meeting before deleting it' : m.seriesId && view === 'upcoming' ? 'Cancel this session' : 'Delete'}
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
