import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AdmissionStatus, AttendeeRole, AttendeeType, MeetingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LivekitService, MediaKind } from '../livekit/livekit.service';
import type { Member } from './meeting-access.guard';
import { auditMeeting } from './join.service';

import { MAX_COHOSTS } from '../meetings/cohosts';
export { MAX_COHOSTS };
const CHAT_HISTORY = 200;
/** Chat is kept for this long after a meeting ends, then deleted. */
const CHAT_KEEP_AFTER_END_MS = 60 * 60 * 1000;
const CHAT_CLEANUP_EVERY_MS = 5 * 60 * 1000;

export interface ChatPayload {
  id: string;
  body: string;
  createdAt: string;
  from: { attendeeId: string; name: string; role: AttendeeRole };
}

/**
 * Everything that happens inside a live meeting: chat, raised hands and the
 * host's controls. The database is the source of truth; LiveKit carries the
 * real-time updates (room metadata, participant attributes, data messages).
 */
@Injectable()
export class LiveService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(LiveService.name);
  private cleanupTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly livekit: LivekitService,
  ) {}

  onModuleInit() {
    const run = () => this.deleteOldChat().catch((e) => this.log.error(`chat cleanup failed: ${e.message}`));
    run();
    this.cleanupTimer = setInterval(run, CHAT_CLEANUP_EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
  }

  /** Chat messages go one hour after their meeting ended (or was cancelled). */
  async deleteOldChat() {
    const before = new Date(Date.now() - CHAT_KEEP_AFTER_END_MS);
    const r = await this.prisma.chatMessage.deleteMany({
      where: {
        meeting: {
          OR: [
            { status: MeetingStatus.ENDED, endedAt: { lt: before } },
            { status: MeetingStatus.ENDED, endedAt: null, updatedAt: { lt: before } },
            { status: MeetingStatus.CANCELLED, updatedAt: { lt: before } },
          ],
        },
      },
    });
    if (r.count) this.log.log(`deleted ${r.count} chat messages of ended meetings`);
  }

  private async liveMeeting(meetingId: string) {
    const m = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        id: true,
        status: true,
        roomName: true,
        chatEnabled: true,
        locked: true,
        screenShareEnabled: true,
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.status !== MeetingStatus.LIVE) throw new ConflictException('The meeting is not live.');
    return m;
  }

  private async target(meetingId: string, attendeeId: string) {
    const a = await this.prisma.meetingAttendee.findUnique({
      where: { id: attendeeId },
    });
    if (!a || a.meetingId !== meetingId) throw new NotFoundException('That person is not in this meeting.');
    return a;
  }

  // ------------------------------------------------------------------- chat

  async chatHistory(meetingId: string): Promise<ChatPayload[]> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { meetingId },
      orderBy: { createdAt: 'desc' },
      take: CHAT_HISTORY,
      include: {
        attendee: { select: { id: true, displayName: true, role: true } },
      },
    });
    return rows.reverse().map(toPayload);
  }

  async sendChat(member: Member, body: string): Promise<ChatPayload> {
    const text = body.replace(/\r\n/g, '\n').trim();
    if (!text) throw new BadRequestException('Type a message first.');
    const m = await this.liveMeeting(member.meetingId);
    if (!m.chatEnabled && member.role === 'PARTICIPANT') throw new ForbiddenException('The host has turned off chat.');
    if (!member.attendeeId) throw new ConflictException('Join the meeting before sending messages.');
    const row = await this.prisma.chatMessage.create({
      data: { meetingId: m.id, attendeeId: member.attendeeId, body: text },
      include: {
        attendee: { select: { id: true, displayName: true, role: true } },
      },
    });
    const payload = toPayload(row);
    await this.livekit.broadcast(m.roomName, 'chat', payload);
    return payload;
  }

  // ------------------------------------------------------------ raise hand

  async setOwnHand(member: Member, raised: boolean) {
    const m = await this.liveMeeting(member.meetingId);
    if (!member.identity) throw new ConflictException('Join the meeting first.');
    const ok = await this.livekit.setAttributes(m.roomName, member.identity, {
      hand: raised ? String(Date.now()) : '',
    });
    if (!ok) throw new ConflictException('You are not connected to the meeting right now.');
    return { raised };
  }

  async lowerHand(member: Member, attendeeId: string) {
    const m = await this.liveMeeting(member.meetingId);
    const a = await this.target(m.id, attendeeId);
    await this.livekit.setAttributes(m.roomName, a.livekitIdentity, {
      hand: '',
    });
    return { ok: true };
  }

  // ---------------------------------------------------------- host controls

  async mute(member: Member, attendeeId: string, kind: MediaKind) {
    const m = await this.liveMeeting(member.meetingId);
    const a = await this.target(m.id, attendeeId);
    if (a.type === AttendeeType.HOST) throw new BadRequestException('The host cannot be muted.');
    const ok = await this.livekit.muteTrack(m.roomName, a.livekitIdentity, kind);
    if (!ok) throw new ConflictException(`${a.displayName} has no ${kind === 'microphone' ? 'microphone' : 'camera'} on.`);
    await auditMeeting(this.prisma, member, `attendee.mute.${kind}`, m.id, {
      attendeeId,
    });
    return { ok: true };
  }

  /**
   * Mutes every microphone except the host's and co-hosts', and keeps them off:
   * participants cannot turn their microphone on (nor can people who join
   * later) until the host or a co-host uses "Unmute all".
   */
  async muteAll(member: Member) {
    const m = await this.liveMeeting(member.meetingId);
    await this.livekit.setRoomState(m.roomName, { micsOff: true });
    const count = await this.setParticipantMics(m, false);
    await auditMeeting(this.prisma, member, 'meeting.mute_all', m.id, { count });
    return { muted: count, micsOff: true };
  }

  /** Lets participants turn their microphone on again (they do it themselves). */
  async unmuteAll(member: Member) {
    const m = await this.liveMeeting(member.meetingId);
    await this.livekit.setRoomState(m.roomName, { micsOff: false });
    await this.setParticipantMics(m, true);
    await auditMeeting(this.prisma, member, 'meeting.unmute_all', m.id);
    return { micsOff: false };
  }

  /** Allows or blocks the microphone of everyone in the room who is not the host or a co-host. */
  private async setParticipantMics(m: { roomName: string; screenShareEnabled: boolean }, allowed: boolean) {
    const people = await this.livekit.listParticipants(m.roomName);
    let count = 0;
    for (const p of people) {
      const role = p.attributes?.role;
      if (role === AttendeeRole.HOST || role === AttendeeRole.COHOST) continue;
      if (await this.livekit.setMicAllowed(m.roomName, p.identity, allowed, m.screenShareEnabled)) count++;
    }
    return count;
  }

  /** Removes someone for the rest of this meeting; they cannot rejoin it. */
  async remove(member: Member, attendeeId: string) {
    const m = await this.liveMeeting(member.meetingId);
    const a = await this.target(m.id, attendeeId);
    if (a.type === AttendeeType.HOST) throw new BadRequestException('The host cannot be removed.');
    await this.prisma.meetingAttendee.update({
      where: { id: a.id },
      data: {
        admission: AdmissionStatus.REMOVED,
        role: AttendeeRole.PARTICIPANT,
      },
    });
    await this.livekit.removeParticipant(m.roomName, a.livekitIdentity);
    await auditMeeting(this.prisma, member, 'attendee.remove', m.id, {
      attendeeId,
    });
    return { ok: true };
  }

  async setRole(member: Member, attendeeId: string, role: 'COHOST' | 'PARTICIPANT') {
    const m = await this.liveMeeting(member.meetingId);
    const a = await this.target(m.id, attendeeId);
    if (a.type === AttendeeType.HOST) throw new BadRequestException('The host’s role cannot change.');
    if (a.role === role) return { ok: true };
    if (role === 'COHOST') {
      if (a.admission !== AdmissionStatus.ADMITTED) throw new BadRequestException('Only people in the meeting can be co-hosts.');
      // Serializable so two promotions at once cannot both pass the limit; a
      // request that loses the race is retried and then sees the new count.
      for (let attempt = 1; ; attempt++) {
        try {
          await this.prisma.$transaction(
            async (tx) => {
              const count = await tx.meetingAttendee.count({
                where: { meetingId: m.id, role: AttendeeRole.COHOST },
              });
              if (count >= MAX_COHOSTS) throw new ConflictException(`A meeting can have at most ${MAX_COHOSTS} co-hosts. Remove one first.`);
              await tx.meetingAttendee.update({
                where: { id: a.id },
                data: { role: AttendeeRole.COHOST },
              });
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          );
          break;
        } catch (e) {
          const conflict = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034';
          if (!conflict) throw e;
          if (attempt >= 5) throw new ConflictException('Too many changes at once. Please try again.');
        }
      }
    } else {
      await this.prisma.meetingAttendee.update({
        where: { id: a.id },
        data: { role: AttendeeRole.PARTICIPANT },
      });
    }
    await this.livekit.setAttributes(m.roomName, a.livekitIdentity, { role });
    // While "Mute all" is on, a new co-host gets their microphone back and a
    // former co-host loses it.
    if ((await this.livekit.getRoomState(m.roomName)).micsOff) {
      await this.livekit.setMicAllowed(m.roomName, a.livekitIdentity, role === 'COHOST', m.screenShareEnabled);
    }
    await auditMeeting(this.prisma, member, role === 'COHOST' ? 'attendee.cohost.add' : 'attendee.cohost.remove', m.id, { attendeeId });
    return { ok: true };
  }

  /** Pins one person's video for everyone (host/co-host), or clears the pin. */
  async setSpotlight(member: Member, identity: string | null) {
    const m = await this.liveMeeting(member.meetingId);
    if (identity) {
      const inRoom = await this.livekit.listIdentities(m.roomName);
      if (!inRoom?.includes(identity)) throw new NotFoundException('That person is not in the meeting any more.');
    }
    await this.livekit.setRoomState(m.roomName, { spotlight: identity });
    await auditMeeting(this.prisma, member, identity ? 'meeting.spotlight.set' : 'meeting.spotlight.clear', m.id, { identity });
    return { spotlight: identity };
  }

  async updateSettings(member: Member, changes: { locked?: boolean; chatEnabled?: boolean }) {
    const m = await this.liveMeeting(member.meetingId);
    const updated = await this.prisma.meeting.update({
      where: { id: m.id },
      data: changes,
      select: { locked: true, chatEnabled: true },
    });
    await this.livekit.setRoomState(m.roomName, updated);
    await auditMeeting(this.prisma, member, 'meeting.settings', m.id, changes);
    return updated;
  }
}

function toPayload(row: { id: string; body: string; createdAt: Date; attendee: { id: string; displayName: string; role: AttendeeRole } }): ChatPayload {
  return {
    id: row.id,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    from: {
      attendeeId: row.attendee.id,
      name: row.attendee.displayName,
      role: row.attendee.role,
    },
  };
}
