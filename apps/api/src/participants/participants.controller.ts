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
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { CreateParticipantDto, ImportCommitDto, ListParticipantsQuery, UpdateParticipantDto } from './participants.dto';
import { ParticipantsService } from './participants.service';
import { parseParticipantSheet } from './sheet-parser';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

@Controller('participants')
@UseGuards(AuthGuard)
export class ParticipantsController {
  constructor(private readonly participants: ParticipantsService) {}

  @Get()
  list(@Query() query: ListParticipantsQuery) {
    return this.participants.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.participants.get(id);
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
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async previewImport(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Choose a .xlsx or .csv file to upload.');
    const rows = await parseParticipantSheet(file);
    return this.participants.previewImport(rows);
  }

  /** Step 2 of import: save the reviewed rows. */
  @Post('import/commit')
  @HttpCode(200)
  commitImport(@Body() dto: ImportCommitDto, @CurrentUser() user: SessionUser) {
    return this.participants.commitImport(dto, user);
  }
}
