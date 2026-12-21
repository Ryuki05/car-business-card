// =====================================================================
//  caradmin.js  管理画面（caradmin.html）の動作制御
// =====================================================================

// ===== 定数・設定 ============================================

// 管理画面用の API エンドポイント基底 URL
const BASE = '/Caradmin/api';

// ===== DOM 要素の参照 ==========================================

// メッセージ表示エリア
const notice = document.getElementById('notice');

// DOM 取得のショートカット関数
const $ = (id) => document.getElementById(id);

// ===== ユーティリティ関数 ========================================

// メッセージを通知エリアに表示して、そこまでスクロール
function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

// ISO 8601 形式の日付文字列を、日本語の日付形式に変換
// 例：2026-12-05T01:23:45.000Z → "2026/12/5"
// iso：ISO 形式の日付文字列（null/空なら空文字を返す）
function day(iso) {
  return iso ? new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '';
}

// JSON 送信時の HTTP ヘッダ
const jsonHeaders = { 'Content-Type': 'application/json' };
let adminData = { users: [], cars: [] };

// ===== ダッシュボード読み込み ==================================

// サーバーからアカウント・車の一覧を取得して、管理画面の表を再構築
// ログインしていなければ、ログイン画面を表示
async function load() {
  // サーバーから管理データを取得
  const res = await fetch(BASE + '/data');

  // 認証エラー（401）：ログインが必要
  if (res.status === 401) {
    // 管理画面を非表示にしてログインフォームを表示
    $('dashboard').hidden = true;
    $('loginForm').hidden = false;
    return;
  }

  // JSON をパース
  const data = await res.json();

  // その他のエラー：メッセージを表示
  if (!res.ok) {
    throw new Error(data.error || '読み込めませんでした');
  }

  // ログイン成功：ダッシュボードを表示
  $('loginForm').hidden = true;
  $('dashboard').hidden = false;
  adminData = data;
  const selectedRecipient = $('recipient').value;
  $('recipient').innerHTML = '<option value="all">全ユーザー（今後登録するユーザーを含む）</option>' +
    data.users.map((u) => '<option value="' + u.id + '">' + escapeHtml(u.loginId) + '</option>').join('');
  if ([...$('recipient').options].some((option) => option.value === selectedRecipient)) {
    $('recipient').value = selectedRecipient;
  } else {
    $('recipient').insertAdjacentHTML('beforeend', '<option value="" selected>送信先が見つかりません。選び直してください</option>');
  }
  $('announcements').innerHTML = data.announcements.map((item) =>
    '<article class="admin-announcement"><strong>' + escapeHtml(item.title) + '</strong> ' +
    '<span class="small">' + escapeHtml(day(item.createdAt)) + ' ／ ' +
    escapeHtml(item.recipientId === null ? '全ユーザー' : item.loginId) + '</span>' +
    '<p class="announcement-body">' + escapeHtml(item.body) + '</p>' +
    '<button type="button" class="small-btn danger" data-announcement="' + item.id + '">削除</button></article>'
  ).join('') || '<p class="small">まだありません</p>';
  $('audit').innerHTML = data.audit.map((item) =>
    '<tr><td>' + escapeHtml(new Date(item.createdAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })) +
    '</td><td>' + escapeHtml(item.action) + '</td><td>' + escapeHtml(item.target) + '</td></tr>'
  ).join('') || '<tr><td colspan="3">まだありません</td></tr>';

  // ===== ユーザー統計 ===================================================

  // アカウント総数・車の登録総数を表示
  $('userCount').textContent = data.users.length;
  $('carCount').textContent = data.cars.length;
  renderTables();
}

function renderTables() {
  const userQuery = $('userSearch').value.trim().toLowerCase();
  const carQuery = $('carSearch').value.trim().toLowerCase();
  // ===== ユーザー一覧テーブル ============================================

  // アカウント情報を表の行に変換して、HTML で表示
  $('users').innerHTML = adminData.users.filter((u) => u.loginId.toLowerCase().includes(userQuery)).map((u) =>
    '<tr>' +
      '<td>' + escapeHtml(u.loginId) + '</td>' +  // ログイン ID
      '<td>' + day(u.createdAt) + '</td>' +        // アカウント作成日
      '<td>' + u.cars + '台</td>' +                 // 登録している車の台数
      '<td class="actions">' +
        '<button type="button" class="small-btn secondary" ' +
        'data-reset="' + u.id + '" ' +
        'data-name="' + escapeHtml(u.loginId) + '">パスワードを決め直す</button>' +
        '<button type="button" class="small-btn danger" ' +
        'data-user="' + u.id + '" ' +
        'data-name="' + escapeHtml(u.loginId) + '">消す</button>' +
      '</td>' +
    '</tr>'
  ).join('') || '<tr><td colspan="4">まだありません</td></tr>';

  // ===== 車一覧テーブル ================================================

  // 登録されている全ての車をリストアップ
  $('cars').innerHTML = adminData.cars.filter((c) =>
    [c.maker, c.model, c.ownerName, c.loginId].some((value) => value.toLowerCase().includes(carQuery))
  ).map((c) =>
    '<tr>' +
      '<td>' + escapeHtml(c.maker + ' ' + c.model) + '</td>' +  // メーカー・車名
      '<td>' + escapeHtml(c.ownerName) + '</td>' +               // オーナー名
      '<td>' +
        // ログイン ID（ローカルモードは「なし」と表示）
        (c.loginId ? escapeHtml(c.loginId) : '<span class="small">なし</span>') +
      '</td>' +
      '<td>' + c.customs + '件</td>' +                           // カスタム件数
      '<td>' + day(c.updatedAt) + '</td>' +                      // 最終更新日
      '<td class="actions">' +
        // プロフィール見る
        '<a class="btn small-btn secondary" target="_blank" rel="noopener" ' +
        'href="/card/' + encodeURIComponent(c.slug) + '">見る</a>' +
        // 削除
        '<button type="button" class="small-btn danger" ' +
        'data-car="' + escapeHtml(c.slug) + '" ' +
        'data-name="' + escapeHtml(c.maker + ' ' + c.model) + '">消す</button>' +
      '</td>' +
    '</tr>'
  ).join('') || '<tr><td colspan="6">まだありません</td></tr>';
}

// ===== ログイン処理 ==========================================

// ログインフォーム送信
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();  // ページ再読み込みを防止

  notice.textContent = '';

  // フォームデータを JavaScript オブジェクトに変換
  const data = Object.fromEntries(new FormData(e.target));

  try {
    // サーバーに ログイン情報を送信
    await api(BASE + '/login', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(data),
    });

    // ログイン成功：フォームをリセット
    e.target.reset();

    // ダッシュボードを再読み込み
    await load();
  } catch (error) {
    showNotice(error.message);
  }
});

// ===== ログアウト処理 ========================================

// 「ログアウト」ボタン
$('logout').addEventListener('click', async () => {
  try {
    await api(BASE + '/logout', { method: 'POST' });
    location.reload();
  } catch (error) {
    showNotice(error.message);
  }
});

// ===== リロードボタン ========================================

// 「データを更新」ボタン：テーブルを再読み込み
$('reload').addEventListener('click', () => {
  load().catch((error) => showNotice(error.message));
});

$('userSearch').addEventListener('input', renderTables);
$('carSearch').addEventListener('input', renderTables);

$('announcementForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const recipient = $('recipient');
  const destination = recipient.selectedOptions[0].textContent;
  if (!confirm('「' + destination + '」にお知らせを送信しますか？')) return;
  const button = $('sendAnnouncement');
  button.disabled = true;
  try {
    await api(BASE + '/announcements', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        recipientId: recipient.value === 'all' ? null : Number(recipient.value),
        title: $('announcementTitle').value,
        body: $('announcementBody').value,
      }),
    });
  } catch (error) {
    showNotice(error.message);
    return;
  } finally {
    button.disabled = false;
  }
  event.target.reset();
  try {
    await load();
    showNotice('お知らせを送信しました。');
  } catch (error) {
    showNotice('お知らせは送信しましたが、画面の更新に失敗しました：' + error.message);
  }
});

$('announcements').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-announcement]');
  if (!button || !confirm('このお知らせを削除しますか？ユーザーの画面からも消えます。')) return;
  button.disabled = true;
  try {
    await api(BASE + '/announcements/' + encodeURIComponent(button.dataset.announcement), { method: 'DELETE' });
  } catch (error) {
    showNotice(error.message);
    button.disabled = false;
    return;
  }
  try {
    await load();
    showNotice('お知らせを削除しました。');
  } catch (error) {
    showNotice('お知らせは削除しましたが、画面の更新に失敗しました：' + error.message);
  }
});

let passwordUser = null;
$('cancelPassword').addEventListener('click', () => $('passwordDialog').close());
$('passwordDialog').addEventListener('cancel', (event) => {
  if ($('resetPassword').disabled) event.preventDefault();
});
$('passwordDialog').addEventListener('close', () => {
  $('passwordForm').reset();
  $('passwordNotice').textContent = '';
  passwordUser = null;
});
$('passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const target = passwordUser;
  if (!target) return;
  const button = $('resetPassword');
  button.disabled = true;
  $('cancelPassword').disabled = true;
  try {
    await api(BASE + '/users/' + encodeURIComponent(target.id) + '/password', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ password: $('newPassword').value }),
    });
  } catch (error) {
    $('passwordNotice').textContent = error.message;
    return;
  } finally {
    button.disabled = false;
    $('cancelPassword').disabled = false;
  }
  $('passwordDialog').close();
  const message = '「' + target.name + '」のパスワードを決め直しました。本人に安全な方法で伝えてください。';
  try {
    await load();
    showNotice(message);
  } catch (error) {
    showNotice(message + ' 管理画面の更新に失敗しました：' + error.message);
  }
});

// ===== 管理操作（ユーザー・車の削除、パスワードリセット） ========

// テーブル内のボタン（削除・パスワードリセット等）
document.addEventListener('click', async (e) => {
  // クリックされたボタンが管理操作ボタンかを判定
  const button = e.target.closest(
    'button[data-user], button[data-car], button[data-reset]'
  );
  if (!button) return;

  // ボタンのデータ属性から対象の名前を取得
  const name = button.dataset.name;

  notice.textContent = '';

  try {
    // ===== ユーザー削除 ===================================================

    if (button.dataset.user) {
      // 確認ダイアログを表示（キャンセルなら処理を中止）
      if (!confirm(
        'アカウント「' + name + '」と、その車を全部消します。' +
        '元には戻せません。消しますか？'
      )) {
        return;
      }

      // サーバーに削除リクエスト
      await api(BASE + '/users/' + button.dataset.user, {
        method: 'DELETE',
      });
    }
    // ===== 車削除 ==================================================

    else if (button.dataset.car) {
      // 確認ダイアログを表示（キャンセルなら処理を中止）
      if (!confirm(
        '「' + name + '」を消します。' +
        'QRコードを読んでも見られなくなります。消しますか？'
      )) {
        return;
      }

      // サーバーに削除リクエスト
      await api(BASE + '/cars/' + encodeURIComponent(button.dataset.car), {
        method: 'DELETE',
      });
    }
    // ===== パスワードリセット =============================================

    else {
      passwordUser = { id: button.dataset.reset, name };
      $('passwordTarget').textContent = '対象：' + name;
      $('passwordDialog').showModal();
      return;
    }

    // 操作完了後、テーブルを再読み込み
    await load();
  } catch (error) {
    showNotice(error.message);
  }
});

// ===== 初期化 ================================================

// ページ読み込み時にダッシュボードを初期化
// ログインしていなければ、ログインフォームを表示
load().catch((error) => showNotice(error.message));
