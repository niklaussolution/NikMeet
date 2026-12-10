import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser, UserRoles } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { AddPeopleDto, CancelDto, RescheduleDto, CreateMeetingDto, CreateSeriesDto, ListMeetingsQuery, SetCohostDto, UpdateMeetingDto, UpdateSeriesDto } from './meetings.dto';
import { MeetingsService } from './meetings.service';
import { JOIN_CODE_RE } from './join-code';

@Controller('meetings')
@UseGuards(AuthGuard)
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  // Admins: their meetings. Trainers: their general meetings (class sessions are under /series).
  @Get()
  @UserRoles('ADMIN', 'TRAINER')
  list(@Query() query: ListMeetingsQuery, @CurrentUser() user: SessionUser) {
    return this.meetings.listMeetings(query, user);
  }

  @Post()
  @UserRoles('ADMIN', 'TRAINER')
  create(@Body() dto: CreateMeetingDto, @CurrentUser() user: SessionUser) {
    return this.meetings.createMeeting(dto, user);
  }

  // Single meetings: admins for their meetings, trainers for sessions of their classes.
  @Get(':id')
  @UserRoles('ADMIN', 'TRAINER')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.getMeeting(id, user);
  }

  @Patch(':id')
  @UserRoles('ADMIN', 'TRAINER')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMeetingDto, @CurrentUser() user: SessionUser) {
    return this.meetings.updateMeeting(id, dto, user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UserRoles('ADMIN', 'TRAINER')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @CurrentUser() user: SessionUser) {
    return this.meetings.cancelMeeting(id, dto.reason, user);
  }

  /** An upcoming class session is skipped (cancelled) instead, and needs `reason` in the body. */
  @Delete(':id')
  @UserRoles('ADMIN', 'TRAINER')
  remove(@Param('id', ParseUUIDPipe) id: string, @Body() body: { reason?: unknown } | undefined, @CurrentUser() user: SessionUser) {
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : undefined;
    return this.meetings.deleteMeeting(id, user, reason);
  }

  /** Trainer: move an upcoming class session to another day (later sessions shift back if needed). */
  @Post(':id/reschedule')
  @HttpCode(200)
  @UserRoles('TRAINER')
  reschedule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleDto, @CurrentUser() user: SessionUser) {
    return this.meetings.rescheduleSession(id, dto, user);
  }

  @Post(':id/regenerate-link')
  @HttpCode(200)
  @UserRoles('ADMIN', 'TRAINER')
  regenerateLink(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.regenerateMeetingLink(id, user);
  }

  // People fed straight into an upcoming/live meeting (admin).
  @Post(':id/people')
  @HttpCode(200)
  @UserRoles('ADMIN')
  addPeople(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddPeopleDto, @CurrentUser() user: SessionUser) {
    return this.meetings.addPeople(id, dto, user);
  }

  @Patch(':id/people/:participantId')
  @UserRoles('ADMIN')
  setCohost(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('participantId', ParseUUIDPipe) participantId: string,
    @Body() dto: SetCohostDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.meetings.setPersonCohost(id, participantId, dto.cohost, user);
  }

  @Delete(':id/people/:participantId')
  @UserRoles('ADMIN')
  removePerson(@Param('id', ParseUUIDPipe) id: string, @Param('participantId', ParseUUIDPipe) participantId: string, @CurrentUser() user: SessionUser) {
    return this.meetings.removePerson(id, participantId, user);
  }
}

/** Recurring classes: trainers only, each sees their own. */
@Controller('series')
@UseGuards(AuthGuard)
@UserRoles('TRAINER')
export class SeriesController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser) {
    return this.meetings.listSeries(user);
  }

  @Post()
  create(@Body() dto: CreateSeriesDto, @CurrentUser() user: SessionUser) {
    return this.meetings.createSeries(dto, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.getSeries(id, user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSeriesDto, @CurrentUser() user: SessionUser) {
    return this.meetings.updateSeries(id, dto, user);
  }

  @Post(':id/stop')
  @HttpCode(200)
  stop(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.stopSeries(id, user);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.deleteSeries(id, user);
  }

  @Post(':id/regenerate-link')
  @HttpCode(200)
  regenerateLink(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.regenerateSeriesLink(id, user);
  }
}

/** Unauthenticated: used by the join page that participants open from the link. */
@Controller('public/join')
export class PublicJoinController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get(':code')
  async resolve(@Param('code') code: string) {
    const normalized = String(code).trim().toLowerCase();
    if (!JOIN_CODE_RE.test(normalized)) throw new BadRequestException('This meeting link is not valid.');
    const resolved = await this.meetings.resolveJoinCode(normalized);
    // Public: lets the join page show Google's account chooser (null = type the email).
    return { ...resolved, googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || null };
  }
}
