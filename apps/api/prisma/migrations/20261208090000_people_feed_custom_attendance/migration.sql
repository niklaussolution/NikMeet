-- Admin can make a listed person a co-host before the meeting.
ALTER TABLE "MeetingInvitee" ADD COLUMN "isCohost" BOOLEAN NOT NULL DEFAULT false;

-- Attendance: a custom status (its text is in "remarks").
ALTER TYPE "AttendanceStatus" ADD VALUE 'CUSTOM';
