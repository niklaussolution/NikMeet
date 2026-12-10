import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendeeType, MeetingStatus, PollKind, PollStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LivekitService } from '../livekit/livekit.service';
import { auditMeeting } from '../join/join.service';
import type { Member } from '../join/meeting-access.guard';
import { AnswerQuestionDto, BoardStateDto, MAX_OPTIONS, PollDto } from './classroom.dto';

/** Whiteboard data saved at most this big (JSON text). */
const BOARD_MAX_CHARS = 1_800_000;
const MAX_POLLS = 100;
const MAX_QUESTIONS = 300;

const isStaff = (m: Member) => m.role === 'HOST' || m.role === 'COHOST';

export interface PollView {
  id: string;
  question: string;
  kind: PollKind;
  options: string[];
  status: PollStatus;
  showResults: boolean;
  isQuiz: boolean;
  openedAt: string | null;
  closedAt: string | null;
  /** Host/co-hosts always; participants once the poll is closed. */
  correct: number[] | null;
  /** Host/co-hosts always; participants when shown or closed. */
  results: { counts: number[]; total: number } | null;
  myChoices: number[] | null;
  /** Host/co-hosts only: each person's answer, with their name and email. */
  responses: { name: string; email: string; choices: number[]; right: boolean | null; answeredAt: string }[] | null;
}

export interface QuestionView {
  id: string;
  body: string;
  askedBy: string;
  mine: boolean;
  votes: number;
  votedByMe: boolean;
  answered: boolean;
  answer: string | null;
  answeredByName: string | null;
  answeredAt: string | null;
  createdAt: string;
}

/**
 * Classroom tools inside a meeting: polls and quizzes, the Q&A panel and the
 * whiteboard. The database holds the state; a LiveKit data message tells
 * everyone in the room to fetch it again ("polls", "qa" topics).
 */
@Injectable()
export class ClassroomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekit: LivekitService,
  ) {}

  private async meeting(meetingId: string) {
    const m = await this.prisma.meeting.findUnique({ where: { id: meetingId }, select: { id: true, title: true, status: true, roomName: true } });
    if (!m) throw new NotFoundException('Meeting not found');
    return m;
  }

  private async live(meetingId: string) {
    const m = await this.meeting(meetingId);
    if (m.status !== MeetingStatus.LIVE) throw new ConflictException('The meeting is not live.');
    return m;
  }

  /** Tells everyone in the room to refresh one kind of thing (if the meeting is live). */
  private async ping(meeting: { status: MeetingStatus; roomName: string }, topic: 'polls' | 'qa', extra: object = {}) {
    if (meeting.status === MeetingStatus.LIVE) await this.livekit.broadcast(meeting.roomName, topic, { changed: true, ...extra });
  }

  // ------------------------------------------------------------- polls

  private cleanPoll(dto: PollDto) {
    const options =
      dto.kind === 'TRUE_FALSE' ? ['True', 'False'] : (dto.options ?? []).map((o) => o.trim()).filter((o) => o.length > 0);
    if (options.length < 2) throw new BadRequestException('Give at least two answers to choose from.');
    if (options.length > MAX_OPTIONS) throw new BadRequestException(`At most ${MAX_OPTIONS} answers.`);
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new BadRequestException('Two answers are the same.');
    const correct = [...new Set(dto.correct ?? [])].sort((a, b) => a - b);
    if (correct.some((i) => i >= options.length)) throw new BadRequestException('A right answer is not one of the answers.');
    if (dto.kind !== 'MULTIPLE' && correct.length > 1) throw new BadRequestException('This kind of question has only one right answer.');
    return { question: dto.question, kind: dto.kind as PollKind, options, correct };
  }

  async listPolls(member: Member): Promise<PollView[]> {
    const staff = isStaff(member);
    const polls = await this.prisma.poll.findMany({
      where: { meetingId: member.meetingId, ...(staff ? {} : { status: { not: PollStatus.DRAFT } }) },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: {
        answers: {
          select: { attendeeId: true, choices: true, answeredAt: true, attendee: { select: { displayName: true, email: true } } },
          orderBy: { answeredAt: 'asc' },
        },
      },
    });
    return polls.map((p) => {
      const closed = p.status === PollStatus.CLOSED;
      const counts = p.options.map(() => 0);
      for (const a of p.answers) for (const c of a.choices) if (c < counts.length) counts[c]++;
      const mine = member.attendeeId ? p.answers.find((a) => a.attendeeId === member.attendeeId) : undefined;
      return {
        id: p.id,
        question: p.question,
        kind: p.kind,
        options: p.options,
        status: p.status,
        showResults: p.showResults,
        isQuiz: p.correct.length > 0,
        openedAt: p.openedAt?.toISOString() ?? null,
        closedAt: p.closedAt?.toISOString() ?? null,
        correct: staff || closed ? p.correct : null,
        results: staff || closed || p.showResults ? { counts, total: p.answers.length } : null,
        myChoices: mine?.choices ?? null,
        // Who answered what: only for the host and co-hosts.
        responses: staff
          ? p.answers.map((a) => ({
              name: a.attendee.displayName,
              email: a.attendee.email,
              choices: a.choices,
              right: p.correct.length ? same([...a.choices].sort((x, y) => x - y), p.correct) : null,
              answeredAt: a.answeredAt.toISOString(),
            }))
          : null,
      };
    });
  }

  async createPoll(member: Member, dto: PollDto) {
    const m = await this.meeting(member.meetingId);
    if (m.status === MeetingStatus.ENDED || m.status === MeetingStatus.CANCELLED) throw new BadRequestException('This meeting is over.');
    const count = await this.prisma.poll.count({ where: { meetingId: m.id } });
    if (count >= MAX_POLLS) throw new BadRequestException(`A meeting can have at most ${MAX_POLLS} questions.`);
    const p = await this.prisma.poll.create({ data: { meetingId: m.id, position: count, ...this.cleanPoll(dto) } });
    await this.ping(m, 'polls');
    return { id: p.id };
  }

  private async poll(member: Member, pollId: string) {
    const p = await this.prisma.poll.findUnique({ where: { id: pollId }, include: { _count: { select: { answers: true } } } });
    if (!p || p.meetingId !== member.meetingId) throw new NotFoundException('Question not found.');
    return p;
  }

  async updatePoll(member: Member, pollId: string, dto: PollDto) {
    const p = await this.poll(member, pollId);
    if (p._count.answers > 0) throw new BadRequestException('People have already answered this question, so it cannot be changed.');
    await this.prisma.poll.update({ where: { id: p.id }, data: this.cleanPoll(dto) });
    await this.ping(await this.meeting(member.meetingId), 'polls');
    return { ok: true };
  }

  async deletePoll(member: Member, pollId: string) {
    const p = await this.poll(member, pollId);
    await this.prisma.poll.delete({ where: { id: p.id } });
    await this.ping(await this.meeting(member.meetingId), 'polls');
    return { ok: true };
  }

  async openPoll(member: Member, pollId: string) {
    const m = await this.live(member.meetingId);
    const p = await this.poll(member, pollId);
    await this.prisma.poll.update({ where: { id: p.id }, data: { status: PollStatus.OPEN, openedAt: p.openedAt ?? new Date(), closedAt: null } });
    await auditMeeting(this.prisma, member, 'poll.open', m.id, { pollId: p.id });
    await this.ping(m, 'polls', { opened: p.id, question: p.question });
    return { ok: true };
  }

  async closePoll(member: Member, pollId: string) {
    const p = await this.poll(member, pollId);
    if (p.status !== PollStatus.OPEN) return { ok: true };
    await this.prisma.poll.update({ where: { id: p.id }, data: { status: PollStatus.CLOSED, closedAt: new Date() } });
    await this.ping(await this.meeting(member.meetingId), 'polls');
    return { ok: true };
  }

  async showResults(member: Member, pollId: string, show: boolean) {
    const p = await this.poll(member, pollId);
    await this.prisma.poll.update({ where: { id: p.id }, data: { showResults: show } });
    await this.ping(await this.meeting(member.meetingId), 'polls');
    return { ok: true };
  }

  async answerPoll(member: Member, pollId: string, choices: number[]) {
    const m = await this.live(member.meetingId);
    if (!member.attendeeId) throw new ConflictException('Join the meeting first.');
    const p = await this.poll(member, pollId);
    if (p.status !== PollStatus.OPEN) throw new BadRequestException('This question is closed.');
    const picked = [...new Set(choices)].sort((a, b) => a - b);
    if (picked.some((c) => c >= p.options.length)) throw new BadRequestException('Choose one of the answers.');
    if (p.kind !== PollKind.MULTIPLE && picked.length !== 1) throw new BadRequestException('Choose one answer.');
    await this.prisma.pollAnswer.upsert({
      where: { pollId_attendeeId: { pollId: p.id, attendeeId: member.attendeeId } },
      create: { pollId: p.id, attendeeId: member.attendeeId, choices: picked },
      update: { choices: picked, answeredAt: new Date() },
    });
    await this.ping(m, 'polls');
    return { ok: true };
  }

  /** Everyone's answers and quiz scores, as CSV text. */
  async pollsCsv(member: Member) {
    const m = await this.meeting(member.meetingId);
    const polls = await this.prisma.poll.findMany({
      where: { meetingId: m.id, status: { not: PollStatus.DRAFT } },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: { answers: true },
    });
    const people = await this.prisma.meetingAttendee.findMany({
      where: { meetingId: m.id, type: { not: AttendeeType.HOST }, OR: [{ firstJoinedAt: { not: null } }, { pollAnswers: { some: {} } }] },
      orderBy: { displayName: 'asc' },
      select: { id: true, displayName: true, email: true },
    });
    const quiz = polls.filter((p) => p.correct.length > 0);
    const header = ['Name', 'Email', ...polls.map((p, i) => `Q${i + 1}: ${p.question}`), 'Score', 'Out of', 'Percent'];
    const rows = people.map((a) => {
      let score = 0;
      const cells = polls.map((p) => {
        const ans = p.answers.find((x) => x.attendeeId === a.id);
        if (!ans) return '';
        const text = ans.choices.map((c) => p.options[c] ?? '?').join(' | ');
        if (!p.correct.length) return text;
        const right = same([...ans.choices].sort((x, y) => x - y), p.correct);
        if (right) score++;
        return `${text} (${right ? 'right' : 'wrong'})`;
      });
      const pct = quiz.length ? `${Math.round((score / quiz.length) * 100)}%` : '';
      return [a.displayName, a.email, ...cells, quiz.length ? String(score) : '', quiz.length ? String(quiz.length) : '', pct];
    });
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const safe = m.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'meeting';
    return { filename: `${safe}-quiz-scores.csv`, csv: '﻿' + csv };
  }

  // ---------------------------------------------------------------- Q&A

  async listQuestions(member: Member): Promise<QuestionView[]> {
    const rows = await this.prisma.question.findMany({
      where: { meetingId: member.meetingId },
      orderBy: { createdAt: 'asc' },
      include: { attendee: { select: { displayName: true } }, votes: { select: { attendeeId: true } } },
    });
    return rows.map((q) => ({
      id: q.id,
      body: q.body,
      askedBy: q.attendee.displayName,
      mine: !!member.attendeeId && q.attendeeId === member.attendeeId,
      votes: q.votes.length,
      votedByMe: !!member.attendeeId && q.votes.some((v) => v.attendeeId === member.attendeeId),
      answered: q.answered,
      answer: q.answer,
      answeredByName: q.answeredByName,
      answeredAt: q.answeredAt?.toISOString() ?? null,
      createdAt: q.createdAt.toISOString(),
    }));
  }

  async ask(member: Member, body: string) {
    const m = await this.live(member.meetingId);
    if (!member.attendeeId) throw new ConflictException('Join the meeting first.');
    const count = await this.prisma.question.count({ where: { meetingId: m.id } });
    if (count >= MAX_QUESTIONS) throw new BadRequestException('This meeting has too many questions already.');
    const q = await this.prisma.question.create({ data: { meetingId: m.id, attendeeId: member.attendeeId, body } });
    // Sent to everyone in the room; the host's and co-hosts' screens pop it up.
    await this.ping(m, 'qa', { asked: q.id, name: member.name, body: q.body.slice(0, 300) });
    return { id: q.id };
  }

  private async question(member: Member, id: string) {
    const q = await this.prisma.question.findUnique({ where: { id } });
    if (!q || q.meetingId !== member.meetingId) throw new NotFoundException('Question not found.');
    return q;
  }

  async vote(member: Member, id: string, up: boolean) {
    const m = await this.live(member.meetingId);
    if (!member.attendeeId) throw new ConflictException('Join the meeting first.');
    const q = await this.question(member, id);
    if (q.attendeeId === member.attendeeId) throw new BadRequestException('You cannot vote for your own question.');
    const key = { questionId_attendeeId: { questionId: q.id, attendeeId: member.attendeeId } };
    if (up) await this.prisma.questionVote.upsert({ where: key, create: { questionId: q.id, attendeeId: member.attendeeId }, update: {} });
    else await this.prisma.questionVote.deleteMany({ where: { questionId: q.id, attendeeId: member.attendeeId } });
    await this.ping(m, 'qa');
    return { ok: true };
  }

  async answerQuestion(member: Member, id: string, dto: AnswerQuestionDto) {
    const q = await this.question(member, id);
    const text = dto.answer?.trim();
    await this.prisma.question.update({
      where: { id: q.id },
      data: dto.answered
        ? { answered: true, answer: text || q.answer, answeredByName: member.name, answeredAt: new Date() }
        : { answered: false, answeredAt: null },
    });
    // Participants see the reply pop up (the question with its answer).
    const reply = dto.answered && !q.answered ? { answered: q.id, question: q.body.slice(0, 300), answer: (text || q.answer || '').slice(0, 500), by: member.name, askerId: q.attendeeId } : {};
    await this.ping(await this.meeting(member.meetingId), 'qa', reply);
    return { ok: true };
  }

  async deleteQuestion(member: Member, id: string) {
    const q = await this.question(member, id);
    if (!isStaff(member) && q.attendeeId !== member.attendeeId) throw new ForbiddenException('You can only remove your own question.');
    if (!isStaff(member) && q.answered) throw new BadRequestException('This question has been answered, so it stays.');
    await this.prisma.question.delete({ where: { id: q.id } });
    await this.ping(await this.meeting(member.meetingId), 'qa');
    return { ok: true };
  }

  // --------------------------------------------------------- whiteboard

  async getBoard(meetingId: string) {
    const b = await this.prisma.whiteboard.findUnique({ where: { meetingId } });
    return { data: b?.data ?? null, updatedAt: b?.updatedAt.toISOString() ?? null };
  }

  async saveBoard(member: Member, data: Record<string, unknown>) {
    const size = JSON.stringify(data).length;
    if (size > BOARD_MAX_CHARS) throw new BadRequestException('The whiteboard is full. Clear a page or start a new meeting board.');
    const json = data as Prisma.InputJsonValue;
    await this.prisma.whiteboard.upsert({ where: { meetingId: member.meetingId }, create: { meetingId: member.meetingId, data: json }, update: { data: json } });
    return { ok: true };
  }

  /** Opens/closes the whiteboard for everyone and sets who may draw (board and shared screen). */
  async setBoardState(member: Member, dto: BoardStateDto) {
    const m = await this.live(member.meetingId);
    const state: { board?: boolean; boardDraw?: boolean; annotateAll?: boolean } = {};
    if (dto.open !== undefined) state.board = dto.open;
    if (dto.draw !== undefined) state.boardDraw = dto.draw;
    if (dto.annotateAll !== undefined) state.annotateAll = dto.annotateAll;
    await this.livekit.setRoomState(m.roomName, state);
    await auditMeeting(this.prisma, member, 'meeting.board', m.id, state);
    return state;
  }
}

/** Same answers (both lists sorted ascending). */
function same(a: number[], b: number[]) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function csvCell(v: string) {
  // Keep spreadsheet apps from running a cell as a formula.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
