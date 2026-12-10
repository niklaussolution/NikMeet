'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { FiChevronDown, FiChevronRight, FiExternalLink, FiFileText } from 'react-icons/fi';
import { formatDate, formatTime } from '@/lib/meetings';
import { downloadMeetingPdf } from '@/lib/meetingPdf';

type Status = 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED';

interface PastSession {
  meeting: {
    id: string;
    status: 'ENDED' | 'CANCELLED';
    scheduledStart: string;
    scheduledEnd: string;
    startedAt: string | null;
    endedAt: string | null;
    cancelledAt?: string | null;
    cancelReason?: string | null;
    rescheduledFrom?: string | null;
    rescheduleReason?: string | null;
  };
  /** Null for a cancelled session. */
  summary: { total: number; present: number; absent: number; custom?: number; unmarked: number } | null;
  rows: {
    participant: { id: string; name: string; email: string };
    guest?: boolean;
    status: Status;
    remarks?: string | null;
    firstJoinedAt: string | null;
    lastLeftAt: string | null;
    minutes: number;
  }[];
}

interface Page {
  items: PastSession[];
  total: number;
  page: number;
  pageSize: number;
}

const BADGE: Record<Status, { label: string; cls: string }> = {
  PRESENT: { label: 'Present', cls: 'bg-emerald-50 text-emerald-700' },
  ABSENT: { label: 'Absent', cls: 'bg-red-50 text-red-700' },
  CUSTOM: { label: 'Custom', cls: 'bg-violet-50 text-violet-700' },
  UNMARKED: { label: 'Not marked', cls: 'bg-slate-100 text-slate-500' },
};

/**
 * Ended and cancelled sessions of a class: when they ran (or why they were
 * cancelled or moved), and each student's attendance and join times.
 */
export function PastSessions({ seriesId }: { seriesId: string }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [pdf, setPdf] = useState<string | null>(null);
  async function savePdf(id: string) {
    setPdf(id);
    try {
      await downloadMeetingPdf(id);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not make the PDF.');
    } finally {
      setPdf(null);
    }
  }

  const load = useCallback(() => {
    api<Page>(`/series/${seriesId}/attendance/sessions?page=${page}`)
      // All sessions start collapsed; click one to see its students.
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load sessions.'));
  }, [seriesId, page]);
  useEffect(load, [load]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (data.total === 0) return <p className="text-sm text-slate-500">No session has ended or been cancelled yet.</p>;

  const pages = Math.ceil(data.total / data.pageSize);
  return (
    <div>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {data.items.map(({ meeting: m, summary, rows }) => {
          const moved = m.rescheduledFrom ? (
            <span className="text-xs text-amber-800">
              Rescheduled from {formatDate(m.rescheduledFrom)}, {formatTime(m.rescheduledFrom)}
              {m.rescheduleReason ? ` · ${m.rescheduleReason}` : ''}
            </span>
          ) : null;
          if (m.status === 'CANCELLED' || !summary) {
            return (
              <div key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-3 text-sm last:border-0">
                <span className="w-4" />
                <span className="font-medium text-slate-500 line-through">{formatDate(m.scheduledStart)}</span>
                <span className="text-slate-400 line-through">
                  {formatTime(m.scheduledStart)} – {formatTime(m.scheduledEnd)}
                </span>
                <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Cancelled</span>
                <span className="basis-full pl-8 text-xs text-slate-600">
                  Reason: {m.cancelReason || '—'}
                  {m.cancelledAt && <span className="text-slate-400"> · cancelled {formatDate(m.cancelledAt)}</span>}
                </span>
                {moved && <span className="basis-full pl-8">{moved}</span>}
              </div>
            );
          }
          const isOpen = open === m.id;
          const from = m.startedAt ?? m.scheduledStart;
          const to = m.endedAt ?? m.scheduledEnd;
          return (
            <div key={m.id} className="border-b border-slate-100 last:border-0">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : m.id)}
                aria-expanded={isOpen}
                className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left text-sm hover:bg-slate-50"
              >
                <span className="w-4 text-slate-400">{isOpen ? <FiChevronDown aria-hidden /> : <FiChevronRight aria-hidden />}</span>
                <span className="font-medium">{formatDate(from)}</span>
                <span className="text-slate-600">
                  {formatTime(from)} – {formatTime(to)}
                </span>
                <span className="ml-auto flex gap-2 text-xs">
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">{summary.present} present</span>
                  <span className="rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700">{summary.absent} absent</span>
                  {!!summary.custom && <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700">{summary.custom} custom</span>}
                  {summary.unmarked > 0 && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-500">{summary.unmarked} not marked</span>
                  )}
                </span>
                {moved && <span className="basis-full pl-8">{moved}</span>}
              </button>
              {isOpen && (
                <div className="border-t border-slate-100 bg-slate-50/50 px-4 pb-4 pt-2">
                  {rows.length === 0 ? (
                    <p className="py-3 text-sm text-slate-500">No students were on this session&apos;s list.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="nm-stack w-full text-left text-sm">
                        <thead className="text-xs uppercase tracking-wide text-slate-500">
                          <tr>
                            <th className="py-2 pr-3 font-medium">Student</th>
                            <th className="py-2 pr-3 font-medium">Attendance</th>
                            <th className="py-2 pr-3 font-medium">Joined</th>
                            <th className="py-2 pr-3 font-medium">Left</th>
                            <th className="py-2 font-medium">In class</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.participant.id} className="border-t border-slate-100">
                              <td className="py-2 pr-3">
                                <div className="font-medium">
                                  {r.participant.name}
                                  {r.guest && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800" title="Joined without being on the list">Guest</span>}
                                </div>
                                <div className="text-xs text-slate-500">{r.participant.email}</div>
                              </td>
                              <td className="py-2 pr-3">
                                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[r.status].cls}`}>
                                  {r.status === 'CUSTOM' && r.remarks ? r.remarks : BADGE[r.status].label}
                                </span>
                              </td>
                              <td className="py-2 pr-3 text-slate-600" data-label="Joined">{r.firstJoinedAt ? formatTime(r.firstJoinedAt) : '—'}</td>
                              <td className="py-2 pr-3 text-slate-600" data-label="Left">{r.lastLeftAt ? formatTime(r.lastLeftAt) : r.firstJoinedAt ? formatTime(to) : '—'}</td>
                              <td className="py-2 text-slate-600" data-label="In class">{r.firstJoinedAt ? `${r.minutes} min` : 'Did not join'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-4">
                    <Link href={`/meetings/${m.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
                      <FiExternalLink aria-hidden /> Open session
                    </Link>
                    <button
                      type="button"
                      onClick={() => savePdf(m.id)}
                      disabled={pdf === m.id}
                      className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline disabled:opacity-50"
                    >
                      <FiFileText aria-hidden /> {pdf === m.id ? 'Making PDF…' : 'Download PDF'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
          <span>
            Page {data.page} of {pages} · {data.total} sessions
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-40"
            >
              Newer
            </button>
            <button
              type="button"
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-40"
            >
              Older
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
