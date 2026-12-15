import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateEnvironmentDto {
  @IsString() @MinLength(1) @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() isProtected?: boolean;
}

export class UpdateEnvironmentDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() isProtected?: boolean;
}

export class UpsertVariableDto {
  @Matches(/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/, { message: 'Key must start with a letter/underscore and contain only letters, digits, _ . -' })
  key: string;
  /** For secrets: omit to keep the existing value. */
  @IsOptional() @IsString() @MaxLength(20000) value?: string;
  @IsOptional() @IsBoolean() isSecret?: boolean;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
}
