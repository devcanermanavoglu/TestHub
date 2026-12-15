import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@testhub/shared-types';
import { IS_PUBLIC, PERMISSIONS_KEY } from '../constants';
import type { AuthUser } from '../types';

export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Global (non project-scoped) permissions required for a route. */
export const RequirePermissions = (...perms: Permission[]) => SetMetadata(PERMISSIONS_KEY, perms);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

export const ClientInfo = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest();
  return { ip: req.ip as string | undefined, userAgent: req.headers['user-agent'] as string | undefined };
});
export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}
