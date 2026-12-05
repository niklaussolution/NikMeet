import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { AppThrottlerGuard } from "./common/throttler.guard";
import { PrismaModule } from "./prisma/prisma.module";
import { AuthModule } from "./auth/auth.module";
import { ParticipantsModule } from "./participants/participants.module";
import { MeetingsModule } from "./meetings/meetings.module";
import { JoinModule } from "./join/join.module";
import { AttendanceModule } from "./attendance/attendance.module";
import { TrainersModule } from "./trainers/trainers.module";
import { HealthController } from "./health.controller";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Generous default; public join endpoints set stricter limits.
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 300 }]),
    PrismaModule,
    AuthModule,
    ParticipantsModule,
    MeetingsModule,
    JoinModule,
    AttendanceModule,
    TrainersModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
