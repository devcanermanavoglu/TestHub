import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ALL_PERMISSIONS, type Permission } from '@testhub/shared-types';
import { PrismaService } from './prisma.service';
import type { AuthUser } from '../types';

/**
 * Project-scoped authorization. A user sees a project only if they are a member (admins see all).
 * Inside a project their permissions come from the membership's role override, else their global role.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  isAdmin(user: AuthUser) {
    return user.roleKey === 'ADMIN';
  }

  async projectPermissions(user: AuthUser, projectId: string): Promise<Set<string>> {
    const project = await this.prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } });
    if (!project) throw new NotFoundException('Project not found');
    if (this.isAdmin(user)) return new Set(ALL_PERMISSIONS);
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.id } },
      include: { role: { include: { permissions: true } } },
    });
    // Not a member: behave as if the project does not exist (no existence leak).
    if (!member) throw new NotFoundException('Project not found');
    return member.role ? new Set(member.role.permissions.map((p) => p.key)) : user.permissions;
  }

  async assertProject(user: AuthUser, projectId: string, permission: Permission) {
    const perms = await this.projectPermissions(user, projectId);
    if (!perms.has(permission)) throw new ForbiddenException(`Missing permission ${permission}`);
    return perms;
  }

  /** null = all projects (admin). */
  async accessibleProjectIds(user: AuthUser): Promise<string[] | null> {
    if (this.isAdmin(user)) return null;
    const rows = await this.prisma.projectMember.findMany({
      where: { userId: user.id, project: { deletedAt: null } },
      select: { projectId: true },
    });
    return rows.map((r) => r.projectId);
  }

  /** Prisma `where` fragment restricting a projectId column to accessible projects. */
  async projectFilter(user: AuthUser, requested?: string): Promise<{ projectId?: string | { in: string[] } }> {
    const ids = await this.accessibleProjectIds(user);
    if (requested) {
      if (ids && !ids.includes(requested)) throw new NotFoundException('Project not found');
      return { projectId: requested };
    }
    return ids ? { projectId: { in: ids } } : {};
  }
}
