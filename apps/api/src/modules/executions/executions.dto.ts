import { IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';
import { PageQuery } from '../../common/utils/pagination';

export class ExecutionQuery extends PageQuery {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() environmentId?: string;
  @IsOptional() @IsString() browser?: string;
  @IsOptional() @IsUUID() triggeredById?: string;
  /** comma-separated statuses */
  @IsOptional() @IsString() status?: string;
  /** comma-separated kinds: PLAYWRIGHT,POSTMAN,SUITE */
  @IsOptional() @IsString() kind?: string;
  @IsOptional() @IsString() tag?: string;
  @IsOptional() @IsUUID() scheduleId?: string;
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}
