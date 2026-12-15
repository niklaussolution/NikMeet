import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { JOIN_CODE_RE } from '../meetings/join-code';
import { LivekitService } from '../livekit/livekit.service';
import { AttendeeClaims, AttendeeGuard, CurrentAttendee } from './attendee.guard';
import { AttendeeIdsDto, ChatDto, HandDto, JoinRequestDto, LiveSettingsDto, MuteDto, RoleDto, SpotlightDto } from './join.dto';
import { LiveService } from './live.service';
import { CurrentMember, Member, MeetingAccessGuard, MeetingRoles } from './meeting-access.guard';
import { JoinService } from './join.service';

/** Endpoints used by participants (no login). */
@Controller('public')
export class PublicJoinFlowController {
  constructor(private readonly join: JoinService) {}

  @Post('join/:code/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } }) // per IP: a class joining from one network
  request(@Param('code') code: string, @Body() dto: JoinRequestDto) {
    const c = String(code).trim().toLowerCase();
    if (!JOIN_CODE_RE.test(c)) throw new BadRequestException('This meeting link is not valid.');
    return this.join.requestJoin(c, dto);
  }

  /**
   * Google's "redirect" sign-in (used on iPhone/iPad, where its popup often
   * fails). Google POSTs the signed ID token here as a form; we send it back to
   * the join page in the URL fragment (never sent to a server or logged). The
   * token is only checked when the join request is made, like the popup flow.
   * Which meeting to return to comes from a short-lived cookie the page sets.
   */
  @Post('google/return')
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  googleReturn(@Req() req: Request, @Res() res: Response) {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const code = String(cookies.nm_gjoin ?? '').trim().toLowerCase();
    res.clearCookie('nm_gjoin', { path: '/api/public/google' });
    if (!JOIN_CODE_RE.test(code)) return res.redirect(303, '/');
    const credential = typeof body.credential === 'string' ? body.credential : '';
    const csrfBody = typeof body.g_csrf_token === 'string' ? body.g_csrf_token : '';
    const csrfCookie = cookies.g_csrf_token ?? '';
    const ok = /^[\w-]+\.[\w-]+\.[\w-]+$/.test(credential) && credential.length < 8000 && (!csrfCookie || csrfCookie === csrfBody);
    return res.redirect(303, ok ? `/m/${code}#g=${credential}` : `/m/${code}#gerr=1`);
  }

  @Get('attendee/status')
  @UseGuards(AttendeeGuard)
  status(@CurrentAttendee() a: AttendeeClaims) {
    return this.join.attendeeStatus(a.sub);
  }

  @Post('attendee/media-token')
  @HttpCode(200)
  @UseGuards(AttendeeGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  mediaToken(@CurrentAttendee() a: AttendeeClaims) {
    return this.join.attendeeMediaToken(a.sub);
  }
}

/**
 * Controls for one meeting. The meeting's own host (session cookie) or, where
 * allowed, an admitted co-host/participant (Bearer join token) - see
 * MeetingAccessGuard.
 */
@Controller('meetings/:id')
@UseGuards(MeetingAccessGuard)
export class MeetingControlController {
  constructor(
    private readonly join: JoinService,
    private readonly live: LiveService,
  ) {}

  // Host only -------------------------------------------------------------

  @Post('host-join')
  @HttpCode(200)
  @MeetingRoles('HOST')
  hostJoin(@Param('id') id: string, @CurrentMember() m: Member) {
    return this.join.hostJoin(id, m);
  }

  @Post('end')
  @HttpCode(200)
  @MeetingRoles('HOST')
  end(@Param('id') id: string, @CurrentMember() m: Member) {
    return this.join.endMeeting(id, m);
  }

  @Post('live/settings')
  @HttpCode(200)
  @MeetingRoles('HOST')
  settings(@CurrentMember() m: Member, @Body() dto: LiveSettingsDto) {
    return this.live.updateSettings(m, dto);
  }

  @Post('live/spotlight')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  spotlight(@CurrentMember() m: Member, @Body() dto: SpotlightDto) {
    return this.live.setSpotlight(m, dto.identity ?? null);
  }

  @Post('live/mute-all')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  muteAll(@CurrentMember() m: Member) {
    return this.live.muteAll(m);
  }

  @Post('live/unmute-all')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  unmuteAll(@CurrentMember() m: Member) {
    return this.live.unmuteAll(m);
  }

  @Post('live/attendees/:attendeeId/mute')
  @HttpCode(200)
  @MeetingRoles('HOST')
  mute(@CurrentMember() m: Member, @Param('attendeeId', ParseUUIDPipe) attendeeId: string, @Body() dto: MuteDto) {
    return this.live.mute(m, attendeeId, dto.kind);
  }

  @Post('live/attendees/:attendeeId/remove')
  @HttpCode(200)
  @MeetingRoles('HOST')
  remove(@CurrentMember() m: Member, @Param('attendeeId', ParseUUIDPipe) attendeeId: string) {
    return this.live.remove(m, attendeeId);
  }

  @Post('live/attendees/:attendeeId/role')
  @HttpCode(200)
  @MeetingRoles('HOST')
  role(@CurrentMember() m: Member, @Param('attendeeId', ParseUUIDPipe) attendeeId: string, @Body() dto: RoleDto) {
    return this.live.setRole(m, attendeeId, dto.role);
  }

  // Host and co-hosts ------------------------------------------------------

  @Get('roster')
  @MeetingRoles('HOST', 'COHOST')
  roster(@Param('id') id: string) {
    return this.join.roster(id);
  }

  @Post('admit')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  admit(@Param('id') id: string, @Body() dto: AttendeeIdsDto, @CurrentMember() m: Member) {
    return this.join.setAdmission(id, dto.attendeeIds, 'ADMITTED', m);
  }

  @Post('deny')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  deny(@Param('id') id: string, @Body() dto: AttendeeIdsDto, @CurrentMember() m: Member) {
    return this.join.setAdmission(id, dto.attendeeIds, 'DENIED', m);
  }

  @Post('live/attendees/:attendeeId/lower-hand')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  lowerHand(@CurrentMember() m: Member, @Param('attendeeId', ParseUUIDPipe) attendeeId: string) {
    return this.live.lowerHand(m, attendeeId);
  }

  // Everyone in the meeting ---------------------------------------------------

  @Get('live/chat')
  chat(@Param('id') id: string) {
    return this.live.chatHistory(id);
  }

  @Post('live/chat')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  sendChat(@CurrentMember() m: Member, @Body() dto: ChatDto) {
    return this.live.sendChat(m, dto.body);
  }

  @Post('live/hand')
  @HttpCode(200)
  hand(@CurrentMember() m: Member, @Body() dto: HandDto) {
    return this.live.setOwnHand(m, dto.raised);
  }
}

/** LiveKit server → API events. Signature-verified; body must be the raw text. */
@Controller('webhooks')
export class LivekitWebhookController {
  private readonly log = new Logger(LivekitWebhookController.name);
  constructor(
    private readonly livekit: LivekitService,
    private readonly join: JoinService,
  ) {}

  @Post('livekit')
  @HttpCode(200)
  async receive(@Req() req: Request, @Headers('authorization') auth?: string) {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    let event;
    try {
      event = await this.livekit.receiveWebhook(raw, auth);
    } catch (e) {
      this.log.warn(`Rejected webhook: ${(e as Error).message}`);
      throw new UnauthorizedException();
    }
    await this.join.handleWebhook(event);
    return { ok: true };
  }
}
