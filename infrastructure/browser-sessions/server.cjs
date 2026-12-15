const { createServer, request } = require('node:http');
const { connect } = require('node:net');
const { createHmac, timingSafeEqual, randomUUID } = require('node:crypto');
const { chromium } = require('playwright');

const sessions = new Map();
const token = process.env.RECORDER_SERVICE_TOKEN;
const key = process.env.RECORDER_TOKEN_SECRET;
const upstream = new URL(process.env.RECORDER_EGRESS_PROXY || 'http://egress-proxy:3128');
if (!token || !key) throw new Error('Recorder tokens are required');

function equals(a, b) {
  const left = Buffer.from(a || '');
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function allowed(target, hosts) {
  return (
    ['http:', 'https:'].includes(target.protocol) &&
    !target.username &&
    !target.password &&
    hosts.some((entry) => {
      const host = target.hostname.toLowerCase().replace(/\.$/, '');
      return entry.startsWith('*.')
        ? host.endsWith(entry.slice(1)) || host === entry.slice(2)
        : host === entry;
    })
  );
}

function egressAuthorization(hostname, port) {
  const expires = Date.now() + 30000;
  const signature = createHmac('sha256', token)
    .update(`recorder-egress:${hostname.toLowerCase()}:${port}:${expires}`)
    .digest('hex');
  return `${expires}.${signature}`;
}

async function sessionProxy(hosts) {
  const proxy = createServer((req, res) => {
    const target = URL.canParse(req.url) ? new URL(req.url) : null;
    if (!target || target.protocol !== 'http:' || !allowed(target, hosts)) return res.writeHead(403).end();
    const forward = request(
      {
        hostname: upstream.hostname,
        port: upstream.port,
        path: req.url,
        method: req.method,
        headers: {
          ...req.headers,
          'x-testhub-recorder-egress': egressAuthorization(target.hostname, Number(target.port || 80)),
        },
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    forward.on('error', () => res.destroy());
    req.pipe(forward);
  });
  proxy.on('connect', (req, socket, head) => {
    const address = 'https://' + req.url;
    const target = URL.canParse(address) ? new URL(address) : null;
    if (!target || !allowed(target, hosts)) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const authorization = egressAuthorization(target.hostname, Number(target.port || 443));
    const remote = connect(Number(upstream.port), upstream.hostname, () => {
      remote.write(
        'CONNECT ' +
          req.url +
          ' HTTP/1.1\r\nHost: ' +
          req.url +
          '\r\nX-TestHub-Recorder-Egress: ' +
          authorization +
          '\r\n\r\n',
      );
      remote.write(head);
      socket.pipe(remote).pipe(socket);
    });
    socket.on('error', () => remote.destroy());
    remote.on('error', () => socket.destroy());
  });
  await new Promise((resolve, reject) => proxy.once('error', reject).listen(0, '127.0.0.1', resolve));
  return proxy;
}

function asLocator(page, locator) {
  switch (locator?.kind) {
    case 'role':
      return page.getByRole(locator.role, { name: locator.value, exact: locator.exact });
    case 'label':
      return page.getByLabel(locator.value, { exact: locator.exact });
    case 'testid':
      return page.getByTestId(locator.value);
    case 'placeholder':
      return page.getByPlaceholder(locator.value, { exact: locator.exact });
    case 'text':
      return page.getByText(locator.value, { exact: locator.exact });
    case 'css':
      return page.locator(locator.value);
    case 'xpath':
      return page.locator('xpath=' + locator.value);
  }
}

async function end(id) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  clearTimeout(session.timer);
  clearTimeout(session.frameTimer);
  for (const viewer of session.viewers) viewer.end();
  await session.browser?.close().catch(() => {});
  session.proxy?.close();
}

async function open(id, input) {
  if (sessions.has(id) || sessions.size >= 4) throw new Error('Recorder capacity reached');
  const state = {
    steps: [],
    frame: '',
    viewers: new Set(),
    hosts: input.hosts,
    expires: input.expires,
    timer: setTimeout(() => void end(id), Math.max(0, input.expires - Date.now())),
  };
  sessions.set(id, state);
  try {
    state.proxy = await sessionProxy(state.hosts);
    state.browser = await chromium.launch({
      args: [
        '--disable-quic',
        '--disable-webrtc',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
      proxy: { server: 'http://127.0.0.1:' + state.proxy.address().port, bypass: '<-loopback>' },
    });
    const context = await state.browser.newContext({
      viewport: input.viewport,
      locale: input.locale,
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return allowed(url, state.hosts) ? route.continue() : route.abort();
    });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    state.page = await context.newPage();
    state.page.setDefaultTimeout(5000);
    context.on('page', (page) => {
      if (page !== state.page) void page.close();
    });
    await state.page.exposeBinding('__testhubCapture', async ({ frame }, step) => {
      if (
        state.playing ||
        frame !== state.page.mainFrame() ||
        state.steps.length >= 1000 ||
        !['click', 'fill', 'press', 'select', 'check', 'uncheck'].includes(step?.action)
      )
        return;
      if (JSON.stringify(step).length > 8000) return;
      const candidates = [
        step.locator,
        ...(Array.isArray(step.alternatives) ? step.alternatives.slice(0, 6) : []),
      ].filter((x) => x && typeof x.value === 'string' && x.value.length <= 500);
      const scored = await Promise.all(
        candidates.map(async (item) => {
          const count =
            (await asLocator(state.page, item)
              ?.count()
              .catch(() => 0)) ?? 0;
          return {
            ...item,
            count,
            reliability: count === 1 && item.kind !== 'css' ? 'high' : count === 1 ? 'medium' : 'low',
          };
        }),
      );
      const locator = scored.find((x) => x.count === 1) || scored[0];
      if (!locator) return;
      const item = { ...step, id: randomUUID(), locator, alternatives: scored.filter((x) => x !== locator) };
      if (item.secret) {
        delete item.value;
        item.param = 'password';
      }
      if (state.steps.length < 1000) state.steps.push(item);
    });
    await state.page.addInitScript({ path: require('node:path').join(__dirname, 'capture.js') });
    const cdp = await context.newCDPSession(state.page);
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      state.frame = data;
      void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      if (state.viewers.size && !state.frameTimer) {
        state.frameTimer = setTimeout(() => {
          state.frameTimer = undefined;
          const event = `data: ${state.frame}\n\n`;
          for (const viewer of state.viewers) {
            if (!viewer.writableNeedDrain) viewer.write(event);
          }
        }, 50);
      }
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 62,
      maxWidth: 1440,
      maxHeight: 1000,
      everyNthFrame: 2,
    });
    await navigate(state, input.startUrl);
    return { id };
  } catch (error) {
    await end(id);
    throw error;
  }
}

async function navigate(state, url) {
  if (!URL.canParse(url) || !allowed(new URL(url), state.hosts))
    throw new Error('URL is outside the project allowlist');
  await state.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 12000 });
}

async function replay(state, steps) {
  if (state.playing) throw new Error('Playback already running');
  state.playing = true;
  try {
    for (const step of steps.filter((item) => !item.disabled)) {
      const locator = asLocator(state.page, step.locator);
      switch (step.action) {
        case 'goto':
          await navigate(state, step.url);
          break;
        case 'click':
          await locator.click();
          break;
        case 'fill':
          if (step.secret || step.param)
            throw new Error('Parameterized values must be entered in the browser during live playback');
          await locator.fill(step.value || '');
          break;
        case 'press':
          await locator.press(step.value);
          break;
        case 'check':
          await locator.check();
          break;
        case 'uncheck':
          await locator.uncheck();
          break;
        case 'select':
          await locator.selectOption(step.values || []);
          break;
        case 'assert':
          if (step.assertion?.type !== 'visible' || !locator)
            throw new Error('This assertion needs a locator for live playback');
          await locator.waitFor({ state: 'visible' });
          break;
        default:
          throw new Error('Unsupported live playback action: ' + step.action);
      }
    }
  } finally {
    state.playing = false;
  }
}

const server = createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json');
  const reply = (status, value) => res.writeHead(status).end(JSON.stringify(value));
  if (req.url === '/health') return reply(200, { ok: true });
  if (!equals(req.headers['x-recorder-service-token'], token)) return reply(401, { message: 'Unauthorized' });
  const match = /^\/sessions\/([0-9a-f-]+)(?:\/(input|pick|play|state|frames))?$/.exec(req.url || '');
  if (!match) return reply(404, { message: 'Not found' });
  const [, id, operation] = match;
  const [expiry, signature] = String(req.headers['x-recorder-attach'] || '').split('.');
  if (
    Number(expiry) <= Date.now() ||
    !equals(
      signature,
      createHmac('sha256', key)
        .update(id + '.' + expiry)
        .digest('hex'),
    )
  )
    return reply(401, { message: 'Session expired' });
  try {
    let body = '';
    if (req.method === 'POST')
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2_000_000) throw new Error('Input too large');
      }
    const input = body ? JSON.parse(body) : {};
    if (req.method === 'POST' && !operation)
      return reply(201, await open(id, { ...input, expires: Number(expiry) }));
    const state = sessions.get(id);
    if (!state) return reply(404, { message: 'Session ended' });
    if (req.method === 'DELETE' && !operation) {
      await end(id);
      return reply(200, { ended: true });
    }
    if (req.method === 'GET' && !operation)
      return reply(200, { frame: state.frame, steps: state.steps, url: state.page.url() });
    if (req.method === 'GET' && operation === 'state')
      return reply(200, { steps: state.steps, url: state.page.url() });
    if (req.method === 'GET' && operation === 'frames') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.flushHeaders();
      state.viewers.add(res);
      if (state.frame) res.write(`data: ${state.frame}\n\n`);
      const heartbeat = setInterval(() => {
        if (!res.writableNeedDrain) res.write(': heartbeat\n\n');
      }, 15000);
      res.on('close', () => {
        clearInterval(heartbeat);
        state.viewers.delete(res);
      });
      return;
    }
    if (req.method !== 'POST') return reply(405, { message: 'Method not allowed' });
    if (operation === 'play') await replay(state, input.steps);
    if (operation === 'pick') {
      const locators = await state.page.evaluate(({ x, y }) => window.__testhubPick?.(x, y) || [], input);
      if (locators[0] && state.steps.length < 1000)
        state.steps.push({
          id: randomUUID(),
          action: 'assert',
          locator: locators[0],
          alternatives: locators.slice(1),
          assertion: { type: 'visible' },
        });
    }
    if (operation === 'input') {
      if (state.playing) return reply(409, { message: 'Playback is running' });
      switch (input.type) {
        case 'click':
          await state.page.mouse.click(input.x, input.y);
          break;
        case 'wheel':
          await state.page.mouse.wheel(0, input.deltaY);
          break;
        case 'motion':
          if (input.point) await state.page.mouse.move(input.point.x, input.point.y);
          if (input.deltaY) await state.page.mouse.wheel(0, input.deltaY);
          break;
        case 'key':
          await state.page.keyboard.press(input.key);
          break;
        case 'text':
          await state.page.keyboard.insertText(input.text);
          break;
        case 'goto':
          await navigate(state, input.url);
          if (state.steps.length < 1000)
            state.steps.push({ id: randomUUID(), action: 'goto', url: state.page.url() });
          break;
      }
    }
    return reply(200, { ok: true });
  } catch (error) {
    return reply(400, { message: String(error.message).split('\n')[0] });
  }
});
server.listen(3100, '0.0.0.0');
