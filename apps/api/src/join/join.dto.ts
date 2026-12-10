import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class JoinRequestDto {
  /** With Google: optional, defaults to the Google account's name. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  /** Typed email; only used when Google sign-in is off. */
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  /** ID token from Google's account chooser. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  googleCredential?: string;
}

export class AttendeeIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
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
  @IsIn(['microphone', 'camera'])
  kind: 'microphone' | 'camera';
}

export class SpotlightDto {
  /** LiveKit identity to pin for everyone; null clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  identity?: string | null;
}

export class RoleDto {
  @IsIn(['COHOST', 'PARTICIPANT'])
  role: 'COHOST' | 'PARTICIPANT';
}

export class LiveSettingsDto {
  @IsOptional()
  @IsBoolean()
  locked?: boolean;

  @IsOptional()
  @IsBoolean()
  chatEnabled?: boolean;
}
