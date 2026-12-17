import { Controller, Get, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { config } from './common/infra/config';
import { InfraModule } from './common/infra/infra.module';
import { PrismaService } from './common/infra/prisma.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { Public } from './common/decorators';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { RolesModule } from './modules/roles/roles.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { TestRepositoriesModule } from './modules/test-repositories/test-repositories.module';
import { PlaywrightModule } from './modules/playwright/playwright.module';
import { PostmanModule } from './modules/postman/postman.module';
import { TestSuitesModule } from './modules/test-suites/test-suites.module';
import { EnvironmentsModule } from './modules/environments/environments.module';
import { ExecutionsModule } from './modules/executions/executions.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ArtifactsModule } from './modules/artifacts/artifacts.module';
import { SchedulesModule } from './modules/schedules/schedules.module';
import { QueuesModule } from './modules/queues/queues.module';
import { WorkersModule } from './modules/workers/workers.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { PerformanceModule } from './modules/performance/performance.module';
import { RecorderModule } from './modules/recorder/recorder.module';
import { OpenApiModule } from './modules/openapi/openapi.module';
import { AiTestingModule } from './modules/ai-testing/ai-testing.module';

@Controller({ path: 'health', version: '1' })
class HealthController {
  constructor(private readonly prisma: PrismaService) {}
  @Public()
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date().toISOString() };
  }
}

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: config.LOG_LEVEL,
        // Correlation id: honour an incoming X-Request-Id or create one; echoed back on the response.
        genReqId: (req, res) => {
          const id = (req.headers['x-request-id'] as string | undefined)?.slice(0, 64) || randomUUID();
          res.setHeader('X-Request-Id', id);
          return id;
        },
        redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'], censor: '[redacted]' },
        autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false },
        customProps: () => ({ svc: 'api' }),
      },
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    ScheduleModule.forRoot(),
    InfraModule,
    QueuesModule,
    AuditLogsModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    RolesModule,
    ProjectsModule,
    TestRepositoriesModule,
    PlaywrightModule,
    PostmanModule,
    OpenApiModule,
    AiTestingModule,
    PerformanceModule,
    RecorderModule,
    TestSuitesModule,
    EnvironmentsModule,
    ExecutionsModule,
    ReportsModule,
    ArtifactsModule,
    SchedulesModule,
    WorkersModule,
    AnalyticsModule,
    DashboardModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
