import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { AddClassesDto, AssignClassDto, CreateTrainerDto, UpdateTrainerDto } from './trainers.dto';
import { TrainersService } from './trainers.service';
import { ParticipantsService } from '../participants/participants.service';
import { AddManyDto, UpdateParticipantDto } from '../participants/participants.dto';

/** Admin only (AuthGuard's default). */
@Controller('trainers')
@UseGuards(AuthGuard)
export class TrainersController {
  constructor(
    private readonly trainers: TrainersService,
    private readonly participants: ParticipantsService,
  ) {}

  /** The trainer's classes (batches), with student counts. */
  @Get(':id/classes')
  classes(@Param('id', ParseUUIDPipe) id: string) {
    return this.trainers.classesOf(id);
  }

  /** The trainer's students grouped by class (batch), with email and mobile. */
  @Get(':id/students')
  students(@Param('id', ParseUUIDPipe) id: string) {
    return this.trainers.studentsOf(id);
  }

  /** One of the trainer's students, with the class they are in. */
  @Get(':id/students/:studentId')
  student(@Param('id', ParseUUIDPipe) id: string, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.participants.get(studentId, id);
  }

  /** Admin edits a trainer's student: name, email, mobile, notes, class (batch). */
  @Patch(':id/students/:studentId')
  async updateStudent(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body() dto: UpdateParticipantDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.participants.update(studentId, dto, await this.trainers.asActor(id), user);
  }

  @Get(':id/classes/:seriesId/delete-preview')
  classDeletePreview(@Param('id', ParseUUIDPipe) id: string, @Param('seriesId', ParseUUIDPipe) seriesId: string) {
    return this.trainers.classDeleteImpact(id, seriesId);
  }

  /** Deletes one of the trainer's classes with its sessions and attendance; its students stay on the trainer's list. */
  @Delete(':id/classes/:seriesId')
  removeClass(@Param('id', ParseUUIDPipe) id: string, @Param('seriesId', ParseUUIDPipe) seriesId: string, @CurrentUser() user: SessionUser) {
    return this.trainers.removeClass(id, seriesId, user);
  }

  /** Adds more classes (batches) for the trainer by name. */
  @Post(':id/classes')
  @HttpCode(200)
  addClasses(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddClassesDto, @CurrentUser() user: SessionUser) {
    return this.trainers.addClassNames(id, dto.names, user);
  }

  /**
   * Admin assigns students to a trainer: they go on the trainer's own list and
   * into the chosen class (batch), so they are on every session of that class.
   * A student the trainer already has is moved to the chosen class.
   */
  @Post(':id/students')
  @HttpCode(200)
  async assignStudents(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddManyDto, @CurrentUser() user: SessionUser) {
    return this.participants.addMany(dto.rows, await this.trainers.asActor(id), { by: user, moveExisting: true });
  }

  @Get()
  list() {
    return this.trainers.list();
  }

  @Post()
  create(@Body() dto: CreateTrainerDto, @CurrentUser() user: SessionUser) {
    return this.trainers.create(dto, user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTrainerDto, @CurrentUser() user: SessionUser) {
    return this.trainers.update(id, dto, user);
  }

  @Get(':id/delete-preview')
  deletePreview(@Param('id', ParseUUIDPipe) id: string) {
    return this.trainers.deleteImpact(id);
  }

  /** Deletes the trainer with all their classes, meetings, attendance and participant list. */
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.trainers.remove(id, user);
  }

  /** Classes made from an admin login that still need a trainer. */
  @Get('unassigned-classes')
  unassigned() {
    return this.trainers.unassignedClasses();
  }

  @Post(':id/assign-class')
  @HttpCode(200)
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignClassDto, @CurrentUser() user: SessionUser) {
    return this.trainers.assignClass(id, dto.seriesId, user);
  }
}
