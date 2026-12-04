import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AdmissionStatus } from '@prisma/client';
import { AUTH_COOKIE } from '../auth/auth.guard';
import { AuthService, SessionUser } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { ATTENDEE_AUDIENCE, AttendeeClaims } from './attendee.guard';

export type MemberRole = 'HOST' | 'COHOST' | 'PARTICIPANT';

/** Who is acting inside a meeting: its host (logged in) or an admitted attendee. */
export interface Member {
  meetingId: string;
  role: MemberRole;
  /** Attendee row; null only for a host who has not joined the room yet. */
  attendeeId: string | null;
  identity: string | null;
  name: string;
  /** Set for the host (logged-in user). */
  user: SessionUser | null;
}

const ROLES_KEY = 'nikmeet:meeting-roles';
/** Limits a route to these meeting roles. Without it any admitted member may call it. */
export const MeetingRoles = (...roles: MemberRole[]) => SetMetadata(ROLES_KEY, roles);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the caller for routes under /meetings/:id.
 *  - A Bearer header means an attendee (participant or co-host) of THIS meeting
 *    who has been admitted. Their current role is read from the database, so
 *    promotions and removals take effect immediately.
 *  - Otherwise the session cookie must belong to the meeting's own host.
 * The Bearer header wins, so a participant tab in a browser that also holds a
 * host session still acts as the participant.
 */
@Injectable()
export class MeetingAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const meetingId: string = req.params?.id;
    if (!meetingId || !UUID_RE.test(meetingId)) throw new NotFoundException('Meeting not found');

    const header: string | undefined = req.headers?.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    let member: Member;

    if (bearer) {
      let claims: AttendeeClaims;
      try {
        claims = await this.jwt.verifyAsync<AttendeeClaims>(bearer, { audience: ATTENDEE_AUDIENCE });
      } catch {
        throw new UnauthorizedException('Your join session expired. Open the meeting link again.');
      }
      if (claims.mid !== meetingId) throw new ForbiddenException();
      const a = await this.prisma.meetingAttendee.findUnique({
        where: { id: claims.sub },
        select: { id: true, meetingId: true, role: true, admission: true, displayName: true, livekitIdentity: true },
      });
      if (!a || a.meetingId !== meetingId) throw new UnauthorizedException('Join request not found. Open the meeting link again.');
      if (a.admission !== AdmissionStatus.ADMITTED) throw new ForbiddenException('You are not in this meeting.');
      member = { meetingId, role: a.role, attendeeId: a.id, identity: a.livekitIdentity, name: a.displayName, user: null };
    } else {
      const token: string | undefined = req.cookies?.[AUTH_COOKIE];
      const user = token ? await this.auth.userFromToken(token) : null;
      if (!user) throw new UnauthorizedException();
      const m = await this.prisma.meeting.findUnique({ where: { id: meetingId }, select: { hostId: true } });
      if (!m) throw new NotFoundException('Meeting not found');
      if (m.hostId !== user.id) throw new ForbiddenException('Only the host of this meeting can do this.');
      const a = await this.prisma.meetingAttendee.findFirst({
        where: { meetingId, hostUserId: user.id },
        select: { id: true, livekitIdentity: true },
      });
      member = { meetingId, role: 'HOST', attendeeId: a?.id ?? null, identity: a?.livekitIdentity ?? null, name: user.name, user };
      req.user = user;
    }

    const allowed = this.reflector.getAllAndOverride<MemberRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (allowed && !allowed.includes(member.role)) {
      throw new ForbiddenException(allowed.includes('COHOST') ? 'Only the host or a co-host can do this.' : 'Only the host can do this.');
    }
    req.member = member;
    return true;
  }
}

export const CurrentMember = createParamDecorator((_: unknown, ctx: ExecutionContext): Member => ctx.switchToHttp().getRequest().member);
