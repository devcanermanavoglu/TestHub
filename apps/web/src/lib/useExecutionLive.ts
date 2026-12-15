import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WS } from '@testhub/shared-types';
import { getSocket } from './socket';
import type { ExecutionDetail, LogLine } from './types';

const MAX_LINES = 50_000;

type Progress = { executionId: string; total: number; completed: number; passed: number; failed: number; skipped: number; currentTest?: string | null };
type Status = { executionId: string; parentId?: string | null; status: string; finished?: boolean };

/**
 * Live monitor for one execution over Socket.IO.
 * Subscribing joins the room first and then returns every log line after `afterSeq`, so reconnects resume without gaps;
 * lines are de-duplicated by seq.
 */
export function useExecutionLive(executionId: string | undefined) {
  const qc = useQueryClient();
  const [lines, setLines] = useState<LogLine[]>([]);
  const [connected, setConnected] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const lastSeq = useRef(0);
  const pending = useRef<LogLine[]>([]);

  useEffect(() => {
    if (!executionId) return;
    const s = getSocket();
    lastSeq.current = 0;
    pending.current = [];
    setLines([]);
    setTruncated(false);
    let itemTimer: ReturnType<typeof setTimeout> | null = null;

    const push = (incoming: LogLine[]) => {
      const fresh = incoming.filter((l) => l.seq > lastSeq.current);
      if (!fresh.length) return;
      lastSeq.current = fresh[fresh.length - 1]!.seq;
      pending.current.push(...fresh);
    };
    // Batch renders: logs can arrive at hundreds of lines per second.
    const flush = setInterval(() => {
      if (!pending.current.length) return;
      const batch = pending.current;
      pending.current = [];
      setLines((prev) => {
        const next = prev.concat(batch);
        return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
      });
    }, 100);

    const patch = (fields: Partial<ExecutionDetail>) => qc.setQueryData<ExecutionDetail>(['execution', executionId], (old) => (old ? { ...old, ...fields } : old));
    const subscribe = () => {
      s.emit(WS.subscribe, { executionId, afterSeq: lastSeq.current }, (res: { error?: string; logs?: LogLine[]; truncated?: boolean }) => {
        if (res?.error) return;
        if (res.truncated) setTruncated(true);
        push(res.logs ?? []);
        // Snapshot may contain status changes we missed while disconnected.
        void qc.invalidateQueries({ queryKey: ['execution', executionId] });
        void qc.invalidateQueries({ queryKey: ['execution-items', executionId] });
      });
    };
    const onConnect = () => {
      setConnected(true);
      subscribe();
    };
    const onDisconnect = () => setConnected(false);
    const onLogs = (e: { executionId: string; lines: LogLine[] }) => e.executionId === executionId && push(e.lines);
    const onProgress = (e: Progress) => {
      if (e.executionId !== executionId) {
        // child of a suite: refresh child counters
        void qc.invalidateQueries({ queryKey: ['execution', executionId] });
        return;
      }
      patch({ total: e.total, completed: e.completed, passed: e.passed, failed: e.failed, skipped: e.skipped, currentTest: e.currentTest ?? null });
    };
    const onStatus = (e: Status) => {
      if (e.executionId === executionId) patch({ status: e.status as ExecutionDetail['status'] });
      if (e.finished || e.executionId !== executionId) {
        void qc.invalidateQueries({ queryKey: ['execution', executionId] });
        void qc.invalidateQueries({ queryKey: ['execution-items', executionId] });
        void qc.invalidateQueries({ queryKey: ['execution-artifacts', executionId] });
      }
    };
    const onItem = () => {
      itemTimer ??= setTimeout(() => {
        itemTimer = null;
        void qc.invalidateQueries({ queryKey: ['execution-items', executionId] });
      }, 1000);
    };

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on(WS.logs, onLogs);
    s.on(WS.progress, onProgress);
    s.on(WS.status, onStatus);
    s.on(WS.item, onItem);
    if (s.connected) onConnect();
    return () => {
      clearInterval(flush);
      if (itemTimer) clearTimeout(itemTimer);
      s.emit(WS.unsubscribe, { executionId });
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off(WS.logs, onLogs);
      s.off(WS.progress, onProgress);
      s.off(WS.status, onStatus);
      s.off(WS.item, onItem);
    };
  }, [executionId, qc]);

  return { lines, connected, truncated };
}
