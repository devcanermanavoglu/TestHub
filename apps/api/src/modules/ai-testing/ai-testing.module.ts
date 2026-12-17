import { Module } from '@nestjs/common';
import { AiTestingController } from './ai-testing.controller';
import { AiTestingService } from './ai-testing.service';
import { NotificationsModule } from '../notifications/notifications.module';

/** AI-assisted test design. Self-contained: remove this module (and its AppModule import) to drop the feature. */
@Module({ imports: [NotificationsModule], controllers: [AiTestingController], providers: [AiTestingService] })
export class AiTestingModule {}
