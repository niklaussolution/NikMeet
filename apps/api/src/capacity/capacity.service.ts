import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

/**
 * Enforces the participant limits (platform-wide, and per room when one is
 * set: MAX_PARTICIPANTS_PER_ROOM=0 means no room limit) with an
 * atomic Redis script so that concurrent joins can never race past a limit.
 *
 * Each seat is a member of two sorted sets: one per room and one for the
 * whole platform. The score is the seat's expiry time:
 *  - "pending" seat: issued with a token, expires after PENDING_TTL_MS unless
 *    LiveKit reports the participant actually connected;
 *  - "confirmed" seat: participant is connected; held until they leave.
 * Expired pending seats are dropped lazily on every reservation.
 */
const PENDING_TTL_MS = 90_000;
const CONFIRMED_SCORE = 9_999_999_999_999; // far future

const RESERVE_LUA = `
local roomKey, platformKey = KEYS[1], KEYS[2]
local member, platformMember = ARGV[1], ARGV[2]
local now, expiry = tonumber(ARGV[3]), tonumber(ARGV[4])
local roomLimit, platformLimit = tonumber(ARGV[5]), tonumber(ARGV[6])
redis.call('ZREMRANGEBYSCORE', roomKey, '-inf', now)
redis.call('ZREMRANGEBYSCORE', platformKey, '-inf', now)
-- Reconnect / second token for the same person reuses their seat.
if redis.call('ZSCORE', roomKey, member) then
  if tonumber(redis.call('ZSCORE', roomKey, member)) < expiry then
    redis.call('ZADD', roomKey, expiry, member)
    redis.call('ZADD', platformKey, expiry, platformMember)
  end
  return 1
end
if roomLimit > 0 and redis.call('ZCARD', roomKey) >= roomLimit then return -1 end
if redis.call('ZCARD', platformKey) >= platformLimit then return -2 end
redis.call('ZADD', roomKey, expiry, member)
redis.call('ZADD', platformKey, expiry, platformMember)
return 1
`;

export type ReserveResult = 'ok' | 'room_full' | 'platform_full';

@Injectable()
export class CapacityService implements OnModuleDestroy {
  private readonly log = new Logger(CapacityService.name);
  readonly redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:16379', { maxRetriesPerRequest: 3 });
  /** 0 = no limit per room; the platform limit still applies. */
  readonly roomLimit = Number(process.env.MAX_PARTICIPANTS_PER_ROOM ?? 0);
  readonly platformLimit = Number(process.env.MAX_PARTICIPANTS_PLATFORM ?? 80);
  private static readonly PLATFORM_KEY = 'nm:seats:platform';

  private roomKey(meetingId: string) {
    return `nm:seats:room:${meetingId}`;
  }

  async onModuleDestroy() {
    await this.redis.quit();
  }

  /** Reserves (or refreshes) a seat before a media token is issued. */
  async reserve(meetingId: string, identity: string): Promise<ReserveResult> {
    const now = Date.now();
    const r = (await this.redis.eval(
      RESERVE_LUA,
      2,
      this.roomKey(meetingId),
      CapacityService.PLATFORM_KEY,
      identity,
      `${meetingId}:${identity}`,
      now,
      now + PENDING_TTL_MS,
      this.roomLimit,
      this.platformLimit,
    )) as number;
    return r === 1 ? 'ok' : r === -1 ? 'room_full' : 'platform_full';
  }

  /** LiveKit says the participant is connected: hold the seat until they leave. */
  async confirm(meetingId: string, identity: string) {
    await this.redis
      .multi()
      .zadd(this.roomKey(meetingId), CONFIRMED_SCORE, identity)
      .zadd(CapacityService.PLATFORM_KEY, CONFIRMED_SCORE, `${meetingId}:${identity}`)
      .exec();
  }

  async release(meetingId: string, identity: string) {
    await this.redis
      .multi()
      .zrem(this.roomKey(meetingId), identity)
      .zrem(CapacityService.PLATFORM_KEY, `${meetingId}:${identity}`)
      .exec();
  }

  async releaseRoom(meetingId: string) {
    const members = await this.redis.zrange(this.roomKey(meetingId), 0, -1);
    const multi = this.redis.multi().del(this.roomKey(meetingId));
    for (const m of members) multi.zrem(CapacityService.PLATFORM_KEY, `${meetingId}:${m}`);
    await multi.exec();
  }

  /**
   * Replaces a room's confirmed seats with the participants LiveKit really
   * has, so missed "left" webhooks cannot leak seats. Pending seats are kept.
   */
  async reconcileRoom(meetingId: string, liveIdentities: string[]) {
    const key = this.roomKey(meetingId);
    const confirmed = await this.redis.zrangebyscore(key, CONFIRMED_SCORE, CONFIRMED_SCORE);
    const live = new Set(liveIdentities);
    let removed = 0;
    for (const identity of confirmed) {
      if (!live.has(identity)) {
        await this.release(meetingId, identity);
        removed++;
      }
    }
    for (const identity of liveIdentities) await this.confirm(meetingId, identity);
    if (removed) this.log.warn(`Reconciled room ${meetingId}: released ${removed} stale seat(s)`);
  }

  /** Meeting ids that currently hold any seat. */
  async roomsWithSeats(): Promise<string[]> {
    const members = await this.redis.zrange(CapacityService.PLATFORM_KEY, 0, -1);
    return [...new Set(members.map((m) => m.split(':')[0]))];
  }

  async usage() {
    const now = Date.now();
    await this.redis.zremrangebyscore(CapacityService.PLATFORM_KEY, '-inf', now);
    return { platform: await this.redis.zcard(CapacityService.PLATFORM_KEY), platformLimit: this.platformLimit, roomLimit: this.roomLimit };
  }

  async roomCount(meetingId: string) {
    await this.redis.zremrangebyscore(this.roomKey(meetingId), '-inf', Date.now());
    return this.redis.zcard(this.roomKey(meetingId));
  }
}
