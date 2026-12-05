import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SessionUser, scopeOf } from '../auth/auth.service';
import { CreateParticipantDto, ImportCommitDto, ListParticipantsQuery, MAX_IMPORT_ROWS, UpdateParticipantDto } from './participants.dto';
import { FieldErrors, normalizeEmail, normalizeMobile, normalizeName, validateParticipantFields } from './normalize';
import { RawSheetRow } from './sheet-parser';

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
} satisfies Prisma.ParticipantSelect;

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
      items,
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
    return p;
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
    try {
      const p = await this.prisma.participant.create({
        data: {
          ...data,
          notes: dto.notes?.trim() || null,
          createdById: actor.id,
          ...listOf(actor),
        },
        select: participantSelect,
      });
      await this.audit(actor, 'participant.create', p.id, { email: p.email });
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
    try {
      const p = await this.prisma.participant.update({
        where: { id },
        data: {
          ...data,
          notes: dto.notes !== undefined ? dto.notes.trim() || null : undefined,
          isActive: dto.isActive,
        },
        select: participantSelect,
      });
      await this.audit(actor, 'participant.update', id, { changes: dto });
      return p;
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

  /**
   * Adds people from the class form. Rows with a known email reuse that
   * participant (their details are not changed); others are created.
   * Returns the active participants to select, and why any row was skipped.
   */
  async addMany(rows: { name: string; email: string; mobile?: string }[], actor: SessionUser) {
    const scope = scopeOf(actor);
    const skipped: { row: number; name: string; email: string; reason: string }[] = [];
    const valid: { name: string; email: string; mobile: string | null }[] = [];
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const name = normalizeName(r.name);
      const email = normalizeEmail(r.email);
      const mobile = normalizeMobile(r.mobile);
      const errors = validateParticipantFields(name, email, mobile);
      if (Object.keys(errors).length) return skipped.push({ row: i + 1, name, email, reason: Object.values(errors).join(', ') });
      if (seen.has(email)) return skipped.push({ row: i + 1, name, email, reason: 'Same email as an earlier row' });
      seen.add(email);
      valid.push({ name, email, mobile: mobile || null });
    });
    if (!valid.length) return { people: [], created: 0, existing: 0, skipped };

    const emails = valid.map((v) => v.email);
    const before = await this.prisma.participant.findMany({ where: { scope, email: { in: emails } }, select: { email: true } });
    const known = new Set(before.map((b) => b.email));
    const created = await this.prisma.participant.createMany({
      data: valid.filter((v) => !known.has(v.email)).map((v) => ({ ...v, createdById: actor.id, ...listOf(actor) })),
      skipDuplicates: true,
    });
    const all = await this.prisma.participant.findMany({
      where: { scope, email: { in: emails } },
      select: { id: true, name: true, email: true, mobile: true, isActive: true },
    });
    for (const p of all.filter((x) => !x.isActive)) {
      skipped.push({ row: emails.indexOf(p.email) + 1, name: p.name, email: p.email, reason: 'Turned off in your participant list' });
    }
    if (created.count) await this.audit(actor, 'participant.add-many', null, { created: created.count, rows: rows.length });
    const order = new Map(emails.map((e, i) => [e, i]));
    return {
      people: all
        .filter((p) => p.isActive)
        .sort((a, b) => order.get(a.email)! - order.get(b.email)!)
        .map(({ isActive: _isActive, ...p }) => p),
      created: created.count,
      existing: known.size,
      skipped: skipped.sort((a, b) => a.row - b.row),
    };
  }

  /** Writes reviewed rows. Every row is re-validated server-side. */
  async commitImport(dto: ImportCommitDto, actor: SessionUser) {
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
        return { created: created.count, updated, unchanged, skippedExisting };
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
