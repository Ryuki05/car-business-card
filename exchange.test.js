const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

test('認可、入力検証、共有と名刺交換を検証する', async (t) => {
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
    env: { ...process.env, PUBLIC_MODE: '1', PORT: String(port), DATABASE_URL: '', ADMIN_ID: 'admin', ADMIN_PASSWORD: 'admin-test-password',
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

  async function request(url, { method = 'GET', cookie, data, headers = {}, body } = {}) {
    if (cookie) headers.cookie = cookie;
    if (data) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, {
      method, headers, body: data ? JSON.stringify(data) : body,
    });
    const result = res.headers.get('content-type')?.includes('application/json')
      ? await res.json() : await res.text();
    return { status: res.status, body: result, headers: res.headers,
      cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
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
  assert.equal((await request('/Caradmin/api/data', { cookie: owner })).status, 401);
  assert.equal((await request('/api/my/announcements')).status, 401);
  const adminLogin = await request('/Caradmin/api/login', {
    method: 'POST', data: { loginId: 'admin', password: 'admin-test-password' },
  });
  assert.equal(adminLogin.status, 200);
  const admin = adminLogin.cookie;
  const initialAdminData = await request('/Caradmin/api/data', { cookie: admin });
  const ownerId = initialAdminData.body.users.find((u) => u.loginId === 'owner').id;
  assert.equal((await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: owner, data: { recipientId: null, title: 'No', body: 'No' },
  })).status, 401);
  assert.equal((await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: admin, headers: { origin: 'https://other.example' },
    data: { recipientId: null, title: 'No', body: 'No' },
  })).status, 403);
  assert.equal((await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: admin, data: { recipientId: null, title: '', body: 'No' },
  })).status, 400);
  assert.equal((await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: admin, data: { recipientId: 999999, title: 'No', body: 'No' },
  })).status, 404);
  const global = await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: admin, data: { recipientId: null, title: '全体', body: '全員へ' },
  });
  const personal = await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: admin, data: { recipientId: ownerId, title: '個別', body: '<script>private</script>' },
  });
  assert.equal(global.status, 201);
  assert.equal(personal.status, 201);
  const ownerMessages = await request('/api/my/announcements', { cookie: owner });
  assert.equal(ownerMessages.body.length, 2);
  assert.equal(ownerMessages.body[0].body, '<script>private</script>');
  assert.equal((await request('/api/my/announcements', { cookie: visitor })).body.length, 1);
  const lateUser = await signup('late_user');
  assert.deepEqual((await request('/api/my/announcements', { cookie: lateUser })).body.map((m) => m.id), [global.body.id]);
  assert.equal((await request('/api/my/announcements/' + personal.body.id + '/read', {
    method: 'POST', cookie: visitor,
  })).status, 404);
  for (let i = 0; i < 2; i++) {
    assert.equal((await request('/api/my/announcements/' + global.body.id + '/read', {
      method: 'POST', cookie: owner,
    })).status, 200);
  }
  assert.ok((await request('/api/my/announcements', { cookie: owner })).body.find((m) => m.id === global.body.id).readAt);
  assert.equal((await request('/api/my/announcements', { cookie: visitor })).body[0].readAt, null);
  assert.equal((await request('/Caradmin/api/announcements/' + personal.body.id, {
    method: 'DELETE', cookie: admin,
  })).status, 200);
  assert.equal((await request('/api/my/announcements', { cookie: owner })).body.length, 1);
  const adminData = await request('/Caradmin/api/data', { cookie: admin });
  assert.equal(adminData.body.announcements.length, 1);
  assert.equal(adminData.body.audit.filter((a) => a.action === 'お知らせ送信').length, 2);
  assert.ok(adminData.body.audit.some((a) => a.action === 'お知らせ送信' && a.target.includes('owner')));
  assert.equal(adminData.body.audit[0].action, 'お知らせ削除');
  const lateId = adminData.body.users.find((u) => u.loginId === 'late_user').id;
  assert.equal((await request('/Caradmin/api/announcements', {
    method: 'POST', cookie: admin, data: { recipientId: lateId, title: '個別', body: '削除対象' },
  })).status, 201);
  assert.equal((await request('/Caradmin/api/users/' + lateId + '/password', {
    method: 'POST', cookie: admin, data: { password: 'new-password123' },
  })).status, 200);
  assert.equal((await request('/api/my/announcements', { cookie: lateUser })).status, 401);
  assert.equal((await request('/Caradmin/api/users/' + lateId, { method: 'DELETE', cookie: admin })).status, 200);
  const afterDelete = await request('/Caradmin/api/data', { cookie: admin });
  assert.equal(afterDelete.body.announcements.length, 1);
  assert.equal(afterDelete.body.audit[0].action, 'アカウント削除');
  assert.ok(afterDelete.body.audit.some((a) => a.action === 'パスワード再設定'));
  const carData = { ownerName: 'Owner', maker: 'Toyota', model: 'GR86', katashiki: 'ZN8', customs: [] };
  const created = await request('/api/cars', {
    method: 'POST', cookie: owner,
    data: carData,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const slug = created.body.slug;
  const exchangeUrl = '/api/my/exchanged/' + slug;

  for (const [method, suffix] of [
    ['PUT', ''], ['DELETE', ''], ['POST', '/photo'], ['GET', '/edit'],
  ]) {
    const result = await request('/api/cars/' + slug + suffix, {
      method, cookie: visitor, ...(method === 'PUT' ? { data: carData } : {}),
    });
    assert.equal(result.status, 403, method + suffix);
  }

  const invalidCases = [
    [{ ownerName: { a: 1 } }, 'ownerName'],
    [{ maker: ['Toyota'] }, 'maker'],
    [{ model: 123 }, 'model'],
    [{ drive: 'XX' }, 'drive'],
    [{ showPrice: 'yes' }, 'showPrice'],
    [{ showPrice: '0' }, 'showPrice'],
    [{ showPrice: 2 }, 'showPrice'],
    [{ showPrice: null }, 'showPrice'],
    [{ customs: [{ category: 'その他', partName: 'Part', price: 123 }] }, 'price'],
    [{ customs: [{ category: 'その他', partName: 'Part', installedOn: '2025-02-29' }] }, 'installedOn'],
    [{ customs: [{ category: 'その他', partName: 'Part', installedOn: '2025-13-45' }] }, 'installedOn'],
  ];
  for (const [patch, field] of invalidCases) {
    const result = await request('/api/cars/' + slug, {
      method: 'PUT', cookie: owner, data: { ...carData, ...patch },
    });
    assert.equal(result.status, 400, JSON.stringify(patch));
    assert.equal(result.body.field, field);
  }
  const carFields = ['ownerName', 'maker', 'model', 'katashiki', 'year', 'grade', 'color',
    'engine', 'displacement', 'power', 'drive', 'transmission', 'mileage',
    'instagram', 'x', 'youtube', 'tiktok', 'facebook', 'minkara', 'sns', 'comment'];
  const customFields = ['category', 'partName', 'brand', 'partNumber', 'spec', 'installedOn', 'price', 'shop', 'memo'];
  for (const field of carFields) {
    for (const value of [null, 42, {}, []]) {
      const result = await request('/api/cars/' + slug, {
        method: 'PUT', cookie: owner, data: { ...carData, [field]: value },
      });
      assert.equal(result.status, 400, field + ' ' + JSON.stringify(value));
      assert.equal(result.body.field, field);
    }
  }
  for (const field of customFields) {
    for (const value of [null, 42, {}, []]) {
      const result = await request('/api/cars/' + slug, {
        method: 'PUT', cookie: owner,
        data: { ...carData, customs: [{ category: 'その他', partName: 'Part', [field]: value }] },
      });
      assert.equal(result.status, 400, field + ' ' + JSON.stringify(value));
      assert.equal(result.body.field, field);
      assert.equal(result.body.customIndex, 0);
    }
    for (const [drive, showPrice] of [['', false], ['FF', true], ['FR', 0], ['MR', 1], ['RR', false], ['4WD', true]]) {
      const result = await request('/api/cars/' + slug, {
        method: 'PUT', cookie: owner,
        data: { ...carData, drive, showPrice,
          customs: [{ category: 'その他', partName: 'Part', installedOn: '2024-02-29' }] },
      });
      assert.equal(result.status, 200, drive);
    }
  }
  const valid = await request('/api/cars/' + slug, {
    method: 'PUT', cookie: owner,
    data: { ...carData, showPrice: false, drive: 'FR',
      customs: [{ category: 'その他', partName: 'Part', installedOn: '2999-01-01' }] },
  });
  assert.equal(valid.status, 200);
  const publicCar = await request('/api/cars/' + slug);
  assert.equal(Object.hasOwn(publicCar.body, 'userId'), false);
  assert.equal(publicCar.body.customs[0].installedOn, '2999-01-01');

  const html = await request('/card/' + slug);
  assert.equal(html.headers.get('cache-control'), 'no-store');
  assert.match(html.body, /property="og:title" content="Toyota GR86｜カー名刺"/);
  assert.match(html.body, /property="og:image" content="http:\/\/127\.0\.0\.1:\d+\/og-default\.png"/);
  const script = await request('/common.js');
  assert.equal(script.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  const cachedScript = await request('/common.js', { headers: { 'if-none-match': script.headers.get('etag') } });
  assert.equal(cachedScript.status, 304);

  const photo = new FormData();
  photo.append('photo', new Blob([fs.readFileSync(path.join(dir, 'public', 'og-default.png'))], { type: 'image/png' }), 'photo.png');
  const uploaded = await request('/api/cars/' + slug + '/photo', { method: 'POST', cookie: owner, body: photo });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  const image = await request('/uploads/' + uploaded.body.photo);
  assert.equal(image.headers.get('cache-control'), 'private, max-age=0, must-revalidate');
  assert.equal((await request('/uploads/' + uploaded.body.photo, {
    headers: { 'if-none-match': image.headers.get('etag') },
  })).status, 304);
  assert.match((await request('/card/' + slug)).body, /property="og:image" content="[^"]+\/uploads\/[^"]+\.png"/);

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
  assert.equal((await request('/uploads/' + uploaded.body.photo)).status, 404);

  for (let i = 0; i < 10; i++) {
    const result = await request('/api/auth/login', {
      method: 'POST', data: { loginId: 'target_user', password: 'bad-password' },
      headers: { 'x-forwarded-for': '192.0.2.' + (i + 1) },
    });
    assert.equal(result.status, 401);
  }
  assert.equal((await request('/api/auth/login', {
    method: 'POST', data: { loginId: 'target_user', password: 'bad-password' },
    headers: { 'x-forwarded-for': '192.0.2.20' },
  })).status, 429);
  assert.equal((await request('/api/auth/signup', {
    method: 'POST', data: { loginId: 'target_user', password: 'password123' },
    headers: { 'x-forwarded-for': '192.0.2.21' },
  })).status, 429);

  for (let i = 0; i < 10; i++) {
    const result = await request('/api/auth/login', {
      method: 'POST', data: { loginId: 'other_' + i, password: 'bad-password' },
      headers: { 'x-forwarded-for': '198.51.100.1' },
    });
    assert.equal(result.status, 401);
  }
  assert.equal((await request('/api/auth/signup', {
    method: 'POST', data: { loginId: 'another_user', password: 'password123' },
    headers: { 'x-forwarded-for': '198.51.100.1' },
  })).status, 429);
});
