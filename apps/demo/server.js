// Demo application under test: a login page, a user management page and a REST API. No dependencies.
const http = require('node:http');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 4000);
const CREDENTIALS = { email: 'admin@demo.local', password: 'demo123' };

const spec = require('./openapi');

let users;
let nextId;
let products;
let nextProductId;
const carts = new Map();
const tokens = new Set();
function reset() {
  users = [
    { id: 1, name: 'Ada Lovelace', email: 'ada@demo.local', role: 'admin' },
    { id: 2, name: 'Alan Turing', email: 'alan@demo.local', role: 'user' },
    { id: 3, name: 'Grace Hopper', email: 'grace@demo.local', role: 'user' },
  ];
  nextId = 4;
  products = [
    { id: 1, name: 'Testing in Practice', price: 39.9, stock: 120, category: 'books' },
    { id: 2, name: 'Puzzle Box', price: 24.5, stock: 40, category: 'games' },
    { id: 3, name: 'Precision Screwdriver', price: 12, stock: 300, category: 'tools' },
    { id: 4, name: 'Load Testing Handbook', price: 29, stock: 75, category: 'books' },
  ];
  nextProductId = 5;
  carts.clear();
}
reset();

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const html = (res, body, status = 200) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
};
const readBody = (req) =>
  new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const t = req.headers['content-type'] || '';
      try {
        if (t.includes('json')) return resolve(b ? JSON.parse(b) : {});
        if (t.includes('urlencoded')) return resolve(Object.fromEntries(new URLSearchParams(b)));
      } catch {
        return resolve(null);
      }
      resolve({});
    });
  });
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map((c) => c.trim().split('=')));
const authed = (req) => {
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  return tokens.has(bearer) || tokens.has(cookies(req).demo_session);
};
const validEmail = (e) => typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

const layout = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui;margin:0;background:#f4f4f5;color:#18181b}main{max-width:720px;margin:48px auto;background:#fff;padding:32px;border-radius:12px;box-shadow:0 1px 3px #0001}
label{display:block;margin:12px 0 4px;font-weight:600}input,select{width:100%;padding:8px;border:1px solid #d4d4d8;border-radius:6px;box-sizing:border-box}
button{margin-top:16px;padding:8px 16px;border:0;border-radius:6px;background:#6366f1;color:#fff;cursor:pointer}.error{color:#dc2626;font-size:14px;margin-top:4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{text-align:left;padding:8px;border-bottom:1px solid #e4e4e7}.danger{background:#ef4444}.toast{background:#dcfce7;padding:8px;border-radius:6px}</style>
</head><body><main>${body}</main></body></html>`;

function loginPage(error = '') {
  return layout(
    'Demo Login',
    `<h1>Sign in</h1>
<form method="post" action="/login" id="login-form" novalidate>
  <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username">
  <div class="error" id="email-error" role="alert"></div>
  <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password">
  <div class="error" id="password-error" role="alert"></div>
  ${error ? `<div class="error" id="form-error" role="alert">${error}</div>` : ''}
  <button type="submit">Sign in</button>
</form>
<script>
document.getElementById('login-form').addEventListener('submit', (e) => {
  const email = document.getElementById('email').value.trim();
  const pw = document.getElementById('password').value;
  let ok = true;
  document.getElementById('email-error').textContent = '';
  document.getElementById('password-error').textContent = '';
  if (!email) { document.getElementById('email-error').textContent = 'Email is required'; ok = false; }
  else if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) { document.getElementById('email-error').textContent = 'Enter a valid email'; ok = false; }
  if (!pw) { document.getElementById('password-error').textContent = 'Password is required'; ok = false; }
  if (!ok) e.preventDefault();
});
</script>`,
  );
}

function usersPage(flash = '') {
  const rows = users
    .map((u) => `<tr data-testid="user-row" data-id="${u.id}"><td>${u.name}</td><td>${u.email}</td><td>${u.role}</td>
<td><a href="/users/${u.id}/edit">Edit</a> <form method="post" action="/users/${u.id}/delete" style="display:inline"><button class="danger" aria-label="Delete ${u.name}">Delete</button></form></td></tr>`)
    .join('');
  return layout(
    'Users',
    `<h1>Users</h1><p><a href="/logout">Log out</a></p>${flash ? `<div class="toast" role="status">${flash}</div>` : ''}
<table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead><tbody>${rows}</tbody></table>
<h2>Create user</h2>
<form method="post" action="/users"><label for="name">Name</label><input id="name" name="name"><label for="new-email">Email</label><input id="new-email" name="email">
<label for="role">Role</label><select id="role" name="role"><option>user</option><option>admin</option></select><button type="submit">Create</button></form>`,
  );
}

function editPage(u, error = '') {
  return layout(
    'Edit user',
    `<h1>Edit ${u.name}</h1><form method="post" action="/users/${u.id}"><label for="name">Name</label><input id="name" name="name" value="${u.name}">
<label for="role">Role</label><select id="role" name="role"><option ${u.role === 'user' ? 'selected' : ''}>user</option><option ${u.role === 'admin' ? 'selected' : ''}>admin</option></select>
${error ? `<div class="error" role="alert">${error}</div>` : ''}<button type="submit">Save</button></form>`,
  );
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = (method, re) => req.method === method && re.exec(p);
  let r;

  // ── REST API ─────────────────────────────────────────────
  if (p === '/api/health') return json(res, 200, { status: 'ok' });
  if (p === '/api/openapi.json') return json(res, 200, spec);
  if (p === '/api/docs' || p === '/api/docs/') {
    // Looks like a Swagger UI page: the document URL is only referenced from the page script.
    return html(res, `<!doctype html><html><head><title>Demo API docs</title></head><body><div id="swagger-ui"></div>
<script>window.onload = () => { window.ui = { url: "/api/openapi.json", dom_id: "#swagger-ui" }; };</script></body></html>`);
  }
  if (m('POST', /^\/api\/reset$/)) return reset(), json(res, 200, { ok: true });
  if (m('POST', /^\/api\/auth\/login$/)) {
    const b = await readBody(req);
    if (!b) return json(res, 400, { error: 'Malformed JSON' });
    if (b.email !== CREDENTIALS.email || b.password !== CREDENTIALS.password) return json(res, 401, { error: 'Invalid credentials' });
    const token = crypto.randomBytes(16).toString('hex');
    tokens.add(token);
    return json(res, 200, { token, user: { email: b.email } });
  }
  if (p.startsWith('/api/') && !authed(req)) return json(res, 401, { error: 'Unauthorized' });
  if (m('POST', /^\/api\/auth\/logout$/)) {
    tokens.delete((req.headers.authorization || '').replace(/^Bearer /, ''));
    return json(res, 200, { ok: true });
  }
  if (m('GET', /^\/api\/users$/)) return json(res, 200, { data: users, total: users.length });
  if ((r = m('GET', /^\/api\/users\/(\d+)$/))) {
    const u = users.find((x) => x.id === Number(r[1]));
    return u ? json(res, 200, u) : json(res, 404, { error: 'Not found' });
  }
  if (m('POST', /^\/api\/users$/)) {
    const b = await readBody(req);
    if (!b || !b.name || !validEmail(b.email)) return json(res, 422, { error: 'name and a valid email are required' });
    if (users.some((u) => u.email === b.email)) return json(res, 409, { error: 'Email already exists' });
    const u = { id: nextId++, name: b.name, email: b.email, role: b.role === 'admin' ? 'admin' : 'user' };
    users.push(u);
    return json(res, 201, u);
  }
  if ((r = m('PATCH', /^\/api\/users\/(\d+)$/)) || (r = m('PUT', /^\/api\/users\/(\d+)$/))) {
    const u = users.find((x) => x.id === Number(r[1]));
    if (!u) return json(res, 404, { error: 'Not found' });
    const b = await readBody(req);
    if (b?.email !== undefined && !validEmail(b.email)) return json(res, 422, { error: 'Invalid email' });
    Object.assign(u, { name: b?.name ?? u.name, email: b?.email ?? u.email, role: b?.role ?? u.role });
    return json(res, 200, u);
  }
  if ((r = m('DELETE', /^\/api\/users\/(\d+)$/))) {
    const i = users.findIndex((x) => x.id === Number(r[1]));
    if (i < 0) return json(res, 404, { error: 'Not found' });
    users.splice(i, 1);
    res.writeHead(204).end();
    return;
  }
  if (m('GET', /^\/api\/products$/)) {
    const c = url.searchParams.get('category');
    return json(res, 200, { data: c ? products.filter((x) => x.category === c) : products });
  }
  if ((r = m('GET', /^\/api\/products\/(\d+)$/))) {
    const x = products.find((y) => y.id === Number(r[1]));
    return x ? json(res, 200, x) : json(res, 404, { error: 'Not found' });
  }
  if (m('POST', /^\/api\/products$/)) {
    const b = await readBody(req);
    const valid = b && typeof b.name === 'string' && b.name.length >= 2 && b.name.length <= 60 && typeof b.price === 'number' && b.price >= 0 && b.price <= 10000;
    if (!valid || (b.stock !== undefined && !(Number.isInteger(b.stock) && b.stock >= 0 && b.stock <= 1000)) || (b.category !== undefined && !['books', 'games', 'tools'].includes(b.category))) {
      return json(res, 422, { error: 'name (2-60 chars) and price (0-10000) are required; stock 0-1000; category books|games|tools' });
    }
    const x = { id: nextProductId++, name: b.name, price: b.price, stock: b.stock ?? 0, category: b.category ?? 'books' };
    products.push(x);
    return json(res, 201, x);
  }
  const cartKey = (req.headers.authorization || '').replace(/^Bearer /, '');
  const cartView = () => {
    const items = carts.get(cartKey) ?? [];
    return { items, total: Math.round(items.reduce((a, i) => a + (products.find((x) => x.id === i.productId)?.price ?? 0) * i.quantity, 0) * 100) / 100 };
  };
  if (m('GET', /^\/api\/cart$/)) return json(res, 200, cartView());
  if (m('POST', /^\/api\/cart\/items$/)) {
    const b = await readBody(req);
    if (!b || !Number.isInteger(b.productId) || !Number.isInteger(b.quantity) || b.quantity < 1 || b.quantity > 10) return json(res, 422, { error: 'productId and quantity (1-10) are required' });
    if (!products.some((x) => x.id === b.productId)) return json(res, 404, { error: 'Unknown product' });
    const items = carts.get(cartKey) ?? [];
    const line = items.find((i) => i.productId === b.productId);
    if (line) line.quantity += b.quantity;
    else items.push({ productId: b.productId, quantity: b.quantity });
    // shortcut: carts live in memory per token and are never evicted; fine for a demo app.
    carts.set(cartKey, items);
    return json(res, 201, cartView());
  }
  if (p.startsWith('/api/')) return json(res, 404, { error: 'Not found' });

  // ── Web UI ───────────────────────────────────────────────
  if (m('GET', /^\/$/) || m('GET', /^\/login$/)) return html(res, loginPage());
  if (m('POST', /^\/login$/)) {
    const b = await readBody(req);
    if (b?.email !== CREDENTIALS.email || b?.password !== CREDENTIALS.password) return html(res, loginPage('Invalid email or password'), 401);
    const token = crypto.randomBytes(16).toString('hex');
    tokens.add(token);
    res.writeHead(302, { location: '/users', 'set-cookie': `demo_session=${token}; HttpOnly; Path=/` });
    return res.end();
  }
  if (m('GET', /^\/logout$/)) {
    tokens.delete(cookies(req).demo_session);
    res.writeHead(302, { location: '/login', 'set-cookie': 'demo_session=; Max-Age=0; Path=/' });
    return res.end();
  }
  if (!authed(req)) {
    res.writeHead(302, { location: '/login' });
    return res.end();
  }
  if (m('GET', /^\/users$/)) return html(res, usersPage(url.searchParams.get('flash') || ''));
  if (m('POST', /^\/users$/)) {
    const b = await readBody(req);
    if (!b?.name || !validEmail(b.email)) return html(res, usersPage('Name and a valid email are required'), 422);
    users.push({ id: nextId++, name: b.name, email: b.email, role: b.role === 'admin' ? 'admin' : 'user' });
    res.writeHead(302, { location: '/users?flash=User%20created' });
    return res.end();
  }
  if ((r = m('GET', /^\/users\/(\d+)\/edit$/))) {
    const u = users.find((x) => x.id === Number(r[1]));
    return u ? html(res, editPage(u)) : html(res, layout('Not found', '<h1>Not found</h1>'), 404);
  }
  if ((r = m('POST', /^\/users\/(\d+)$/))) {
    const u = users.find((x) => x.id === Number(r[1]));
    if (!u) return html(res, layout('Not found', '<h1>Not found</h1>'), 404);
    const b = await readBody(req);
    if (!b?.name) return html(res, editPage(u, 'Name is required'), 422);
    Object.assign(u, { name: b.name, role: b.role === 'admin' ? 'admin' : 'user' });
    res.writeHead(302, { location: '/users?flash=User%20updated' });
    return res.end();
  }
  if ((r = m('POST', /^\/users\/(\d+)\/delete$/))) {
    users = users.filter((x) => x.id !== Number(r[1]));
    res.writeHead(302, { location: '/users?flash=User%20deleted' });
    return res.end();
  }
  html(res, layout('Not found', '<h1>Not found</h1>'), 404);
});

server.listen(PORT, () => console.log(`demo app on :${PORT}`));
