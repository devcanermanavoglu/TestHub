import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUES } from '@testhub/shared-types';
import { config } from '../../common/infra/config';
import { QueuesService } from './queues.service';
import { QueuesController } from './queues.controller';

const url = new URL(config.REDIS_URL);

@Global()
@Module({
  imports: [
    BullModule.forRoot({
      connection: { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, username: url.username || undefined, maxRetriesPerRequest: null },
    }),
    BullModule.registerQueue({ name: QUEUES.executions }, { name: QUEUES.performance }, { name: QUEUES.discovery }, { name: QUEUES.schedules }),
  ],
  providers: [QueuesService],
  controllers: [QueuesController],
  exports: [BullModule, QueuesService],
})
export class QueuesModule {}
