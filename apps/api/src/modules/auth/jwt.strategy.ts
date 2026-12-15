import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import { PrismaService } from '../../common/infra/prisma.service';
import { config } from '../../common/infra/config';
import { ACCESS_COOKIE } from '../../common/constants';
import type { AuthUser } from '../../common/types';

export interface JwtPayload {
  sub: string;
  sid: string;
  rid: string;
}

/** Loads the user + role permissions on every request so deactivation and session revocation take effect immediately. */
export async function resolveUser(prisma: PrismaService, payload: JwtPayload): Promise<AuthUser | null> {
  const session = await prisma.session.findUnique({
    where: { id: payload.sid },
    select: { revokedAt: true, expiresAt: true, user: { include: { role: { include: { permissions: true } } } } },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive || session.user.id !== payload.sub) return null;
  const u = session.user;
  return { id: u.id, email: u.email, name: u.name, roleKey: u.role.key, permissions: new Set(u.role.permissions.map((p) => p.key)), sessionId: payload.sid };
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([(req: Request) => req?.cookies?.[ACCESS_COOKIE] ?? null, ExtractJwt.fromAuthHeaderAsBearerToken()]),
      secretOrKey: config.JWT_ACCESS_SECRET,
      ignoreExpiration: false,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthUser> {
    const user = await resolveUser(this.prisma, payload);
    if (!user) throw new UnauthorizedException('Session is no longer valid');
    return user;
  }
}
