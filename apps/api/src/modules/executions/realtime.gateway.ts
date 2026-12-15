import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { parse as parseCookie } from 'cookie';
import type { Server, Socket } from 'socket.io';
import { WS } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { config } from '../../common/infra/config';
import { ACCESS_COOKIE } from '../../common/constants';
import type { AuthUser } from '../../common/types';
import { resolveUser, JwtPayload } from '../auth/jwt.strategy';
import { RealtimeEmitter } from './realtime.emitter';

const MAX_SNAPSHOT_LOGS = 5000;

@WebSocketGateway({ path: '/socket.io', cors: { origin: config.CORS_ORIGIN, credentials: true } })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger('Realtime');

  constructor(
    private readonly emitter: RealtimeEmitter,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  afterInit(server: Server) {
    this.emitter.server = server;
    // Authenticate the handshake with the same HttpOnly access cookie the REST API uses.
    server.use(async (socket, next) => {
      try {
        const token = parseCookie(socket.handshake.headers.cookie ?? '')[ACCESS_COOKIE];
        if (!token) return next(new Error('unauthorized'));
        const payload = this.jwt.verify<JwtPayload>(token, { secret: config.JWT_ACCESS_SECRET });
        const user = await resolveUser(this.prisma, payload);
        if (!user) return next(new Error('unauthorized'));
        socket.data.user = user;
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
  }

  async handleConnection(socket: Socket) {
    const user = socket.data.user as AuthUser | undefined;
    if (!user) return socket.disconnect(true);
    await socket.join(`user:${user.id}`);
    const ids = await this.access.accessibleProjectIds(user);
    if (ids === null) await socket.join('admins');
    else for (const id of ids) await socket.join(`project:${id}`);
  }

  /**
   * Join an execution's live room and get everything missed since `afterSeq`.
   * Join happens before the DB read so no line can fall in the gap; clients dedupe by seq.
   */
  @SubscribeMessage(WS.subscribe)
  async subscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { executionId?: string; afterSeq?: number }) {
    const user = socket.data.user as AuthUser;
    const id = body?.executionId;
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) return { error: 'invalid execution id' };
    const ex = await this.prisma.execution.findUnique({
      where: { id },
      include: { triggeredBy: { select: { id: true, name: true } }, project: { select: { id: true, name: true } } },
    });
    if (!ex) return { error: 'not found' };
    try {
      await this.access.assertProject(user, ex.projectId, 'executions:read');
    } catch {
      return { error: 'not found' };
    }
    await socket.join(`execution:${id}`);
    const afterSeq = Number(body.afterSeq ?? 0) || 0;
    const logs = await this.prisma.executionLog.findMany({
      where: { executionId: id, seq: { gt: afterSeq } },
      orderBy: { seq: 'asc' },
      take: MAX_SNAPSHOT_LOGS,
      select: { seq: true, ts: true, level: true, stream: true, message: true },
    });
    const children = await this.prisma.execution.findMany({
      where: { parentId: id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, kind: true, status: true, total: true, passed: true, failed: true, skipped: true, durationMs: true },
    });
    return { execution: ex, children, logs, truncated: logs.length === MAX_SNAPSHOT_LOGS };
  }

  @SubscribeMessage(WS.unsubscribe)
  async unsubscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { executionId?: string }) {
    if (body?.executionId) await socket.leave(`execution:${body.executionId}`);
    return { ok: true };
  }
}
