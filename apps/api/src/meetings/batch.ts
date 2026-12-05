import { BadRequestException } from '@nestjs/common';
import { MeetingStatus, Prisma } from '@prisma/client';

/**
 * A trainer's student belongs to one class (their "batch"). Placing students
 * in a class takes them off the trainer's other classes and those classes'
 * upcoming sessions, and puts them on the chosen class and its upcoming
 * sessions. Past sessions keep their lists and attendance.
 * `toSeriesId` null takes them out of every class.
 */
export async function placeInClass(tx: Prisma.TransactionClient, trainerId: string, participantIds: string[], toSeriesId: string | null) {
  if (!participantIds.length) return;
  const now = new Date();
  const others: Prisma.MeetingSeriesWhereInput = { hostId: trainerId, ...(toSeriesId ? { id: { not: toSeriesId } } : {}) };

  await tx.seriesInvitee.deleteMany({ where: { participantId: { in: participantIds }, series: others } });
  await tx.meetingInvitee.deleteMany({
    where: { participantId: { in: participantIds }, meeting: { series: others, status: MeetingStatus.SCHEDULED, scheduledStart: { gt: now } } },
  });
  if (!toSeriesId) return;

  await tx.seriesInvitee.createMany({ data: participantIds.map((participantId) => ({ seriesId: toSeriesId, participantId })), skipDuplicates: true });
  const upcoming = await tx.meeting.findMany({
    where: { seriesId: toSeriesId, status: { in: [MeetingStatus.SCHEDULED, MeetingStatus.LIVE] }, scheduledEnd: { gt: now } },
    select: { id: true },
  });
  if (upcoming.length) {
    await tx.meetingInvitee.createMany({
      data: upcoming.flatMap((m) => participantIds.map((participantId) => ({ meetingId: m.id, participantId }))),
      skipDuplicates: true,
    });
  }
}

/** The class must be the trainer's own and still running. */
export async function assertOpenClass(db: Prisma.TransactionClient, trainerId: string, seriesId: string) {
  const s = await db.meetingSeries.findFirst({ where: { id: seriesId, hostId: trainerId }, select: { isActive: true, title: true } });
  if (!s) throw new BadRequestException('Class not found. Refresh and try again.');
  if (!s.isActive) throw new BadRequestException(`"${s.title}" has been stopped. Choose an active class.`);
  return s;
}
