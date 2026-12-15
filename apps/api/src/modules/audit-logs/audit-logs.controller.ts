import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { RequirePermissions } from '../../common/decorators';
import { PrismaService } from '../../common/infra/prisma.service';
import { PageQuery, paginate } from '../../common/utils/pagination';

class AuditQuery extends PageQuery {
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() projectId?: string;
}

@ApiTags('audit-logs')
@Controller({ path: 'audit-logs', version: '1' })
export class AuditLogsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions('audit:read')
  async list(@Query() q: AuditQuery) {
    const where = {
      userId: q.userId,
      entityType: q.entityType,
      projectId: q.projectId,
      action: q.action ? { contains: q.action } : q.search ? { contains: q.search } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { id: true, name: true, email: true } } },
        ...paginate(q),
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}
