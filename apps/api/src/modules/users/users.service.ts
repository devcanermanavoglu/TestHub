import { BadRequestException, Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { Prisma } from '@testhub/database';
import { PrismaService } from '../../common/infra/prisma.service';
import { AuditService } from '../audit-logs/audit.service';
import { paginate } from '../../common/utils/pagination';
import type { AuthUser } from '../../common/types';
import type { CreateUserDto, UpdateUserDto, UserQuery } from './users.dto';
import type { UpdateProfileDto } from '../auth/auth.dto';

const PUBLIC_USER = {
  id: true,
  email: true,
  name: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  role: { select: { id: true, key: true, name: true } },
} satisfies Prisma.UserSelect;

const NOTIFICATION_KEYS = ['executionCompleted', 'executionFailed', 'scheduleFailed', 'workerOffline', 'executionTimeout', 'testFileUpdated', 'aiGenerated'];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: UserQuery) {
    const where: Prisma.UserWhereInput = {
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] } : {}),
      ...(q.roleKey ? { role: { key: q.roleKey } } : {}),
      ...(q.status ? { isActive: q.status === 'active' } : {}),
    };
    const sortable = ['name', 'email', 'createdAt', 'lastLoginAt'];
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: { ...PUBLIC_USER, _count: { select: { memberships: true } } },
        orderBy: { [sortable.includes(q.sortBy ?? '') ? q.sortBy! : 'createdAt']: q.sortDir },
        ...paginate(q),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  /** Lightweight directory for pickers (member add, filters). */
  directory() {
    return this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } });
  }

  async create(actor: AuthUser, dto: CreateUserDto) {
    const user = await this.prisma.user.create({
      data: { email: dto.email.toLowerCase(), name: dto.name, roleId: dto.roleId, passwordHash: await argon2.hash(dto.password) },
      select: PUBLIC_USER,
    });
    await this.audit.log(actor, 'user.created', 'User', user.id, { metadata: { email: user.email, role: user.role.key } });
    return user;
  }

  async update(actor: AuthUser, id: string, dto: UpdateUserDto) {
    if (id === actor.id && (dto.isActive === false || dto.roleId)) {
      throw new BadRequestException('You cannot deactivate yourself or change your own role');
    }
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        name: dto.name,
        roleId: dto.roleId,
        isActive: dto.isActive,
        ...(dto.password ? { passwordHash: await argon2.hash(dto.password) } : {}),
      },
      select: PUBLIC_USER,
    });
    if (dto.isActive === false || dto.password) {
      await this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'admin_update' } });
    }
    await this.audit.log(actor, dto.isActive === false ? 'user.deactivated' : 'user.updated', 'User', id, {
      metadata: { ...dto, password: dto.password ? '[changed]' : undefined },
    });
    return user;
  }

  async updateProfile(user: AuthUser, dto: UpdateProfileDto) {
    let prefs: Record<string, boolean> | undefined;
    if (dto.notificationPrefs) {
      prefs = Object.fromEntries(Object.entries(dto.notificationPrefs).filter(([k, v]) => NOTIFICATION_KEYS.includes(k) && typeof v === 'boolean'));
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { name: dto.name, notificationPrefs: prefs } });
    await this.audit.log(user, 'user.profile_updated', 'User', user.id);
  }
}
