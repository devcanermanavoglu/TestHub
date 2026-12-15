import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { RealtimeEmitter } from './realtime.emitter';
import { RealtimeGateway } from './realtime.gateway';

@Module({ imports: [JwtModule.register({})], providers: [RealtimeEmitter, RealtimeGateway], exports: [RealtimeEmitter] })
export class RealtimeModule {}
