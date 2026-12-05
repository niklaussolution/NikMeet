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
import { AddManyDto, CreateParticipantDto, ImportCommitDto, ListParticipantsQuery, UpdateParticipantDto } from './participants.dto';
import { ParticipantsService } from './participants.service';
import { parseParticipantSheet } from './sheet-parser';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Admins see the admin list; each trainer sees only their own list. */
@Controller('participants')
@UseGuards(AuthGuard)
@UserRoles('ADMIN', 'TRAINER')
export class ParticipantsController {
  constructor(private readonly participants: ParticipantsService) {}

  @Get()
  list(@Query() query: ListParticipantsQuery, @CurrentUser() user: SessionUser) {
    return this.participants.list(query, scopeOf(user));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.participants.get(id, scopeOf(user));
  }

  @Post()
  create(@Body() dto: CreateParticipantDto, @CurrentUser() user: SessionUser) {
    return this.participants.create(dto, user);
  }

  /** Creates the new people and returns everyone (new and existing) to put on a class list. */
  @Post('add-many')
  @HttpCode(200)
  addMany(@Body() dto: AddManyDto, @CurrentUser() user: SessionUser) {
    return this.participants.addMany(dto.rows, user);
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
