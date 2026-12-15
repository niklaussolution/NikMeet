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
import { JwtService } from '@nestjs/jwt';
import { AdmissionStatus, AttendeeRole, AttendeeType, ConnectionState, MeetingStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { WebhookEvent } from 'livekit-server-sdk';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_COHOSTS } from '../meetings/cohosts';
import { MeetingsService } from '../meetings/meetings.service';
import { isValidEmail, normalizeEmail, normalizeName } from '../participants/normalize';
import { CapacityService } from '../capacity/capacity.service';
import { LivekitService } from '../livekit/livekit.service';
import { ATTENDEE_AUDIENCE } from './attendee.guard';
import { GoogleSignin } from './google-signin';
import type { Member } from './meeting-access.guard';

/** Scheduled meetings open their waiting room this long before the start. */
const EARLY_JOIN_MS = 30 * 60 * 1000;
const RECONCILE_EVERY_MS = 30_000;

const capacityMessage = (seat: 'room_full' | 'platform_full', roomLimit: number, platformLimit: number) =>
  seat === 'room_full'
    ? `This meeting is full (${roomLimit} people). Please try again when someone leaves.`
    : `Niklaus Meet is at its limit of ${platformLimit} people across all meetings right now. Please try again in a few minutes.`;

const OPEN_CONNECTION: ConnectionState[] = [ConnectionState.CONNECTED, ConnectionState.RECONNECTING];

@Injectable()
export class JoinService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(JoinService.name);
  private reconcileTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly meetings: MeetingsService,
    private readonly capacity: CapacityService,
    private readonly livekit: LivekitService,
    private readonly google: GoogleSignin,
  ) {}

  onModuleInit() {
    this.reconcileTimer = setInterval(() => this.reconcile().catch((e) => this.log.error(`reconcile failed: ${e.message}`)), RECONCILE_EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.reconcileTimer);
  }

  // ----------------------------------------------------------- participants

  /** Step 1: a participant opens the link and enters name + email. */
  async requestJoin(code: string, dto: { name?: string; email?: string; googleCredential?: string }) {
    let typedEmail = dto.email ?? '';
    let typedName = dto.name ?? '';
    let avatarUrl: string | null = null;
    if (this.google.enabled) {
      // The email always comes from the Google account the person picked, never from typing.
      if (!dto.googleCredential) throw new BadRequestException('Continue with Google to choose your email.');
      const g = await this.google.verify(dto.googleCredential);
      typedEmail = g.email;
      typedName = typedName.trim() || g.name;
      avatarUrl = g.picture;
    }
    const email = normalizeEmail(typedEmail);
    const name = normalizeName(typedName);
    if (!isValidEmail(email)) throw new BadRequestException('Enter a valid email address.');
    if (!name) throw new BadRequestException('Enter your name.');

    const resolved = await this.meetings.resolveJoinCode(code);
    if (resolved.series && !resolved.series.isActive) throw new BadRequestException('This class has ended.');
    const m = resolved.meeting;
    if (!m) throw new BadRequestException('No session is scheduled for this class right now.');
    if (m.status === MeetingStatus.CANCELLED) throw new BadRequestException('This meeting was cancelled.');
    if (m.status === MeetingStatus.ENDED) throw new BadRequestException('This meeting has ended.');
    if (m.status === MeetingStatus.SCHEDULED && new Date(m.scheduledStart!).getTime() - Date.now() > EARLY_JOIN_MS) {
      throw new BadRequestException('This meeting opens 30 minutes before it starts. Please come back closer to the start time.');
    }

    const meeting = await this.prisma.meeting.findUniqueOrThrow({
      where: { id: m.id },
      select: { id: true, locked: true, waitingRoomEnabled: true, roomName: true },
    });

    let attendee = await this.prisma.meetingAttendee.findUnique({ where: { meetingId_email: { meetingId: meeting.id, email } } });
    if (!attendee) {
      if (meeting.locked) throw new ForbiddenException('The host has locked this meeting. No new people can join.');
      // On this meeting's expected list? Then they are LISTED (attendance applies).
      const invitee = await this.prisma.meetingInvitee.findFirst({
        where: { meetingId: meeting.id, participant: { email, isActive: true } },
        select: { participant: { select: { id: true, name: true } } },
      });
      const id = randomUUID();
      try {
        attendee = await this.prisma.meetingAttendee.create({
          data: {
            id,
            meetingId: meeting.id,
            participantId: invitee?.participant.id ?? null,
            email,
            displayName: invitee?.participant.name ?? name,
            type: invitee ? AttendeeType.LISTED : AttendeeType.UNLISTED,
            role: AttendeeRole.PARTICIPANT,
            admission: meeting.waitingRoomEnabled ? AdmissionStatus.WAITING : AdmissionStatus.ADMITTED,
            connectionState: ConnectionState.WAITING,
            livekitIdentity: `p_${id}`,
            avatarUrl,
          },
        });
      } catch (e) {
        // Same email submitted twice at once: use the row that won.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        attendee = await this.prisma.meetingAttendee.findUniqueOrThrow({ where: { meetingId_email: { meetingId: meeting.id, email } } });
      }
    } else if (attendee.type === AttendeeType.HOST) {
      throw new BadRequestException('This email belongs to the host. Hosts start the meeting from their Niklaus Meet account.');
    } else if (attendee.admission === AdmissionStatus.ADMITTED || attendee.admission === AdmissionStatus.WAITING) {
      // Someone is asking again with an email that already has a seat (new tab,
      // new device - or someone else typing that email). Joining is by email
      // only, so a fresh request never inherits an earlier admission or the
      // co-host role: the host admits it again. Rejoining from the same tab
      // reuses its saved token and does not come through here.
      attendee = await this.prisma.meetingAttendee.update({
        where: { id: attendee.id },
        data: {
          admission: meeting.waitingRoomEnabled ? AdmissionStatus.WAITING : AdmissionStatus.ADMITTED,
          role: AttendeeRole.PARTICIPANT,
          displayName: attendee.type === AttendeeType.UNLISTED ? name : attendee.displayName,
          ...(avatarUrl ? { avatarUrl } : {}),
        },
      });
      // If that email is connected right now, its badge/controls must drop too.
      await this.livekit.setAttributes(meeting.roomName, attendee.livekitIdentity, { role: AttendeeRole.PARTICIPANT });
    } else if (attendee.admission === AdmissionStatus.DENIED) {
      // Declined earlier (perhaps by mistake): asking again puts them back in
      // the waiting room for the host to decide again - even when the meeting
      // has no waiting room. Someone removed from the meeting stays out.
      attendee = await this.prisma.meetingAttendee.update({
        where: { id: attendee.id },
        data: {
          admission: AdmissionStatus.WAITING,
          role: AttendeeRole.PARTICIPANT,
          admittedById: null,
          displayName: attendee.type === AttendeeType.UNLISTED ? name : attendee.displayName,
          ...(avatarUrl ? { avatarUrl } : {}),
        },
      });
      await this.audit(
        { meetingId: meeting.id, role: 'PARTICIPANT', attendeeId: attendee.id, identity: attendee.livekitIdentity, name: attendee.displayName, user: null },
        'attendee.ask_again',
        meeting.id,
      );
    }

    const token = await this.jwt.signAsync({ sub: attendee.id, mid: meeting.id }, { audience: ATTENDEE_AUDIENCE, expiresIn: '12h' });
    return { attendeeToken: token, ...(await this.attendeeStatus(attendee.id)) };
  }

  /** Polled by the join page while waiting. */
  async attendeeStatus(attendeeId: string) {
    const a = await this.prisma.meetingAttendee.findUnique({
      where: { id: attendeeId },
      select: {
        id: true,
        displayName: true,
        email: true,
        type: true,
        role: true,
        admission: true,
        meeting: { select: { id: true, title: true, status: true, scheduledStart: true, scheduledEnd: true, host: { select: { name: true } } } },
      },
    });
    if (!a) throw new NotFoundException('Join request not found. Open the meeting link again.');
    return { attendee: { id: a.id, displayName: a.displayName, email: a.email, type: a.type, role: a.role, admission: a.admission }, meeting: a.meeting };
  }

  /** Step 3: admitted participant asks for a media token when the meeting is live. */
  async attendeeMediaToken(attendeeId: string) {
    const a = await this.prisma.meetingAttendee.findUnique({
      where: { id: attendeeId },
      include: { meeting: { select: { id: true, title: true, status: true, roomName: true, screenShareEnabled: true, chatEnabled: true, scheduledEnd: true } } },
    });
    if (!a) throw new NotFoundException('Join request not found.');
    if (a.admission === AdmissionStatus.DENIED) throw new ForbiddenException('The host declined your request to join.');
    if (a.admission === AdmissionStatus.REMOVED) throw new ForbiddenException('You were removed from this meeting.');
    if (a.admission !== AdmissionStatus.ADMITTED) throw new ForbiddenException('Please wait for the host to let you in.');
    if (a.meeting.status !== MeetingStatus.LIVE) throw new ConflictException('The meeting has not started yet.');
    return this.issueMediaToken(await this.presetCohost(a), a.meeting);
  }

  /**
   * The admin may mark a listed person as co-host before the meeting. Once the
   * host has let them in, they join as co-host (while there is room for one).
   */
  private async presetCohost<T extends { id: string; meetingId: string; participantId: string | null; type: AttendeeType; role: AttendeeRole }>(
    a: T,
  ): Promise<T> {
    if (a.type !== AttendeeType.LISTED || a.role !== AttendeeRole.PARTICIPANT || !a.participantId) return a;
    const invite = await this.prisma.meetingInvitee.findUnique({
      where: { meetingId_participantId: { meetingId: a.meetingId, participantId: a.participantId } },
      select: { isCohost: true },
    });
    if (!invite?.isCohost) return a;
    const cohosts = await this.prisma.meetingAttendee.count({ where: { meetingId: a.meetingId, role: AttendeeRole.COHOST } });
    if (cohosts >= MAX_COHOSTS) return a;
    await this.prisma.meetingAttendee.update({ where: { id: a.id }, data: { role: AttendeeRole.COHOST } });
    return { ...a, role: AttendeeRole.COHOST };
  }

  private async issueMediaToken(
    a: { id: string; displayName: string; livekitIdentity: string; role: AttendeeRole; type: AttendeeType; avatarUrl?: string | null },
    meeting: { id: string; title: string; roomName: string; screenShareEnabled: boolean; chatEnabled: boolean; scheduledEnd: Date | null },
  ) {
    const seat = await this.capacity.reserve(meeting.id, a.livekitIdentity);
    if (seat !== 'ok') throw new ConflictException(capacityMessage(seat, this.capacity.roomLimit, this.capacity.platformLimit));
    const isHost = a.role === AttendeeRole.HOST;
    // "Mute all" is on: a participant joining (or rejoining) comes in without a microphone.
    const micBlocked = a.role === AttendeeRole.PARTICIPANT && (await this.livekit.getRoomState(meeting.roomName)).micsOff === true;
    const token = await this.livekit.createToken({
      roomName: meeting.roomName,
      identity: a.livekitIdentity,
      name: a.displayName,
      isHost,
      allowScreenShare: meeting.screenShareEnabled,
      micBlocked,
      metadata: { attendeeId: a.id, role: a.role, type: a.type },
      attributes: { role: a.role, type: a.type, attendeeId: a.id, ...(a.avatarUrl ? { avatar: a.avatarUrl } : {}) },
    });
    return {
      serverUrl: this.livekit.publicUrl,
      token,
      identity: a.livekitIdentity,
      meeting: {
        id: meeting.id,
        title: meeting.title,
        chatEnabled: meeting.chatEnabled,
        screenShareEnabled: meeting.screenShareEnabled,
        // Everyone who joins can be marked, listed or not.
        hasAttendance: true,
        // Only for a one-time "time is up" notice; the meeting runs on until the host ends it.
        scheduledEnd: meeting.scheduledEnd?.toISOString() ?? null,
      },
      role: a.role,
    };
  }

  // ------------------------------------------------------------------- host

  /** Host starts (or rejoins) the meeting and gets a media token. */
  async hostJoin(meetingId: string, member: Member) {
    const user = member.user!;
    const m = await this.prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.status === MeetingStatus.CANCELLED) throw new BadRequestException('This meeting was cancelled.');
    if (m.status === MeetingStatus.ENDED) throw new BadRequestException('This meeting has already ended.');

    await this.livekit.ensureRoom(m.roomName, this.capacity.roomLimit, { chatEnabled: m.chatEnabled, locked: m.locked });
    if (m.status === MeetingStatus.SCHEDULED) {
      await this.prisma.meeting.update({ where: { id: m.id }, data: { status: MeetingStatus.LIVE, startedAt: new Date() } });
      await this.audit(member, 'meeting.start', m.id);
    }

    const email = user.email.toLowerCase();
    const existing = await this.prisma.meetingAttendee.findUnique({ where: { meetingId_email: { meetingId: m.id, email } } });
    let host;
    if (existing) {
      host = await this.prisma.meetingAttendee.update({
        where: { id: existing.id },
        data: {
          type: AttendeeType.HOST,
          role: AttendeeRole.HOST,
          admission: AdmissionStatus.ADMITTED,
          hostUserId: user.id,
          displayName: user.name,
          participantId: null,
        },
      });
    } else {
      const id = randomUUID();
      host = await this.prisma.meetingAttendee.create({
        data: {
          id,
          meetingId: m.id,
          hostUserId: user.id,
          email,
          displayName: user.name,
          type: AttendeeType.HOST,
          role: AttendeeRole.HOST,
          admission: AdmissionStatus.ADMITTED,
          connectionState: ConnectionState.WAITING,
          livekitIdentity: `h_${id}`,
        },
      });
    }
    return this.issueMediaToken(host, m);
  }

  async endMeeting(meetingId: string, member: Member) {
    const m = await this.prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.status !== MeetingStatus.LIVE) throw new BadRequestException('Only a live meeting can be ended.');
    await this.prisma.meeting.update({ where: { id: m.id }, data: { status: MeetingStatus.ENDED, endedAt: new Date() } });
    await this.livekit.deleteRoom(m.roomName); // disconnects everyone
    await this.closeAllConnections(m.id);
    await this.capacity.releaseRoom(m.id);
    await this.audit(member, 'meeting.end', m.id);
    return { ok: true };
  }

  /** Everyone who asked to join or joined, plus expected people who have not. */
  async roster(meetingId: string) {
    const m = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        id: true,
        status: true,
        locked: true,
        attendees: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            displayName: true,
            email: true,
            type: true,
            role: true,
            admission: true,
            connectionState: true,
            firstJoinedAt: true,
            lastLeftAt: true,
            reconnectCount: true,
            participantId: true,
            livekitIdentity: true,
            avatarUrl: true,
            createdAt: true,
          },
        },
        invitees: { select: { participant: { select: { id: true, name: true, email: true } } }, orderBy: { participant: { name: 'asc' } } },
      },
    });
    if (!m) throw new NotFoundException('Meeting not found');
    const joinedParticipantIds = new Set(m.attendees.map((a) => a.participantId).filter(Boolean));
    return {
      meetingStatus: m.status,
      locked: m.locked,
      attendees: m.attendees,
      notJoined: m.invitees.map((i) => i.participant).filter((p) => !joinedParticipantIds.has(p.id)),
      seats: { inRoom: await this.capacity.roomCount(m.id), ...(await this.capacity.usage()) },
    };
  }

  async setAdmission(meetingId: string, attendeeIds: string[], admission: 'ADMITTED' | 'DENIED', member: Member) {
    const r = await this.prisma.meetingAttendee.updateMany({
      where: { meetingId, id: { in: attendeeIds }, type: { not: AttendeeType.HOST }, admission: AdmissionStatus.WAITING },
      data: { admission, admittedById: member.attendeeId },
    });
    await this.audit(member, admission === 'ADMITTED' ? 'attendee.admit' : 'attendee.deny', meetingId, { attendeeIds });
    return { updated: r.count };
  }

  // --------------------------------------------------------------- webhooks

  async handleWebhook(event: WebhookEvent) {
    if (event.id) {
      try {
        await this.prisma.webhookEvent.create({ data: { id: event.id, type: event.event } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // already processed
        throw e;
      }
    }
    const roomName = event.room?.name;
    if (!roomName?.startsWith('nm-')) return;
    const meeting = await this.prisma.meeting.findUnique({ where: { roomName }, select: { id: true, status: true } });
    if (!meeting) return;

    switch (event.event) {
      case 'participant_joined':
        return this.onJoined(meeting.id, event.participant!.identity, event.participant!.sid);
      case 'participant_left':
      case 'participant_connection_aborted':
        return this.onLeft(meeting.id, event.participant!.identity, event.participant!.sid);
      case 'room_finished':
        await this.closeAllConnections(meeting.id);
        await this.capacity.releaseRoom(meeting.id);
        if (meeting.status === MeetingStatus.LIVE) {
          // Everyone left and the room timed out: the meeting is over.
          await this.prisma.meeting.update({ where: { id: meeting.id }, data: { status: MeetingStatus.ENDED, endedAt: new Date() } });
        }
        return;
    }
  }

  private async onJoined(meetingId: string, identity: string, sid: string) {
    const a = await this.prisma.meetingAttendee.findUnique({ where: { livekitIdentity: identity } });
    if (!a || a.meetingId !== meetingId) return;
    await this.capacity.confirm(meetingId, identity);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.connectionSession.upsert({
        where: { livekitSid: sid },
        create: { attendeeId: a.id, livekitSid: sid, joinedAt: now },
        update: {},
      }),
      this.prisma.meetingAttendee.update({
        where: { id: a.id },
        data: {
          connectionState: ConnectionState.CONNECTED,
          firstJoinedAt: a.firstJoinedAt ?? now,
          // A second (or later) connection to the same meeting is a reconnect.
          reconnectCount: a.firstJoinedAt ? { increment: 1 } : undefined,
        },
      }),
    ]);
  }

  private async onLeft(meetingId: string, identity: string, sid: string) {
    const a = await this.prisma.meetingAttendee.findUnique({ where: { livekitIdentity: identity } });
    if (!a || a.meetingId !== meetingId) return;
    const now = new Date();
    await this.prisma.connectionSession.updateMany({ where: { livekitSid: sid, leftAt: null }, data: { leftAt: now } });
    // The same person may already be connected again (new tab/device took over).
    const stillOpen = await this.prisma.connectionSession.count({ where: { attendeeId: a.id, leftAt: null } });
    if (stillOpen === 0) {
      await this.prisma.meetingAttendee.update({ where: { id: a.id }, data: { connectionState: ConnectionState.DISCONNECTED, lastLeftAt: now } });
      await this.capacity.release(meetingId, identity);
    }
  }

  private async closeAllConnections(meetingId: string) {
    const now = new Date();
    await this.prisma.connectionSession.updateMany({ where: { attendee: { meetingId }, leftAt: null }, data: { leftAt: now, endReason: 'room_closed' } });
    await this.prisma.meetingAttendee.updateMany({
      where: { meetingId, connectionState: { in: OPEN_CONNECTION } },
      data: { connectionState: ConnectionState.DISCONNECTED, lastLeftAt: now },
    });
  }

  /** Safety net for missed webhooks: align seats with what LiveKit reports. */
  private async reconcile() {
    for (const meetingId of await this.capacity.roomsWithSeats()) {
      const m = await this.prisma.meeting.findUnique({ where: { id: meetingId }, select: { roomName: true } });
      if (!m) {
        await this.capacity.releaseRoom(meetingId);
        continue;
      }
      const live = await this.livekit.listIdentities(m.roomName);
      await this.capacity.reconcileRoom(meetingId, live ?? []);
    }
  }

  private audit(member: Member, action: string, meetingId: string, metadata: object = {}) {
    return auditMeeting(this.prisma, member, action, meetingId, metadata);
  }
}

/** Audit entry for an action inside a meeting (host or co-host). */
export function auditMeeting(prisma: PrismaService, member: Member, action: string, meetingId: string, metadata: object = {}) {
  return prisma.auditLog.create({
    data: {
      actorId: member.user?.id ?? null,
      action,
      targetType: 'meeting',
      targetId: meetingId,
      metadata: { ...metadata, byRole: member.role, byAttendeeId: member.attendeeId } as Prisma.InputJsonValue,
    },
  });
}
