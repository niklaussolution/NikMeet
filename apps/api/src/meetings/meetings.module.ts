import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MeetingsController, PublicJoinController, SeriesController } from './meetings.controller';
import { MeetingsService } from './meetings.service';

@Module({
  imports: [AuthModule],
  controllers: [MeetingsController, SeriesController, PublicJoinController],
  providers: [MeetingsService],
  exports: [MeetingsService],
})
export class MeetingsModule {}
