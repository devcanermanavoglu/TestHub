import { Module } from '@nestjs/common';
import { PlaywrightController } from './playwright.controller';
import { PlaywrightService } from './playwright.service';
import { TestRepositoriesModule } from '../test-repositories/test-repositories.module';

@Module({ imports: [TestRepositoriesModule], controllers: [PlaywrightController], providers: [PlaywrightService] })
export class PlaywrightModule {}
