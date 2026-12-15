import { PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class SaveScheduleDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  /** ExecutionTarget (playwright | postman | suite | project) */
  @IsObject() target: Record<string, unknown>;
  @IsOptional() @IsUUID() environmentId?: string | null;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsString() @MaxLength(120) cron: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsIn(['SKIP', 'QUEUE', 'ALLOW']) overlapPolicy?: 'SKIP' | 'QUEUE' | 'ALLOW';
  @IsOptional() @IsBoolean() notifyOnFailure?: boolean;
  @IsOptional() @IsBoolean() notifyOnSuccess?: boolean;
}

export class CreateScheduleDto extends SaveScheduleDto {
  @IsUUID() projectId: string;
}

export class UpdateScheduleDto extends PartialType(SaveScheduleDto) {}
