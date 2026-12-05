import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard, CurrentUser, UserRoles } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { CurrentMember, Member, MeetingAccessGuard, MeetingRoles } from '../join/meeting-access.guard';
import { MarkAttendanceDto, RangeQuery } from './attendance.dto';
import { AttendanceService } from './attendance.service';

/** Attendance of one meeting: its host any time, co-hosts while it is live. */
@Controller('meetings/:id/attendance')
@UseGuards(MeetingAccessGuard)
export class MeetingAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  @MeetingRoles('HOST', 'COHOST')
  get(@Param('id') id: string, @CurrentMember() m: Member) {
    return this.attendance.forMeeting(id, m);
  }

  @Post()
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  mark(@Param('id') id: string, @CurrentMember() m: Member, @Body() dto: MarkAttendanceDto) {
    return this.attendance.mark(id, m, dto.changes, {
      reason: dto.reason,
      requestId: dto.requestId,
    });
  }

  @Get('export.csv')
  @MeetingRoles('HOST')
  async csv(@Param('id') id: string, @Res() res: Response) {
    send(res, await this.attendance.meetingCsv(id));
  }

  @Get(':participantId/history')
  @MeetingRoles('HOST')
  history(@Param('id') id: string, @Param('participantId', ParseUUIDPipe) participantId: string) {
    return this.attendance.history(id, participantId);
  }
}

/** Register for a recurring class: only the trainer who owns it. */
@Controller('series/:id/attendance')
@UseGuards(AuthGuard)
@UserRoles('TRAINER')
export class SeriesAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  async get(@Param('id', ParseUUIDPipe) id: string, @Query() q: RangeQuery, @CurrentUser() user: SessionUser) {
    await this.attendance.assertSeriesOwner(id, user.id);
    return this.attendance.forSeries(id, q);
  }

  @Get('sessions')
  async sessions(@Param('id', ParseUUIDPipe) id: string, @Query('page') page: string | undefined, @CurrentUser() user: SessionUser) {
    await this.attendance.assertSeriesOwner(id, user.id);
    return this.attendance.pastSessions(id, Math.max(1, Math.min(1000, Number(page) || 1)));
  }

  @Get('export.csv')
  @Header('Cache-Control', 'no-store')
  async csv(@Param('id', ParseUUIDPipe) id: string, @Query() q: RangeQuery, @CurrentUser() user: SessionUser, @Res() res: Response) {
    await this.attendance.assertSeriesOwner(id, user.id);
    send(res, await this.attendance.seriesCsv(id, q));
  }
}

function send(res: Response, file: { filename: string; csv: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(file.csv);
}
