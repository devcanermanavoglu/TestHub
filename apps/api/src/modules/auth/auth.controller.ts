import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response, CookieOptions } from 'express';
import { AuthService, IssuedTokens } from './auth.service';
import { ChangePasswordDto, LoginDto, UpdateProfileDto } from './auth.dto';
import { ClientInfo, CurrentUser, Public } from '../../common/decorators';
import { ACCESS_COOKIE, REFRESH_COOKIE, REFRESH_COOKIE_PATH } from '../../common/constants';
import { config } from '../../common/infra/config';
import type { AuthUser } from '../../common/types';
import { UsersService } from '../users/users.service';

const base: CookieOptions = { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'strict' };

function setCookies(res: Response, t: IssuedTokens) {
  res.cookie(ACCESS_COOKIE, t.accessToken, { ...base, path: '/', maxAge: config.JWT_ACCESS_TTL * 1000 });
  res.cookie(REFRESH_COOKIE, t.refreshToken, { ...base, path: REFRESH_COOKIE_PATH, expires: t.refreshExpires });
}
function clearCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_COOKIE_PATH });
}

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @ClientInfo() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    setCookies(res, await this.auth.login(dto.email, dto.password, client));
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @ClientInfo() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    try {
      setCookies(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], client));
      return { ok: true };
    } catch (e) {
      clearCookies(res);
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request & { user?: AuthUser }, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.user, req.cookies?.[REFRESH_COOKIE]);
    clearCookies(res);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  @Patch('me')
  async updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    await this.users.updateProfile(user, dto);
    return this.auth.me(user);
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    await this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
    return { ok: true };
  }

  @Get('sessions')
  sessions(@CurrentUser() user: AuthUser) {
    return this.auth.sessions(user);
  }

  @Delete('sessions/:id')
  async revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.auth.revokeSession(user, id);
    return { ok: true };
  }
}
