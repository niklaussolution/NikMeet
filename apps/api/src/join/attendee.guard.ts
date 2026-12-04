import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

/**
 * Participants do not log in. After asking to join they receive a signed
 * "attendee" token scoped to one meeting, sent back as a Bearer header.
 */
export const ATTENDEE_AUDIENCE = 'nikmeet-attendee';

export interface AttendeeClaims {
  sub: string; // attendee id
  mid: string; // meeting id
}

@Injectable()
export class AttendeeGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException();
    try {
      req.attendee = await this.jwt.verifyAsync<AttendeeClaims>(token, { audience: ATTENDEE_AUDIENCE });
    } catch {
      throw new UnauthorizedException('Your join session expired. Open the meeting link again.');
    }
    return true;
  }
}

export const CurrentAttendee = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AttendeeClaims => ctx.switchToHttp().getRequest().attendee,
);
