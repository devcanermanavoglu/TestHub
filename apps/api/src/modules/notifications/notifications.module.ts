import { Global, Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { InAppNotificationProvider } from './in-app.provider';
import { NOTIFICATION_PROVIDERS } from './notification-provider';
import { RealtimeModule } from '../executions/realtime.module';

@Global()
@Module({
  imports: [RealtimeModule],
  providers: [
    NotificationsService,
    InAppNotificationProvider,
    // Add EmailProvider / SlackProvider / TeamsProvider / WebhookProvider here.
    { provide: NOTIFICATION_PROVIDERS, useFactory: (inApp: InAppNotificationProvider) => [inApp], inject: [InAppNotificationProvider] },
  ],
  controllers: [NotificationsController],
  exports: [NotificationsService],
})
export class NotificationsModule {}
