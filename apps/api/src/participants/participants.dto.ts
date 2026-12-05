import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

// Field-level format checks (email/mobile) are done by normalize.ts so the
// form and the importer share one rule set; DTOs only guard shape and size.

export class CreateParticipantDto {
  @IsString()
  @MaxLength(200)
  name: string;

  @IsString()
  @MaxLength(254)
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  mobile?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  /** Trainers: the class (batch) to put this person in; null takes them out of every class. */
  @IsOptional()
  @IsUUID()
  seriesId?: string | null;
}

export class UpdateParticipantDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  mobile?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Trainers: the class (batch) to put this person in; null takes them out of every class. */
  @IsOptional()
  @IsUUID()
  seriesId?: string | null;
}

export class ListParticipantsQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'all'])
  status?: 'active' | 'inactive' | 'all' = 'active';

  /** Only people in this class, or 'none' for people in no class. */
  @IsOptional()
  @Matches(/^(none|[0-9a-fA-F-]{36})$/, { message: 'classId must be a class id or "none"' })
  classId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 25;
}

export const MAX_IMPORT_ROWS = 5000;

export class ImportRowDto {
  @IsString()
  @MaxLength(200)
  name: string;

  @IsString()
  @MaxLength(254)
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  mobile?: string;
}

export class ImportCommitDto {
  @IsArray()
  @ArrayMaxSize(MAX_IMPORT_ROWS)
  @ValidateNested({ each: true })
  @Type(() => ImportRowDto)
  rows: ImportRowDto[];

  /** When true, existing participants (matched by email) get name/mobile updated. */
  @IsBoolean()
  updateExisting: boolean;

  /** Trainers: put everyone in the file into this class (batch). */
  @IsOptional()
  @IsUUID()
  seriesId?: string;
}

/** Put many participants in a class at once; seriesId null (or left out) takes them out of every class. */
export class AssignClassDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  participantIds: string[];

  @IsOptional()
  @IsUUID()
  seriesId?: string | null;
}

export class DeleteParticipantsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  participantIds: string[];
}

/** The Add participant form with several rows, each with its own class. */
export class AddManyDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateParticipantDto)
  rows: CreateParticipantDto[];
}
