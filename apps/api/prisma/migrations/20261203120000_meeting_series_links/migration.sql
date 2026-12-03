-- DropIndex
DROP INDEX "Meeting_status_idx";

-- AlterTable
ALTER TABLE "MeetingSeries" ADD COLUMN     "chatEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "joinCode" TEXT NOT NULL,
ADD COLUMN     "screenShareEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "waitingRoomEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "Meeting_status_scheduledStart_idx" ON "Meeting"("status", "scheduledStart");

-- CreateIndex
CREATE UNIQUE INDEX "Meeting_seriesId_scheduledStart_key" ON "Meeting"("seriesId", "scheduledStart");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingSeries_joinCode_key" ON "MeetingSeries"("joinCode");

