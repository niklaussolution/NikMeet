// Types and formatting helpers for meetings and recurring classes.

export type MeetingKind = 'CLASS' | 'GENERAL';
export type MeetingStatus = 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED';

export interface PersonRef {
  id: string;
  name: string;
  email: string;
  mobile?: string | null;
  isActive?: boolean;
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
  upcomingSessions: { id: string; status: MeetingStatus; scheduledStart: string; scheduledEnd: string; joinCode: string }[];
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

export function describeSeries(s: Pick<SeriesSummary, 'daysOfWeek' | 'startTimeLocal' | 'durationMinutes'>): string {
  return `${describeDays(s.daysOfWeek)} · ${formatHm(s.startTimeLocal)} · ${formatDuration(s.durationMinutes)}`;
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

/** Value for <input type="datetime-local"> from an ISO string or Date. */
export function toLocalInput(d: Date | string): string {
  const dt = typeof d === 'string' ? new Date(d) : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function todayYmd(): string {
  return toLocalInput(new Date()).slice(0, 10);
}
