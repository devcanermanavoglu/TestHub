import { Module } from '@nestjs/common';
import { TestRepositoriesController } from './test-repositories.controller';
import { TestRepositoriesService } from './test-repositories.service';
import { RepositoryWriter } from './repository-writer.service';

@Module({
  controllers: [TestRepositoriesController],
  providers: [TestRepositoriesService, RepositoryWriter],
  exports: [TestRepositoriesService, RepositoryWriter],
})
export class TestRepositoriesModule {}
