import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SessionUser, scopeOf } from '../auth/auth.service';
import { MeetingStatus } from '@prisma/client';
import { CreateParticipantDto, ImportCommitDto, ListParticipantsQuery, MAX_IMPORT_ROWS, UpdateParticipantDto } from './participants.dto';
import { FieldErrors, normalizeEmail, normalizeMobile, normalizeName, validateParticipantFields } from './normalize';
import { RawSheetRow } from './sheet-parser';
import { placeInClass } from '../meetings/batch';

export type PreviewStatus = 'new' | 'update' | 'unchanged' | 'invalid' | 'duplicate';

export interface PreviewRow {
  rowNumber: number;
  name: string;
  email: string;
  mobile: string;
  status: PreviewStatus;
  errors: FieldErrors;
  /** For 'update': the values currently stored. */
  existing?: { name: string; mobile: string | null };
  /** For 'duplicate': the earlier row with the same email. */
  duplicateOfRow?: number;
}

/** Fields that put a new participant into the actor's own list. */
export const listOf = (actor: SessionUser) => ({
  scope: scopeOf(actor),
  trainerId: actor.role === 'TRAINER' ? actor.id : null,
});

const participantSelect = {
  id: true,
  name: true,
  email: true,
  mobile: true,
  notes: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  seriesInvites: { select: { series: { select: { id: true, title: true } } }, orderBy: { series: { title: 'asc' } } },
} satisfies Prisma.ParticipantSelect;

type SelectedParticipant = Prisma.ParticipantGetPayload<{ select: typeof participantSelect }>;

/** Shapes a participant for the API: the classes they are in are their "batches". */
const shape = ({ seriesInvites, ...p }: SelectedParticipant) => ({ ...p, batches: seriesInvites.map((i): Batch => ({ ...i.series, trainer: null })) });

/** A class a person is in; for admins also whose class it is. */
interface Batch {
  id: string;
  title: string;
  trainer: string | null;
}

/**
 * Participant lists. Each account works only with its own list: admins share
 * the admin list, every trainer has a separate one. `scope` is that list.
 */
@Injectable()
export class ParticipantsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListParticipantsQuery, scope: string) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const where: Prisma.ParticipantWhereInput = { scope };
    if (query.status === 'active') where.isActive = true;
    if (query.status === 'inactive') where.isActive = false;
    if (query.classId) {
      const none = query.classId === 'none';
      if (scope !== 'admin') {
        where.seriesInvites = none ? { none: {} } : { some: { seriesId: query.classId } };
      } else {
        // Admin people are in trainers' classes through their copies (same email) in the trainer's list.
        const inClass = await this.prisma.participant.findMany({
          where: { seriesInvites: none ? { some: {} } : { some: { seriesId: query.classId } } },
          select: { email: true },
          distinct: ['email'],
        });
        where.email = none ? { notIn: inClass.map((e) => e.email) } : { in: inClass.map((e) => e.email) };
      }
    }
    const q = query.q?.trim();
    if (q) {
      where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q.toLowerCase() } }];
      // Search mobile only when the query looks like a number.
      if (/^[\d\s+\-()]+$/.test(q))
        where.OR.push({
          mobile: { contains: normalizeMobile(q).replace(/^\+/, '') },
        });
    }
    const [items, total, counts] = await this.prisma.$transaction([
      this.prisma.participant.findMany({
        where,
        select: participantSelect,
        orderBy: [{ name: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.participant.count({ where }),
      this.prisma.participant.groupBy({
        by: ['isActive'],
        where: { scope },
        orderBy: { isActive: 'asc' },
        _count: { _all: true },
      }),
    ]);
    const countOf = (active: boolean) => {
      const c = counts.find((x) => x.isActive === active)?._count;
      return typeof c === 'object' && c ? (c._all ?? 0) : 0;
    };
    return {
      items: await this.withBatches(items, scope),
      total,
      page,
      pageSize,
      totals: { active: countOf(true), inactive: countOf(false) },
    };
  }

  async get(id: string, scope: string) {
    const p = await this.prisma.participant.findFirst({
      where: { id, scope },
      select: participantSelect,
    });
    if (!p) throw new NotFoundException('Participant not found');
    return (await this.withBatches([p], scope))[0];
  }

  /** Trainers see their own classes; the admin list is matched to trainers' classes by email. */
  private async withBatches(items: SelectedParticipant[], scope: string) {
    if (scope !== 'admin') return items.map(shape);
    const invites = await this.prisma.seriesInvitee.findMany({
      where: { participant: { email: { in: items.map((i) => i.email) } } },
      select: { participant: { select: { email: true } }, series: { select: { id: true, title: true, host: { select: { name: true, role: true } } } } },
      orderBy: { series: { title: 'asc' } },
    });
    const byEmail = new Map<string, Batch[]>();
    for (const i of invites) {
      const list = byEmail.get(i.participant.email) ?? [];
      if (!list.some((b) => b.id === i.series.id))
        list.push({ id: i.series.id, title: i.series.title, trainer: i.series.host.role === 'TRAINER' ? i.series.host.name : null });
      byEmail.set(i.participant.email, list);
    }
    return items.map(({ seriesInvites: _own, ...p }) => ({ ...p, batches: byEmail.get(p.email) ?? [] }));
  }

  /** Classes to choose from: a trainer's own, or every class for an admin. */
  async classes(actor: SessionUser) {
    const list = await this.prisma.meetingSeries.findMany({
      where: actor.role === 'TRAINER' ? { hostId: actor.id } : {},
      select: { id: true, title: true, isActive: true, daysOfWeek: true, host: { select: { name: true, role: true } } },
      orderBy: [{ isActive: 'desc' }, { title: 'asc' }],
    });
    return list.map((s) => ({
      id: s.id,
      title: s.title,
      isActive: s.isActive,
      trainer: s.host.role === 'TRAINER' ? s.host.name : null,
      // Named by the admin, schedule not set by the trainer yet.
      scheduled: s.daysOfWeek.length > 0,
    }));
  }

  /** Checks the class before anything is written: a trainer's own, or any class for an admin; it must be running. */
  private async checkClass(seriesId: string | null | undefined, actor: SessionUser) {
    if (!seriesId) return;
    const s = await this.prisma.meetingSeries.findFirst({
      where: { id: seriesId, ...(actor.role === 'TRAINER' ? { hostId: actor.id } : {}) },
      select: { isActive: true, title: true },
    });
    if (!s) throw new BadRequestException('Class not found. Refresh and try again.');
    if (!s.isActive) throw new BadRequestException(`"${s.title}" has been stopped. Choose an active class.`);
  }

  /**
   * Puts the actor's participants in a class, or out of every class (null).
   * Trainer: their own class (one class per student). Admin: any class; for a
   * trainer's class the people are copied into that trainer's list (matched by
   * email, like assigning an old class) and the copies join the class.
   */
  private async inClass(tx: Prisma.TransactionClient, ids: string[], seriesId: string | null, actor: SessionUser) {
    if (!ids.length) return 0;
    if (actor.role === 'TRAINER') {
      await placeInClass(tx, actor.id, ids, seriesId);
      return ids.length;
    }
    const people = await tx.participant.findMany({ where: { id: { in: ids }, scope: 'admin' }, select: { id: true, name: true, email: true, mobile: true } });
    const emails = people.map((p) => p.email);
    if (!seriesId) {
      const all = (await tx.participant.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((p) => p.id);
      await tx.seriesInvitee.deleteMany({ where: { participantId: { in: all } } });
      await tx.meetingInvitee.deleteMany({
        where: { participantId: { in: all }, meeting: { seriesId: { not: null }, status: MeetingStatus.SCHEDULED, scheduledStart: { gt: new Date() } } },
      });
      return people.length;
    }
    const s = await tx.meetingSeries.findUniqueOrThrow({ where: { id: seriesId }, select: { hostId: true, host: { select: { role: true } } } });
    let target = people.map((p) => p.id);
    if (s.host.role === 'TRAINER') {
      await tx.participant.createMany({
        data: people.map((p) => ({ name: p.name, email: p.email, mobile: p.mobile, createdById: actor.id, scope: s.hostId, trainerId: s.hostId })),
        skipDuplicates: true,
      });
      await tx.participant.updateMany({ where: { scope: s.hostId, email: { in: emails }, isActive: false }, data: { isActive: true } });
      target = (await tx.participant.findMany({ where: { scope: s.hostId, email: { in: emails } }, select: { id: true } })).map((p) => p.id);
    }
    await placeInClass(tx, s.hostId, target, seriesId);
    return people.length;
  }

  /**
   * Adds several people from the form, each optionally in a class. Every row is
   * checked first; if any has a problem nothing is saved and rowErrors (by row
   * index) says what to fix.
   */
  async addMany(rows: CreateParticipantDto[], actor: SessionUser) {
    const scope = scopeOf(actor);
    const rowErrors: Record<number, FieldErrors & { seriesId?: string }> = {};
    const clean = rows.map((r, i) => {
      const name = normalizeName(r.name);
      const email = normalizeEmail(r.email);
      const mobile = normalizeMobile(r.mobile);
      const errors = validateParticipantFields(name, email, mobile);
      if (Object.keys(errors).length) rowErrors[i] = errors;
      return { name, email, mobile: mobile || null, notes: r.notes?.trim() || null, seriesId: r.seriesId || null };
    });

    const firstRow = new Map<string, number>();
    clean.forEach((c, i) => {
      if (rowErrors[i]?.email || !c.email) return;
      if (firstRow.has(c.email)) rowErrors[i] = { ...rowErrors[i], email: `Same email as row ${firstRow.get(c.email)! + 1}` };
      else firstRow.set(c.email, i);
    });
    const existing = await this.prisma.participant.findMany({ where: { scope, email: { in: [...firstRow.keys()] } }, select: { email: true } });
    const known = new Set(existing.map((e) => e.email));
    clean.forEach((c, i) => {
      if (known.has(c.email) && !rowErrors[i]?.email) rowErrors[i] = { ...rowErrors[i], email: 'Already in your participant list' };
    });

    const classIds = [...new Set(clean.map((c) => c.seriesId).filter((x): x is string => !!x))];
    for (const id of classIds) {
      try {
        await this.checkClass(id, actor);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Class not available';
        clean.forEach((c, i) => c.seriesId === id && (rowErrors[i] = { ...rowErrors[i], seriesId: msg }));
      }
    }
    if (Object.keys(rowErrors).length) return { created: 0, placed: 0, rowErrors };

    const result = await this.prisma.$transaction(
      async (tx) => {
        const byClass = new Map<string, string[]>();
        for (const c of clean) {
          const p = await tx.participant.create({
            data: { name: c.name, email: c.email, mobile: c.mobile, notes: c.notes, createdById: actor.id, ...listOf(actor) },
            select: { id: true },
          });
          if (c.seriesId) byClass.set(c.seriesId, [...(byClass.get(c.seriesId) ?? []), p.id]);
        }
        let placed = 0;
        for (const [seriesId, ids] of byClass) placed += await this.inClass(tx, ids, seriesId, actor);
        return { created: clean.length, placed };
      },
      { timeout: 60_000 },
    );
    await this.audit(actor, 'participant.create-many', null, result);
    return { ...result, rowErrors: {} };
  }

  /** Bulk: put the selected people in a class (or out of every class). */
  async assign(participantIds: string[], seriesId: string | null, actor: SessionUser) {
    await this.checkClass(seriesId, actor);
    const ids = (await this.prisma.participant.findMany({ where: { id: { in: participantIds }, scope: scopeOf(actor) }, select: { id: true } })).map(
      (p) => p.id,
    );
    if (!ids.length) throw new BadRequestException('None of the selected participants were found. Refresh and try again.');
    const assigned = await this.prisma.$transaction((tx) => this.inClass(tx, ids, seriesId, actor), { timeout: 60_000 });
    await this.audit(actor, 'participant.assign-class', null, { seriesId, count: assigned });
    return { assigned };
  }

  private clean(dto: { name?: string; email?: string; mobile?: string }) {
    const name = normalizeName(dto.name);
    const email = normalizeEmail(dto.email);
    const mobile = normalizeMobile(dto.mobile);
    const errors = validateParticipantFields(name, email, mobile);
    if (Object.keys(errors).length) {
      throw new BadRequestException({
        message: Object.values(errors).join(', '),
        fieldErrors: errors,
      });
    }
    return { name, email, mobile: mobile || null };
  }

  async create(dto: CreateParticipantDto, actor: SessionUser) {
    const data = this.clean(dto);
    await this.checkClass(dto.seriesId, actor);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const c = await tx.participant.create({
          data: {
            ...data,
            notes: dto.notes?.trim() || null,
            createdById: actor.id,
            ...listOf(actor),
          },
          select: { id: true },
        });
        if (dto.seriesId) await this.inClass(tx, [c.id], dto.seriesId, actor);
        return c;
      });
      const p = await this.get(created.id, scopeOf(actor));
      await this.audit(actor, 'participant.create', p.id, { email: p.email, seriesId: dto.seriesId ?? null });
      return p;
    } catch (e) {
      throw this.mapUniqueError(e);
    }
  }

  async update(id: string, dto: UpdateParticipantDto, actor: SessionUser) {
    const current = await this.get(id, scopeOf(actor));
    const data = this.clean({
      name: dto.name ?? current.name,
      email: dto.email ?? current.email,
      mobile: dto.mobile ?? current.mobile ?? '',
    });
    await this.checkClass(dto.seriesId, actor);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.participant.update({
          where: { id },
          data: {
            ...data,
            notes: dto.notes !== undefined ? dto.notes.trim() || null : undefined,
            isActive: dto.isActive,
          },
        });
        if (dto.seriesId !== undefined) await this.inClass(tx, [id], dto.seriesId, actor);
      });
      await this.audit(actor, 'participant.update', id, { changes: dto });
      return this.get(id, scopeOf(actor));
    } catch (e) {
      throw this.mapUniqueError(e);
    }
  }

  /**
   * Validates parsed sheet rows against the rules and the database without
   * writing anything. The UI shows this so the host can review first.
   */
  async previewImport(raw: RawSheetRow[], scope: string) {
    const rows = raw.filter((r) => r.name.trim() || r.email.trim() || r.mobile.trim());
    if (!rows.length) throw new BadRequestException('The sheet has no data rows.');
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(`Too many rows (${rows.length}). Maximum is ${MAX_IMPORT_ROWS} per import.`);
    }

    const emails = [...new Set(rows.map((r) => normalizeEmail(r.email)).filter(Boolean))];
    const existing = await this.prisma.participant.findMany({
      where: { scope, email: { in: emails } },
      select: { email: true, name: true, mobile: true },
    });
    const existingByEmail = new Map(existing.map((e) => [e.email, e]));
    const firstRowByEmail = new Map<string, number>();

    const preview: PreviewRow[] = rows.map((r) => {
      const name = normalizeName(r.name);
      const email = normalizeEmail(r.email);
      const mobile = normalizeMobile(r.mobile);
      const errors = validateParticipantFields(name, email, mobile);
      const base = { rowNumber: r.rowNumber, name, email, mobile, errors };
      if (Object.keys(errors).length) return { ...base, status: 'invalid' as const };

      const firstRow = firstRowByEmail.get(email);
      if (firstRow !== undefined)
        return {
          ...base,
          status: 'duplicate' as const,
          duplicateOfRow: firstRow,
        };
      firstRowByEmail.set(email, r.rowNumber);

      const ex = existingByEmail.get(email);
      if (!ex) return { ...base, status: 'new' as const };
      const same = ex.name === name && (ex.mobile ?? '') === mobile;
      return {
        ...base,
        status: same ? ('unchanged' as const) : ('update' as const),
        existing: { name: ex.name, mobile: ex.mobile },
      };
    });

    const summary = {
      total: preview.length,
      new: 0,
      update: 0,
      unchanged: 0,
      invalid: 0,
      duplicate: 0,
    };
    for (const p of preview) summary[p.status]++;
    return { summary, rows: preview };
  }

  /** Writes reviewed rows. Every row is re-validated server-side. */
  async commitImport(dto: ImportCommitDto, actor: SessionUser) {
    await this.checkClass(dto.seriesId, actor);
    const seen = new Set<string>();
    const valid: { name: string; email: string; mobile: string | null }[] = [];
    let skippedInvalid = 0;
    for (const r of dto.rows) {
      const name = normalizeName(r.name);
      const email = normalizeEmail(r.email);
      const mobile = normalizeMobile(r.mobile);
      if (Object.keys(validateParticipantFields(name, email, mobile)).length || seen.has(email)) {
        skippedInvalid++;
        continue;
      }
      seen.add(email);
      valid.push({ name, email, mobile: mobile || null });
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.participant.findMany({
          where: {
            scope: scopeOf(actor),
            email: { in: valid.map((v) => v.email) },
          },
          select: { id: true, email: true, name: true, mobile: true },
        });
        const byEmail = new Map(existing.map((e) => [e.email, e]));
        const toCreate = valid.filter((v) => !byEmail.has(v.email));
        const created = await tx.participant.createMany({
          data: toCreate.map((v) => ({
            ...v,
            createdById: actor.id,
            ...listOf(actor),
          })),
          skipDuplicates: true,
        });

        let updated = 0;
        let unchanged = 0;
        let skippedExisting = 0;
        for (const v of valid) {
          const ex = byEmail.get(v.email);
          if (!ex) continue;
          if (ex.name === v.name && (ex.mobile ?? null) === v.mobile) {
            unchanged++;
          } else if (dto.updateExisting) {
            await tx.participant.update({
              where: { id: ex.id },
              data: { name: v.name, mobile: v.mobile },
            });
            updated++;
          } else {
            skippedExisting++;
          }
        }
        // Everyone in the file goes into the chosen class, new or already listed.
        let placed = 0;
        if (dto.seriesId) {
          const ids = (await tx.participant.findMany({ where: { scope: scopeOf(actor), email: { in: valid.map((v) => v.email) } }, select: { id: true } })).map(
            (p) => p.id,
          );
          placed = await this.inClass(tx, ids, dto.seriesId, actor);
        }
        return { created: created.count, updated, unchanged, skippedExisting, placed };
      },
      { timeout: 60_000 },
    );

    await this.audit(actor, 'participant.import', null, {
      ...result,
      skippedInvalid,
      rows: dto.rows.length,
    });
    return { ...result, skippedInvalid };
  }

  private mapUniqueError(e: unknown): unknown {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return new ConflictException({
        message: 'A participant with this email already exists',
        fieldErrors: { email: 'Already exists' },
      });
    }
    return e;
  }

  /** What deleting these people (from the actor's own list) would remove. Nothing is changed. */
  async deleteImpact(participantIds: string[], actor: SessionUser) {
    const ids = (await this.prisma.participant.findMany({ where: { id: { in: participantIds }, scope: scopeOf(actor) }, select: { id: true } })).map(
      (p) => p.id,
    );
    const [attendanceRecords, classPlaces, inLiveMeeting] = await Promise.all([
      this.prisma.attendance.count({ where: { participantId: { in: ids } } }),
      this.prisma.seriesInvitee.count({ where: { participantId: { in: ids } } }),
      this.prisma.meetingInvitee.count({ where: { participantId: { in: ids }, meeting: { status: MeetingStatus.LIVE } } }),
    ]);
    return { people: ids.length, attendanceRecords, classPlaces, inLiveMeeting };
  }

  /**
   * Deletes people for good: they leave every class and meeting list, and their
   * attendance (with its history) is erased. Join records in past meetings are
   * kept without the link to the person. Refused while one of them is on a live meeting.
   */
  async remove(participantIds: string[], actor: SessionUser) {
    const impact = await this.deleteImpact(participantIds, actor);
    if (!impact.people) throw new BadRequestException('None of the selected participants were found. Refresh and try again.');
    if (impact.inLiveMeeting) throw new BadRequestException('Some of these people are on the list of a meeting that is live now. Try again after it ends.');
    const res = await this.prisma.participant.deleteMany({ where: { id: { in: participantIds }, scope: scopeOf(actor) } });
    await this.audit(actor, 'participant.delete', null, { count: res.count, attendanceRecords: impact.attendanceRecords, participantIds });
    return { deleted: res.count, attendanceRecords: impact.attendanceRecords };
  }

  private audit(actor: SessionUser, action: string, targetId: string | null, metadata: object) {
    return this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action,
        targetType: 'participant',
        targetId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }
}
