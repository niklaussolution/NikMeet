import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ParticipantsModule } from '../participants/participants.module';
import { TrainersController } from './trainers.controller';
import { TrainersService } from './trainers.service';

@Module({
  imports: [AuthModule, ParticipantsModule],
  controllers: [TrainersController],
  providers: [TrainersService],
})
export class TrainersModule {}
