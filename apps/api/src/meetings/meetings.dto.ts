import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const MAX_INVITEES = 200;

class MeetingSettingsDto {
  @IsOptional()
  @IsBoolean()
  waitingRoomEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  chatEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  screenShareEnabled?: boolean;
}

/** One-time meeting: instant (starts now) or scheduled. */
export class CreateMeetingDto extends MeetingSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsIn(['CLASS', 'GENERAL'])
  kind: 'CLASS' | 'GENERAL';

  /** Omit for an instant meeting (starts now). */
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledStart?: string;

  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  durationMinutes: number;

  @IsArray()
  @ArrayMaxSize(MAX_INVITEES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  participantIds: string[];
}

export class UpdateMeetingDto extends MeetingSettingsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledStart?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  durationMinutes?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INVITEES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  participantIds?: string[];
}

/** Recurring class, e.g. Mon–Fri at 10:00 for 60 minutes. */
export class CreateSeriesDto extends MeetingSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsIn(['CLASS', 'GENERAL'])
  kind: 'CLASS' | 'GENERAL';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek: number[];

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'startTime must be HH:mm' })
  startTime: string;

  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  durationMinutes: number;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  startDate: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsArray()
  @ArrayMaxSize(MAX_INVITEES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  participantIds: string[];
}

export class UpdateSeriesDto extends MeetingSettingsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'startTime must be HH:mm' })
  startTime?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  durationMinutes?: number;

  /** First day of the class's month, when the month is changed. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  startDate?: string;

  /** Send null to remove the end date. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  endDate?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INVITEES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  participantIds?: string[];
}

export class ListMeetingsQuery {
  @IsOptional()
  @IsIn(['upcoming', 'past'])
  view?: 'upcoming' | 'past' = 'upcoming';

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
  pageSize?: number = 30;
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Why a session is cancelled. */
export class CancelDto {
  @Transform(trim)
  @IsString({ message: 'Give a reason.' })
  @MinLength(3, { message: 'Give a reason (at least 3 letters).' })
  @MaxLength(500)
  reason: string;
}

/** Moves an upcoming class session to another day (and time). */
export class RescheduleDto {
  @Transform(trim)
  @IsString({ message: 'Give a reason.' })
  @MinLength(3, { message: 'Give a reason (at least 3 letters).' })
  @MaxLength(500)
  reason: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date.' })
  date: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Choose a time.' })
  time?: string;
}

/** One person typed in by the admin for a meeting. */
export class FeedPersonDto {
  @IsString()
  @MaxLength(200)
  name: string;

  @IsString()
  @MaxLength(254)
  email: string;

  @IsString()
  @MaxLength(30)
  mobile: string;

  @IsOptional()
  @IsBoolean()
  cohost?: boolean;
}

/** Admin adds people straight to an upcoming or live meeting by name and email. */
export class AddPeopleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => FeedPersonDto)
  rows: FeedPersonDto[];
}

export class SetCohostDto {
  @IsBoolean()
  cohost: boolean;
}
