import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { SecretCipher } from '@testhub/shared-config';
import { isSensitiveKey } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { AuditService } from '../audit-logs/audit.service';
import { CIPHER } from '../../common/constants';
import type { AuthUser } from '../../common/types';
import type { CreateEnvironmentDto, UpdateEnvironmentDto, UpsertVariableDto } from './environments.dto';

/** Secret values are encrypted at rest and never returned by the API (only `hasValue`). */
@Injectable()
export class EnvironmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    @Inject(CIPHER) private readonly cipher: SecretCipher,
  ) {}

  private async env(user: AuthUser, id: string, perm: 'environments:read' | 'environments:manage') {
    const env = await this.prisma.environment.findFirst({ where: { id, deletedAt: null } });
    if (!env) throw new NotFoundException('Environment not found');
    await this.access.assertProject(user, env.projectId, perm);
    return env;
  }

  async list(user: AuthUser, projectId: string) {
    await this.access.assertProject(user, projectId, 'environments:read');
    return this.prisma.environment.findMany({
      where: { projectId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { variables: true } } },
    });
  }

  async get(user: AuthUser, id: string) {
    const env = await this.env(user, id, 'environments:read');
    const vars = await this.prisma.environmentVariable.findMany({ where: { environmentId: id }, orderBy: { key: 'asc' } });
    const userIds = [...new Set(vars.flatMap((v) => [v.createdById, v.updatedById]).filter(Boolean))] as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
    const name = (id: string | null) => users.find((u) => u.id === id)?.name ?? null;
    return {
      ...env,
      variables: vars.map((v) => ({
        id: v.id,
        key: v.key,
        value: v.isSecret ? null : v.value,
        hasValue: v.isSecret ? !!v.encryptedValue : v.value != null,
        isSecret: v.isSecret,
        description: v.description,
        createdBy: name(v.createdById),
        updatedBy: name(v.updatedById),
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
      })),
    };
  }

  async create(user: AuthUser, projectId: string, dto: CreateEnvironmentDto) {
    await this.access.assertProject(user, projectId, 'environments:manage');
    const env = await this.prisma.environment.create({
      data: { projectId, name: dto.name, description: dto.description, isProtected: dto.isProtected ?? /^prod/i.test(dto.name) },
    });
    await this.audit.log(user, 'environment.created', 'Environment', env.id, { projectId, metadata: { name: env.name } });
    return env;
  }

  async update(user: AuthUser, id: string, dto: UpdateEnvironmentDto) {
    const env = await this.env(user, id, 'environments:manage');
    const updated = await this.prisma.environment.update({ where: { id }, data: dto });
    await this.audit.log(user, 'environment.updated', 'Environment', id, { projectId: env.projectId, metadata: { ...dto } });
    return updated;
  }

  async remove(user: AuthUser, id: string) {
    const env = await this.env(user, id, 'environments:manage');
    await this.prisma.environment.update({ where: { id }, data: { deletedAt: new Date(), name: `${env.name}__deleted_${Date.now()}` } });
    await this.audit.log(user, 'environment.deleted', 'Environment', id, { projectId: env.projectId });
  }

  async upsertVariable(user: AuthUser, environmentId: string, dto: UpsertVariableDto) {
    const env = await this.env(user, environmentId, 'environments:manage');
    const existing = await this.prisma.environmentVariable.findUnique({ where: { environmentId_key: { environmentId, key: dto.key } } });
    const isSecret = dto.isSecret ?? existing?.isSecret ?? false;
    let value: string | null = existing?.isSecret ? null : (existing?.value ?? null);
    let encryptedValue: string | null = existing?.isSecret ? existing.encryptedValue : null;
    if (dto.value !== undefined) {
      value = isSecret ? null : dto.value;
      encryptedValue = isSecret ? this.cipher.encrypt(dto.value) : null;
    } else if (existing && existing.isSecret !== isSecret) {
      // Toggling secret flag without a new value: convert the stored value.
      if (isSecret) {
        encryptedValue = this.cipher.encrypt(existing.value ?? '');
        value = null;
      } else throw new BadRequestException('Provide a new value to un-mark a secret');
    } else if (!existing) throw new BadRequestException('Value is required for a new variable');

    const data = { value, encryptedValue, isSecret, description: dto.description ?? existing?.description, updatedById: user.id };
    const v = await this.prisma.environmentVariable.upsert({
      where: { environmentId_key: { environmentId, key: dto.key } },
      create: { environmentId, key: dto.key, createdById: user.id, ...data },
      update: data,
    });
    // Never write the value itself to the audit log.
    await this.audit.log(user, existing ? 'environment.variable_updated' : 'environment.variable_created', 'Environment', environmentId, {
      projectId: env.projectId,
      metadata: { key: dto.key, isSecret },
    });
    return { id: v.id, key: v.key, isSecret: v.isSecret };
  }

  async deleteVariable(user: AuthUser, environmentId: string, key: string) {
    const env = await this.env(user, environmentId, 'environments:manage');
    await this.prisma.environmentVariable.delete({ where: { environmentId_key: { environmentId, key } } });
    await this.audit.log(user, 'environment.variable_deleted', 'Environment', environmentId, { projectId: env.projectId, metadata: { key } });
  }

  /** Bulk import (Postman environment export). Keys that look sensitive or are typed "secret" become secrets. */
  async importValues(user: AuthUser, environmentId: string, values: { key: string; value: string; secret: boolean }[]) {
    for (const v of values) {
      if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(v.key)) continue;
      await this.upsertVariable(user, environmentId, { key: v.key, value: v.value, isSecret: v.secret || isSensitiveKey(v.key) });
    }
  }
}
