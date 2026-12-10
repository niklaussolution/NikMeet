import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard, CurrentUser, UserRoles } from '../auth/auth.guard';
import { scopeOf, type SessionUser } from '../auth/auth.service';
import { AddManyDto, CreateParticipantDto, DeleteParticipantsDto, ImportCommitDto, ListParticipantsQuery, UpdateParticipantDto } from './participants.dto';
import { ParticipantsService } from './participants.service';
import { parseParticipantSheet } from './sheet-parser';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Trainers' own student lists (admins add people to a meeting from the meeting itself). */
@Controller('participants')
@UseGuards(AuthGuard)
@UserRoles('TRAINER')
export class ParticipantsController {
  constructor(private readonly participants: ParticipantsService) {}

  @Get()
  list(@Query() query: ListParticipantsQuery, @CurrentUser() user: SessionUser) {
    return this.participants.list(query, scopeOf(user));
  }

  /** Classes to put people in (and to filter by). Declared before ':id'. */
  @Get('classes')
  classes(@CurrentUser() user: SessionUser) {
    return this.participants.classes(user);
  }

  /** What deleting these people would remove (attendance, class places); changes nothing. */
  @Post('delete/preview')
  @HttpCode(200)
  deletePreview(@Body() dto: DeleteParticipantsDto, @CurrentUser() user: SessionUser) {
    return this.participants.deleteImpact(dto.participantIds, user);
  }

  /** Deletes people from the actor's own list, with their attendance history. */
  @Post('delete')
  @HttpCode(200)
  remove(@Body() dto: DeleteParticipantsDto, @CurrentUser() user: SessionUser) {
    return this.participants.remove(dto.participantIds, user);
  }

  /** Several new people at once. Nothing is saved if any row has a problem; rowErrors says which. */
  @Post('many')
  @HttpCode(200)
  addMany(@Body() dto: AddManyDto, @CurrentUser() user: SessionUser) {
    return this.participants.addMany(dto.rows, user);
  }

  /** Adds students straight into one of the trainer's classes (a student already on the list is moved into it). */
  @Post('class/:seriesId')
  @HttpCode(200)
  addToClass(@Param('seriesId', ParseUUIDPipe) seriesId: string, @Body() dto: AddManyDto, @CurrentUser() user: SessionUser) {
    return this.participants.addMany(
      dto.rows.map((r) => ({ ...r, seriesId })),
      user,
      { moveExisting: true },
    );
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.participants.get(id, scopeOf(user));
  }

  @Post()
  create(@Body() dto: CreateParticipantDto, @CurrentUser() user: SessionUser) {
    return this.participants.create(dto, user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateParticipantDto, @CurrentUser() user: SessionUser) {
    return this.participants.update(id, dto, user);
  }

  /** Step 1 of import: parse + validate, nothing is saved. */
  @Post('import/preview')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    }),
  )
  async previewImport(@CurrentUser() user: SessionUser, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Choose a .xlsx or .csv file to upload.');
    const rows = await parseParticipantSheet(file);
    return this.participants.previewImport(rows, scopeOf(user));
  }

  /** Step 2 of import: save the reviewed rows. */
  @Post('import/commit')
  @HttpCode(200)
  commitImport(@Body() dto: ImportCommitDto, @CurrentUser() user: SessionUser) {
    return this.participants.commitImport(dto, user);
  }
}
