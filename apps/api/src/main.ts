import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { dirname, join } from 'node:path';
import express from 'express';
import { config } from './common/infra/config';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: false, // API + Swagger UI; the SPA sets its own CSP
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(cookieParser());
  // OpenAPI documents and k6 scripts are posted as JSON text.
  app.useBodyParser('json', { limit: '25mb' });
  app.enableCors({ origin: config.CORS_ORIGIN.split(','), credentials: true });
  app.setGlobalPrefix('api', { exclude: ['trace-viewer/(.*)'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();

  // Self-hosted Playwright trace viewer (same origin, so it can fetch authenticated trace artifacts).
  try {
    const pwCore = dirname(require.resolve('playwright-core/package.json'));
    app.use('/trace-viewer', express.static(join(pwCore, 'lib/vite/traceViewer'), { maxAge: '1d' }));
  } catch {
    /* playwright-core not installed: trace download still works */
  }

  const doc = new DocumentBuilder()
    .setTitle('TestHub API')
    .setDescription('Centralized Playwright & Postman test automation platform')
    .setVersion('1.0')
    .addCookieAuth('th_access')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: 'api/docs-json' });

  await app.listen(config.PORT, '0.0.0.0');
}
void bootstrap();
