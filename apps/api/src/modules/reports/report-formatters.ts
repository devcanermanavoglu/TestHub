import PDFDocument from 'pdfkit';

export interface ReportItem {
  step: string | null;
  name: string;
  titlePath: string[];
  kind: string;
  status: string;
  durationMs: number;
  retries: number;
  isFlaky: boolean;
  projectName: string | null;
  file: string | null;
  line: number | null;
  errorMessage: string | null;
  errorStack: string | null;
  assertions: { name: string; passed: boolean; skipped: boolean; message: string | null }[];
  screenshots: { name: string; dataUri?: string; id: string }[];
  request?: { method: string; url: string; status?: number; responseTime?: number } | null;
}

export interface Report {
  id: string;
  runNumber: number;
  name: string;
  project: string;
  kind: string;
  status: string;
  environment: string | null;
  browser: string | null;
  executedBy: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  durationMs: number | null;
  summary: { total: number; passed: number; failed: number; skipped: number; cancelled: number; flaky: number; successRate: number };
  failureCategory: string | null;
  errorMessage: string | null;
  items: ReportItem[];
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtMs = (ms: number | null | undefined) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);
const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(r: Report) {
  const head = ['run', 'step', 'type', 'name', 'path', 'browser', 'status', 'duration_ms', 'retries', 'flaky', 'assertions_passed', 'assertions_failed', 'error'];
  const rows = r.items.map((i) => [
    r.runNumber,
    i.step,
    i.kind,
    i.name,
    i.titlePath.join(' > '),
    i.projectName,
    i.status,
    i.durationMs,
    i.retries,
    i.isFlaky,
    i.assertions.filter((a) => a.passed).length,
    i.assertions.filter((a) => !a.passed && !a.skipped).length,
    i.errorMessage?.split('\n')[0],
  ]);
  return [head, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

// XML 1.0 forbids these control characters.
// eslint-disable-next-line no-control-regex
const xml = (s: unknown) => esc(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

export function toJUnit(r: Report) {
  const groups = new Map<string, ReportItem[]>();
  for (const i of r.items) {
    const k = i.step ?? r.name;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const suites = [...groups].map(([name, items]) => {
    const failures = items.filter((i) => ['FAILED', 'TIMEOUT'].includes(i.status)).length;
    const errors = items.filter((i) => i.status === 'ERROR').length;
    const skipped = items.filter((i) => ['SKIPPED', 'CANCELLED'].includes(i.status)).length;
    const time = items.reduce((a, i) => a + i.durationMs, 0) / 1000;
    const cases = items
      .map((i) => {
        const cls = i.file ?? i.titlePath.slice(0, -1).join('.') ?? name;
        const body =
          i.status === 'FAILED' || i.status === 'TIMEOUT'
            ? `<failure message="${xml(i.errorMessage?.split('\n')[0])}" type="${i.status === 'TIMEOUT' ? 'timeout' : 'assertion'}">${xml(i.errorStack ?? i.errorMessage)}</failure>`
            : i.status === 'ERROR'
              ? `<error message="${xml(i.errorMessage?.split('\n')[0])}">${xml(i.errorStack ?? i.errorMessage)}</error>`
              : i.status === 'SKIPPED' || i.status === 'CANCELLED'
                ? '<skipped/>'
                : '';
        return `    <testcase classname="${xml(cls)}" name="${xml(i.titlePath.join(' › ') || i.name)}${i.projectName ? ` [${xml(i.projectName)}]` : ''}" time="${(i.durationMs / 1000).toFixed(3)}">${body}</testcase>`;
      })
      .join('\n');
    return `  <testsuite name="${xml(name)}" tests="${items.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${time.toFixed(3)}" timestamp="${r.startedAt?.toISOString() ?? ''}">\n${cases}\n  </testsuite>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="${xml(r.name)}" tests="${r.summary.total}" failures="${r.summary.failed}" time="${((r.durationMs ?? 0) / 1000).toFixed(3)}">\n${suites.join('\n')}\n</testsuites>\n`;
}

const STATUS_COLOR: Record<string, string> = { PASSED: '#22C55E', FAILED: '#EF4444', TIMEOUT: '#F59E0B', ERROR: '#EF4444', SKIPPED: '#A1A1AA', CANCELLED: '#A1A1AA', RUNNING: '#3B82F6' };
const STATUS_ICON: Record<string, string> = { PASSED: '✓', FAILED: '✗', TIMEOUT: '⏱', ERROR: '!', SKIPPED: '–', CANCELLED: '⊘' };

export function toHtml(r: Report) {
  const s = r.summary;
  const rows = r.items
    .map((i, idx) => {
      const fail = !['PASSED', 'SKIPPED'].includes(i.status);
      const assertions = i.assertions.length
        ? `<ul class="as">${i.assertions.map((a) => `<li class="${a.passed ? 'ok' : a.skipped ? 'sk' : 'ko'}">${a.passed ? '✓' : a.skipped ? '–' : '✗'} ${esc(a.name)}${a.message ? `<div class="msg">${esc(a.message)}</div>` : ''}</li>`).join('')}</ul>`
        : '';
      const shots = i.screenshots
        .filter((x) => x.dataUri)
        .map((x) => `<figure><img src="${x.dataUri}" alt="${esc(x.name)}"/><figcaption>${esc(x.name)}</figcaption></figure>`)
        .join('');
      const req = i.request ? `<div class="req"><b>${esc(i.request.method)}</b> ${esc(i.request.url)} → ${esc(i.request.status ?? '—')} · ${fmtMs(i.request.responseTime)}</div>` : '';
      return `<details ${fail ? 'open' : ''} class="item ${i.status.toLowerCase()}" data-status="${i.status}">
  <summary><span class="st" style="color:${STATUS_COLOR[i.status] ?? '#999'}">${STATUS_ICON[i.status] ?? '?'} ${i.status}</span>
  <span class="nm">${esc(i.titlePath.join(' › ') || i.name)}</span>${i.isFlaky ? '<span class="flaky">flaky</span>' : ''}
  <span class="meta">${esc(i.step ?? '')} ${esc(i.projectName ?? '')} · ${fmtMs(i.durationMs)}${i.retries ? ` · ${i.retries} retr${i.retries > 1 ? 'ies' : 'y'}` : ''}</span></summary>
  <div class="body" id="i${idx}">${i.file ? `<div class="loc">${esc(i.file)}:${i.line ?? ''}</div>` : ''}${req}
  ${i.errorMessage ? `<pre class="err">${esc(i.errorStack ?? i.errorMessage)}</pre>` : ''}${assertions}${shots}</div></details>`;
    })
    .join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TestHub report #${r.runNumber} — ${esc(r.name)}</title>
<style>
:root{color-scheme:dark;--bg:#09090B;--sf:#18181B;--bd:#27272A;--tx:#FAFAFA;--mu:#A1A1AA}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 Inter,system-ui,sans-serif;background:var(--bg);color:var(--tx)}
header{padding:24px 32px;border-bottom:1px solid var(--bd)}h1{margin:0 0 4px;font-size:20px}.mu{color:var(--mu)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;padding:16px 32px}
.card{background:var(--sf);border:1px solid var(--bd);border-radius:8px;padding:10px 12px}.card b{display:block;font-size:20px}
main{padding:0 32px 32px}.filters{margin:8px 0 12px}.filters label{margin-right:12px;color:var(--mu)}
.item{background:var(--sf);border:1px solid var(--bd);border-radius:8px;margin:6px 0}summary{cursor:pointer;padding:8px 12px;display:flex;gap:12px;align-items:center}
.st{font-weight:600;min-width:96px}.nm{flex:1}.meta{color:var(--mu);font-size:12px}.flaky{background:#F59E0B22;color:#F59E0B;border-radius:4px;padding:0 6px;font-size:12px}
.body{padding:0 12px 12px}.loc,.req{font:12px 'JetBrains Mono',monospace;color:var(--mu);margin:4px 0}
pre.err{background:#EF44440f;border:1px solid #EF444455;border-radius:6px;padding:10px;white-space:pre-wrap;font:12px/1.45 'JetBrains Mono',monospace;color:#fca5a5;overflow:auto}
ul.as{list-style:none;padding:0;margin:8px 0}ul.as li{font-size:13px;padding:2px 0}.ok{color:#22C55E}.ko{color:#EF4444}.sk{color:var(--mu)}.msg{color:var(--mu);font-size:12px;margin-left:16px}
figure{margin:8px 0}img{max-width:100%;border:1px solid var(--bd);border-radius:6px}figcaption{color:var(--mu);font-size:12px}
</style></head><body>
<header><h1>#${r.runNumber} · ${esc(r.name)}</h1>
<div class="mu">${esc(r.project)} · ${esc(r.kind)} · <b style="color:${STATUS_COLOR[r.status] ?? '#999'}">${STATUS_ICON[r.status] ?? ''} ${r.status}</b>${r.failureCategory ? ` (${esc(r.failureCategory.toLowerCase())})` : ''}</div>
<div class="mu">Environment: ${esc(r.environment ?? '—')} · Browser: ${esc(r.browser ?? '—')} · Executed by: ${esc(r.executedBy ?? 'schedule')} · Started ${r.startedAt?.toISOString() ?? '—'} · Finished ${r.finishedAt?.toISOString() ?? '—'}</div>
${r.errorMessage ? `<pre class="err">${esc(r.errorMessage)}</pre>` : ''}</header>
<section class="grid">
<div class="card"><span class="mu">Total</span><b>${s.total}</b></div><div class="card"><span class="mu">Passed</span><b style="color:#22C55E">${s.passed}</b></div>
<div class="card"><span class="mu">Failed</span><b style="color:#EF4444">${s.failed}</b></div><div class="card"><span class="mu">Skipped</span><b>${s.skipped}</b></div>
<div class="card"><span class="mu">Cancelled</span><b>${s.cancelled}</b></div><div class="card"><span class="mu">Flaky</span><b style="color:#F59E0B">${s.flaky}</b></div>
<div class="card"><span class="mu">Success rate</span><b>${s.successRate}%</b></div><div class="card"><span class="mu">Duration</span><b>${fmtMs(r.durationMs)}</b></div>
</section>
<main><div class="filters"><label><input type="checkbox" id="onlyFailed"> Only failed</label></div>${rows || '<p class="mu">No test results recorded.</p>'}</main>
<script>document.getElementById('onlyFailed').addEventListener('change',e=>{document.querySelectorAll('.item').forEach(el=>{const st=el.dataset.status;el.style.display=e.target.checked&&(st==='PASSED'||st==='SKIPPED')?'none':''})})</script>
</body></html>`;
}

export function toPdf(r: Report): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `TestHub report #${r.runNumber}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const s = r.summary;
    doc.fontSize(18).fillColor('#111').text(`#${r.runNumber} · ${r.name}`);
    doc.moveDown(0.3).fontSize(10).fillColor('#555');
    doc.text(`${r.project} · ${r.kind} · Status: ${r.status}${r.failureCategory ? ` (${r.failureCategory.toLowerCase()})` : ''}`);
    doc.text(`Environment: ${r.environment ?? '—'} · Browser: ${r.browser ?? '—'} · Executed by: ${r.executedBy ?? 'schedule'}`);
    doc.text(`Started: ${r.startedAt?.toISOString() ?? '—'} · Finished: ${r.finishedAt?.toISOString() ?? '—'} · Duration: ${fmtMs(r.durationMs)}`);
    doc.moveDown(0.6).fontSize(11).fillColor('#111');
    doc.text(`Total ${s.total}   Passed ${s.passed}   Failed ${s.failed}   Skipped ${s.skipped}   Cancelled ${s.cancelled}   Flaky ${s.flaky}   Success ${s.successRate}%`);
    doc.moveDown(0.8);
    for (const i of r.items) {
      if (doc.y > 760) doc.addPage();
      doc.fontSize(10).fillColor(STATUS_COLOR[i.status] ?? '#999').text(`${i.status.padEnd(9)}`, { continued: true });
      doc.fillColor('#111').text(` ${i.titlePath.join(' › ') || i.name}${i.projectName ? ` [${i.projectName}]` : ''}  (${fmtMs(i.durationMs)})${i.isFlaky ? '  flaky' : ''}`);
      if (i.errorMessage) {
        doc.fontSize(8).fillColor('#b91c1c').text(i.errorMessage.slice(0, 1200), { indent: 16 });
      }
      const failedAs = i.assertions.filter((a) => !a.passed && !a.skipped);
      for (const a of failedAs.slice(0, 10)) doc.fontSize(8).fillColor('#b91c1c').text(`✗ ${a.name}${a.message ? ` — ${a.message}` : ''}`.slice(0, 400), { indent: 16 });
      doc.moveDown(0.25);
    }
    doc.end();
  });
}
