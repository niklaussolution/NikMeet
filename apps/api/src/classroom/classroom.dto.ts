import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const POLL_KINDS = ['SINGLE', 'MULTIPLE', 'TRUE_FALSE'] as const;
export type PollKindValue = (typeof POLL_KINDS)[number];
export const MAX_OPTIONS = 6;

/** A poll or quiz question. `correct` empty = a poll with no score. */
export class PollDto {
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Type the question.' })
  @MaxLength(300)
  question: string;

  @IsIn(POLL_KINDS)
  kind: PollKindValue;

  /** Ignored for TRUE_FALSE (always True, False). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  options?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(MAX_OPTIONS - 1, { each: true })
  correct?: number[];
}

export class PollAnswerDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose an answer.' })
  @ArrayMaxSize(MAX_OPTIONS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(MAX_OPTIONS - 1, { each: true })
  choices: number[];
}

export class PollResultsDto {
  @IsBoolean()
  show: boolean;
}

export class AskDto {
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Type your question.' })
  @MaxLength(500)
  body: string;
}

export class VoteDto {
  @IsBoolean()
  up: boolean;
}

export class AnswerQuestionDto {
  @IsBoolean()
  answered: boolean;

  /** Optional typed answer, shown under the question. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  answer?: string;
}

export class BoardDto {
  @IsObject()
  data: Record<string, unknown>;
}

export class BoardStateDto {
  @IsOptional()
  @IsBoolean()
  open?: boolean;

  /** Participants may draw on the whiteboard. */
  @IsOptional()
  @IsBoolean()
  draw?: boolean;

  /** Participants may draw on a shared screen. */
  @IsOptional()
  @IsBoolean()
  annotateAll?: boolean;
}
