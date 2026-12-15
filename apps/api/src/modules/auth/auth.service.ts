import { Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../common/infra/prisma.service';
import { config } from '../../common/infra/config';
import { AuditService } from '../audit-logs/audit.service';
import type { ClientInfo } from '../../common/decorators';
import type { AuthUser } from '../../common/types';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpires: Date;
}

@Injectable()
export class AuthService {
  // Constant work for unknown emails so login timing does not reveal which accounts exist.
  private dummyHash = argon2.hash('not-a-real-password');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(email: string, password: string, client: ClientInfo) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const ok = await argon2.verify(user?.passwordHash ?? (await this.dummyHash), password).catch(() => false);
    if (!user || !ok || !user.isActive) {
      await this.audit.log(user ?? null, 'auth.login_failed', 'User', user?.id ?? null, { metadata: { email }, client });
      throw new UnauthorizedException('Invalid email or password');
    }
    const tokens = await this.createSession(user.id, user.roleId, client);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.log(user, 'auth.login', 'User', user.id, { client });
    return tokens;
  }

  private async createSession(userId: string, roleId: string, client: ClientInfo): Promise<IssuedTokens> {
    const secret = randomBytes(32).toString('base64url');
    const refreshExpires = new Date(Date.now() + config.REFRESH_TTL_DAYS * 86400_000);
    const session = await this.prisma.session.create({
      data: { userId, refreshTokenHash: hash(secret), expiresAt: refreshExpires, ip: client.ip, userAgent: client.userAgent?.slice(0, 300) },
    });
    return { accessToken: this.sign(userId, session.id, roleId), refreshToken: `${session.id}.${secret}`, refreshExpires };
  }

  private sign(userId: string, sessionId: string, roleId: string) {
    return this.jwt.sign({ sub: userId, sid: sessionId, rid: roleId }, { secret: config.JWT_ACCESS_SECRET, expiresIn: config.JWT_ACCESS_TTL });
  }

  /**
   * Refresh token rotation. Each refresh replaces the session's secret; presenting an old secret means the
   * token was stolen or replayed, so the whole session is revoked.
   */
  async refresh(token: string | undefined, client: ClientInfo): Promise<IssuedTokens> {
    const [sid, secret] = (token ?? '').split('.');
    if (!sid || !secret || !/^[0-9a-f-]{36}$/.test(sid)) throw new UnauthorizedException('Invalid refresh token');
    const session = await this.prisma.session.findUnique({ where: { id: sid }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
      throw new UnauthorizedException('Session expired');
    }
    if (!safeEq(session.refreshTokenHash, hash(secret))) {
      await this.prisma.session.update({ where: { id: sid }, data: { revokedAt: new Date(), revokedReason: 'refresh_token_reuse' } });
      await this.audit.log(session.user, 'auth.refresh_reuse_detected', 'Session', sid, { client });
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    const next = randomBytes(32).toString('base64url');
    // Conditional update: two concurrent refreshes with the same token cannot both succeed.
    const rotated = await this.prisma.session.updateMany({
      where: { id: sid, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
      data: { refreshTokenHash: hash(next), lastUsedAt: new Date(), ip: client.ip },
    });
    if (rotated.count !== 1) throw new UnauthorizedException('Refresh raced; retry');
    return { accessToken: this.sign(session.userId, sid, session.user.roleId), refreshToken: `${sid}.${next}`, refreshExpires: session.expiresAt };
  }

  async logout(user: AuthUser | undefined, refreshToken: string | undefined) {
    const sid = user?.sessionId ?? refreshToken?.split('.')[0];
    if (sid && /^[0-9a-f-]{36}$/.test(sid)) {
      await this.prisma.session.updateMany({ where: { id: sid, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'logout' } });
    }
    if (user) await this.audit.log(user, 'auth.logout', 'User', user.id);
  }

  async me(user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        id: true,
        email: true,
        name: true,
        notificationPrefs: true,
        lastLoginAt: true,
        createdAt: true,
        role: { select: { key: true, name: true } },
        memberships: { where: { project: { deletedAt: null } }, select: { projectId: true, role: { select: { key: true, name: true } } } },
      },
    });
    return { ...u, permissions: [...user.permissions] };
  }

  async changePassword(user: AuthUser, current: string, next: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await argon2.verify(u.passwordHash, current))) throw new BadRequestException('Current password is incorrect');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: u.id }, data: { passwordHash: await argon2.hash(next) } }),
      this.prisma.session.updateMany({
        where: { userId: u.id, revokedAt: null, id: { not: user.sessionId } },
        data: { revokedAt: new Date(), revokedReason: 'password_changed' },
      }),
    ]);
    await this.audit.log(user, 'auth.password_changed', 'User', user.id);
  }

  sessions(user: AuthUser) {
    return this.prisma.session
      .findMany({
        where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { lastUsedAt: 'desc' },
        select: { id: true, ip: true, userAgent: true, createdAt: true, lastUsedAt: true, expiresAt: true },
      })
      .then((rows) => rows.map((r) => ({ ...r, current: r.id === user.sessionId })));
  }

  async revokeSession(user: AuthUser, id: string) {
    await this.prisma.session.updateMany({ where: { id, userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'user_revoked' } });
    await this.audit.log(user, 'auth.session_revoked', 'Session', id);
  }
}
