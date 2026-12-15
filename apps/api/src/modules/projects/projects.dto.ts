import { ArrayMaxSize, IsArray, IsBoolean, IsHexColor, IsOptional, IsString, IsUrl, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateProjectDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsUrl({ require_tld: false }) baseUrl?: string;
  /** Target hosts for API imports, load tests and recordings: "api.example.com", "*.example.com" */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @Matches(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i, { each: true, message: 'allowedHosts must be host names like api.example.com or *.example.com' }) allowedHosts?: string[];
}

export class UpdateProjectDto extends CreateProjectDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) declare name: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsUUID() ownerId?: string;
}

export class AddMemberDto {
  @IsUUID() userId: string;
  /** Optional project-level role override */
  @IsOptional() @IsUUID() roleId?: string | null;
}

export class UpdateMemberDto {
  @IsOptional() @IsUUID() roleId?: string | null;
}

export class CreateTagDto {
  @IsString() @MinLength(1) @MaxLength(40) name: string;
  @IsOptional() @IsHexColor() color?: string;
}
