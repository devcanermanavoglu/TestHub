import { io, type Socket } from 'socket.io-client';

let socket: Socket | null = null;

/** One shared Socket.IO connection, authenticated by the HttpOnly access cookie (same origin). */
export function getSocket(): Socket {
  socket ??= io({ path: '/socket.io', withCredentials: true, transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 });
  return socket;
}

export function closeSocket() {
  socket?.close();
  socket = null;
}
