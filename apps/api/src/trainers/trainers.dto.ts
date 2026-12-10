import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateTrainerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  @IsString()
  @MinLength(8, { message: 'The password needs at least 8 characters.' })
  @MaxLength(200)
  password: string;

  /** Class names to create for the trainer; they set each class's schedule. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  classes?: string[];
}

export class UpdateTrainerDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Sets a new password (admin reset). */
  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'The password needs at least 8 characters.' })
  @MaxLength(200)
  password?: string;

  /** More class names to create for the trainer. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  newClasses?: string[];
}

/** Class (batch) names to add for a trainer. */
export class AddClassesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  names: string[];
}

export class AssignClassDto {
  @IsUUID()
  seriesId: string;
}
