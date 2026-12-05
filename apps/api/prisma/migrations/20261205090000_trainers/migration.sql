-- Trainers: a role on User, and one participant list per trainer.
-- Existing users stay admins and existing participants stay in the admin list.

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'TRAINER');

-- DropIndex
DROP INDEX "Participant_email_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'ADMIN';

-- AlterTable
ALTER TABLE "Participant" ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'admin',
ADD COLUMN     "trainerId" UUID;

-- CreateIndex
CREATE INDEX "Participant_trainerId_idx" ON "Participant"("trainerId");

-- CreateIndex
CREATE UNIQUE INDEX "Participant_scope_email_key" ON "Participant"("scope", "email");

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_trainerId_fkey" FOREIGN KEY ("trainerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

