const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

test('名刺交換の保存はアカウントごとに分離され、車の削除にも追従する', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'car-card-test-'));
  for (const name of ['server.js', 'db.js', 'auth.js', 'security.js', 'qr.js', 'pdf.js']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(dir, name));
  }
  fs.cpSync(path.join(__dirname, 'public'), path.join(dir, 'public'), { recursive: true });

  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));

  const launcher = [
    "const http = require('node:http');",
    'const listen = http.Server.prototype.listen;',
    "http.Server.prototype.listen = function(port, host) { return listen.call(this, port, '127.0.0.1'); };",
    "require('./server');",
  ].join(' ');
  const child = spawn(process.execPath, ['-e', launcher], {
    cwd: dir,
    env: { ...process.env, PUBLIC_MODE: '1', PORT: String(port), DATABASE_URL: '',
      APP_URL: '', RENDER_EXTERNAL_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { output += data; });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let started = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(output);
    if (output.includes('公開モードで起動しました')) {
      started = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(started, output);

  async function request(url, { method = 'GET', cookie, data } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (data) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, {
      method, headers, body: data ? JSON.stringify(data) : undefined,
    });
    const body = await res.json();
    return { status: res.status, body, cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
  }

  async function signup(loginId) {
    const result = await request('/api/auth/signup', {
      method: 'POST', data: { loginId, password: 'password123' },
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.cookie;
  }

  const owner = await signup('owner');
  const visitor = await signup('visitor');
  const created = await request('/api/cars', {
    method: 'POST', cookie: owner,
    data: { ownerName: 'Owner', maker: 'Toyota', model: 'GR86', katashiki: 'ZN8', customs: [] },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const slug = created.body.slug;
  const exchangeUrl = '/api/my/exchanged/' + slug;

  assert.equal((await request('/api/my/exchanged')).status, 401);
  assert.equal((await request(exchangeUrl, { method: 'POST' })).status, 403);
  assert.equal((await request('/api/my/exchanged/missing', { method: 'POST', cookie: visitor })).status, 404);
  assert.equal((await request(exchangeUrl, { method: 'POST', cookie: visitor })).status, 200);
  assert.equal((await request(exchangeUrl, { method: 'POST', cookie: visitor })).status, 200);
  assert.deepEqual((await request('/api/my/exchanged', { cookie: owner })).body, []);
  const saved = (await request('/api/my/exchanged', { cookie: visitor })).body;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].slug, slug);
  assert.equal(saved[0].model, 'GR86');

  assert.equal((await request(exchangeUrl, { method: 'DELETE', cookie: owner })).status, 200);
  assert.equal((await request('/api/my/exchanged', { cookie: visitor })).body.length, 1);
  assert.equal((await request(exchangeUrl, { method: 'DELETE', cookie: visitor })).status, 200);
  assert.deepEqual((await request('/api/my/exchanged', { cookie: visitor })).body, []);

  await request(exchangeUrl, { method: 'POST', cookie: visitor });
  assert.equal((await request('/api/cars/' + slug, { method: 'DELETE', cookie: owner })).status, 200);
  assert.deepEqual((await request('/api/my/exchanged', { cookie: visitor })).body, []);
});
