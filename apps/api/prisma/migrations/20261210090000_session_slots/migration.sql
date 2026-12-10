-- The class slot a session was generated for. It stays the same when the
-- session is rescheduled, so the generator does not recreate the old date.
ALTER TABLE "Meeting" ADD COLUMN "slotStart" TIMESTAMP(3);
UPDATE "Meeting" SET "slotStart" = "scheduledStart" WHERE "seriesId" IS NOT NULL;
CREATE INDEX "Meeting_seriesId_slotStart_idx" ON "Meeting"("seriesId", "slotStart");
