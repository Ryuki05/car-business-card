const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function renderHeader(info) {
  const bar = { innerHTML: '' };
  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById: () => bar,
    },
    location: { pathname: '/card/example/qr' },
    fetch: async () => ({ ok: true, json: async () => info }),
  });
  vm.runInContext(fs.readFileSync(require.resolve('./public/common.js'), 'utf8'), context);
  await vm.runInContext("renderMenu('example')", context);
  return bar.innerHTML;
}

test('ログイン中はヘッダーにユーザー名を表示する', async () => {
  const header = await renderHeader({ accounts: true, canEdit: true, loginId: 'driver' });
  assert.match(header, /ログイン中：driver/);
  assert.match(header, /メニュー/);
});

test('ログアウト中とローカルモードではユーザー名を表示しない', async () => {
  for (const info of [
    { accounts: true, canEdit: false, loginId: '' },
    { accounts: false, canEdit: true, loginId: '' },
  ]) {
    assert.doesNotMatch(await renderHeader(info), /ログイン中：/);
  }
});
