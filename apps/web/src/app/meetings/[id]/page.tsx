'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui';
import { CopyLink } from '@/components/CopyLink';
import { MeetingPeople } from '@/components/MeetingPeople';
import { useSessionUser } from '@/components/AppShell';
import { downloadMeetingPdf } from '@/lib/meetingPdf';
import { FiDownload, FiFileText } from 'react-icons/fi';
import { AttendanceSheet } from '@/components/AttendanceSheet';
import { DeleteDialog, meetingDeleteCopy } from '@/components/DeleteDialog';
import { ReasonDialog } from '@/components/ReasonDialog';
import { StaffPolls, type Call, type Poll } from '@/components/polls/Polls';
import { api } from '@/lib/api';
import { formatDateTime, formatDuration, formatTime, MeetingDetail, statusInfo } from '@/lib/meetings';

export default function MeetingPage() {
  return (
    <AppShell allow={['ADMIN', 'TRAINER']}>
      <Suspense>
        <MeetingView />
      </Suspense>
    </AppShell>
  );
}

function MeetingView() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const justCreated = params.get('created') === '1';
  const justEnded = params.get('ended') === '1';
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const me = useSessionUser();
  const isAdmin = me?.role === 'ADMIN';

  async function pdf() {
    setPdfBusy(true);
    try {
      await downloadMeetingPdf(id);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not make the PDF.');
    } finally {
      setPdfBusy(false);
    }
  }

  const load = useCallback(() => {
    api<MeetingDetail>(`/meetings/${id}`)
      .then(setM)
      .catch((e) => setError(e.message));
  }, [id]);
  const meetingCall = useCallback(<T,>(path: string, init?: RequestInit) => api<T>(`/meetings/${id}${path}`, init), [id]);
  useEffect(load, [load]);

  async function endMeeting() {
    if (!confirm('End the meeting for everyone?')) return;
    setBusy(true);
    try {
      await api(`/meetings/${id}/end`, { method: 'POST' });
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-red-600">{error}</p>;
  if (!m) return <p className="text-slate-500">Loading…</p>;

  const st = statusInfo(m);
  const editable = m.status === 'SCHEDULED' && new Date(m.scheduledEnd).getTime() > Date.now();
  const minutes = Math.round((new Date(m.scheduledEnd).getTime() - new Date(m.scheduledStart).getTime()) / 60000);
  const shareCode = m.series?.joinCode ?? m.joinCode;
  const del = meetingDeleteCopy(m);

  return (
    <div>
      {/* Class sessions belong to a trainer's class; one-off meetings to the admin list. */}
      <Link href={m.series ? `/classes/${m.series.id}` : '/meetings'} className="text-sm text-slate-500 hover:text-ink">
        {m.series ? `← ${m.series.title}` : '← Meetings'}
      </Link>

      {justCreated && (
        <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Meeting created. Copy the link below and share it.</div>
      )}

      {justEnded && m.status === 'ENDED' && <div className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700">The meeting has ended.</div>}

      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold">{m.title}</h1>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
          </div>
          <p className="mt-1 text-slate-600">
            {formatDateTime(m.scheduledStart)} – {formatTime(m.scheduledEnd)} · {formatDuration(minutes)}
          </p>
          <p className="mt-0.5 text-sm text-slate-500">
            {m.kind === 'CLASS' ? 'Class' : 'General meeting'} · Host {m.host.name}
            {m.series && (
              <>
                {' · Part of '}
                <Link href={`/classes/${m.series.id}`} className="text-brand-600 hover:underline">
                  {m.series.title}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(m.status === 'LIVE' || m.status === 'ENDED') && (
            <Button variant="secondary" disabled={pdfBusy} onClick={pdf}>
              <FiFileText aria-hidden /> {pdfBusy ? 'Making PDF…' : 'Download PDF'}
            </Button>
          )}
          {m.status === 'LIVE' && (
            <>
              <Link href={`/meetings/${m.id}/live`}>
                <Button>Rejoin as host</Button>
              </Link>
              <Button variant="danger" disabled={busy} onClick={endMeeting}>
                End meeting
              </Button>
            </>
          )}
          {editable && (
            <Link href={`/meetings/${m.id}/live`}>
              <Button>Start meeting</Button>
            </Link>
          )}
          {editable && (
            <>
              <Link href={`/meetings/${m.id}/edit`}>
                <Button variant="secondary">Edit</Button>
              </Link>
              <Button variant="secondary" disabled={busy} onClick={() => setCancelling(true)}>
                {m.seriesId ? 'Cancel session' : 'Cancel meeting'}
              </Button>
            </>
          )}
          {/* An upcoming class session is cancelled (with a reason) above, not deleted. */}
          {m.status !== 'LIVE' && !(m.seriesId && new Date(m.scheduledEnd).getTime() >= Date.now()) && (
            <Button variant="secondary" className="text-red-600" disabled={busy} onClick={() => setDeleting(true)}>
              {m.seriesId && new Date(m.scheduledEnd).getTime() >= Date.now() ? 'Skip session' : 'Delete'}
            </Button>
          )}
        </div>
      </div>
      <DeleteDialog
        open={deleting}
        title={del.title}
        message={del.message}
        confirmLabel={del.confirm}
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          await api(`/meetings/${m.id}`, { method: 'DELETE' });
          router.replace(m.series ? `/classes/${m.series.id}` : `/meetings?tab=${m.status === 'ENDED' ? 'past' : 'upcoming'}`);
        }}
      />
      <ReasonDialog
        open={cancelling}
        title={m.seriesId ? 'Cancel this session?' : 'Cancel this meeting?'}
        confirmLabel={m.seriesId ? 'Cancel session' : 'Cancel meeting'}
        message={
          <p>
            {m.seriesId
              ? 'This session will not take place. The class carries on with its other sessions, and the cancellation shows in the class history.'
              : 'The link will stop working for this meeting.'}
          </p>
        }
        onClose={() => setCancelling(false)}
        onConfirm={async (reason) => {
          setM(await api<MeetingDetail>(`/meetings/${m.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }));
          setCancelling(false);
        }}
      />

      {m.status === 'CANCELLED' && m.cancelReason && (
        <div className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700">
          <b>Cancelled</b>
          {m.cancelledAt && ` on ${formatDateTime(m.cancelledAt)}`}. Reason: {m.cancelReason}
        </div>
      )}
      {m.rescheduledFrom && m.rescheduleReason && (
        <div className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Rescheduled</b> from {formatDateTime(m.rescheduledFrom)}. Reason: {m.rescheduleReason}
        </div>
      )}

      {/* Phones: one column. Laptops: attendance, polls and people left; link and settings right. */}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <aside className="space-y-4 lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1">
      {m.status !== 'CANCELLED' && m.status !== 'ENDED' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">{m.series ? 'Class link' : 'Meeting link'}</h2>
          <p className="mt-0.5 mb-3 text-sm text-slate-500">
            {m.series
              ? 'This is the permanent link for the whole class. It always opens the current or next session.'
              : 'Share this link with participants. They enter their email and wait for you to admit them.'}
          </p>
          <CopyLink code={shareCode} />
        </section>
      )}

      <section className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-label="Meeting settings">
        <Setting label="Waiting room" on={m.waitingRoomEnabled} />
        <Setting label="Chat" on={m.chatEnabled} />
        <Setting label="Participant screen share" on={m.screenShareEnabled} />
      </section>

      {m.description && <p className="whitespace-pre-line rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">{m.description}</p>}
      </aside>

      <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-start-1 [&>section:first-child]:mt-0">

      {/* Everyone on the list, plus guests who joined without being on it. */}
      {(m.status === 'LIVE' || m.status === 'ENDED') && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">Attendance</h2>
              <p className="text-sm text-slate-500">
                {m.status === 'LIVE'
                  ? 'You and your co-hosts can mark it during the meeting.'
                  : 'Changes made now are flagged as “edited later” and kept in the history.'}
              </p>
            </div>
            <a
              href={`/api/meetings/${m.id}/attendance/export.csv`}
              className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
            >
              <FiDownload aria-hidden /> Download CSV
            </a>
          </div>
          <AttendanceSheet call={meetingCall} pollMs={m.status === 'LIVE' ? 10000 : undefined} />
        </section>
      )}

      {/* The host prepares polls and quiz questions here and starts them in the meeting. */}
      {me?.id === m.host.id && m.status !== 'CANCELLED' && <MeetingPolls call={meetingCall} live={m.status === 'LIVE'} ended={m.status === 'ENDED'} />}

      <MeetingPeople
        meetingId={m.id}
        people={m.invitees}
        // Admins feed people straight into their own upcoming or live meetings.
        canEdit={isAdmin && !m.seriesId && (m.status === 'SCHEDULED' || m.status === 'LIVE')}
        onChanged={load}
      />
      </div>
      </div>
    </div>
  );
}

/** Polls & quiz questions for this meeting: prepare before, see answers and export scores after. */
function MeetingPolls({ call, live, ended }: { call: Call; live: boolean; ended: boolean }) {
  const [polls, setPolls] = useState<Poll[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    call<Poll[]>('/polls')
      .then(setPolls)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the questions.'));
  }, [call]);
  useEffect(load, [load]);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">Polls &amp; quiz</h2>
      <p className="mb-3 mt-0.5 text-sm text-slate-500">
        {ended
          ? 'Questions from this meeting: open “Who answered” to see each student’s name, email and answer. Export the scores as a spreadsheet.'
          : 'Prepare questions now. In the meeting, open Polls and press Start on each one; students answer live.'}
      </p>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {ended && polls && polls.length === 0 ? (
        <p className="text-sm text-slate-500">No questions were asked in this meeting.</p>
      ) : (
        <StaffPolls call={call} polls={polls} live={live} over={ended} reload={load} onError={setError} />
      )}
    </section>
  );
}

function Setting({ label, on }: { label: string; on: boolean }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 text-sm">
      <span>{label}</span>
      <span className={on ? 'font-medium text-emerald-700' : 'text-slate-400'}>{on ? 'On' : 'Off'}</span>
    </div>
  );
}
