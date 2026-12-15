// TestHub Playwright reporter. Runs inside the sandbox. Emits progress events on stdout
// (prefixed "::testhub::") and writes a full JSON result file at the end.
const fs = require('node:fs');
const path = require('node:path');

const PREFIX = '::testhub::';
const emit = (e) => process.stdout.write(`${PREFIX}${JSON.stringify(e)}\n`);

const ROOT = process.cwd();
const rel = (f) => (f ? path.relative(ROOT, f).split(path.sep).join('/') : null);
const MAX_OUT = 64 * 1024;
const clip = (s) => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + '\n…truncated' : s);
const chunks = (arr) => clip(arr.map((c) => (typeof c === 'string' ? c : c.toString('utf8'))).join(''));

// Playwright colours error text for terminals; results are rendered in HTML/PDF, so strip ANSI codes.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const plain = (v) => (typeof v === 'string' ? v.replace(ANSI, '') : v);

function stepTree(steps) {
  return steps
    .filter((s) => s.category === 'test.step' || s.category === 'expect' || s.category === 'pw:api')
    .map((s) => ({
      title: s.title,
      category: s.category,
      duration: s.duration,
      error: s.error ? plain(s.error.message) : undefined,
      location: s.location ? { file: rel(s.location.file), line: s.location.line } : undefined,
      steps: stepTree(s.steps || []),
    }));
}

function errorOf(e) {
  return {
    message: plain(e.message || e.value || String(e)),
    stack: plain(e.stack),
    snippet: plain(e.snippet),
    location: e.location ? { file: rel(e.location.file), line: e.location.line, column: e.location.column } : undefined,
  };
}

function testInfo(test) {
  const tp = test.titlePath(); // ['', project, file, ...describes, title]
  return {
    id: test.id,
    file: rel(test.location.file),
    line: test.location.line,
    column: test.location.column,
    titlePath: tp.slice(3),
    projectName: test.parent.project() ? test.parent.project().name : '',
    tags: test.tags || [],
  };
}

class TestHubReporter {
  constructor(options = {}) {
    this.outputFile = options.outputFile || '.testhub/results.json';
    this.mode = process.env.TESTHUB_MODE || 'run';
    this.tests = new Map();
    this.errors = [];
  }

  printsToStdio() {
    return false;
  }

  onBegin(_config, suite) {
    this.suite = suite;
    const all = suite.allTests();
    emit({ type: 'begin', total: all.length });
    if (this.mode === 'list') {
      fs.mkdirSync(path.dirname(this.outputFile), { recursive: true });
      fs.writeFileSync(this.outputFile, JSON.stringify({ tests: all.map(testInfo) }, null, 2));
    }
  }

  onTestBegin(test, result) {
    emit({ type: 'testBegin', id: test.id, title: test.titlePath().slice(3).join(' › '), retry: result.retry });
  }

  onTestEnd(test, result) {
    let entry = this.tests.get(test.id);
    if (!entry) {
      entry = { ...testInfo(test), expectedStatus: test.expectedStatus, results: [] };
      this.tests.set(test.id, entry);
    }
    entry.results.push({
      retry: result.retry,
      status: result.status,
      duration: result.duration,
      startTime: result.startTime,
      errors: (result.errors || []).map(errorOf),
      attachments: (result.attachments || [])
        .filter((a) => a.path)
        .map((a) => ({ name: a.name, contentType: a.contentType, path: rel(a.path) })),
      steps: stepTree(result.steps || []),
      stdout: chunks(result.stdout || []),
      stderr: chunks(result.stderr || []),
    });
    entry.outcome = test.outcome();
    emit({
      type: 'testEnd',
      id: test.id,
      title: test.titlePath().slice(3).join(' › '),
      status: result.status,
      outcome: entry.outcome,
      retry: result.retry,
      willRetry: result.status !== 'passed' && result.status !== 'skipped' && result.retry < test.retries,
      duration: result.duration,
    });
  }

  onError(error) {
    this.errors.push(errorOf(error));
    emit({ type: 'error', message: error.message });
  }

  onEnd(result) {
    if (this.mode === 'list') {
      if (this.errors.length) {
        fs.writeFileSync(this.outputFile, JSON.stringify({ tests: [], errors: this.errors }, null, 2));
      }
      return;
    }
    fs.mkdirSync(path.dirname(this.outputFile), { recursive: true });
    fs.writeFileSync(
      this.outputFile,
      JSON.stringify({ status: result.status, duration: result.duration, errors: this.errors, tests: [...this.tests.values()] }),
    );
    emit({ type: 'end', status: result.status });
  }
}

module.exports = TestHubReporter;
