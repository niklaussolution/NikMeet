import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, AttendanceStatus, AttendeeType, MeetingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { Member } from '../join/meeting-access.guard';
import { addDaysYmd, zonedToUtc } from '../meetings/timezone';

export type MarkStatus = 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED';

export interface MarkChange {
  participantId: string;
  status: MarkStatus;
  remarks?: string;
}

/** Join evidence shown next to each name; attendance itself is never automatic. */
export interface Evidence {
  joined: boolean;
  connected: boolean;
  firstJoinedAt: string | null;
  lastLeftAt: string | null;
  minutes: number;
  reconnects: number;
}

export interface AttendanceRow {
  /** For a guest (not on the list) the id is their attendee id; marking uses it the same way. */
  participant: { id: string; name: string; email: string; mobile: string | null };
  /** Joined without being on the meeting's list. */
  guest: boolean;
  status: AttendanceStatus;
  remarks: string | null;
  markedByName: string | null;
  markedByType: ActorType | null;
  markedAt: string | null;
  editedAfterMeeting: boolean;
  evidence: Evidence;
}

/** Time zone for human-readable times in exports (one-off meetings have none of their own). */
const APP_TZ = process.env.APP_TIMEZONE ?? 'Asia/Kolkata';

const HELD: MeetingStatus[] = [MeetingStatus.LIVE, MeetingStatus.ENDED];

/**
 * Attendance for a meeting's expected list, plus guests who joined without
 * being on it (kept against their attendee row). It is marked
 * by the host or a co-host, never automatically; join data is shown as
 * evidence. Every change is kept in AttendanceAudit.
 */
@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------ one meeting

  async forMeeting(meetingId: string, member: Member | null) {
    const m = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        id: true,
        title: true,
        status: true,
        scheduledStart: true,
        scheduledEnd: true,
        startedAt: true,
        endedAt: true,
        seriesId: true,
        invitees: {
          select: {
            participant: { select: { id: true, name: true, email: true, mobile: true } },
          },
        },
        attendance: {
          include: {
            participant: { select: { id: true, name: true, email: true, mobile: true } },
          },
        },
        attendees: {
          where: {
            OR: [
              { participantId: { not: null }, type: AttendeeType.LISTED },
              // Guests count once they have actually been in the meeting.
              { type: AttendeeType.UNLISTED, OR: [{ firstJoinedAt: { not: null } }, { attendance: { isNot: null } }] },
            ],
          },
          select: {
            id: true,
            type: true,
            email: true,
            displayName: true,
            participantId: true,
            connectionState: true,
            firstJoinedAt: true,
            lastLeftAt: true,
            reconnectCount: true,
            sessions: { select: { joinedAt: true, leftAt: true } },
          },
        },
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');

    // The register: everyone expected, plus anyone already marked (e.g. later removed from the list).
    const people = new Map<string, { id: string; name: string; email: string; mobile: string | null }>();
    for (const i of m.invitees) people.set(i.participant.id, i.participant);
    for (const a of m.attendance) if (a.participant) people.set(a.participant.id, a.participant);
    // Guests: keyed by their attendee id.
    const guests = new Map<string, { id: string; name: string; email: string; mobile: string | null }>();
    for (const a of m.attendees) if (a.type === AttendeeType.UNLISTED) guests.set(a.id, { id: a.id, name: a.displayName, email: a.email, mobile: null });

    const marks = new Map(m.attendance.map((a) => [(a.participantId ?? a.attendeeId)!, a]));
    const joins = new Map(m.attendees.map((a) => [a.type === AttendeeType.UNLISTED ? a.id : a.participantId!, a]));
    const until = m.endedAt ?? new Date();
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

    const rows: AttendanceRow[] = [
      ...[...people.values()].sort(byName).map((p) => ({ p, guest: false })),
      ...[...guests.values()].sort(byName).map((p) => ({ p, guest: true })),
    ].map(({ p, guest }) => {
        const a = marks.get(p.id);
        const j = joins.get(p.id);
        const ms = (j?.sessions ?? []).reduce((sum, s) => sum + Math.max(0, (s.leftAt ?? until).getTime() - s.joinedAt.getTime()), 0);
        return {
          participant: p,
          guest,
          status: a?.status ?? AttendanceStatus.UNMARKED,
          remarks: a?.remarks ?? null,
          markedByName: a?.markedByName ?? null,
          markedByType: a?.markedByType ?? null,
          markedAt: a?.markedAt?.toISOString() ?? null,
          editedAfterMeeting: a?.editedAfterMeeting ?? false,
          evidence: {
            joined: !!j?.firstJoinedAt,
            connected: j?.connectionState === 'CONNECTED' || j?.connectionState === 'RECONNECTING',
            firstJoinedAt: j?.firstJoinedAt?.toISOString() ?? null,
            lastLeftAt: j?.lastLeftAt?.toISOString() ?? null,
            minutes: Math.round(ms / 60000),
            reconnects: j?.reconnectCount ?? 0,
          },
        };
      });

    const count = (s: AttendanceStatus) => rows.filter((r) => r.status === s).length;
    return {
      meeting: {
        id: m.id,
        title: m.title,
        status: m.status,
        scheduledStart: m.scheduledStart,
        scheduledEnd: m.scheduledEnd,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
        seriesId: m.seriesId,
      },
      canEdit: member ? this.editRule(m.status, member) === null : false,
      editNote: member ? this.editRule(m.status, member) : null,
      summary: {
        total: rows.length,
        present: count('PRESENT'),
        absent: count('ABSENT'),
        custom: count('CUSTOM'),
        unmarked: count('UNMARKED'),
      },
      rows,
    };
  }

  /** Null when allowed, otherwise the reason it is not. */
  private editRule(status: MeetingStatus, member: Member): string | null {
    if (status === MeetingStatus.SCHEDULED) return 'Attendance opens when the meeting starts.';
    if (status === MeetingStatus.CANCELLED) return 'This meeting was cancelled.';
    if (status === MeetingStatus.ENDED && member.role !== 'HOST') return 'After the meeting, only the host can change attendance.';
    if (member.role === 'PARTICIPANT') return 'Only the host or a co-host can mark attendance.';
    return null;
  }

  async mark(meetingId: string, member: Member, changes: MarkChange[], opts: { reason?: string; requestId?: string }) {
    const m = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        id: true,
        status: true,
        invitees: { select: { participantId: true } },
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');
    const blocked = this.editRule(m.status, member);
    if (blocked) throw new ForbiddenException(blocked);

    for (const c of changes) {
      if (c.status === 'CUSTOM' && !c.remarks?.trim()) throw new BadRequestException('Type the custom status first.');
    }
    const ids = [...new Set(changes.map((c) => c.participantId))];
    if (ids.length !== changes.length) throw new BadRequestException('Each person may appear only once.');
    const listed = new Set(m.invitees.map((i) => i.participantId));
    const guestRows = await this.prisma.meetingAttendee.findMany({
      where: { meetingId, id: { in: ids }, type: AttendeeType.UNLISTED },
      select: { id: true },
    });
    const guests = new Set(guestRows.map((g) => g.id));
    const existing = await this.prisma.attendance.findMany({
      where: { meetingId, OR: [{ participantId: { in: ids } }, { attendeeId: { in: ids } }] },
    });
    const byPerson = new Map(existing.map((a) => [(a.participantId ?? a.attendeeId)!, a]));
    const unknown = ids.filter((id) => !listed.has(id) && !guests.has(id) && !byPerson.has(id));
    if (unknown.length) throw new BadRequestException('Attendance can only be marked for people on this meeting’s list or who joined it.');

    const after = m.status === MeetingStatus.ENDED;
    const actorType = member.role === 'HOST' ? ActorType.HOST : ActorType.COHOST;
    const actorId = member.role === 'HOST' ? member.user!.id : member.attendeeId!;
    const now = new Date();
    const reason = opts.reason?.trim() || null;

    try {
      await this.prisma.$transaction(async (tx) => {
        let first = true;
        for (const c of changes) {
          const prev = byPerson.get(c.participantId);
          const oldStatus = prev?.status ?? AttendanceStatus.UNMARKED;
          // Leaving a custom status drops its text unless new remarks are given.
          const kept = prev?.status === AttendanceStatus.CUSTOM && c.status !== 'CUSTOM' ? null : (prev?.remarks ?? null);
          const remarks = c.remarks === undefined ? kept : c.remarks.trim() || null;
          if (oldStatus === c.status && remarks === (prev?.remarks ?? null)) continue; // nothing to change
          const isGuest = guests.has(c.participantId) || (!!prev && prev.attendeeId === c.participantId);
          const row = isGuest
            ? await tx.attendance.upsert({
                where: { attendeeId: c.participantId },
                create: { meetingId, attendeeId: c.participantId },
                update: {},
              })
            : await tx.attendance.upsert({
                where: { meetingId_participantId: { meetingId, participantId: c.participantId } },
                create: { meetingId, participantId: c.participantId },
                update: {},
              });
          await tx.attendance.update({
            where: { id: row.id },
            data: {
              status: c.status,
              remarks,
              markedByType: actorType,
              markedById: actorId,
              markedByName: member.name,
              markedAt: now,
              editedAfterMeeting: row.editedAfterMeeting || after,
            },
          });
          await tx.attendanceAudit.create({
            data: {
              attendanceId: row.id,
              oldStatus,
              newStatus: c.status,
              actorType,
              actorId,
              actorName: member.name,
              reason: reason ?? (after ? 'Changed after the meeting' : null),
              remarks,
              // The client's id makes a retried request a no-op (unique); only the first row carries it.
              requestId: first ? (opts.requestId ?? null) : null,
            },
          });
          first = false;
        }
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && opts.requestId) {
        // Same request delivered twice: the first one already applied.
        return this.forMeeting(meetingId, member);
      }
      throw e;
    }
    return this.forMeeting(meetingId, member);
  }

  async history(meetingId: string, participantId: string) {
    // A listed person's id, or a guest's attendee id.
    const a = await this.prisma.attendance.findFirst({
      where: { meetingId, OR: [{ participantId }, { attendeeId: participantId }] },
      include: { history: { orderBy: { changedAt: 'desc' } } },
    });
    return (a?.history ?? []).map((h) => ({
      oldStatus: h.oldStatus,
      newStatus: h.newStatus,
      actorType: h.actorType,
      actorName: h.actorName,
      reason: h.reason,
      remarks: h.remarks,
      changedAt: h.changedAt,
    }));
  }

  // ------------------------------------------------------- class register

  /** Sessions × students for a recurring class, with per-student totals. */
  /** 404 unless this class belongs to the trainer. */
  async assertSeriesOwner(seriesId: string, userId: string) {
    const ok = await this.prisma.meetingSeries.count({
      where: { id: seriesId, hostId: userId },
    });
    if (!ok) throw new NotFoundException('Class not found');
  }

  /** Ended sessions of a class, newest first, each with its students' attendance and join times. */
  async pastSessions(seriesId: string, page = 1) {
    const pageSize = 10;
    // Held sessions, plus sessions a person cancelled with a reason (not the bulk
    // cancels from schedule edits or Stop class).
    const where: Prisma.MeetingWhereInput = {
      seriesId,
      OR: [{ status: MeetingStatus.ENDED }, { status: MeetingStatus.CANCELLED, cancelledAt: { not: null } }],
    };
    const [total, list] = await Promise.all([
      this.prisma.meeting.count({ where }),
      this.prisma.meeting.findMany({
        where,
        orderBy: { scheduledStart: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          status: true,
          scheduledStart: true,
          scheduledEnd: true,
          startedAt: true,
          endedAt: true,
          cancelledAt: true,
          cancelReason: true,
          rescheduledFrom: true,
          rescheduleReason: true,
        },
      }),
    ]);
    const items = [];
    for (const m of list) {
      const changes = { cancelledAt: m.cancelledAt, cancelReason: m.cancelReason, rescheduledFrom: m.rescheduledFrom, rescheduleReason: m.rescheduleReason };
      if (m.status === MeetingStatus.CANCELLED) {
        items.push({ meeting: m, summary: null, rows: [] });
        continue;
      }
      const r = await this.forMeeting(m.id, null);
      items.push({
        meeting: { ...r.meeting, ...changes },
        summary: r.summary,
        rows: r.rows.map((row) => ({
          participant: row.participant,
          guest: row.guest,
          status: row.status,
          remarks: row.remarks,
          firstJoinedAt: row.evidence.firstJoinedAt,
          lastLeftAt: row.evidence.lastLeftAt,
          minutes: row.evidence.minutes,
        })),
      });
    }
    return { items, total, page, pageSize };
  }

  async forSeries(seriesId: string, range: { from?: string; to?: string }) {
    const s = await this.prisma.meetingSeries.findUnique({
      where: { id: seriesId },
      select: {
        id: true,
        title: true,
        timezone: true,
        invitees: {
          select: {
            participant: {
              select: { id: true, name: true, email: true, isActive: true },
            },
          },
        },
      },
    });
    if (!s) throw new NotFoundException('Class not found');

    const where: Prisma.MeetingWhereInput = { seriesId, status: { in: HELD } };
    // Days are the class's own calendar days (its time zone), not UTC days.
    const start: Prisma.DateTimeNullableFilter = {};
    if (range.from) start.gte = zonedToUtc(checkDay(range.from, 'from'), '00:00', s.timezone);
    if (range.to) start.lt = zonedToUtc(addDaysYmd(checkDay(range.to, 'to'), 1), '00:00', s.timezone);
    if (start.gte && start.lt && start.gte >= start.lt) throw new BadRequestException('"From" must be before "to".');
    if (start.gte || start.lt) where.scheduledStart = start;

    const sessions = await this.prisma.meeting.findMany({
      where,
      orderBy: { scheduledStart: 'asc' },
      take: 400,
      select: {
        id: true,
        status: true,
        scheduledStart: true,
        invitees: { select: { participantId: true } },
        attendance: { select: { participantId: true, attendeeId: true, status: true } },
        attendees: {
          where: { type: { in: [AttendeeType.LISTED, AttendeeType.UNLISTED] } },
          select: { id: true, type: true, email: true, displayName: true, participantId: true, firstJoinedAt: true },
        },
      },
    });

    const people = new Map<string, { id: string; name: string; email: string; isActive: boolean }>();
    for (const i of s.invitees) people.set(i.participant.id, i.participant);
    const missing = new Set<string>();
    for (const ses of sessions) for (const a of ses.attendance) if (a.participantId && !people.has(a.participantId)) missing.add(a.participantId);
    if (missing.size) {
      const extra = await this.prisma.participant.findMany({
        where: { id: { in: [...missing] } },
        select: { id: true, name: true, email: true, isActive: true },
      });
      for (const p of extra) people.set(p.id, p);
    }

    type Cell = 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED' | null; // null = was not on that session's list
    const students = [...people.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => {
        const cells: Cell[] = sessions.map((ses) => {
          const mark = ses.attendance.find((a) => a.participantId === p.id);
          if (mark) return mark.status;
          return ses.invitees.some((i) => i.participantId === p.id) ? 'UNMARKED' : null;
        });
        const joined = sessions.map((ses) => ses.attendees.some((a) => a.participantId === p.id && a.firstJoinedAt));
        const expected = cells.filter((c) => c !== null).length;
        const present = cells.filter((c) => c === 'PRESENT').length;
        const absent = cells.filter((c) => c === 'ABSENT').length;
        const custom = cells.filter((c) => c === 'CUSTOM').length;
        return {
          participant: p,
          guest: false,
          cells,
          joined,
          totals: {
            expected,
            present,
            absent,
            custom,
            unmarked: expected - present - absent - custom,
            percent: expected ? Math.round((present / expected) * 100) : null,
          },
        };
      });

    // Guests (joined without being on the list), one row per email across sessions.
    const guestList = new Map<string, { id: string; name: string; email: string; isActive: boolean }>();
    for (const ses of sessions)
      for (const a of ses.attendees)
        if (a.type === AttendeeType.UNLISTED && (a.firstJoinedAt || ses.attendance.some((x) => x.attendeeId === a.id)) && !guestList.has(a.email))
          guestList.set(a.email, { id: `guest:${a.email}`, name: a.displayName, email: a.email, isActive: true });
    const guestRows = [...guestList.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => {
        const cells: Cell[] = sessions.map((ses) => {
          const a = ses.attendees.find((x) => x.type === AttendeeType.UNLISTED && x.email === g.email);
          if (!a) return null;
          const mark = ses.attendance.find((x) => x.attendeeId === a.id);
          if (mark) return mark.status;
          return a.firstJoinedAt ? 'UNMARKED' : null;
        });
        const joined = sessions.map((ses) => ses.attendees.some((x) => x.type === AttendeeType.UNLISTED && x.email === g.email && !!x.firstJoinedAt));
        const expected = cells.filter((c) => c !== null).length;
        const present = cells.filter((c) => c === 'PRESENT').length;
        const absent = cells.filter((c) => c === 'ABSENT').length;
        const custom = cells.filter((c) => c === 'CUSTOM').length;
        return {
          participant: g,
          guest: true,
          cells,
          joined,
          totals: { expected, present, absent, custom, unmarked: expected - present - absent - custom, percent: expected ? Math.round((present / expected) * 100) : null },
        };
      });
    students.push(...guestRows);

    return {
      series: { id: s.id, title: s.title, timezone: s.timezone },
      sessions: sessions.map((x) => ({
        id: x.id,
        status: x.status,
        scheduledStart: x.scheduledStart,
      })),
      students,
    };
  }

  // ------------------------------------------------------------------- CSV

  async meetingCsv(meetingId: string): Promise<{ filename: string; csv: string }> {
    const d = await this.forMeeting(meetingId, null);
    const lines = [
      ['Name', 'Email', 'Mobile', 'On the list', 'Status', 'Joined', 'First joined', 'Minutes online', 'Reconnects', 'Marked by', 'Marked at', 'Changed after meeting', 'Remarks'],
      ...d.rows.map((r) => [
        r.participant.name,
        r.participant.email,
        r.participant.mobile ?? '',
        r.guest ? 'No (guest)' : 'Yes',
        r.status === 'CUSTOM' ? (r.remarks ?? 'Custom') : label(r.status),
        r.evidence.joined ? 'Yes' : 'No',
        r.evidence.firstJoinedAt ? dateTimeInZone(new Date(r.evidence.firstJoinedAt), APP_TZ) : '',
        String(r.evidence.minutes),
        String(r.evidence.reconnects),
        r.markedByName ?? '',
        r.markedAt ? dateTimeInZone(new Date(r.markedAt), APP_TZ) : '',
        r.editedAfterMeeting ? 'Yes' : 'No',
        r.remarks ?? '',
      ]),
    ];
    const day = dayInZone(d.meeting.startedAt ?? d.meeting.scheduledStart ?? new Date(), APP_TZ);
    return {
      filename: `attendance-${slug(d.meeting.title)}-${day}.csv`,
      csv: toCsv(lines),
    };
  }

  async seriesCsv(seriesId: string, range: { from?: string; to?: string }): Promise<{ filename: string; csv: string }> {
    const d = await this.forSeries(seriesId, range);
    const dates = d.sessions.map((s) => dayInZone(s.scheduledStart!, d.series.timezone));
    const lines = [
      ['Name', 'Email', 'On the list', ...dates, 'Present', 'Absent', 'Unmarked', 'Attendance %'],
      ...d.students.map((st) => [
        st.participant.name,
        st.participant.email,
        st.guest ? 'No (guest)' : 'Yes',
        ...st.cells.map((c) => (c === null ? 'n/a' : c === 'PRESENT' ? 'P' : c === 'ABSENT' ? 'A' : c === 'CUSTOM' ? 'C' : '')),
        String(st.totals.present),
        String(st.totals.absent),
        String(st.totals.unmarked),
        st.totals.percent === null ? '' : `${st.totals.percent}%`,
      ]),
    ];
    return {
      filename: `attendance-${slug(d.series.title)}.csv`,
      csv: toCsv(lines),
    };
  }
}

function label(s: AttendanceStatus) {
  return s === 'PRESENT' ? 'Present' : s === 'ABSENT' ? 'Absent' : s === 'CUSTOM' ? 'Custom' : 'Not marked';
}

function checkDay(v: string, name: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException(`"${name}" must be a date (YYYY-MM-DD).`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new BadRequestException(`"${name}" is not a valid date.`);
  return v;
}

function dayInZone(d: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function dateTimeInZone(d: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'meeting'
  );
}

/** CSV with Excel formula injection neutralised (cells starting with = + - @ tab CR). */
function toCsv(rows: string[][]): string {
  const cell = (v: string) => {
    let s = v ?? '';
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
