const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');

test('QRページと紹介ページはセッションCookieを消去しない', async (t) => {
  process.env.PUBLIC_MODE = '1';
  process.env.PORT = '0';
  process.env.APP_URL = 'https://example.test';
  process.env.RENDER_EXTERNAL_URL = '';

  const dbPath = require.resolve('./db');
  let sessionLookups = 0;
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      ready: Promise.resolve(),
      findCar: async (slug) => ({ slug, maker: 'Toyota', model: 'GR86', ownerName: '<Owner>', photo: '' }),
      findSession: async () => {
        sessionLookups++;
        return { userId: 1 };
      },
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
      res.on('end', () => resolve({ status: res.statusCode, cookies: res.headers['set-cookie'],
        hsts: res.headers['strict-transport-security'], body }));
    }).on('error', reject);
  });

  const qr = await get('/card/example/qr');
  assert.equal(qr.status, 200, qr.body);
  assert.match(qr.body, /share\.js/);
  assert.equal(qr.hsts, 'max-age=31536000; includeSubDomains');
  assert.equal(qr.cookies, undefined);
  assert.equal(sessionLookups, 1);

  const profile = await get('/card/example');
  assert.equal(profile.status, 200);
  assert.equal(profile.cookies, undefined);
  assert.match(profile.body, /content="&lt;Owner&gt;さんの愛車/);
  assert.equal(sessionLookups, 1);

  const managed = await get('/card/example?manage=1');
  assert.equal(managed.status, 200);
  assert.equal(sessionLookups, 2);
});
