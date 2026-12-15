import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export class SuiteItemDto {
  /** Client id used to express dependencies inside one save (an existing item id or a temporary id). */
  @IsString() key: string;
  @IsString() @MinLength(1) @MaxLength(200) label: string;
  /** ExecutionTarget of type "playwright" or "postman" */
  @IsObject() target: Record<string, unknown>;
  @IsOptional() @IsString() dependsOnKey?: string | null;
}

export class SaveSuiteDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsIn(['SEQUENTIAL', 'PARALLEL']) mode?: 'SEQUENTIAL' | 'PARALLEL';
  @IsOptional() @IsBoolean() stopOnFailure?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3) retryFailed?: number;
  @IsOptional() @IsUUID() environmentId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SuiteItemDto) items: SuiteItemDto[];
}
