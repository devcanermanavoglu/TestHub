import { Injectable } from '@nestjs/common';
import { Prisma } from '@testhub/database';
import { PrismaService } from '../../common/infra/prisma.service';
import type { AuthUser } from '../../common/types';
import type { ClientInfo } from '../../common/decorators';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(
    user: Pick<AuthUser, 'id'> | null,
    action: string,
    entityType: string,
    entityId: string | null,
    opts: { projectId?: string | null; metadata?: Record<string, unknown>; client?: ClientInfo } = {},
  ) {
    await this.prisma.auditLog.create({
      data: {
        userId: user?.id ?? null,
        action,
        entityType,
        entityId,
        projectId: opts.projectId ?? null,
        metadata: (opts.metadata ?? {}) as Prisma.InputJsonValue,
        ip: opts.client?.ip,
        userAgent: opts.client?.userAgent?.slice(0, 300),
      },
    });
  }
}
