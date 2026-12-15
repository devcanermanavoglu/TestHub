import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators';
import { QueuesService } from './queues.service';

@ApiTags('queues')
@Controller({ path: 'queues', version: '1' })
export class QueuesController {
  constructor(private readonly queues: QueuesService) {}

  @Get('stats')
  @RequirePermissions('workers:read')
  stats() {
    return this.queues.stats();
  }

  @Get('jobs')
  @RequirePermissions('workers:read')
  jobs() {
    return this.queues.recentJobs();
  }
}
