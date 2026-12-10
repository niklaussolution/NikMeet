-- Why a session was cancelled or moved to another day.
ALTER TABLE "Meeting" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Meeting" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "Meeting" ADD COLUMN "rescheduledAt" TIMESTAMP(3);
ALTER TABLE "Meeting" ADD COLUMN "rescheduledFrom" TIMESTAMP(3);
ALTER TABLE "Meeting" ADD COLUMN "rescheduleReason" TEXT;
