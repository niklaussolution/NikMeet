import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { MeetingStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SessionUser, scopeOf } from '../auth/auth.service';
import { generateJoinCode } from './join-code';
import { addDaysYmd, dayOfWeek, isValidTimeZone, ymdInZone, zonedToUtc } from './timezone';
import { placeInClass } from './batch';
import { AddPeopleDto, CreateMeetingDto, CreateSeriesDto, ListMeetingsQuery, MoveStudentsDto, UpdateMeetingDto, UpdateSeriesDto } from './meetings.dto';
import { MAX_COHOSTS } from './cohosts';
import { isValidEmail, normalizeEmail, normalizeName } from '../participants/normalize';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
/** How far ahead recurring sessions are materialised. */
const SERIES_HORIZON_DAYS = 14;
/** A scheduled start may be at most this far in the past (clock skew / slow form). */
const PAST_GRACE_MS = 5 * 60 * 1000;

type Tx = Prisma.TransactionClient;

/** The private "list" of people an admin added to one meeting. */
const meetingScope = (meetingId: string) => `meeting:${meetingId}`;

const meetingListSelect = {
  id: true,
  title: true,
  kind: true,
  status: true,
  joinCode: true,
  scheduledStart: true,
  scheduledEnd: true,
  startedAt: true,
  endedAt: true,
  seriesId: true,
  series: { select: { id: true, title: true, joinCode: true } },
  host: { select: { id: true, name: true } },
  _count: { select: { invitees: true } },
} satisfies Prisma.MeetingSelect;

@Injectable()
export class MeetingsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- helpers

  /** A code unused by any meeting or series (both share the /m/<code> URL space). */
  private async uniqueJoinCode(db: Tx | PrismaService = this.prisma): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const code = generateJoinCode();
      const [m, s] = await Promise.all([
        db.meeting.findUnique({
          where: { joinCode: code },
          select: { id: true },
        }),
        db.meetingSeries.findUnique({
          where: { joinCode: code },
          select: { id: true },
        }),
      ]);
      if (!m && !s) return code;
    }
    throw new Error('Could not generate a unique join code');
  }

  /** Meetings an account may manage: a trainer only their own; admins those run by any admin. */
  private ownedBy(user: SessionUser): Prisma.UserWhereInput {
    return user.role === 'TRAINER' ? { id: user.id } : { role: 'ADMIN' };
  }

  /** 404 (not 403) for someone else's meeting, so ids of other lists do not leak. */
  private async assertMeeting(id: string, user: SessionUser) {
    const ok = await this.prisma.meeting.count({
      where: { id, host: this.ownedBy(user) },
    });
    if (!ok) throw new NotFoundException('Meeting not found');
  }

  /** Classes belong to one trainer. */
  private async assertSeries(id: string, user: SessionUser) {
    const ok = await this.prisma.meetingSeries.count({
      where: { id, hostId: user.id },
    });
    if (!ok) throw new NotFoundException('Class not found');
  }

  /** Selected people must be active and from the actor's own participant list. */
  private async assertActiveParticipants(ids: string[], actor: SessionUser) {
    if (!ids.length) return;
    const found = await this.prisma.participant.count({
      where: { id: { in: ids }, isActive: true, scope: scopeOf(actor) },
    });
    if (found !== ids.length) {
      throw new BadRequestException('Some selected participants no longer exist or are inactive. Refresh and try again.');
    }
  }

  private audit(actor: SessionUser, action: string, targetType: string, targetId: string, metadata: object = {}) {
    return this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action,
        targetType,
        targetId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }

  // ------------------------------------------------------- one-time meetings

  async createMeeting(dto: CreateMeetingDto, actor: SessionUser) {
    // A trainer's one-off meeting is a general meeting: link only, no list, no attendance.
    if (actor.role === 'TRAINER') dto.kind = 'GENERAL';
    // Nobody is picked from a list here: the admin adds people on the meeting's page afterwards.
    dto.participantIds = [];
    const now = Date.now();
    const start = dto.scheduledStart ? new Date(dto.scheduledStart) : new Date(now);
    if (dto.scheduledStart && start.getTime() < now - PAST_GRACE_MS) {
      throw new BadRequestException('The start time is in the past.');
    }
    await this.assertActiveParticipants(dto.participantIds, actor);

    const id = randomUUID();
    const meeting = await this.prisma.meeting.create({
      data: {
        id,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        kind: dto.kind,
        hostId: actor.id,
        joinCode: await this.uniqueJoinCode(),
        roomName: `nm-${id}`,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + dto.durationMinutes * 60000),
        waitingRoomEnabled: dto.waitingRoomEnabled ?? true,
        chatEnabled: dto.chatEnabled ?? true,
        screenShareEnabled: dto.screenShareEnabled ?? true,
        invitees: {
          createMany: {
            data: dto.participantIds.map((participantId) => ({
              participantId,
            })),
          },
        },
      },
      select: { id: true },
    });
    await this.audit(actor, 'meeting.create', 'meeting', meeting.id, {
      instant: !dto.scheduledStart,
    });
    return this.getMeeting(meeting.id, actor);
  }

  async getMeeting(id: string, user: SessionUser) {
    await this.assertMeeting(id, user);
    const m = await this.prisma.meeting.findUnique({
      where: { id },
      select: {
        ...meetingListSelect,
        description: true,
        waitingRoomEnabled: true,
        chatEnabled: true,
        screenShareEnabled: true,
        createdAt: true,
        invitees: {
          select: {
            isCohost: true,
            participant: {
              select: {
                id: true,
                name: true,
                email: true,
                mobile: true,
                isActive: true,
              },
            },
          },
          orderBy: { participant: { name: 'asc' } },
        },
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');
    const { invitees, ...rest } = m;
    return { ...rest, invitees: invitees.map((i) => ({ ...i.participant, isCohost: i.isCohost })) };
  }

  // ------------------------------------------------- people fed by the admin

  /** One-off admin meeting that is still upcoming or live. */
  private async feedableMeeting(id: string, actor: SessionUser) {
    await this.assertMeeting(id, actor);
    const m = await this.prisma.meeting.findUniqueOrThrow({
      where: { id },
      select: { id: true, status: true, seriesId: true, invitees: { select: { participantId: true, isCohost: true } } },
    });
    if (m.seriesId) throw new BadRequestException('Class sessions take their students from the class.');
    if (m.status === MeetingStatus.ENDED || m.status === MeetingStatus.CANCELLED) {
      throw new BadRequestException('People can only be added to an upcoming or live meeting.');
    }
    return m;
  }

  /**
   * Adds people to a meeting by name and email: they go on the admin's list
   * (or are found there by email) and on this meeting's list, so attendance
   * applies to them. Nothing is saved if any row has a problem.
   */
  async addPeople(id: string, dto: AddPeopleDto, actor: SessionUser) {
    const m = await this.feedableMeeting(id, actor);
    const rowErrors: Record<number, { name?: string; email?: string }> = {};
    const seen = new Map<string, number>();
    const rows = dto.rows.map((r, i) => {
      const name = normalizeName(r.name);
      const email = normalizeEmail(r.email);
      const e: { name?: string; email?: string } = {};
      if (!name) e.name = 'Name is required';
      else if (name.length > 120) e.name = 'Name is too long (max 120)';
      if (!email) e.email = 'Email is required';
      else if (!isValidEmail(email)) e.email = 'Not a valid email';
      else if (seen.has(email)) e.email = `Same email as row ${seen.get(email)! + 1}`;
      if (email) seen.set(email, seen.has(email) ? seen.get(email)! : i);
      if (e.name || e.email) rowErrors[i] = e;
      return { name, email, cohost: !!r.cohost };
    });
    if (Object.keys(rowErrors).length) return { added: 0, rowErrors };

    // These people belong to this meeting only: they are on no participant list.
    const scope = meetingScope(id);
    const existing = await this.prisma.participant.findMany({
      where: { scope, email: { in: rows.map((r) => r.email) } },
      select: { id: true, email: true },
    });
    const idByEmail = new Map(existing.map((p) => [p.email, p.id]));
    const cohostAlready = new Set(m.invitees.filter((i) => i.isCohost).map((i) => i.participantId));
    const wantCohost = rows.filter((r) => r.cohost && !cohostAlready.has(idByEmail.get(r.email) ?? '')).length;
    if (cohostAlready.size + wantCohost > MAX_COHOSTS) {
      throw new BadRequestException(`A meeting can have at most ${MAX_COHOSTS} co-hosts.`);
    }

    let added = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const r of rows) {
        let pid = idByEmail.get(r.email);
        if (pid) {
          await tx.participant.update({ where: { id: pid }, data: { isActive: true } });
        } else {
          pid = (await tx.participant.create({ data: { name: r.name, email: r.email, scope, createdById: actor.id }, select: { id: true } })).id;
        }
        const before = await tx.meetingInvitee.findUnique({ where: { meetingId_participantId: { meetingId: id, participantId: pid } } });
        await tx.meetingInvitee.upsert({
          where: { meetingId_participantId: { meetingId: id, participantId: pid } },
          create: { meetingId: id, participantId: pid, isCohost: r.cohost },
          update: { isCohost: r.cohost || before?.isCohost || false },
        });
        if (!before) added++;
        // Already in the live meeting as a guest with this email: now they are on the list.
        await tx.meetingAttendee.updateMany({
          where: { meetingId: id, email: r.email, type: 'UNLISTED' },
          data: { type: 'LISTED', participantId: pid },
        });
      }
    });
    await this.audit(actor, 'meeting.people.add', 'meeting', id, { count: rows.length });
    return { added, rowErrors: {} };
  }

  async setPersonCohost(id: string, participantId: string, cohost: boolean, actor: SessionUser) {
    const m = await this.feedableMeeting(id, actor);
    const invite = m.invitees.find((i) => i.participantId === participantId);
    if (!invite) throw new NotFoundException('That person is not on this meeting’s list.');
    if (cohost && !invite.isCohost && m.invitees.filter((i) => i.isCohost).length >= MAX_COHOSTS) {
      throw new BadRequestException(`A meeting can have at most ${MAX_COHOSTS} co-hosts. Remove one first.`);
    }
    await this.prisma.meetingInvitee.update({ where: { meetingId_participantId: { meetingId: id, participantId } }, data: { isCohost: cohost } });
    await this.audit(actor, cohost ? 'meeting.people.cohost' : 'meeting.people.uncohost', 'meeting', id, { participantId });
    return { ok: true };
  }

  async removePerson(id: string, participantId: string, actor: SessionUser) {
    await this.feedableMeeting(id, actor);
    await this.prisma.meetingInvitee.deleteMany({ where: { meetingId: id, participantId } });
    await this.audit(actor, 'meeting.people.remove', 'meeting', id, { participantId });
    return { ok: true };
  }

  private async editableMeeting(id: string) {
    const m = await this.prisma.meeting.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        scheduledStart: true,
        scheduledEnd: true,
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.status !== MeetingStatus.SCHEDULED) {
      throw new BadRequestException(`A ${m.status.toLowerCase()} meeting cannot be changed.`);
    }
    return m;
  }

  async updateMeeting(id: string, dto: UpdateMeetingDto, actor: SessionUser) {
    await this.assertMeeting(id, actor);
    // A meeting's people are managed on its page (Add people), never replaced by the edit form.
    dto.participantIds = undefined;
    const current = await this.editableMeeting(id);
    if (dto.participantIds) await this.assertActiveParticipants(dto.participantIds, actor);

    const start = dto.scheduledStart ? new Date(dto.scheduledStart) : current.scheduledStart!;
    if (dto.scheduledStart && start.getTime() < Date.now() - PAST_GRACE_MS) {
      throw new BadRequestException('The start time is in the past.');
    }
    const currentDuration = (current.scheduledEnd!.getTime() - current.scheduledStart!.getTime()) / 60000;
    const duration = dto.durationMinutes ?? currentDuration;

    await this.prisma.$transaction(async (tx) => {
      await tx.meeting.update({
        where: { id },
        data: {
          title: dto.title?.trim(),
          description: dto.description !== undefined ? dto.description.trim() || null : undefined,
          scheduledStart: start,
          scheduledEnd: new Date(start.getTime() + duration * 60000),
          waitingRoomEnabled: dto.waitingRoomEnabled,
          chatEnabled: dto.chatEnabled,
          screenShareEnabled: dto.screenShareEnabled,
        },
      });
      if (dto.participantIds) {
        await tx.meetingInvitee.deleteMany({
          where: {
            meetingId: id,
            participantId: { notIn: dto.participantIds },
          },
        });
        await tx.meetingInvitee.createMany({
          data: dto.participantIds.map((participantId) => ({
            meetingId: id,
            participantId,
          })),
          skipDuplicates: true,
        });
      }
    });
    await this.audit(actor, 'meeting.update', 'meeting', id, {
      fields: Object.keys(dto),
    });
    return this.getMeeting(id, actor);
  }

  async cancelMeeting(id: string, actor: SessionUser) {
    await this.assertMeeting(id, actor);
    await this.editableMeeting(id);
    await this.prisma.meeting.update({
      where: { id },
      data: { status: MeetingStatus.CANCELLED },
    });
    await this.audit(actor, 'meeting.cancel', 'meeting', id);
    return this.getMeeting(id, actor);
  }

  /**
   * Deletes a meeting. A live one must be ended first.
   * An upcoming session of a recurring class is skipped instead (kept as
   * cancelled and hidden), otherwise the class would simply recreate it.
   * Anything else is removed with its join records, chat and attendance.
   */
  async deleteMeeting(id: string, actor: SessionUser) {
    await this.assertMeeting(id, actor);
    const m = await this.prisma.meeting.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        status: true,
        seriesId: true,
        scheduledStart: true,
        scheduledEnd: true,
        _count: { select: { attendance: true } },
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.status === MeetingStatus.LIVE) throw new BadRequestException('This meeting is live. End it first, then delete it.');

    const meta = {
      title: m.title,
      status: m.status,
      scheduledStart: m.scheduledStart,
      attendanceRecords: m._count.attendance,
    };
    if (m.seriesId && m.scheduledEnd && m.scheduledEnd.getTime() >= Date.now()) {
      await this.prisma.meeting.update({
        where: { id },
        data: { status: MeetingStatus.CANCELLED },
      });
      await this.audit(actor, 'meeting.skip', 'meeting', id, meta);
      return { deleted: false, skipped: true };
    }
    await this.prisma.$transaction([
      this.prisma.meeting.delete({ where: { id } }),
      // The people added just for this meeting go with it.
      this.prisma.participant.deleteMany({ where: { scope: meetingScope(id) } }),
    ]);
    await this.audit(actor, 'meeting.delete', 'meeting', id, meta);
    return { deleted: true, skipped: false };
  }

  async regenerateMeetingLink(id: string, actor: SessionUser) {
    await this.assertMeeting(id, actor);
    await this.editableMeeting(id);
    await this.prisma.meeting.update({
      where: { id },
      data: { joinCode: await this.uniqueJoinCode() },
    });
    await this.audit(actor, 'meeting.link.regenerate', 'meeting', id);
    return this.getMeeting(id, actor);
  }

  /** The admin's meetings list (classes now live with their trainers). */
  async listMeetings(query: ListMeetingsQuery, user: SessionUser) {
    await this.ensureAllSeriesSessions();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 30;
    const now = new Date();
    // Past: anything that ended or whose time has gone by.
    // Upcoming: live or scheduled ahead, plus cancelled one-off meetings so the
    // host still sees them. Future sessions of a stopped class are left out.
    const when: Prisma.MeetingWhereInput =
      query.view === 'past'
        ? {
            OR: [
              { status: MeetingStatus.ENDED },
              { status: MeetingStatus.SCHEDULED, scheduledEnd: { lt: now } },
              // Cancelled one-off meetings only: cancelled class sessions were skipped or never happened.
              {
                status: MeetingStatus.CANCELLED,
                seriesId: null,
                scheduledEnd: { lt: now },
              },
            ],
          }
        : {
            OR: [
              { status: MeetingStatus.LIVE },
              { status: MeetingStatus.SCHEDULED, scheduledEnd: { gte: now } },
              {
                status: MeetingStatus.CANCELLED,
                seriesId: null,
                scheduledEnd: { gte: now },
              },
            ],
          };
    const where: Prisma.MeetingWhereInput = {
      AND: [when, { host: this.ownedBy(user) }, ...(user.role === 'TRAINER' ? [{ seriesId: null }] : [])],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.meeting.findMany({
        where,
        select: meetingListSelect,
        orderBy: { scheduledStart: query.view === 'past' ? 'desc' : 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.meeting.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  // ------------------------------------------------------- recurring series

  private validateSchedule(startDate: string, endDate: string | null | undefined, timezone: string) {
    if (!isValidTimeZone(timezone)) throw new BadRequestException('Unknown time zone');
    if (endDate && endDate < startDate) throw new BadRequestException('The end date is before the start date.');
  }

  async createSeries(dto: CreateSeriesDto, actor: SessionUser) {
    const timezone = dto.timezone ?? DEFAULT_TIMEZONE;
    this.validateSchedule(dto.startDate, dto.endDate, timezone);
    await this.assertActiveParticipants(dto.participantIds, actor);

    const series = await this.prisma.meetingSeries.create({
      data: {
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        kind: dto.kind,
        hostId: actor.id,
        daysOfWeek: [...dto.daysOfWeek].sort(),
        startTimeLocal: dto.startTime,
        durationMinutes: dto.durationMinutes,
        timezone,
        startDate: new Date(`${dto.startDate}T00:00:00Z`),
        endDate: dto.endDate ? new Date(`${dto.endDate}T00:00:00Z`) : null,
        joinCode: await this.uniqueJoinCode(),
        waitingRoomEnabled: dto.waitingRoomEnabled ?? true,
        chatEnabled: dto.chatEnabled ?? true,
        screenShareEnabled: dto.screenShareEnabled ?? true,
        invitees: {
          createMany: {
            data: dto.participantIds.map((participantId) => ({
              participantId,
            })),
          },
        },
      },
      select: { id: true },
    });
    await this.ensureSeriesSessions(series.id);
    await this.audit(actor, 'series.create', 'series', series.id);
    return this.getSeries(series.id, actor);
  }

  async getSeries(id: string, user: SessionUser) {
    await this.assertSeries(id, user);
    await this.ensureSeriesSessions(id);
    const s = await this.prisma.meetingSeries.findUnique({
      where: { id },
      include: {
        host: { select: { id: true, name: true } },
        invitees: {
          select: {
            participant: {
              select: {
                id: true,
                name: true,
                email: true,
                mobile: true,
                isActive: true,
              },
            },
          },
          orderBy: { participant: { name: 'asc' } },
        },
        meetings: {
          where: {
            OR: [
              { status: MeetingStatus.LIVE },
              {
                status: MeetingStatus.SCHEDULED,
                scheduledEnd: { gte: new Date() },
              },
            ],
          },
          orderBy: { scheduledStart: 'asc' },
          take: 10,
          select: {
            id: true,
            status: true,
            scheduledStart: true,
            scheduledEnd: true,
            joinCode: true,
          },
        },
      },
    });
    if (!s) throw new NotFoundException('Class not found');
    const { invitees, meetings, ...rest } = s;
    return {
      ...rest,
      startDate: rest.startDate.toISOString().slice(0, 10),
      endDate: rest.endDate ? rest.endDate.toISOString().slice(0, 10) : null,
      invitees: invitees.map((i) => i.participant),
      upcomingSessions: meetings,
    };
  }

  /** A trainer's own classes. */
  async listSeries(user: SessionUser) {
    await this.ensureAllSeriesSessions();
    const now = new Date();
    const series = await this.prisma.meetingSeries.findMany({
      where: { hostId: user.id },
      orderBy: [{ isActive: 'desc' }, { title: 'asc' }],
      include: {
        host: { select: { id: true, name: true } },
        _count: { select: { invitees: true } },
        meetings: {
          where: {
            OR: [{ status: MeetingStatus.LIVE }, { status: MeetingStatus.SCHEDULED, scheduledEnd: { gte: now } }],
          },
          orderBy: { scheduledStart: 'asc' },
          take: 1,
          select: { id: true, scheduledStart: true, status: true },
        },
      },
    });
    return series.map(({ meetings, ...s }) => ({
      ...s,
      startDate: s.startDate.toISOString().slice(0, 10),
      endDate: s.endDate ? s.endDate.toISOString().slice(0, 10) : null,
      nextSession: meetings[0] ?? null,
    }));
  }

  async updateSeries(id: string, dto: UpdateSeriesDto, actor: SessionUser) {
    await this.assertSeries(id, actor);
    const s = await this.prisma.meetingSeries.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Class not found');
    if (!s.isActive) throw new BadRequestException('This class has been stopped and cannot be changed.');
    const startDate = dto.startDate ?? s.startDate.toISOString().slice(0, 10);
    const endDate = dto.endDate === undefined ? (s.endDate?.toISOString().slice(0, 10) ?? null) : dto.endDate;
    this.validateSchedule(startDate, endDate, s.timezone);
    if (dto.participantIds) await this.assertActiveParticipants(dto.participantIds, actor);

    await this.prisma.$transaction(async (tx) => {
      await tx.meetingSeries.update({
        where: { id },
        data: {
          title: dto.title?.trim(),
          description: dto.description !== undefined ? dto.description.trim() || null : undefined,
          daysOfWeek: dto.daysOfWeek ? [...dto.daysOfWeek].sort() : undefined,
          startTimeLocal: dto.startTime,
          durationMinutes: dto.durationMinutes,
          startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00Z`) : undefined,
          endDate: dto.endDate === undefined ? undefined : dto.endDate ? new Date(`${dto.endDate}T00:00:00Z`) : null,
          waitingRoomEnabled: dto.waitingRoomEnabled,
          chatEnabled: dto.chatEnabled,
          screenShareEnabled: dto.screenShareEnabled,
        },
      });
      if (dto.participantIds) {
        await tx.seriesInvitee.deleteMany({
          where: { seriesId: id, participantId: { notIn: dto.participantIds } },
        });
        await tx.seriesInvitee.createMany({
          data: dto.participantIds.map((participantId) => ({
            seriesId: id,
            participantId,
          })),
          skipDuplicates: true,
        });
      }
      // Rebuild upcoming sessions that nobody has joined yet so they pick up
      // the new schedule, roster and settings. Started/past sessions are kept.
      await tx.meeting.deleteMany({
        where: {
          seriesId: id,
          status: MeetingStatus.SCHEDULED,
          scheduledStart: { gt: new Date() },
          attendees: { none: {} },
        },
      });
    });
    await this.ensureSeriesSessions(id);
    await this.audit(actor, 'series.update', 'series', id, {
      fields: Object.keys(dto),
    });
    return this.getSeries(id, actor);
  }

  /** Stops a recurring class: no new sessions; upcoming sessions are cancelled. */
  async stopSeries(id: string, actor: SessionUser) {
    await this.assertSeries(id, actor);
    const s = await this.prisma.meetingSeries.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!s) throw new NotFoundException('Class not found');
    await this.prisma.$transaction([
      this.prisma.meetingSeries.update({
        where: { id },
        data: { isActive: false },
      }),
      this.prisma.meeting.updateMany({
        where: {
          seriesId: id,
          status: MeetingStatus.SCHEDULED,
          scheduledStart: { gt: new Date() },
        },
        data: { status: MeetingStatus.CANCELLED },
      }),
    ]);
    await this.audit(actor, 'series.stop', 'series', id);
    return this.getSeries(id, actor);
  }

  /** Deletes a recurring class with all its sessions, their attendance and chat. */
  async deleteSeries(id: string, actor: SessionUser) {
    await this.assertSeries(id, actor);
    const s = await this.prisma.meetingSeries.findUnique({
      where: { id },
      select: { id: true, title: true },
    });
    if (!s) throw new NotFoundException('Class not found');
    const live = await this.prisma.meeting.count({
      where: { seriesId: id, status: MeetingStatus.LIVE },
    });
    if (live) throw new BadRequestException('A session of this class is live. End it first, then delete the class.');
    const [sessions, attendance] = await Promise.all([
      this.prisma.meeting.count({
        where: { seriesId: id, status: { not: MeetingStatus.CANCELLED } },
      }),
      this.prisma.attendance.count({ where: { meeting: { seriesId: id } } }),
    ]);
    await this.prisma.$transaction([this.prisma.meeting.deleteMany({ where: { seriesId: id } }), this.prisma.meetingSeries.delete({ where: { id } })]);
    await this.audit(actor, 'series.delete', 'series', id, {
      title: s.title,
      sessions,
      attendanceRecords: attendance,
    });
    return { deleted: true, sessions, attendanceRecords: attendance };
  }

  /**
   * Moves students to another of the trainer's classes. They leave this class's
   * list and its upcoming sessions, and join the other class's list and its
   * upcoming sessions. Past sessions and their attendance stay as they were.
   */
  async moveStudents(id: string, dto: MoveStudentsDto, actor: SessionUser) {
    if (id === dto.toSeriesId) throw new BadRequestException('Choose a different class.');
    await this.assertSeries(id, actor);
    await this.assertSeries(dto.toSeriesId, actor);
    const target = await this.prisma.meetingSeries.findUnique({ where: { id: dto.toSeriesId }, select: { title: true, isActive: true } });
    if (!target?.isActive) throw new BadRequestException('That class has been stopped. Choose an active class.');

    const rows = await this.prisma.seriesInvitee.findMany({
      where: { seriesId: id, participantId: { in: dto.participantIds } },
      select: { participantId: true },
    });
    const ids = rows.map((r) => r.participantId);
    if (!ids.length) throw new BadRequestException('None of the selected students are in this class. Refresh and try again.');

    // A student is in one class of the trainer at a time.
    await this.prisma.$transaction((tx) => placeInClass(tx, actor.id, ids, dto.toSeriesId));
    await this.audit(actor, 'series.students.move', 'series', id, { to: dto.toSeriesId, participantIds: ids });
    return { moved: ids.length, to: { id: dto.toSeriesId, title: target.title } };
  }

  async regenerateSeriesLink(id: string, actor: SessionUser) {
    await this.assertSeries(id, actor);
    const s = await this.prisma.meetingSeries.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!s) throw new NotFoundException('Class not found');
    await this.prisma.meetingSeries.update({
      where: { id },
      data: { joinCode: await this.uniqueJoinCode() },
    });
    await this.audit(actor, 'series.link.regenerate', 'series', id);
    return this.getSeries(id, actor);
  }

  /**
   * Creates any missing sessions for the next SERIES_HORIZON_DAYS days.
   * Idempotent: the (seriesId, scheduledStart) unique key prevents duplicates.
   */
  async ensureSeriesSessions(seriesId: string) {
    const s = await this.prisma.meetingSeries.findUnique({
      where: { id: seriesId },
      include: { invitees: { select: { participantId: true } } },
    });
    if (!s || !s.isActive) return;

    const now = new Date();
    const today = ymdInZone(now, s.timezone);
    const first = s.startDate.toISOString().slice(0, 10) > today ? s.startDate.toISOString().slice(0, 10) : today;
    const horizon = addDaysYmd(today, SERIES_HORIZON_DAYS);
    const lastAllowed = s.endDate ? s.endDate.toISOString().slice(0, 10) : horizon;
    const last = lastAllowed < horizon ? lastAllowed : horizon;

    const slots: Date[] = [];
    for (let d = first; d <= last; d = addDaysYmd(d, 1)) {
      if (!s.daysOfWeek.includes(dayOfWeek(d))) continue;
      const start = zonedToUtc(d, s.startTimeLocal, s.timezone);
      if (start.getTime() + s.durationMinutes * 60000 < now.getTime()) continue; // already over
      slots.push(start);
    }
    if (!slots.length) return;

    const existing = await this.prisma.meeting.findMany({
      where: { seriesId, scheduledStart: { in: slots } },
      select: { scheduledStart: true },
    });
    const have = new Set(existing.map((e) => e.scheduledStart!.getTime()));

    for (const start of slots.filter((x) => !have.has(x.getTime()))) {
      const id = randomUUID();
      try {
        await this.prisma.meeting.create({
          data: {
            id,
            title: s.title,
            description: s.description,
            kind: s.kind,
            hostId: s.hostId,
            seriesId: s.id,
            joinCode: await this.uniqueJoinCode(),
            roomName: `nm-${id}`,
            scheduledStart: start,
            scheduledEnd: new Date(start.getTime() + s.durationMinutes * 60000),
            waitingRoomEnabled: s.waitingRoomEnabled,
            chatEnabled: s.chatEnabled,
            screenShareEnabled: s.screenShareEnabled,
            invitees: {
              createMany: {
                data: s.invitees.map((i) => ({
                  participantId: i.participantId,
                })),
              },
            },
          },
        });
      } catch (e) {
        // Another request created the same slot concurrently: fine.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
  }

  async ensureAllSeriesSessions() {
    const active = await this.prisma.meetingSeries.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    for (const s of active) await this.ensureSeriesSessions(s.id);
  }

  // ---------------------------------------------------------- public lookup

  /**
   * Resolves a join code for the public join page. A series code resolves to
   * the live session, else the next upcoming one. Never exposes the roster.
   */
  async resolveJoinCode(code: string) {
    const publicSelect = {
      id: true,
      title: true,
      description: true,
      kind: true,
      status: true,
      scheduledStart: true,
      scheduledEnd: true,
      host: { select: { name: true } },
    } satisfies Prisma.MeetingSelect;

    const meeting = await this.prisma.meeting.findUnique({
      where: { joinCode: code },
      select: { ...publicSelect, linkRevokedAt: true },
    });
    if (meeting) {
      if (meeting.linkRevokedAt) throw new NotFoundException('This meeting link is no longer valid.');
      const { linkRevokedAt, ...m } = meeting;
      return { type: 'meeting' as const, meeting: m, series: null };
    }

    const series = await this.prisma.meetingSeries.findUnique({
      where: { joinCode: code },
    });
    if (!series) throw new NotFoundException('This meeting link is not valid.');
    await this.ensureSeriesSessions(series.id);
    // Prefer a session that is live right now; otherwise the next one.
    const session =
      (await this.prisma.meeting.findFirst({
        where: { seriesId: series.id, status: MeetingStatus.LIVE },
        orderBy: { scheduledStart: 'desc' },
        select: publicSelect,
      })) ??
      (await this.prisma.meeting.findFirst({
        where: {
          seriesId: series.id,
          status: MeetingStatus.SCHEDULED,
          scheduledEnd: { gte: new Date() },
        },
        orderBy: { scheduledStart: 'asc' },
        select: publicSelect,
      }));
    return {
      type: 'series' as const,
      meeting: session,
      series: {
        title: series.title,
        isActive: series.isActive,
        daysOfWeek: series.daysOfWeek,
        startTime: series.startTimeLocal,
        durationMinutes: series.durationMinutes,
        timezone: series.timezone,
      },
    };
  }
}
