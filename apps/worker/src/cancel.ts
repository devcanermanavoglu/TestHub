import { CHANNELS } from '@testhub/shared-types';
import { redisSub } from './context';
import { killSandbox } from './runner-client';

const active = new Map<string, { cancelled: boolean; children: Set<string> }>();

export function registerRun(executionId: string) {
  const entry = { cancelled: false, children: new Set<string>() };
  active.set(executionId, entry);
  return {
    cancelled: () => entry.cancelled,
    addChild: (id: string) => entry.children.add(id),
    done: () => active.delete(executionId),
  };
}

export function requestCancel(executionId: string) {
  const entry = active.get(executionId);
  if (!entry) return false;
  entry.cancelled = true;
  void killSandbox(executionId);
  entry.children.forEach((c) => requestCancel(c));
  return true;
}

export async function listenForCancels() {
  await redisSub.subscribe(CHANNELS.cancel);
  redisSub.on('message', (channel, msg) => {
    if (channel !== CHANNELS.cancel) return;
    try {
      requestCancel((JSON.parse(msg) as { executionId: string }).executionId);
    } catch {
      /* ignore */
    }
  });
}

export const activeCount = () => active.size;
