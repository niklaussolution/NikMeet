import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limits per person, not per IP, once someone has a join token: a whole
 * class behind one school/office IP must not share a single budget.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const auth: string | undefined = req.headers?.authorization;
    if (auth?.startsWith('Bearer ') && auth.length > 40) return `t:${auth.slice(-43)}`; // token signature
    return req.ip;
  }
}
