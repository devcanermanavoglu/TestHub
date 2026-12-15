import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

/** Thin holder for the Socket.IO server so services can emit without depending on the gateway. */
@Injectable()
export class RealtimeEmitter {
  server: Server | null = null;

  toUser(userId: string, event: string, data: unknown) {
    this.server?.to(`user:${userId}`).emit(event, data);
  }
  toExecution(executionId: string, event: string, data: unknown) {
    this.server?.to(`execution:${executionId}`).emit(event, data);
  }
  /** Project activity goes to members' project room and to admins. */
  toProject(projectId: string, event: string, data: unknown) {
    this.server?.to([`project:${projectId}`, 'admins']).emit(event, data);
  }
}
