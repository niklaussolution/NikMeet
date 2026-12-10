import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { CapacityService } from '../capacity/capacity.service';
import { LivekitService } from '../livekit/livekit.service';
import { AttendeeGuard } from './attendee.guard';
import { LivekitWebhookController, MeetingControlController, PublicJoinFlowController } from './join.controller';
import { LiveService } from './live.service';
import { MeetingAccessGuard } from './meeting-access.guard';
import { GoogleSignin } from './google-signin';
import { JoinService } from './join.service';
import { ClassroomController } from '../classroom/classroom.controller';
import { ClassroomService } from '../classroom/classroom.service';

@Module({
  imports: [AuthModule, MeetingsModule],
  // Classroom tools (polls, Q&A, whiteboard) use the same meeting access rules.
  controllers: [PublicJoinFlowController, MeetingControlController, LivekitWebhookController, ClassroomController],
  providers: [GoogleSignin, JoinService, LiveService, CapacityService, LivekitService, AttendeeGuard, MeetingAccessGuard, ClassroomService],
  exports: [JoinService, CapacityService, LivekitService],
})
export class JoinModule {}
