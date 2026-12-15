import { Injectable } from '@nestjs/common';
import { WS } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { RealtimeEmitter } from '../executions/realtime.emitter';
import type { NotificationMessage, NotificationProvider } from './notification-provider';

@Injectable()
export class InAppNotificationProvider implements NotificationProvider {
  readonly channel = 'in-app';
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEmitter,
  ) {}

  async send(msg: NotificationMessage) {
    const n = await this.prisma.notification.create({ data: msg });
    this.realtime.toUser(msg.userId, WS.notification, n);
  }
}
