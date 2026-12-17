// TestHub Newman runner. Runs inside the sandbox; reads /work/.testhub/*, streams events, writes results.json.
const fs = require('node:fs');
const newman = require('newman');

const PREFIX = '::testhub::';
const emit = (e) => process.stdout.write(`${PREFIX}${JSON.stringify(e)}\n`);
const log = (m) => process.stdout.write(m + '\n');
const opts = JSON.parse(fs.readFileSync('.testhub/options.json', 'utf8'));
const collection = JSON.parse(fs.readFileSync('.testhub/collection.json', 'utf8'));
const environment = JSON.parse(fs.readFileSync('.testhub/environment.json', 'utf8'));

const MAX_BODY = 256 * 1024;
const bodyText = (stream) => {
  if (!stream) return '';
  const s = Buffer.from(stream).toString('utf8');
  return s.length > MAX_BODY ? s.slice(0, MAX_BODY) + '\n…truncated' : s;
};
const headers = (h) => (h ? h.members.map((x) => ({ key: x.key, value: x.value })) : []);

let total = 0;
const countRequests = (items) => items.forEach((i) => (i.item ? countRequests(i.item) : total++));
countRequests(collection.item || []);
total *= opts.iterations || 1;
emit({ type: 'begin', total });

const results = [];
let current = null;
const consoleLines = [];

newman
  .run({
    collection,
    environment,
    iterationCount: opts.iterations || 1,
    iterationData: opts.dataFile || undefined,
    timeoutRequest: opts.requestTimeoutMs || 30000,
    timeout: opts.executionTimeoutMs || undefined,
    bail: opts.bail ? ['failure'] : false,
    reporters: [],
    insecure: false,
    ignoreRedirects: false,
  })
  .on('beforeItem', (err, a) => {
    current = {
      itemId: a.item.id,
      name: a.item.name,
      iteration: a.cursor.iteration,
      request: null,
      response: null,
      assertions: [],
      errors: [],
      console: [],
      started: Date.now(),
    };
    emit({ type: 'testBegin', id: a.item.id, title: a.item.name, retry: 0 });
  })
  .on('request', (err, a) => {
    if (!current) return;
    const req = a.request;
    current.request = {
      method: req.method,
      url: req.url.toString(),
      headers: headers(req.headers),
      body: req.body ? String(req.body.raw ?? (req.body.mode ? JSON.stringify(req.body[req.body.mode]) : '')) : '',
    };
    if (err) current.errors.push({ type: 'request', message: err.message });
    if (a.response) {
      const r = a.response;
      current.response = {
        code: r.code,
        status: r.status,
        responseTime: r.responseTime,
        size: r.size ? r.size().total : (r.stream ? r.stream.length : 0),
        headers: headers(r.headers),
        body: bodyText(r.stream),
      };
      log(`→ ${req.method} ${req.url.toString()} [${r.code} ${r.status}, ${r.responseTime}ms]`);
    } else if (err) {
      log(`✗ ${req.method} ${req.url.toString()} — ${err.message}`);
    }
  })
  .on('assertion', (err, a) => {
    if (!current) return;
    current.assertions.push({ name: a.assertion, passed: !err && !a.skipped, skipped: !!a.skipped, message: err ? err.message : null });
    log(`  ${err ? '✗' : a.skipped ? '–' : '✓'} ${a.assertion}${err ? ' — ' + err.message : ''}`);
  })
  .on('console', (err, a) => {
    const line = a.messages.map((m) => (typeof m === 'string' ? m : JSON.stringify(m))).join(' ');
    if (current) current.console.push(line);
    consoleLines.push(line);
    log(`  console.${a.level}: ${line}`);
  })
  .on('exception', (err, a) => {
    const msg = a.error ? `${a.error.name}: ${a.error.message}` : String(err);
    if (current) current.errors.push({ type: 'script', message: msg });
    log(`  ! script error: ${msg}`);
  })
  .on('item', (err) => {
    if (!current) return;
    if (err) current.errors.push({ type: 'item', message: err.message });
    const failed = current.errors.length > 0 || current.assertions.some((x) => !x.passed && !x.skipped);
    current.status = failed ? 'failed' : 'passed';
    current.duration = Date.now() - current.started;
    results.push(current);
    emit({ type: 'testEnd', id: current.itemId, title: current.name, status: current.status, outcome: failed ? 'unexpected' : 'expected', retry: 0, duration: current.duration });
    current = null;
  })
  .on('done', (err, summary) => {
    const failures = summary && summary.run ? summary.run.failures.length : 0;
    // Variables the scripts changed via pm.environment.set/unset, so the worker can save them back.
    const before = Object.fromEntries(environment.values.map((v) => [v.key, v.value]));
    const after = summary && summary.environment ? summary.environment.toObject() : {};
    const envChanges = Object.entries(after)
      .filter(([k, v]) => v !== undefined && v !== null && String(v) !== before[k])
      .map(([key, value]) => ({ key, value: typeof value === 'object' ? JSON.stringify(value) : String(value) }));
    fs.writeFileSync(
      '.testhub/results.json',
      JSON.stringify({ status: err ? 'error' : failures ? 'failed' : 'passed', error: err ? err.message : null, items: results, envChanges, console: consoleLines.slice(0, 2000) }),
    );
    emit({ type: 'end', status: err ? 'error' : failures ? 'failed' : 'passed' });
    process.exit(err ? 2 : failures ? 1 : 0);
  });
