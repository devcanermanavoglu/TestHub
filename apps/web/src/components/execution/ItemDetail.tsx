import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Download, ExternalLink, Film, Image, Paperclip, XCircle } from 'lucide-react';
import { Badge, Button, cn, Tabs, TabsContent, TabsList, TabsTrigger } from '@testhub/ui';
import { apiUrl } from '@/lib/api';
import { bytes, duration, stripAnsi } from '@/lib/format';
import type { ExecutionItem, Step } from '@/lib/types';
import { MethodBadge, StatusBadge } from '../status';

function StepTree({ steps, depth = 0 }: { steps: Step[]; depth?: number }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  return (
    <ul>
      {steps.map((s, i) => (
        <li key={i}>
          <div className="flex items-center gap-1.5 py-0.5 text-xs" style={{ paddingLeft: depth * 14 }}>
            {s.steps.length ? (
              <button
                aria-label={open.has(i) ? 'Collapse step' : 'Expand step'}
                onClick={() =>
                  setOpen((o) => {
                    const n = new Set(o);
                    if (n.has(i)) n.delete(i);
                    else n.add(i);
                    return n;
                  })
                }
              >
                {open.has(i) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              </button>
            ) : (
              <span className="w-3" />
            )}
            {s.error ? <XCircle className="size-3 text-destructive" aria-label="failed" /> : <CheckCircle2 className="size-3 text-success" aria-label="passed" />}
            <span className={cn('flex-1 truncate', s.category === 'hook' || s.category === 'fixture' ? 'text-muted-foreground' : '')}>{s.title}</span>
            {s.location && <span className="font-mono text-[10px] text-muted-foreground">{s.location.file.split('/').pop()}:{s.location.line}</span>}
            <span className="w-14 text-right tabular-nums text-muted-foreground">{duration(s.duration)}</span>
          </div>
          {s.error && <p className="ml-8 whitespace-pre-wrap font-mono text-[11px] text-destructive">{stripAnsi(s.error)}</p>}
          {open.has(i) && <StepTree steps={s.steps} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

function ArtifactView({ a }: { a: ExecutionItem['artifacts'][number] }) {
  const url = apiUrl(`/artifacts/${a.id}`);
  if (a.type === 'screenshot')
    return (
      <figure className="space-y-1">
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={`Screenshot ${a.name}`} loading="lazy" className="max-h-96 rounded-md border border-border" />
        </a>
        <figcaption className="text-xs text-muted-foreground">
          {a.name} {a.attempt != null && `· attempt ${a.attempt + 1}`}
        </figcaption>
      </figure>
    );
  if (a.type === 'video')
    return (
      <figure className="space-y-1">
        <video src={url} controls preload="metadata" className="max-h-96 rounded-md border border-border" aria-label={`Video ${a.name}`} />
        <figcaption className="text-xs text-muted-foreground">{a.name}</figcaption>
      </figure>
    );
  if (a.type === 'trace') {
    const traceUrl = `${location.origin}${url}?download=true`;
    return (
      <div className="flex items-center gap-2 text-sm">
        <Paperclip className="size-4 text-muted-foreground" />
        <span className="flex-1 truncate">
          {a.name} <span className="text-xs text-muted-foreground">({bytes(a.size)})</span>
        </span>
        <Button size="sm" variant="outline" asChild>
          <a href={`/trace-viewer/?trace=${encodeURIComponent(traceUrl)}`} target="_blank" rel="noreferrer">
            <ExternalLink /> Open trace viewer
          </a>
        </Button>
        <Button size="sm" variant="ghost" asChild>
          <a href={`${url}?download=true`}>
            <Download /> Download
          </a>
        </Button>
      </div>
    );
  }
  return (
    <a href={`${url}?download=true`} className="flex items-center gap-2 text-sm hover:underline">
      <Paperclip className="size-4 text-muted-foreground" /> {a.name} <span className="text-xs text-muted-foreground">({bytes(a.size)})</span>
    </a>
  );
}

function HttpBlock({ title, headers, body }: { title: React.ReactNode; headers: { key: string; value: string }[]; body: string }) {
  let pretty = body;
  try {
    pretty = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    /* not JSON */
  }
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium">{title}</div>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">Headers ({headers.length})</summary>
        <table className="mt-1 w-full font-mono text-[11px]">
          <tbody>
            {headers.map((h, i) => (
              <tr key={i}>
                <td className="pr-3 align-top text-muted-foreground">{h.key}</td>
                <td className="break-all">{h.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {body && <pre className="max-h-80 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px]">{pretty}</pre>}
    </div>
  );
}

export function ItemDetail({ item }: { item: ExecutionItem }) {
  const last = item.attempts[item.attempts.length - 1];
  const steps = last?.steps ?? [];
  const d = item.details ?? {};
  return (
    <div className="space-y-3 p-4">
      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{item.titlePath.slice(0, -1).join(' › ') || item.file}</div>
        <h3 className="font-medium">{item.name}</h3>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <StatusBadge status={item.status} />
          {item.isFlaky && <Badge variant="warning">flaky</Badge>}
          {item.projectName && <Badge variant="outline">{item.projectName}</Badge>}
          {item.retries > 0 && <Badge variant="outline">{item.retries} retr{item.retries === 1 ? 'y' : 'ies'}</Badge>}
          <span className="text-muted-foreground">{duration(item.durationMs)}</span>
          {item.file && (
            <span className="font-mono text-muted-foreground">
              {item.file}
              {item.line ? `:${item.line}` : ''}
            </span>
          )}
        </div>
      </div>

      {item.errorMessage && (
        <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3">
          <pre className="whitespace-pre-wrap break-words font-mono text-xs text-destructive">{stripAnsi(item.errorMessage)}</pre>
          {item.errorLocation?.snippet && <pre className="overflow-x-auto rounded bg-black/30 p-2 font-mono text-[11px] text-zinc-300">{stripAnsi(item.errorLocation.snippet)}</pre>}
          {item.errorStack && (
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">Stack trace</summary>
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">{stripAnsi(item.errorStack)}</pre>
            </details>
          )}
        </div>
      )}

      <Tabs defaultValue={item.kind === 'POSTMAN' ? 'http' : steps.length ? 'steps' : 'artifacts'}>
        <TabsList>
          {item.kind === 'PLAYWRIGHT' && <TabsTrigger value="steps">Steps</TabsTrigger>}
          {item.kind === 'POSTMAN' && <TabsTrigger value="http">Request / Response</TabsTrigger>}
          <TabsTrigger value="assertions">Assertions ({item.assertions.length})</TabsTrigger>
          <TabsTrigger value="artifacts">
            <Image /> Artifacts ({item.artifacts.length})
          </TabsTrigger>
          {item.attempts.length > 1 && <TabsTrigger value="attempts">Attempts ({item.attempts.length})</TabsTrigger>}
          {(d.stdout || d.stderr || d.console?.length) && <TabsTrigger value="output">Output</TabsTrigger>}
        </TabsList>
        <TabsContent value="steps" className="pt-2">
          {steps.length ? <StepTree steps={steps} /> : <p className="text-sm text-muted-foreground">No steps recorded.</p>}
        </TabsContent>
        <TabsContent value="http" className="space-y-3 pt-2">
          {d.request ? (
            <HttpBlock
              title={
                <span className="flex items-center gap-1 font-mono">
                  <MethodBadge method={d.request.method} /> <span className="break-all">{d.request.url}</span>
                </span>
              }
              headers={d.request.headers}
              body={d.request.body}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No request recorded (the request may not have been sent).</p>
          )}
          {d.response && (
            <HttpBlock
              title={
                <span>
                  Response <span className={d.response.code >= 400 ? 'text-destructive' : 'text-success'}>{d.response.code} {d.response.status}</span> · {duration(d.response.responseTime)} · {bytes(d.response.size)}
                </span>
              }
              headers={d.response.headers}
              body={d.response.body}
            />
          )}
        </TabsContent>
        <TabsContent value="assertions" className="pt-2">
          <ul className="space-y-1">
            {item.assertions.map((a) => (
              <li key={a.id} className="flex items-start gap-2 text-sm">
                {a.passed ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" aria-label="passed" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-label="failed" />}
                <span className="flex-1">
                  {a.name}
                  {a.message && !a.passed && <span className="block font-mono text-xs text-destructive">{a.message}</span>}
                </span>
                {a.iteration > 0 && <span className="text-xs text-muted-foreground">iter {a.iteration + 1}</span>}
              </li>
            ))}
            {!item.assertions.length && <li className="text-sm text-muted-foreground">No assertions.</li>}
          </ul>
        </TabsContent>
        <TabsContent value="artifacts" className="space-y-3 pt-2">
          {item.artifacts.map((a) => (
            <ArtifactView key={a.id} a={a} />
          ))}
          {!item.artifacts.length && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Film className="size-4" /> No artifacts for this result.
            </p>
          )}
        </TabsContent>
        <TabsContent value="attempts" className="space-y-2 pt-2">
          {item.attempts.map((a) => (
            <div key={a.id} className="rounded-md border border-border p-2">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">Attempt {a.attempt + 1}</span>
                <StatusBadge status={a.status} />
                <span className="text-xs text-muted-foreground">{duration(a.durationMs)}</span>
              </div>
              {a.errorMessage && <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-destructive">{stripAnsi(a.errorMessage)}</pre>}
            </div>
          ))}
        </TabsContent>
        <TabsContent value="output" className="space-y-2 pt-2">
          {d.console?.length ? <pre className="max-h-60 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px]">{d.console.join('\n')}</pre> : null}
          {d.stdout && <pre className="max-h-60 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px]">{d.stdout}</pre>}
          {d.stderr && <pre className="max-h-60 overflow-auto rounded-md bg-destructive/10 p-2 font-mono text-[11px] text-destructive">{d.stderr}</pre>}
        </TabsContent>
      </Tabs>
    </div>
  );
}
