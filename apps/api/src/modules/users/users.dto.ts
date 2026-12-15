import { IsBoolean, IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { PageQuery } from '../../common/utils/pagination';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from '../auth/auth.dto';

export class CreateUserDto {
  @IsEmail() email: string;
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsUUID() roleId: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password: string;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password?: string;
}

export class UserQuery extends PageQuery {
  @IsOptional() @IsString() roleKey?: string;
  @IsOptional() @IsString() status?: 'active' | 'inactive';
}
