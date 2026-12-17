import { ASSERTION_TYPES, type ApiTestCaseInput, type AssertionRule } from '@testhub/shared-types';
import { cn } from '@testhub/ui';

const statusTone = (c: string) =>
  c.startsWith('2')
    ? 'bg-success/15 text-success'
    : c.startsWith('4')
      ? 'bg-warning/15 text-warning'
      : 'bg-destructive/15 text-destructive';

/** Expected status codes as colored chips (from the first status rule). */
export function ExpectedStatus({ c }: { c: ApiTestCaseInput }) {
  const rule = (c.assertions.rules as AssertionRule[]).find(
    (r) => r.type === 'status_equals' || r.type === 'status_in',
  );
  const codes = (rule?.expected ?? '').split(',').filter(Boolean);
  if (!codes.length) return null;
  return (
    <span className="flex items-center gap-1">
      {codes.map((code) => (
        <span
          key={code}
          className={cn('rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold', statusTone(code.trim()))}
        >
          {code.trim()}
        </span>
      ))}
    </span>
  );
}

const ruleText = (r: AssertionRule) =>
  [ASSERTION_TYPES[r.type]?.label ?? r.type, r.path ?? r.header, r.expected].filter(Boolean).join(' · ');

/** Read-only view of a test case: request, body, assertions and extractions. */
export function TestCaseDetail({ c }: { c: ApiTestCaseInput }) {
  const url = `${c.request.url}${c.request.query.length ? `?${c.request.query.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`;
  const rules = (c.assertions.rules as AssertionRule[]).filter((r) => 'type' in r);
  return (
    <div className="grid gap-3 text-xs lg:grid-cols-2">
      <div className="space-y-2">
        {c.description && (
          <p className="text-muted-foreground">{c.description.replace(/^AI \([^)]*\): /, '')}</p>
        )}
        <div>
          <div className="mb-1 font-medium text-muted-foreground">Request</div>
          <p className="rounded-md bg-muted px-2 py-1.5 font-mono break-all">
            <b>{c.request.method}</b> {url}
          </p>
        </div>
        {c.request.headers.length > 0 && (
          <div>
            <div className="mb-1 font-medium text-muted-foreground">Headers</div>
            <ul className="space-y-0.5 font-mono">
              {c.request.headers.map((h, i) => (
                <li key={i} className="break-all">
                  {h.key}: <span className="text-muted-foreground">{h.value}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {c.request.body.mode !== 'none' && c.request.body.raw && (
          <div>
            <div className="mb-1 font-medium text-muted-foreground">Body</div>
            <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px]">
              {c.request.body.raw}
            </pre>
          </div>
        )}
      </div>
      <div className="space-y-2">
        <div>
          <div className="mb-1 font-medium text-muted-foreground">Checks ({c.assertions.logic})</div>
          <ul className="space-y-1">
            {rules.map((r) => (
              <li key={r.id} className="rounded-md border border-border px-2 py-1">
                {ruleText(r)}
              </li>
            ))}
            {!rules.length && <li className="text-muted-foreground">No checks</li>}
          </ul>
        </div>
        {c.extractions.length > 0 && (
          <div>
            <div className="mb-1 font-medium text-muted-foreground">Saves to variables</div>
            <ul className="space-y-0.5 font-mono">
              {c.extractions.map((x, i) => (
                <li key={i}>{JSON.stringify(x)}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
