-- AlterTable
ALTER TABLE "MeetingAttendee" ADD COLUMN     "avatarUrl" TEXT;

-- AlterTable
ALTER TABLE "Attendance" ADD COLUMN     "attendeeId" UUID,
ALTER COLUMN "participantId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_attendeeId_key" ON "Attendance"("attendeeId");

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_attendeeId_fkey" FOREIGN KEY ("attendeeId") REFERENCES "MeetingAttendee"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Each attendance row belongs to a listed person or to a guest, never both or neither.
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_person_check" CHECK (("participantId" IS NULL) <> ("attendeeId" IS NULL));
