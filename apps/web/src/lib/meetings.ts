// Types and formatting helpers for meetings and recurring classes.

export type MeetingKind = 'CLASS' | 'GENERAL';
export type MeetingStatus = 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED';

export interface PersonRef {
  id: string;
  name: string;
  email: string;
  mobile?: string | null;
  isActive?: boolean;
  /** Admin made them co-host for this meeting (they join as co-host). */
  isCohost?: boolean;
}

export interface MeetingListItem {
  id: string;
  title: string;
  kind: MeetingKind;
  status: MeetingStatus;
  joinCode: string;
  scheduledStart: string;
  scheduledEnd: string;
  startedAt: string | null;
  endedAt: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  rescheduledFrom?: string | null;
  rescheduleReason?: string | null;
  seriesId: string | null;
  series: { id: string; title: string; joinCode: string } | null;
  host: { id: string; name: string };
  _count: { invitees: number };
}

export interface MeetingDetail extends MeetingListItem {
  description: string | null;
  waitingRoomEnabled: boolean;
  chatEnabled: boolean;
  screenShareEnabled: boolean;
  createdAt: string;
  invitees: PersonRef[];
}

export interface SeriesSummary {
  id: string;
  title: string;
  description: string | null;
  kind: MeetingKind;
  daysOfWeek: number[];
  startTimeLocal: string;
  durationMinutes: number;
  timezone: string;
  startDate: string;
  endDate: string | null;
  isActive: boolean;
  joinCode: string;
  waitingRoomEnabled: boolean;
  chatEnabled: boolean;
  screenShareEnabled: boolean;
  host: { id: string; name: string };
}

export interface SeriesListItem extends SeriesSummary {
  _count: { invitees: number };
  nextSession: { id: string; scheduledStart: string; status: MeetingStatus } | null;
}

export interface SeriesDetail extends SeriesSummary {
  invitees: PersonRef[];
  upcomingSessions: {
    id: string;
    status: MeetingStatus;
    scheduledStart: string;
    scheduledEnd: string;
    joinCode: string;
    rescheduledFrom?: string | null;
    rescheduleReason?: string | null;
  }[];
}

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function joinUrl(code: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/m/${code}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  return `${formatDate(iso)}, ${formatTime(iso)}`;
}

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "10:00" -> "10:00 AM" (locale aware) */
export function formatHm(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function describeDays(days: number[]): string {
  const sorted = [...days].sort();
  const key = sorted.join(',');
  if (key === '0,1,2,3,4,5,6') return 'Every day';
  if (key === '1,2,3,4,5') return 'Mon–Fri';
  if (key === '1,2,3,4,5,6') return 'Mon–Sat';
  return sorted.map((d) => DAY_SHORT[d]).join(', ');
}

/** False for a class the admin only named: no days, months or times yet, so no sessions. */
export const isScheduled = (s: Pick<SeriesSummary, 'daysOfWeek'>) => s.daysOfWeek.length > 0;

export function describeSeries(s: Pick<SeriesSummary, 'daysOfWeek' | 'startTimeLocal' | 'durationMinutes'>): string {
  if (!isScheduled(s)) return 'Schedule not set yet';
  return `${describeDays(s.daysOfWeek)} · ${formatHm(s.startTimeLocal)} – ${formatHm(addMinutesHm(s.startTimeLocal, s.durationMinutes))}`;
}

/** Status label that also accounts for sessions that were never started. */
export function statusInfo(m: Pick<MeetingListItem, 'status' | 'scheduledStart' | 'scheduledEnd'>): { label: string; cls: string } {
  const now = Date.now();
  if (m.status === 'LIVE') return { label: 'Live', cls: 'bg-red-50 text-red-700' };
  if (m.status === 'CANCELLED') return { label: 'Cancelled', cls: 'bg-slate-100 text-slate-500' };
  if (m.status === 'ENDED') return { label: 'Ended', cls: 'bg-slate-100 text-slate-600' };
  if (new Date(m.scheduledEnd).getTime() < now) return { label: 'Not held', cls: 'bg-slate-100 text-slate-500' };
  if (new Date(m.scheduledStart).getTime() <= now) return { label: 'Starting now', cls: 'bg-emerald-50 text-emerald-700' };
  return { label: 'Scheduled', cls: 'bg-brand-50 text-brand-600' };
}

/** Saturday class sessions are hackathons. */
export const isHackathon = (iso: string) => new Date(iso).getDay() === 6;

/** Value for <input type="datetime-local"> from an ISO string or Date. */
export function toLocalInput(d: Date | string): string {
  const dt = typeof d === 'string' ? new Date(d) : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function todayYmd(): string {
  return toLocalInput(new Date()).slice(0, 10);
}

/** "2026-12" for a "YYYY-MM-DD" date. */
export function monthOf(ymd: string): string {
  return ymd.slice(0, 7);
}

/** First and last day ("YYYY-MM-DD") of a "YYYY-MM" month. */
export function monthRange(ym: string): { first: string; last: string } {
  const [y, m] = ym.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${ym}-01`, last: `${ym}-${String(days).padStart(2, '0')}` };
}

/** "2026-12" -> "December 2026" */
export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** This month and the next `count - 1` months, as "YYYY-MM". */
export function upcomingMonths(count = 12): string[] {
  const d = new Date();
  d.setDate(1);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}

/** "10:00" + 90 -> "11:30" (wraps past midnight). */
export function addMinutesHm(hm: string, minutes: number): string {
  const [h, m] = hm.split(':').map(Number);
  const t = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Minutes from one "HH:mm" to a later one on the same day (negative if earlier). */
export function minutesBetween(from: string, to: string): number {
  const [fh, fm] = from.split(':').map(Number);
  const [th, tm] = to.split(':').map(Number);
  return th * 60 + tm - (fh * 60 + fm);
}

/** "December 2026", "December 2026 – March 2027", or "From 2026-12-01, every month until stopped". Empty when not scheduled. */
export function describeMonths(s: Pick<SeriesSummary, 'daysOfWeek' | 'startDate' | 'endDate'>): string {
  if (!isScheduled(s)) return '';
  if (!s.endDate) return `From ${s.startDate}, every month until stopped`;
  const from = monthOf(s.startDate);
  const to = monthOf(s.endDate);
  return from === to ? monthLabel(to) : `${monthLabel(from)} – ${monthLabel(to)}`;
}

/** "10:00 AM – 11:30 AM", or empty when not scheduled. */
export function describeTimes(s: Pick<SeriesSummary, 'daysOfWeek' | 'startTimeLocal' | 'durationMinutes'>): string {
  if (!isScheduled(s)) return '';
  return `${formatHm(s.startTimeLocal)} – ${formatHm(addMinutesHm(s.startTimeLocal, s.durationMinutes))}`;
}
