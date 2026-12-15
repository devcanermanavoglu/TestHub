import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsArray, IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { NotificationsService } from './notifications.service';

class MarkReadDto {
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) ids?: string[];
}

@ApiTags('notifications')
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query('unread') unread?: string) {
    const [items, unreadCount] = await Promise.all([this.notifications.list(u.id, unread === 'true'), this.notifications.unreadCount(u.id)]);
    return { items, unreadCount };
  }

  @Post('read')
  @HttpCode(200)
  async read(@CurrentUser() u: AuthUser, @Body() dto: MarkReadDto) {
    await this.notifications.markRead(u.id, dto.ids);
    return { ok: true };
  }
}
