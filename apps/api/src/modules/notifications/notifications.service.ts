import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/infra/prisma.service';
import { DEFAULT_PREFS, NOTIFICATION_PROVIDERS, NotificationMessage, NotificationProvider } from './notification-provider';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_PROVIDERS) private readonly providers: NotificationProvider[],
  ) {}

  /** Sends to every recipient whose preference for this type is on. */
  async notify(userIds: string[], msg: Omit<NotificationMessage, 'userId'>) {
    const unique = [...new Set(userIds)];
    if (!unique.length) return;
    const users = await this.prisma.user.findMany({ where: { id: { in: unique }, isActive: true }, select: { id: true, notificationPrefs: true } });
    for (const u of users) {
      const prefs = { ...DEFAULT_PREFS, ...((u.notificationPrefs as Record<string, boolean>) ?? {}) };
      if (!prefs[msg.type]) continue;
      for (const p of this.providers) {
        await p.send({ ...msg, userId: u.id }).catch((e) => this.logger.warn(`${p.channel} delivery failed: ${(e as Error).message}`));
      }
    }
  }

  list(userId: string, unreadOnly: boolean) {
    return this.prisma.notification.findMany({
      where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  unreadCount(userId: string) {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  markRead(userId: string, ids?: string[]) {
    return this.prisma.notification.updateMany({ where: { userId, readAt: null, ...(ids?.length ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  }
}
