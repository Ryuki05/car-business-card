const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');

test('QRページを表示し、セッションCookieを正しいパスで消去する', async (t) => {
  process.env.PUBLIC_MODE = '1';
  process.env.PORT = '0';
  process.env.APP_URL = '';
  process.env.RENDER_EXTERNAL_URL = '';

  const dbPath = require.resolve('./db');
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      ready: Promise.resolve(),
      findSession: async () => ({ userId: 1 }),
    },
  };

  const createServer = http.createServer;
  let server;
  http.createServer = (...args) => {
    server = createServer(...args);
    return server;
  };
  t.after(() => {
    http.createServer = createServer;
    delete require.cache[dbPath];
    if (server) server.close();
  });

  require('./server');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(server);
  if (!server.listening) await once(server, 'listening');
  http.createServer = createServer;

  const get = (path) => new Promise((resolve, reject) => {
    http.get({
      host: '127.0.0.1',
      port: server.address().port,
      path,
      headers: { host: 'localhost:0', cookie: 'cbc_session=example' },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, cookies: res.headers['set-cookie'], body }));
    }).on('error', reject);
  });

  const qr = await get('/card/example/qr');
  assert.equal(qr.status, 200, qr.body);
  assert.match(qr.body, /share\.js/);
  assert.deepEqual(qr.cookies, [
    'cbc_admin=; Path=/Caradmin; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
    'cbc_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
  ]);

  const profile = await get('/card/example');
  assert.equal(profile.status, 200);
  assert.equal(profile.cookies, undefined);
});
