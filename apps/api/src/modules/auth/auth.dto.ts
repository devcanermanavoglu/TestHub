import { IsBoolean, IsEmail, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;
export const PASSWORD_MESSAGE = 'Password must be 8+ chars with upper, lower case letters and a digit';

export class LoginDto {
  @IsEmail() email: string;
  @IsString() @MinLength(1) @MaxLength(200) password: string;
}

export class ChangePasswordDto {
  @IsString() currentPassword: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) newPassword: string;
}

export class UpdateProfileDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  /** e.g. { executionCompleted: true, executionFailed: true, scheduleFailed: true, workerOffline: true, executionTimeout: true, testFileUpdated: false } */
  @IsOptional() @IsObject() notificationPrefs?: Record<string, boolean>;
}

export class RevokeDto {
  @IsOptional() @IsBoolean() others?: boolean;
}
