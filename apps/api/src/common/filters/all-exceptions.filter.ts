import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@testhub/database';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

/** Uniform error body: { statusCode, error, message, requestId }. Internal details are never leaked. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message = typeof body === 'string' ? body : ((body as { message?: string | string[] }).message ?? exception.message);
    } else if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      message = exception.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        message = `Already exists (${(exception.meta?.target as string[] | undefined)?.join(', ') ?? 'unique constraint'})`;
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Not found';
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        message = 'Referenced record is in use or missing';
      }
    }
    if (status >= 500) this.logger.error({ err: exception, requestId: req.id }, 'Unhandled error');
    if (res.headersSent) return;
    res.status(status).json({ statusCode: status, error: HttpStatus[status] ?? 'Error', message, requestId: req.id, ...(details ? { details } : {}) });
  }
}
