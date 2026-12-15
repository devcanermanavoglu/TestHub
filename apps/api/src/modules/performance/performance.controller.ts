import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Prisma } from '@testhub/database';
import {
  checkLimits,
  generateK6Script,
  hostAllowed,
  PERF_TEST_TYPES,
  perfConfigSchema,
  perfLimitsSchema,
} from '@testhub/shared-types';
import { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { AccessService } from '../../common/infra/access.service';
import { PrismaService } from '../../common/infra/prisma.service';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import type { AuthUser } from '../../common/types';
import { QueuesService } from '../queues/queues.service';

const definition = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional(),
  testType: z.enum(PERF_TEST_TYPES),
  config: perfConfigSchema,
});
const runInput = z.object({
  environmentId: z.string().uuid().optional(),
  confirmProtected: z.boolean().optional(),
  confirmMutating: z.boolean().optional(),
});
const limitsKey = 'performance.limits';
const live = ['PENDING', 'QUEUED', 'PREPARING', 'RUNNING'] as const;

@Controller({ version: '1' })
export class PerformanceController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: AccessService,
    private readonly queues: QueuesService,
  ) {}

  private async test(
    user: AuthUser,
    id: string,
    permission: 'tests:read' | 'tests:write' | 'executions:run',
  ) {
    const result = await this.db.performanceTest.findFirst({
      where: { id, deletedAt: null },
      include: { project: { select: { allowedHosts: true } } },
    });
    if (!result) throw new NotFoundException('Performance test not found');
    await this.access.assertProject(user, result.projectId, permission);
    return result;
  }

  @Get('performance/limits')
  async limits() {
    return perfLimitsSchema.parse(
      (await this.db.systemSetting.findUnique({ where: { key: limitsKey } }))?.value ?? {},
    );
  }

  @Put('performance/limits')
  @RequirePermissions('settings:manage')
  async setLimits(@Body(new ZodPipe(perfLimitsSchema)) value: z.infer<typeof perfLimitsSchema>) {
    await this.db.systemSetting.upsert({
      where: { key: limitsKey },
      create: { key: limitsKey, value },
      update: { value },
    });
    return value;
  }

  @Get('projects/:projectId/performance')
  async list(@CurrentUser() user: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    await this.access.assertProject(user, projectId, 'tests:read');
    return this.db.performanceTest.findMany({
      where: { projectId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
    });
  }

  @Get('performance/:id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const test = await this.test(user, id, 'tests:read');
    const [version, runs] = await Promise.all([
      this.db.performanceTestVersion.findUniqueOrThrow({
        where: { testId_version: { testId: id, version: test.currentVersion } },
      }),
      this.db.execution.findMany({
        where: { kind: 'K6', projectId: test.projectId, plan: { path: ['testId'], equals: id } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, runNumber: true, status: true, createdAt: true },
      }),
    ]);
    return { ...test, version, runs };
  }

  @Post('projects/:projectId/performance')
  async create(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodPipe(definition)) dto: z.infer<typeof definition>,
  ) {
    await this.access.assertProject(user, projectId, 'tests:write');
    const { config, ...data } = dto;
    return this.db.performanceTest.create({
      data: {
        ...data,
        projectId,
        createdById: user.id,
        mode: 'BUILDER',
        versions: {
          create: {
            version: 1,
            config,
            script: generateK6Script(config, { name: dto.name, type: dto.testType }),
            createdById: user.id,
          },
        },
      },
    });
  }

  @Put('performance/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(definition)) dto: z.infer<typeof definition>,
  ) {
    await this.test(user, id, 'tests:write');
    const { config, ...data } = dto;
    return this.db.$transaction(async (tx) => {
      const test = await tx.performanceTest.update({
        where: { id, deletedAt: null },
        data: { ...data, currentVersion: { increment: 1 } },
      });
      await tx.performanceTestVersion.create({
        data: {
          testId: id,
          version: test.currentVersion,
          config,
          script: generateK6Script(config, { name: dto.name, type: dto.testType }),
          createdById: user.id,
        },
      });
      return test;
    });
  }

  @Delete('performance/:id')
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.test(user, id, 'tests:write');
    await this.db.performanceTest.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  @Post('performance/:id/run')
  async run(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(runInput)) input: z.infer<typeof runInput>,
  ) {
    const test = await this.test(user, id, 'executions:run');
    const env = input.environmentId
      ? await this.db.environment.findFirst({
          where: { id: input.environmentId, projectId: test.projectId, deletedAt: null },
        })
      : null;
    if (input.environmentId && !env) throw new NotFoundException('Environment not found');
    const version = await this.db.performanceTestVersion.findUniqueOrThrow({
      where: { testId_version: { testId: id, version: test.currentVersion } },
    });
    const cfg = perfConfigSchema.parse(version.config);
    for (const step of cfg.scenarios.flatMap((scenario) => scenario.steps)) {
      const authority = /^https?:\/\/([^/?#]+)/i.exec(step.url)?.[1];
      const target =
        authority && !/[{}\\%]/.test(authority) && URL.canParse(step.url) ? new URL(step.url) : null;
      if (
        !target ||
        !['http:', 'https:'].includes(target.protocol) ||
        target.username ||
        target.password ||
        !hostAllowed(target.hostname, test.project.allowedHosts)
      ) {
        throw new BadRequestException(
          'Each step needs an HTTP(S) URL with a literal hostname in the project allowlist',
        );
      }
      if (step.headers.some(({ key }) => /^(host|proxy-authorization|proxy-connection)$/i.test(key.trim())))
        throw new BadRequestException('Proxy and Host headers are controlled by the platform');
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(step.method) && !input.confirmMutating)
        throw new BadRequestException('Confirm requests that modify data');
    }
    let execution;
    try {
      execution = await this.db.$transaction(
        async (tx) => {
          const limits = perfLimitsSchema.parse(
            (await tx.systemSetting.findUnique({ where: { key: limitsKey } }))?.value ?? {},
          );
          const errors = checkLimits(cfg, limits);
          if (errors.length) throw new BadRequestException(errors);
          if (
            env?.isProtected &&
            (!limits.allowProtected || !input.confirmProtected || !this.access.isAdmin(user))
          )
            throw new ForbiddenException(
              'Protected environment requires admin approval and enabled performance limits',
            );
          const count = await tx.execution.count({ where: { kind: 'K6', status: { in: [...live] } } });
          if (count >= limits.maxConcurrent) throw new ConflictException('Performance run limit reached');
          return tx.execution.create({
            data: {
              projectId: test.projectId,
              kind: 'K6',
              name: test.name,
              status: 'QUEUED',
              queuedAt: new Date(),
              triggeredById: user.id,
              environmentId: env?.id,
              environmentName: env?.name,
              plan: { testId: id, version: version.version, limits },
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')
        throw new ConflictException('A performance run was queued concurrently. Try again.');
      throw error;
    }
    try {
      await this.queues.enqueueExecution(execution.id, undefined, 'K6');
    } catch (error) {
      await this.db.execution.updateMany({
        where: { id: execution.id, status: 'QUEUED' },
        data: {
          status: 'ERROR',
          finishedAt: new Date(),
          failureCategory: 'INFRASTRUCTURE',
          errorMessage: 'Could not queue performance run',
        },
      });
      throw error;
    }
    return execution;
  }

  private async runScope(user: AuthUser, id: string) {
    const execution = await this.db.execution.findFirst({
      where: { id, kind: 'K6' },
      select: { id: true, name: true, projectId: true, status: true, errorMessage: true, createdAt: true },
    });
    if (!execution) throw new NotFoundException('Performance run not found');
    await this.access.assertProject(user, execution.projectId, 'executions:read');
    return execution;
  }

  @Get('performance/compare/:baseline/:candidate')
  async compare(
    @CurrentUser() user: AuthUser,
    @Param('baseline', ParseUUIDPipe) baseline: string,
    @Param('candidate', ParseUUIDPipe) candidate: string,
  ) {
    const [beforeRun, afterRun] = await Promise.all([
      this.runScope(user, baseline),
      this.runScope(user, candidate),
    ]);
    if (beforeRun.projectId !== afterRun.projectId)
      throw new BadRequestException('Select runs from the same project');
    const [before, after] = await Promise.all(
      [baseline, candidate].map((executionId) =>
        this.db.performanceSummary.findUnique({
          where: { executionId },
          select: {
            configFingerprint: true,
            totalRequests: true,
            failedRequests: true,
            rps: true,
            p95: true,
            p99: true,
          },
        }),
      ),
    );
    if (!before || !after) throw new ConflictException('Both runs need a completed performance summary');
    const keys = ['totalRequests', 'failedRequests', 'rps', 'p95', 'p99'] as const;
    return {
      sameConfiguration: before.configFingerprint === after.configFingerprint,
      baseline: before,
      candidate: after,
      delta: Object.fromEntries(keys.map((key) => [key, after[key] - before[key]])),
    };
  }

  @Get('performance/runs/:id')
  async report(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('after') after?: string,
  ) {
    const execution = await this.runScope(user, id);
    const cursor = after && /^\d+$/.test(after) ? BigInt(after) : 0n;
    const [summary, buckets] = await Promise.all([
      this.db.performanceSummary.findUnique({ where: { executionId: id } }),
      this.db.performanceMetricBucket.findMany({
        where: { executionId: id, id: { gt: cursor } },
        orderBy: { id: after ? 'asc' : 'desc' },
        take: 2000,
      }),
    ]);
    return {
      execution,
      summary: summary && {
        ...summary,
        dataSent: Number(summary.dataSent),
        dataReceived: Number(summary.dataReceived),
      },
      buckets: (after ? buckets : buckets.reverse()).map((bucket) => ({
        ...bucket,
        id: String(bucket.id),
        dataSent: Number(bucket.dataSent),
        dataReceived: Number(bucket.dataReceived),
      })),
    };
  }
}
