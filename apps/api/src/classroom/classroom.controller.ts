import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentMember, Member, MeetingAccessGuard, MeetingRoles } from '../join/meeting-access.guard';
import { AnswerQuestionDto, AskDto, BoardDto, BoardStateDto, PollAnswerDto, PollDto, PollResultsDto, VoteDto } from './classroom.dto';
import { ClassroomService } from './classroom.service';

/**
 * Polls & quizzes, Q&A and whiteboard of one meeting. The host (logged in) can
 * prepare polls before the meeting from its page; in the room the host,
 * co-hosts and participants use their join session (see MeetingAccessGuard).
 */
@Controller('meetings/:id')
@UseGuards(MeetingAccessGuard)
export class ClassroomController {
  constructor(private readonly classroom: ClassroomService) {}

  // Polls & quizzes ---------------------------------------------------------

  @Get('polls')
  polls(@CurrentMember() m: Member) {
    return this.classroom.listPolls(m);
  }

  @Post('polls')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  createPoll(@CurrentMember() m: Member, @Body() dto: PollDto) {
    return this.classroom.createPoll(m, dto);
  }

  @Get('polls/export')
  @MeetingRoles('HOST', 'COHOST')
  exportPolls(@CurrentMember() m: Member) {
    return this.classroom.pollsCsv(m);
  }

  @Patch('polls/:pollId')
  @MeetingRoles('HOST', 'COHOST')
  updatePoll(@CurrentMember() m: Member, @Param('pollId', ParseUUIDPipe) pollId: string, @Body() dto: PollDto) {
    return this.classroom.updatePoll(m, pollId, dto);
  }

  @Delete('polls/:pollId')
  @MeetingRoles('HOST', 'COHOST')
  deletePoll(@CurrentMember() m: Member, @Param('pollId', ParseUUIDPipe) pollId: string) {
    return this.classroom.deletePoll(m, pollId);
  }

  @Post('polls/:pollId/open')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  openPoll(@CurrentMember() m: Member, @Param('pollId', ParseUUIDPipe) pollId: string) {
    return this.classroom.openPoll(m, pollId);
  }

  @Post('polls/:pollId/close')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  closePoll(@CurrentMember() m: Member, @Param('pollId', ParseUUIDPipe) pollId: string) {
    return this.classroom.closePoll(m, pollId);
  }

  @Post('polls/:pollId/results')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  showResults(@CurrentMember() m: Member, @Param('pollId', ParseUUIDPipe) pollId: string, @Body() dto: PollResultsDto) {
    return this.classroom.showResults(m, pollId, dto.show);
  }

  @Post('polls/:pollId/answer')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  answer(@CurrentMember() m: Member, @Param('pollId', ParseUUIDPipe) pollId: string, @Body() dto: PollAnswerDto) {
    return this.classroom.answerPoll(m, pollId, dto.choices);
  }

  // Q&A -----------------------------------------------------------------------

  @Get('qa')
  questions(@CurrentMember() m: Member) {
    return this.classroom.listQuestions(m);
  }

  @Post('qa')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  ask(@CurrentMember() m: Member, @Body() dto: AskDto) {
    return this.classroom.ask(m, dto.body);
  }

  @Post('qa/:qid/vote')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  vote(@CurrentMember() m: Member, @Param('qid', ParseUUIDPipe) qid: string, @Body() dto: VoteDto) {
    return this.classroom.vote(m, qid, dto.up);
  }

  @Post('qa/:qid/answer')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  answerQuestion(@CurrentMember() m: Member, @Param('qid', ParseUUIDPipe) qid: string, @Body() dto: AnswerQuestionDto) {
    return this.classroom.answerQuestion(m, qid, dto);
  }

  @Delete('qa/:qid')
  deleteQuestion(@CurrentMember() m: Member, @Param('qid', ParseUUIDPipe) qid: string) {
    return this.classroom.deleteQuestion(m, qid);
  }

  // Whiteboard ----------------------------------------------------------------

  @Get('board')
  board(@Param('id') id: string) {
    return this.classroom.getBoard(id);
  }

  @Put('board')
  @MeetingRoles('HOST', 'COHOST')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  saveBoard(@CurrentMember() m: Member, @Body() dto: BoardDto) {
    return this.classroom.saveBoard(m, dto.data);
  }

  @Post('live/board')
  @HttpCode(200)
  @MeetingRoles('HOST', 'COHOST')
  boardState(@CurrentMember() m: Member, @Body() dto: BoardStateDto) {
    return this.classroom.setBoardState(m, dto);
  }
}
