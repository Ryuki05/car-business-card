// caradmin.html（管理画面）の動き
const BASE = '/Caradmin/api';
const notice = document.getElementById('notice');
const $ = (id) => document.getElementById(id);

function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

// 日付（2026-12-05T01:23:45.000Z）を「2026/12/5」の形にする
function day(iso) {
  return iso ? new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '';
}

const jsonHeaders = { 'Content-Type': 'application/json' };

// アカウントと車の一覧を読んで表を作る。ログインしていなければログインの欄を出す
async function load() {
  const res = await fetch(BASE + '/data');
  if (res.status === 401) {
    $('dashboard').hidden = true;
    $('loginForm').hidden = false;
    return;
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '読み込めませんでした');

  $('loginForm').hidden = true;
  $('dashboard').hidden = false;
  $('userCount').textContent = data.users.length;
  $('carCount').textContent = data.cars.length;

  $('users').innerHTML = data.users.map((u) =>
    '<tr><td>' + escapeHtml(u.loginId) + '</td><td>' + day(u.createdAt) + '</td><td>' + u.cars + '台</td>' +
    '<td class="actions">' +
    '<button type="button" class="small-btn secondary" data-reset="' + u.id + '" data-name="' + escapeHtml(u.loginId) + '">パスワードを決め直す</button>' +
    '<button type="button" class="small-btn danger" data-user="' + u.id + '" data-name="' + escapeHtml(u.loginId) + '">消す</button>' +
    '</td></tr>'
  ).join('') || '<tr><td colspan="4">まだありません</td></tr>';

  $('cars').innerHTML = data.cars.map((c) =>
    '<tr><td>' + escapeHtml(c.maker + ' ' + c.model) + '</td><td>' + escapeHtml(c.ownerName) + '</td>' +
    '<td>' + (c.loginId ? escapeHtml(c.loginId) : '<span class="small">なし</span>') + '</td>' +
    '<td>' + c.customs + '件</td><td>' + day(c.updatedAt) + '</td>' +
    '<td class="actions">' +
    '<a class="btn small-btn secondary" target="_blank" rel="noopener" href="/card/' + encodeURIComponent(c.slug) + '">見る</a>' +
    '<button type="button" class="small-btn danger" data-car="' + escapeHtml(c.slug) + '" data-name="' + escapeHtml(c.maker + ' ' + c.model) + '">消す</button>' +
    '</td></tr>'
  ).join('') || '<tr><td colspan="6">まだありません</td></tr>';
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  notice.textContent = '';
  const data = Object.fromEntries(new FormData(e.target));
  try {
    await api(BASE + '/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify(data) });
    e.target.reset();
    await load();
  } catch (error) {
    showNotice(error.message);
  }
});

$('logout').addEventListener('click', async () => {
  await api(BASE + '/logout', { method: 'POST' }).catch(() => {});
  location.reload();
});

$('reload').addEventListener('click', () => load().catch((error) => showNotice(error.message)));

// 表の中のボタン
document.addEventListener('click', async (e) => {
  const button = e.target.closest('button[data-user], button[data-car], button[data-reset]');
  if (!button) return;
  const name = button.dataset.name;
  notice.textContent = '';
  try {
    if (button.dataset.user) {
      if (!confirm('アカウント「' + name + '」と、その車を全部消します。元には戻せません。消しますか？')) return;
      await api(BASE + '/users/' + button.dataset.user, { method: 'DELETE' });
    } else if (button.dataset.car) {
      if (!confirm('「' + name + '」を消します。QRコードを読んでも見られなくなります。消しますか？')) return;
      await api(BASE + '/cars/' + encodeURIComponent(button.dataset.car), { method: 'DELETE' });
    } else {
      const password = prompt('「' + name + '」の新しいパスワード（8文字以上）');
      if (!password) return;
      await api(BASE + '/users/' + button.dataset.reset + '/password', {
        method: 'POST', headers: jsonHeaders, body: JSON.stringify({ password }),
      });
      showNotice('「' + name + '」のパスワードを決め直しました。本人に伝えてください。');
    }
    await load();
  } catch (error) {
    showNotice(error.message);
  }
});

load().catch((error) => showNotice(error.message));
