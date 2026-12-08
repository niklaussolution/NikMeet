import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

export class MarkChangeDto {
  @IsUUID()
  participantId: string;

  @IsIn(['PRESENT', 'ABSENT', 'CUSTOM', 'UNMARKED'])
  status: 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED';

  /** For CUSTOM: the status text (e.g. "Late", "Medical leave"). */

  @IsOptional()
  @IsString()
  @MaxLength(300)
  remarks?: string;
}

export class MarkAttendanceDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MarkChangeDto)
  changes: MarkChangeDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;

  /** Client-generated id so a retried request is applied only once. */
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class RangeQuery {
  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;
}
