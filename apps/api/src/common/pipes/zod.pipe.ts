import { PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, infer as ZInfer } from 'zod';

/** Validates complex JSON bodies with the zod schemas shared with the frontend. */
export class ZodPipe<T extends ZodTypeAny> implements PipeTransform<unknown, ZInfer<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): ZInfer<T> {
    return this.schema.parse(value);
  }
}
