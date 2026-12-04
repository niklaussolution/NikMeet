import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { CreateMeetingDto, CreateSeriesDto, ListMeetingsQuery, UpdateMeetingDto, UpdateSeriesDto } from './meetings.dto';
import { MeetingsService } from './meetings.service';
import { JOIN_CODE_RE } from './join-code';

@Controller('meetings')
@UseGuards(AuthGuard)
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  list(@Query() query: ListMeetingsQuery) {
    return this.meetings.listMeetings(query);
  }

  @Post()
  create(@Body() dto: CreateMeetingDto, @CurrentUser() user: SessionUser) {
    return this.meetings.createMeeting(dto, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.getMeeting(id);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMeetingDto, @CurrentUser() user: SessionUser) {
    return this.meetings.updateMeeting(id, dto, user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.cancelMeeting(id, user);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.deleteMeeting(id, user);
  }

  @Post(':id/regenerate-link')
  @HttpCode(200)
  regenerateLink(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.meetings.regenerateMeetingLink(id, user);
  }
}

@Controller('series')
@UseGuards(AuthGuard)
export class SeriesController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  list() {
    return this.meetings.listSeries();
  }

  @Post()
  create(@Body() dto: CreateSeriesDto, @CurrentUser() user: SessionUser) {
    return this.meetings.createSeries(dto, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.getSeries(id);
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
  resolve(@Param('code') code: string) {
    const normalized = String(code).trim().toLowerCase();
    if (!JOIN_CODE_RE.test(normalized)) throw new BadRequestException('This meeting link is not valid.');
    return this.meetings.resolveJoinCode(normalized);
  }
}
