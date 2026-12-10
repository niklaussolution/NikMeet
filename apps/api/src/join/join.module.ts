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

@Module({
  imports: [AuthModule, MeetingsModule],
  controllers: [PublicJoinFlowController, MeetingControlController, LivekitWebhookController],
  providers: [GoogleSignin, JoinService, LiveService, CapacityService, LivekitService, AttendeeGuard, MeetingAccessGuard],
  exports: [JoinService, CapacityService, LivekitService],
})
export class JoinModule {}
