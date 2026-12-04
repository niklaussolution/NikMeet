import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MeetingAccessGuard } from '../join/meeting-access.guard';
import { MeetingAttendanceController, SeriesAttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

@Module({
  imports: [AuthModule],
  controllers: [MeetingAttendanceController, SeriesAttendanceController],
  providers: [AttendanceService, MeetingAccessGuard],
})
export class AttendanceModule {}
