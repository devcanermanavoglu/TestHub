import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { AuditService } from '../audit-logs/audit.service';
import { slugify } from '../../common/utils/pagination';
import type { AuthUser } from '../../common/types';
import type { AddMemberDto, CreateProjectDto, CreateTagDto, UpdateMemberDto, UpdateProjectDto } from './projects.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser) {
    const ids = await this.access.accessibleProjectIds(user);
    const projects = await this.prisma.project.findMany({
      where: { deletedAt: null, ...(ids ? { id: { in: ids } } : {}) },
      orderBy: { name: 'asc' },
      include: {
        owner: { select: { id: true, name: true } },
        _count: { select: { members: true, repositories: true, collections: true, suites: true, environments: true } },
      },
    });
    // Per-project health over the last 30 days.
    const stats = await this.prisma.$queryRaw<{ projectId: string; total: bigint; passed: bigint; last: Date | null }[]>`
      SELECT "projectId", count(*) AS total, count(*) FILTER (WHERE status = 'PASSED') AS passed, max("createdAt") AS last
      FROM "Execution" WHERE "parentId" IS NULL AND "createdAt" > now() - interval '30 days'
      GROUP BY "projectId"`;
    const testCounts = await this.prisma.$queryRaw<{ projectId: string; n: bigint }[]>`
      SELECT r."projectId", count(tc.id) AS n FROM "TestCase" tc JOIN "TestRepository" r ON r.id = tc."repositoryId"
      WHERE tc."deletedAt" IS NULL GROUP BY r."projectId"`;
    // all-time, unlike the 30-day stats: drives the dashboard's "run your first test" onboarding step
    const ran = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM "Project" p WHERE EXISTS (SELECT 1 FROM "Execution" e WHERE e."projectId" = p.id)`;
    return projects.map((p) => {
      const s = stats.find((x) => x.projectId === p.id);
      return {
        ...p,
        testCaseCount: Number(testCounts.find((x) => x.projectId === p.id)?.n ?? 0),
        executions30d: Number(s?.total ?? 0),
        successRate: s && Number(s.total) ? Math.round((Number(s.passed) / Number(s.total)) * 1000) / 10 : null,
        lastExecutionAt: s?.last ?? null,
        hasExecutions: ran.some((x) => x.id === p.id),
      };
    });
  }

  async get(user: AuthUser, id: string) {
    const perms = await this.access.projectPermissions(user, id);
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id },
      include: {
        owner: { select: { id: true, name: true, email: true } },
        _count: { select: { members: true, repositories: true, collections: true, suites: true, environments: true, schedules: true } },
      },
    });
    return { ...project, myPermissions: [...perms] };
  }

  async create(user: AuthUser, dto: CreateProjectDto) {
    let slug = slugify(dto.name);
    if (await this.prisma.project.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36)}`;
    const project = await this.prisma.$transaction(async (tx) => {
      const p = await tx.project.create({ data: { ...dto, slug, ownerId: user.id } });
      await tx.projectMember.create({ data: { projectId: p.id, userId: user.id } });
      await tx.testRepository.create({ data: { projectId: p.id, name: 'default' } });
      return p;
    });
    await this.audit.log(user, 'project.created', 'Project', project.id, { projectId: project.id, metadata: { name: dto.name } });
    return project;
  }

  async update(user: AuthUser, id: string, dto: UpdateProjectDto) {
    await this.access.assertProject(user, id, 'projects:manage');
    if (dto.ownerId) await this.ensureMember(id, dto.ownerId);
    const project = await this.prisma.project.update({ where: { id }, data: dto });
    await this.audit.log(user, 'project.updated', 'Project', id, { projectId: id, metadata: { ...dto } });
    return project;
  }

  async remove(user: AuthUser, id: string) {
    await this.access.assertProject(user, id, 'projects:manage');
    const p = await this.prisma.project.findUniqueOrThrow({ where: { id } });
    if (!this.access.isAdmin(user) && p.ownerId !== user.id) throw new ForbiddenException('Only the owner or an admin can delete a project');
    await this.prisma.project.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await this.audit.log(user, 'project.deleted', 'Project', id, { projectId: id });
  }

  async members(user: AuthUser, id: string) {
    await this.access.projectPermissions(user, id);
    return this.prisma.projectMember.findMany({
      where: { projectId: id },
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { id: true, name: true, email: true, isActive: true, role: { select: { key: true, name: true } } } },
        role: { select: { id: true, key: true, name: true } },
      },
    });
  }

  private async ensureMember(projectId: string, userId: string) {
    const m = await this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
    if (!m) throw new ConflictException('New owner must be a project member');
  }

  async addMember(user: AuthUser, id: string, dto: AddMemberDto) {
    await this.access.assertProject(user, id, 'members:manage');
    await this.guardRoleEscalation(user, dto.roleId);
    const m = await this.prisma.projectMember.create({ data: { projectId: id, userId: dto.userId, roleId: dto.roleId ?? null } });
    await this.audit.log(user, 'project.member_added', 'Project', id, { projectId: id, metadata: { userId: dto.userId, roleId: dto.roleId } });
    return m;
  }

  async updateMember(user: AuthUser, id: string, userId: string, dto: UpdateMemberDto) {
    await this.access.assertProject(user, id, 'members:manage');
    await this.guardRoleEscalation(user, dto.roleId);
    const m = await this.prisma.projectMember.update({ where: { projectId_userId: { projectId: id, userId } }, data: { roleId: dto.roleId ?? null } });
    await this.audit.log(user, 'project.member_updated', 'Project', id, { projectId: id, metadata: { userId, roleId: dto.roleId } });
    return m;
  }

  async removeMember(user: AuthUser, id: string, userId: string) {
    await this.access.assertProject(user, id, 'members:manage');
    const p = await this.prisma.project.findUniqueOrThrow({ where: { id } });
    if (p.ownerId === userId) throw new ConflictException('Transfer ownership before removing the owner');
    await this.prisma.projectMember.delete({ where: { projectId_userId: { projectId: id, userId } } });
    await this.audit.log(user, 'project.member_removed', 'Project', id, { projectId: id, metadata: { userId } });
  }

  /** Non-admins cannot hand out the Admin role at project level. */
  private async guardRoleEscalation(user: AuthUser, roleId?: string | null) {
    if (!roleId || this.access.isAdmin(user)) return;
    const role = await this.prisma.role.findUniqueOrThrow({ where: { id: roleId } });
    if (role.key === 'ADMIN') throw new ForbiddenException('Only admins can grant the Admin role');
  }

  async tags(user: AuthUser, id: string) {
    await this.access.assertProject(user, id, 'tests:read');
    return this.prisma.tag.findMany({ where: { projectId: id }, orderBy: { name: 'asc' } });
  }

  async createTag(user: AuthUser, id: string, dto: CreateTagDto) {
    await this.access.assertProject(user, id, 'tests:write');
    return this.prisma.tag.upsert({
      where: { projectId_name: { projectId: id, name: dto.name } },
      create: { projectId: id, name: dto.name, color: dto.color },
      update: { color: dto.color },
    });
  }
}
