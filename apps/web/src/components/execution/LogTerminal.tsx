import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Download, Search } from 'lucide-react';
import { Button, cn, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tooltip } from '@testhub/ui';
import type { LogLine } from '@/lib/types';
import { stripAnsi } from '@/lib/format';

const ROW = 18;

const tone = (l: LogLine) =>
  l.level === 'error' || l.stream === 'stderr' ? 'text-red-400' : l.level === 'warn' ? 'text-amber-400' : l.stream === 'system' ? 'text-indigo-300' : /✓|passed/i.test(l.message) ? 'text-green-400' : /✘|failed/i.test(l.message) ? 'text-red-400' : 'text-zinc-300';

/** Virtualised terminal view: only visible rows are rendered, so 50k lines stay smooth. */
export function LogTerminal({ lines, onDownload, connected, live, truncated }: { lines: LogLine[]; onDownload: () => void; connected: boolean; live: boolean; truncated?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState('all');
  const [view, setView] = useState({ top: 0, height: 400 });

  const filtered = useMemo(() => {
    const s = search.toLowerCase();
    return lines
      .map((l) => ({ ...l, text: stripAnsi(l.message) }))
      .filter((l) => (level === 'all' || (level === 'errors' ? l.level === 'error' || l.stream === 'stderr' : l.stream === level)) && (!s || l.text.toLowerCase().includes(s)));
  }, [lines, search, level]);

  useEffect(() => {
    const el = ref.current;
    if (el && follow) el.scrollTop = el.scrollHeight;
  }, [filtered.length, follow]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, height: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const start = Math.max(0, Math.floor(view.top / ROW) - 20);
  const end = Math.min(filtered.length, Math.ceil((view.top + view.height) / ROW) + 20);

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-md border border-border bg-[#0b0b0e]">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-2 py-1.5">
        <span className={cn('flex items-center gap-1.5 text-xs', connected ? 'text-green-400' : 'text-amber-400')} role="status">
          <span className={cn('size-2 rounded-full', connected ? 'bg-green-400' : 'bg-amber-400', live && connected && 'animate-pulse')} />
          {connected ? (live ? 'Live' : 'Connected') : 'Reconnecting…'}
        </span>
        <span className="text-xs text-zinc-500">{lines.length.toLocaleString()} lines</span>
        {truncated && <span className="text-xs text-amber-400">(showing latest lines — download for the full log)</span>}
        <div className="relative ml-auto w-56">
          <Search className="absolute left-2 top-1.5 size-3.5 text-zinc-500" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter log…" className="h-6 border-zinc-700 bg-transparent pl-7 text-xs text-zinc-200" aria-label="Filter log" />
        </div>
        <Select value={level} onValueChange={setLevel}>
          <SelectTrigger className="h-6 w-28 border-zinc-700 text-xs text-zinc-200" aria-label="Log stream">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="stdout">stdout</SelectItem>
            <SelectItem value="stderr">stderr</SelectItem>
            <SelectItem value="system">system</SelectItem>
            <SelectItem value="errors">errors</SelectItem>
          </SelectContent>
        </Select>
        <Tooltip content={follow ? 'Auto-scroll on' : 'Auto-scroll off'}>
          <Button size="icon-sm" variant="ghost" className={cn('text-zinc-400', follow && 'text-primary')} onClick={() => setFollow((f) => !f)} aria-pressed={follow} aria-label="Auto-scroll">
            <ArrowDownToLine />
          </Button>
        </Tooltip>
        <Tooltip content="Download full log">
          <Button size="icon-sm" variant="ghost" className="text-zinc-400" onClick={onDownload} aria-label="Download log">
            <Download />
          </Button>
        </Tooltip>
      </div>
      <div
        ref={ref}
        className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[18px]"
        onScroll={(e) => {
          const el = e.currentTarget;
          setView({ top: el.scrollTop, height: el.clientHeight });
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < ROW * 2;
          if (atBottom !== follow) setFollow(atBottom);
        }}
        role="log"
        aria-live="off"
        tabIndex={0}
      >
        <div style={{ height: filtered.length * ROW, position: 'relative' }}>
          {filtered.slice(start, end).map((l, i) => (
            <div key={l.seq} className="absolute left-0 right-0 flex whitespace-pre px-2 hover:bg-white/5" style={{ top: (start + i) * ROW, height: ROW }}>
              <span className="mr-3 w-20 shrink-0 select-none text-zinc-600">{new Date(l.ts).toLocaleTimeString(undefined, { hour12: false })}</span>
              <span className={tone(l)}>{l.text}</span>
            </div>
          ))}
        </div>
        {!filtered.length && <p className="p-3 text-xs text-zinc-500">{lines.length ? 'No lines match the filter.' : 'Waiting for output…'}</p>}
      </div>
    </div>
  );
}
