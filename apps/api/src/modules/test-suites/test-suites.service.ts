import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@testhub/database';
import { leafTargetSchema } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { AuditService } from '../audit-logs/audit.service';
import type { AuthUser } from '../../common/types';
import type { SaveSuiteDto } from './test-suites.dto';

/** Detects cycles in item dependencies (a → b → a). */
export function assertAcyclic(items: { key: string; dependsOnKey?: string | null }[]) {
  const dep = new Map(items.map((i) => [i.key, i.dependsOnKey ?? null]));
  for (const i of items) {
    if (i.dependsOnKey && !dep.has(i.dependsOnKey)) throw new BadRequestException(`"${i.key}" depends on an unknown step`);
    const seen = new Set<string>();
    let cur: string | null = i.key;
    while (cur) {
      if (seen.has(cur)) throw new BadRequestException('Suite steps have a circular dependency');
      seen.add(cur);
      cur = dep.get(cur) ?? null;
    }
  }
}

@Injectable()
export class TestSuitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private async suite(user: AuthUser, id: string, perm: 'tests:read' | 'suites:manage') {
    const s = await this.prisma.testSuite.findFirst({ where: { id, deletedAt: null } });
    if (!s) throw new NotFoundException('Suite not found');
    await this.access.assertProject(user, s.projectId, perm);
    return s;
  }

  async list(user: AuthUser, projectId: string) {
    await this.access.assertProject(user, projectId, 'tests:read');
    const suites = await this.prisma.testSuite.findMany({
      where: { projectId, deletedAt: null },
      orderBy: { name: 'asc' },
      include: { tags: true, _count: { select: { items: true } } },
    });
    const last = await this.prisma.$queryRaw<{ suiteId: string; status: string; createdAt: Date; id: string }[]>`
      SELECT DISTINCT ON ("suiteId") "suiteId", status, "createdAt", id FROM "Execution"
      WHERE "suiteId" IS NOT NULL AND "parentId" IS NULL AND "projectId" = ${projectId}::uuid
      ORDER BY "suiteId", "createdAt" DESC`;
    return suites.map((s) => ({ ...s, lastExecution: last.find((l) => l.suiteId === s.id) ?? null }));
  }

  async get(user: AuthUser, id: string) {
    await this.suite(user, id, 'tests:read');
    return this.prisma.testSuite.findUniqueOrThrow({
      where: { id },
      include: { items: { orderBy: { order: 'asc' } }, tags: true, versions: { orderBy: { version: 'desc' }, take: 20, select: { id: true, version: true, createdAt: true, createdById: true } } },
    });
  }

  private validate(dto: SaveSuiteDto) {
    assertAcyclic(dto.items);
    for (const it of dto.items) {
      const r = leafTargetSchema.safeParse(it.target);
      if (!r.success) throw new BadRequestException(`Step "${it.label}": invalid target`);
    }
  }

  /** Saves the full definition and records an immutable version snapshot. */
  async save(user: AuthUser, projectId: string, dto: SaveSuiteDto, id?: string) {
    await this.access.assertProject(user, projectId, 'suites:manage');
    this.validate(dto);
    const tagIds = await Promise.all(
      (dto.tags ?? []).map((name) => this.prisma.tag.upsert({ where: { projectId_name: { projectId, name } }, create: { projectId, name }, update: {}, select: { id: true } })),
    );
    const suite = await this.prisma.$transaction(async (tx) => {
      const data = {
        name: dto.name,
        description: dto.description,
        mode: dto.mode ?? 'SEQUENTIAL',
        stopOnFailure: dto.stopOnFailure ?? false,
        retryFailed: dto.retryFailed ?? 0,
        environmentId: dto.environmentId ?? null,
        tags: { set: tagIds },
      };
      const s = id
        ? await tx.testSuite.update({ where: { id }, data: { ...data, version: { increment: 1 } } })
        : await tx.testSuite.create({ data: { ...data, tags: { connect: tagIds }, projectId, createdById: user.id } });
      await tx.testSuiteItem.deleteMany({ where: { suiteId: s.id } });
      const keyToId = new Map<string, string>();
      for (const [order, it] of dto.items.entries()) {
        const row = await tx.testSuiteItem.create({
          data: { suiteId: s.id, order, kind: it.target.type === 'postman' ? 'POSTMAN' : 'PLAYWRIGHT', label: it.label, target: it.target as Prisma.InputJsonValue },
        });
        keyToId.set(it.key, row.id);
      }
      for (const it of dto.items) {
        if (it.dependsOnKey) await tx.testSuiteItem.update({ where: { id: keyToId.get(it.key)! }, data: { dependsOnId: keyToId.get(it.dependsOnKey)! } });
      }
      await tx.testSuiteVersion.create({ data: { suiteId: s.id, version: s.version, snapshot: dto as unknown as Prisma.InputJsonValue, createdById: user.id } });
      return s;
    });
    await this.audit.log(user, id ? 'suite.updated' : 'suite.created', 'TestSuite', suite.id, { projectId, metadata: { name: dto.name, steps: dto.items.length, version: suite.version } });
    return this.get(user, suite.id);
  }

  async update(user: AuthUser, id: string, dto: SaveSuiteDto) {
    const s = await this.suite(user, id, 'suites:manage');
    return this.save(user, s.projectId, dto, id);
  }

  async copy(user: AuthUser, id: string) {
    const s = await this.get(user, id);
    await this.access.assertProject(user, s.projectId, 'suites:manage');
    return this.save(user, s.projectId, {
      name: `${s.name} (copy)`,
      description: s.description ?? undefined,
      mode: s.mode,
      stopOnFailure: s.stopOnFailure,
      retryFailed: s.retryFailed,
      environmentId: s.environmentId,
      tags: s.tags.map((t) => t.name),
      items: s.items.map((i) => ({ key: i.id, label: i.label, target: i.target as Record<string, unknown>, dependsOnKey: i.dependsOnId })),
    });
  }

  async version(user: AuthUser, id: string, version: number) {
    await this.suite(user, id, 'tests:read');
    return this.prisma.testSuiteVersion.findUniqueOrThrow({ where: { suiteId_version: { suiteId: id, version } } });
  }

  async remove(user: AuthUser, id: string) {
    const s = await this.suite(user, id, 'suites:manage');
    await this.prisma.testSuite.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log(user, 'suite.deleted', 'TestSuite', id, { projectId: s.projectId });
  }
}
