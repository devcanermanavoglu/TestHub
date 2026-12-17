import { Module } from '@nestjs/common';
import { AiTestingController } from './ai-testing.controller';
import { AiTestingService } from './ai-testing.service';

/** AI-assisted test design. Self-contained: remove this module (and its AppModule import) to drop the feature. */
@Module({ controllers: [AiTestingController], providers: [AiTestingService] })
export class AiTestingModule {}
