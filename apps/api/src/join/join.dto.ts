import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";

export class JoinRequestDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @IsString()
  @MaxLength(254)
  email: string;
}

export class AttendeeIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID("all", { each: true })
  attendeeIds: string[];
}

export class ChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  body: string;
}

export class HandDto {
  @IsBoolean()
  raised: boolean;
}

export class MuteDto {
  @IsIn(["microphone", "camera"])
  kind: "microphone" | "camera";
}

export class SpotlightDto {
  /** LiveKit identity to pin for everyone; null clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  identity?: string | null;
}

export class RoleDto {
  @IsIn(["COHOST", "PARTICIPANT"])
  role: "COHOST" | "PARTICIPANT";
}

export class LiveSettingsDto {
  @IsOptional()
  @IsBoolean()
  locked?: boolean;

  @IsOptional()
  @IsBoolean()
  chatEnabled?: boolean;
}
