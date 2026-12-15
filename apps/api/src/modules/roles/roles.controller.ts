import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsString } from 'class-validator';
import { ALL_PERMISSIONS } from '@testhub/shared-types';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { PrismaService } from '../../common/infra/prisma.service';
import { AuditService } from '../audit-logs/audit.service';
import type { AuthUser } from '../../common/types';

class SetPermissionsDto {
  @IsArray() @ArrayUnique() @IsString({ each: true }) permissions: string[];
}

@ApiTags('roles')
@Controller({ path: 'roles', version: '1' })
export class RolesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.prisma.role.findMany({
      orderBy: { createdAt: 'asc' },
      include: { permissions: { select: { key: true } }, _count: { select: { users: true } } },
    });
  }

  @Get('permissions')
  permissions() {
    return this.prisma.permission.findMany({ orderBy: [{ group: 'asc' }, { key: 'asc' }] });
  }

  @Put(':id/permissions')
  @RequirePermissions('roles:manage')
  async setPermissions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetPermissionsDto) {
    const unknown = dto.permissions.filter((p) => !(ALL_PERMISSIONS as string[]).includes(p));
    if (unknown.length) throw new BadRequestException(`Unknown permissions: ${unknown.join(', ')}`);
    const role = await this.prisma.role.findUniqueOrThrow({ where: { id } });
    if (role.key === 'ADMIN') throw new BadRequestException('The Admin role always has every permission');
    const updated = await this.prisma.role.update({
      where: { id },
      data: { permissions: { set: dto.permissions.map((key) => ({ key })) } },
      include: { permissions: { select: { key: true } } },
    });
    await this.audit.log(user, 'role.permissions_updated', 'Role', id, { metadata: { role: role.key, permissions: dto.permissions } });
    return updated;
  }
}
