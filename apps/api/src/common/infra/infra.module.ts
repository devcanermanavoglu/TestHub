import { Global, Module } from '@nestjs/common';
import IORedis from 'ioredis';
import { createStorage, SecretCipher } from '@testhub/shared-config';
import { config } from './config';
import { PrismaService } from './prisma.service';
import { AccessService } from './access.service';
import { REDIS, REDIS_SUB, STORAGE, CIPHER } from '../constants';

@Global()
@Module({
  providers: [
    PrismaService,
    AccessService,
    { provide: REDIS, useFactory: () => new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null }) },
    { provide: REDIS_SUB, useFactory: () => new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null }) },
    { provide: STORAGE, useFactory: () => createStorage(config) },
    { provide: CIPHER, useFactory: () => new SecretCipher(config.ENCRYPTION_KEY) },
  ],
  exports: [PrismaService, AccessService, REDIS, REDIS_SUB, STORAGE, CIPHER],
})
export class InfraModule {}
