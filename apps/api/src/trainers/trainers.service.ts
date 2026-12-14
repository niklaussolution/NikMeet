import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MeetingStatus, Prisma, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import type { SessionUser } from '../auth/auth.service';
import { CreateTrainerDto, UpdateTrainerDto } from './trainers.dto';
import { generateJoinCode } from '../meetings/join-code';
import { DEFAULT_TIMEZONE } from '../meetings/meetings.service';

const trainerSelect = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  createdAt: true,
  _count: { select: { hostedSeries: true, trainerList: true } },
} satisfies Prisma.UserSelect;

/**
 * Trainer accounts, managed by admins. A trainer logs in on the same page and
 * sees only their own recurring classes and their own participant list.
 */
@Injectable()
export class TrainersService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.user.findMany({
      where: { role: UserRole.TRAINER },
      select: trainerSelect,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return rows.map(({ _count, ...t }) => ({
      ...t,
      classes: _count.hostedSeries,
      participants: _count.trainerList,
    }));
  }

  /**
   * Classes the admin names for a trainer. Only the name is set: with no days
   * chosen, no sessions are made until the trainer sets the schedule. The admin
   * can already put participants in them.
   */
  private async addClasses(tx: Prisma.TransactionClient, trainerId: string, titles: string[] = []) {
    const names = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    for (const title of names) {
      let joinCode = '';
      for (let i = 0; i < 10 && !joinCode; i++) {
        const code = generateJoinCode();
        const [m, s] = await Promise.all([
          tx.meeting.findUnique({ where: { joinCode: code }, select: { id: true } }),
          tx.meetingSeries.findUnique({ where: { joinCode: code }, select: { id: true } }),
        ]);
        if (!m && !s) joinCode = code;
      }
      if (!joinCode) throw new Error('Could not generate a unique join code');
      await tx.meetingSeries.create({
        data: {
          title,
          kind: 'CLASS',
          hostId: trainerId,
          daysOfWeek: [],
          startTimeLocal: '10:00',
          durationMinutes: 60,
          timezone: process.env.APP_TIMEZONE ?? DEFAULT_TIMEZONE,
          startDate: today,
          joinCode,
        },
      });
    }
    return names;
  }

  async create(dto: CreateTrainerDto, actor: SessionUser) {
    const email = dto.email.trim().toLowerCase();
    try {
      const passwordHash = await bcrypt.hash(dto.password, 12);
      const { t, classes } = await this.prisma.$transaction(async (tx) => {
        const t = await tx.user.create({
          data: { name: dto.name.trim(), email, role: UserRole.TRAINER, passwordHash },
          select: { id: true },
        });
        return { t, classes: await this.addClasses(tx, t.id, dto.classes) };
      });
      await this.audit(actor, 'trainer.create', t.id, { email, classes });
      return this.get(t.id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({
          message: 'An account with this email already exists.',
          fieldErrors: { email: 'Already used' },
        });
      }
      throw e;
    }
  }

  async update(id: string, dto: UpdateTrainerDto, actor: SessionUser) {
    await this.get(id);
    const passwordHash = dto.password ? await bcrypt.hash(dto.password, 12) : undefined;
    const classes = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { name: dto.name?.trim(), isActive: dto.isActive, passwordHash },
      });
      return this.addClasses(tx, id, dto.newClasses);
    });
    // Never log the password itself.
    await this.audit(actor, 'trainer.update', id, {
      name: dto.name,
      isActive: dto.isActive,
      passwordReset: !!dto.password,
      newClasses: classes,
    });
    return this.get(id);
  }

  /** A trainer's classes (batches) with how many students each has. */
  async classesOf(id: string) {
    await this.asActor(id);
    const list = await this.prisma.meetingSeries.findMany({
      where: { hostId: id },
      select: { id: true, title: true, isActive: true, daysOfWeek: true, _count: { select: { invitees: true } } },
      orderBy: [{ isActive: 'desc' }, { title: 'asc' }],
    });
    return list.map((s) => ({
      id: s.id,
      title: s.title,
      isActive: s.isActive,
      trainer: null,
      scheduled: s.daysOfWeek.length > 0,
      students: s._count.invitees,
    }));
  }

  /**
   * The trainer's students, batch by batch (name, email, mobile). Students on
   * the trainer's list who are in no class come last, under a null batch.
   */
  async studentsOf(id: string) {
    await this.asActor(id);
    const person = { id: true, name: true, email: true, mobile: true, isActive: true } satisfies Prisma.ParticipantSelect;
    const series = await this.prisma.meetingSeries.findMany({
      where: { hostId: id },
      select: { id: true, title: true, isActive: true, invitees: { select: { participant: { select: person } } } },
      orderBy: [{ isActive: 'desc' }, { title: 'asc' }],
    });
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const placed = new Set(series.flatMap((s) => s.invitees.map((i) => i.participant.id)));
    const rest = await this.prisma.participant.findMany({
      where: { trainerId: id, id: { notIn: [...placed] } },
      select: person,
      orderBy: { name: 'asc' },
    });
    const batches = series.map((s) => ({
      id: s.id as string | null,
      title: s.title,
      isActive: s.isActive,
      students: s.invitees.map((i) => i.participant).sort(byName),
    }));
    if (rest.length) batches.push({ id: null, title: 'Not in any class', isActive: true, students: rest });
    return batches;
  }

  /** What deleting one of the trainer's classes would remove. Nothing is changed. */
  async classDeleteImpact(trainerId: string, seriesId: string) {
    await this.asActor(trainerId);
    const s = await this.prisma.meetingSeries.findFirst({
      where: { id: seriesId, hostId: trainerId },
      select: { title: true, _count: { select: { invitees: true } } },
    });
    if (!s) throw new NotFoundException('Class not found');
    const [heldSessions, attendanceRecords, live] = await Promise.all([
      this.prisma.meeting.count({ where: { seriesId, status: { in: [MeetingStatus.LIVE, MeetingStatus.ENDED] } } }),
      this.prisma.attendance.count({ where: { meeting: { seriesId } } }),
      this.prisma.meeting.count({ where: { seriesId, status: MeetingStatus.LIVE } }),
    ]);
    return { title: s.title, students: s._count.invitees, heldSessions, attendanceRecords, live };
  }

  /**
   * Admin deletes one of a trainer's classes with all its sessions, attendance
   * and chat. Its students stay on the trainer's list, in no class. Refused
   * while a session is live.
   */
  async removeClass(trainerId: string, seriesId: string, actor: SessionUser) {
    const impact = await this.classDeleteImpact(trainerId, seriesId);
    if (impact.live) throw new BadRequestException('A session of this class is live. End it first, then delete the class.');
    await this.prisma.$transaction([
      this.prisma.meeting.deleteMany({ where: { seriesId } }),
      this.prisma.meetingSeries.delete({ where: { id: seriesId } }),
    ]);
    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'series.delete',
        targetType: 'series',
        targetId: seriesId,
        metadata: { ...impact, forTrainer: trainerId } as unknown as Prisma.InputJsonValue,
      },
    });
    return { deleted: true, ...impact };
  }

  /** Adds class names for a trainer; they set each one's schedule. Names they already have are skipped. */
  async addClassNames(id: string, names: string[], actor: SessionUser) {
    await this.asActor(id);
    const have = new Set(
      (await this.prisma.meetingSeries.findMany({ where: { hostId: id }, select: { title: true } })).map((s) => s.title.trim().toLowerCase()),
    );
    const fresh = names.map((n) => n.trim()).filter((n) => n && !have.has(n.toLowerCase()));
    if (!fresh.length) throw new BadRequestException('These classes already exist for this trainer.');
    const added = await this.prisma.$transaction((tx) => this.addClasses(tx, id, fresh));
    await this.audit(actor, 'trainer.update', id, { newClasses: added });
    return { added: added.length, skipped: names.filter((n) => n.trim()).length - added.length };
  }

  /** The trainer as the one whose list and classes an admin is working on. */
  async asActor(id: string): Promise<SessionUser> {
    const t = await this.prisma.user.findFirst({ where: { id, role: UserRole.TRAINER }, select: { id: true, name: true, email: true, role: true } });
    if (!t) throw new NotFoundException('Trainer not found');
    return t;
  }

  private async get(id: string) {
    const t = await this.prisma.user.findFirst({
      where: { id, role: UserRole.TRAINER },
      select: trainerSelect,
    });
    if (!t) throw new NotFoundException('Trainer not found');
    const { _count, ...rest } = t;
    return {
      ...rest,
      classes: _count.hostedSeries,
      participants: _count.trainerList,
    };
  }

  /** What deleting a trainer would remove. Nothing is changed. */
  async deleteImpact(id: string) {
    const t = await this.get(id);
    const [generalMeetings, sessions, attendanceRecords, live] = await Promise.all([
      this.prisma.meeting.count({ where: { hostId: id, seriesId: null } }),
      this.prisma.meeting.count({ where: { hostId: id, seriesId: { not: null }, status: { in: [MeetingStatus.LIVE, MeetingStatus.ENDED] } } }),
      this.prisma.attendance.count({ where: { meeting: { hostId: id } } }),
      this.prisma.meeting.count({ where: { hostId: id, status: MeetingStatus.LIVE } }),
    ]);
    return { name: t.name, classes: t.classes, participants: t.participants, generalMeetings, heldSessions: sessions, attendanceRecords, live };
  }

  /**
   * Deletes a trainer and everything that is theirs: classes with all sessions,
   * attendance and chat, their general meetings, and their own participant list.
   * The admin list and other trainers are not touched. Audit entries are kept
   * (without the link to the account). Refused while one of their meetings is live.
   */
  async remove(id: string, actor: SessionUser) {
    const impact = await this.deleteImpact(id);
    if (impact.live) throw new BadRequestException(`${impact.name} has a meeting that is live now. End it first, then delete the trainer.`);
    await this.prisma.$transaction(
      async (tx) => {
        await tx.meeting.deleteMany({ where: { hostId: id } });
        await tx.meetingSeries.deleteMany({ where: { hostId: id } });
        await tx.participant.deleteMany({ where: { OR: [{ trainerId: id }, { scope: id }] } });
        await tx.user.delete({ where: { id } });
      },
      { timeout: 120_000 },
    );
    await this.prisma.auditLog.create({
      data: { actorId: actor.id, action: 'trainer.delete', targetType: 'user', targetId: id, metadata: impact as unknown as Prisma.InputJsonValue },
    });
    return { deleted: true, ...impact };
  }

  /** Recurring classes created from an admin login, waiting to be given to a trainer. */
  async unassignedClasses() {
    const rows = await this.prisma.meetingSeries.findMany({
      where: { host: { role: UserRole.ADMIN } },
      orderBy: [{ isActive: 'desc' }, { title: 'asc' }],
      select: {
        id: true,
        title: true,
        daysOfWeek: true,
        startTimeLocal: true,
        durationMinutes: true,
        isActive: true,
        _count: { select: { invitees: true, meetings: true } },
      },
    });
    return rows.map(({ _count, ...s }) => ({
      ...s,
      participants: _count.invitees,
      sessions: _count.meetings,
    }));
  }

  /**
   * Gives an admin-made class to a trainer, with its sessions, attendance and
   * chat. Its students are copied into the trainer's own list (the admin list
   * keeps its copy), and every record of the class is pointed at those copies.
   * The class link does not change.
   */
  async assignClass(trainerId: string, seriesId: string, actor: SessionUser) {
    const trainer = await this.prisma.user.findFirst({
      where: { id: trainerId, role: UserRole.TRAINER },
      select: { id: true, name: true },
    });
    if (!trainer) throw new NotFoundException('Trainer not found');
    const series = await this.prisma.meetingSeries.findFirst({
      where: { id: seriesId, host: { role: UserRole.ADMIN } },
      select: { id: true, title: true },
    });
    if (!series) throw new NotFoundException('Class not found, or it already belongs to a trainer.');
    const live = await this.prisma.meeting.count({
      where: { seriesId, status: MeetingStatus.LIVE },
    });
    if (live) throw new BadRequestException('A session of this class is live. End it first, then assign the class.');

    const copied = await this.prisma.$transaction(
      async (tx) => {
        const meetingIds = (
          await tx.meeting.findMany({
            where: { seriesId },
            select: { id: true },
          })
        ).map((m) => m.id);
        const inMeetings = { meetingId: { in: meetingIds } };

        // Everyone this class refers to.
        const ids = new Set<string>();
        const add = (rows: { participantId: string | null }[]) => rows.forEach((r) => r.participantId && ids.add(r.participantId));
        add(
          await tx.seriesInvitee.findMany({
            where: { seriesId },
            select: { participantId: true },
          }),
        );
        add(
          await tx.meetingInvitee.findMany({
            where: inMeetings,
            select: { participantId: true },
          }),
        );
        add(
          await tx.attendance.findMany({
            where: inMeetings,
            select: { participantId: true },
          }),
        );
        add(
          await tx.meetingAttendee.findMany({
            where: { ...inMeetings, participantId: { not: null } },
            select: { participantId: true },
          }),
        );

        const people = await tx.participant.findMany({
          where: { id: { in: [...ids] }, scope: { not: trainerId } },
        });
        const already = await tx.participant.findMany({
          where: {
            scope: trainerId,
            email: { in: people.map((p) => p.email) },
          },
          select: { id: true, email: true },
        });
        const byEmail = new Map(already.map((p) => [p.email, p.id]));

        // Old id (admin list) -> id in the trainer's list.
        const moved = new Map<string, string>();
        let created = 0;
        for (const p of people) {
          let to = byEmail.get(p.email);
          if (!to) {
            to = (
              await tx.participant.create({
                data: {
                  name: p.name,
                  email: p.email,
                  mobile: p.mobile,
                  notes: p.notes,
                  isActive: p.isActive,
                  scope: trainerId,
                  trainerId,
                  createdById: actor.id,
                },
                select: { id: true },
              })
            ).id;
            byEmail.set(p.email, to);
            created++;
          }
          moved.set(p.id, to);
        }

        for (const [from, to] of moved) {
          await tx.seriesInvitee.updateMany({
            where: { seriesId, participantId: from },
            data: { participantId: to },
          });
          await tx.meetingInvitee.updateMany({
            where: { ...inMeetings, participantId: from },
            data: { participantId: to },
          });
          await tx.attendance.updateMany({
            where: { ...inMeetings, participantId: from },
            data: { participantId: to },
          });
          await tx.meetingAttendee.updateMany({
            where: { ...inMeetings, participantId: from },
            data: { participantId: to },
          });
        }

        await tx.meetingSeries.update({
          where: { id: seriesId },
          data: { hostId: trainerId },
        });
        await tx.meeting.updateMany({
          where: { seriesId },
          data: { hostId: trainerId },
        });
        return created;
      },
      { timeout: 60_000 },
    );

    await this.audit(actor, 'trainer.assign-class', trainerId, {
      seriesId,
      title: series.title,
      participantsCopied: copied,
    });
    return {
      assigned: true,
      trainer: trainer.name,
      participantsCopied: copied,
    };
  }

  private audit(actor: SessionUser, action: string, targetId: string, metadata: object) {
    return this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action,
        targetType: 'user',
        targetId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }
}
