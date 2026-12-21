// =====================================================================
//  common.js  全画面で共通で使う関数・定数
// =====================================================================

// ===== SNS リンク設定 ============================================

// SNS ごとの DB キー名と、UI で表示するボタンラベル
// [ DB キー, ボタンテキスト ]
const SNS_LIST = [
  ['instagram', 'Instagram'],
  ['x', 'X'],
  ['youtube', 'YouTube'],
  ['tiktok', 'TikTok'],
  ['facebook', 'Facebook'],
  ['minkara', 'みんカラ'],
  ['sns', 'その他のリンク'],
];

// ===== HTML エスケープ（XSS 対策） ================================

// ユーザー入力をブラウザに表示する前に「HTML タグとして実行されない」ように変換
// 入力値に <script> や onclick= などが含まれても、文字列として表示されるだけになる
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')      // & → &amp;
    .replaceAll('<', '&lt;')       // < → &lt; （タグの開始を無効化）
    .replaceAll('>', '&gt;')       // > → &gt; （タグの終了を無効化）
    .replaceAll('"', '&quot;')     // " → &quot; （属性値の閉じを無効化）
    .replaceAll("'", '&#039;');    // ' → &#039; （シングルクォートを無効化）
}

// ===== API 呼び出し ============================================

// サーバーの API エンドポイントを呼び出す
// url：呼び出す URL（例：'/api/cars'）
// options：fetch オプション（method、body など）
// 戻り値：レスポンスをパースした JSON オブジェクト
// エラー時：サーバーから返されたエラーメッセージを例外として投げる
async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));  // JSON パース失敗時は空オブジェクト
  if (!res.ok) {
    // HTTP 20x 以外ならエラー
    const error = new Error(data.error || 'うまくいきませんでした');
    error.field = data.field;
    error.customIndex = data.customIndex;
    throw error;
  }
  return data;
}

// ===== ローカルストレージ操作（このブラウザで登録した車を記憶） =====

// ブラウザのローカルストレージに保存する鍵の名前
const STORAGE_KEY = 'myCars';

// このブラウザに記憶されている自分の車の一覧を取得
// 戻り値：[ { slug, editKey }, ... ]
function loadMyCars() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    // 壊れたデータなら空配列を返す
    return [];
  }
}

// 車の登録情報をブラウザのローカルストレージに保存（編集キーも一緒に保存）
// car：{ slug, editKey } などを含むオブジェクト
function saveMyCar(car) {
  // 同じ slug の古いデータを削除して、新しいものを先頭に挿入
  const others = loadMyCars().filter((c) => c.slug !== car.slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify([car, ...others]));
}

// ブラウザから車の記憶を削除
// slug：削除対象の車 ID
function forgetMyCar(slug) {
  const others = loadMyCars().filter((c) => c.slug !== slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(others));
}

// ===== アカウント・ログイン（公開モード時のみ） ===================

// 2つのモード設定：
//   - canEdit：この人は車を登録・編集できるか
//   - accounts：このサーバーはアカウントシステムを使っているか
// 何度も問い合わせないようにメモリにキャッシュ
let infoCache;

// サーバーに「このユーザーは何ができるか」を問い合わせる
// キャッシュ実装で、2回目以降は即座に返す
async function getInfo() {
  infoCache ||= api('/api/info');
  return infoCache;
}

// 自分の車の一覧を取得
// 戻り値：[ { slug, title }, ... ] （title は「メーカー 車名」）
// 動作：
//   - 公開モード＋ログイン中 → サーバーから自分のアカウントの車を取得
//   - 公開モード＋ログアウト → 空配列（他人の車は見えない）
//   - ローカルモード → ブラウザのローカルストレージから取得
async function myCars() {
  const info = await getInfo();

  // ローカルモード（アカウントシステムなし）
  if (!info.accounts) {
    return loadMyCars();
  }

  // 公開モード・ログアウト状態
  if (!info.canEdit) {
    return [];
  }

  // 公開モード・ログイン状態 → サーバーから取得
  const cars = await api('/api/my/cars').catch(() => []);
  return cars.map((c) => ({
    slug: c.slug,
    title: c.maker + ' ' + c.model,
  }));
}

// サーバーのログアウト API を呼び出して、ログイン画面に遷移
async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  location.href = '/login';
}

// ===== ハンバーガーメニュー（上部バー） ===========================

// ページ上部のナビゲーションバーを描画
// 編集・表示できる機能を、ユーザーの権限に応じて切り替える
// slug：現在表示している車の ID（QR・PDF ダウンロード等にリンク）
async function renderMenu(slug) {
  // 編集できるかどうかを判定（失敗時はデフォルトで「できない」）
  const { canEdit, accounts, loginId } = await getInfo();

  // メニューから開く対象の車を決定
  // slug が指定されていなければ、自分の車リストから最初の1台
  const target = slug || (await myCars())[0]?.slug;

  // メニュー項目の一覧を組み立て
  const links = [];

  // 編集権限がある場合のみ、登録・編集ページへのリンクを追加
  if (canEdit) links.push(['/', '登録・編集']);

  // 車が選択されていれば、その車の各ページへのリンクを追加
  if (target) {
    const base = '/card/' + encodeURIComponent(target);
    links.push(
      [base + '?manage=1', '愛車のプロフィール'],
      [base + '/qr', '紹介用QRコード'],
      [base + '/pdf', 'PDFダウンロード'],
      [base + '/print', '名刺の印刷'],
    );
  }

  // ログイン関連リンク（アカウントシステム有効時のみ）
  if (accounts) {
    links.push(canEdit ? ['#logout', 'ログアウト'] : ['/login', 'ログイン・アカウント作成']);
  }

  // ホームのリンク先（編集権限があれば /、なければリスト最初のリンク）
  const home = canEdit ? '/' : links[0]?.[0] || '#';

  // HTML を組み立てて、#topbar に挿入
  const bar = document.getElementById('topbar');
  bar.innerHTML =
    '<a class="brand" href="' + home + '">カー名刺</a>' +
    (accounts && canEdit && loginId
      ? '<span class="topbar-user">ログイン中：' + escapeHtml(loginId) + '</span>'
      : '') +
    '<button type="button" class="menu-button" aria-expanded="false" aria-controls="menu">' +
    '<span class="bars" aria-hidden="true"></span>メニュー</button>' +
    '<ul class="menu" id="menu" hidden>' +
    links.map(([href, label]) =>
      '<li><a href="' + href + '"' +
      (location.pathname === href ? ' aria-current="page"' : '') +
      '>' + escapeHtml(label) + '</a></li>'
    ).join('') +
    '</ul>';
}

// メニューの開閉を制御
// open：true でメニュー表示、false で非表示
function setMenu(open) {
  const menu = document.getElementById('menu');
  if (!menu) return;
  menu.hidden = !open;
  document.querySelector('.menu-button').setAttribute('aria-expanded', String(open));
}

// ===== メニュー操作イベント ========================================

// メニューボタン＆外部クリック＆Esc キーでメニューを開閉
document.addEventListener('click', (e) => {
  // ログアウトリンク
  if (e.target.closest('a[href="#logout"]')) {
    e.preventDefault();
    logout();
    return;
  }

  // メニューボタン：トグル
  if (e.target.closest('.menu-button')) {
    setMenu(document.getElementById('menu').hidden);
  }
  // メニュー外をクリック：閉じる
  else if (!e.target.closest('.menu')) {
    setMenu(false);
  }
});

// Esc キーでメニューを閉じる
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setMenu(false);
  }
});

// ===== 車詳細ページの共通処理 ======================================

// URL パスから車 ID を抽出して、サーバーから車情報を読み込み、描画関数に渡す
// render：描画関数（car 情報を受け取って DOM を操作）
// publicView：紹介ページではナビゲーションとログイン情報を使わない
async function startCarPage(render, publicView = false) {
  // URL パスから車 ID と ページタイプを抽出
  const pathParts = location.pathname.split('/');
  const slug = pathParts[2];
  const loading = document.getElementById('loading');
  try {
    if (publicView) {
      const bar = document.getElementById('topbar');
      if (bar) bar.hidden = true;
    } else {
      // 通常ページ：上部メニューを描画
      await renderMenu(slug);
    }

    // 車情報を API で取得
    const car = await api('/api/cars/' + encodeURIComponent(slug),
      publicView ? { credentials: 'omit' } : {});

    // ページタイトルを「メーカー 車名」に更新
    document.title = car.maker + ' ' + car.model + '｜カー名刺';

    // 本体の render 関数で DOM を描画
    await render(car);

    // ローディング画面を非表示、実ページを表示
    loading.hidden = true;
    document.getElementById('page').hidden = false;
  } catch (error) {
    // エラーメッセージをローディング領域に表示したまま
    loading.textContent = error.message;
  }
}

// ===== ユーティリティ ============================================

// URL が localhost または 127.0.0.1 を指していないかチェック
// スマホから QRコード読み込み時、localhost は開けないため
function isLocalUrl(url) {
  return /\/\/(localhost|127\.0\.0\.1)/.test(url);
}

// テキスト入力欄の中身をクリップボードにコピー
// input：<input> 要素
// button：コピー成功/失敗を表示するボタン要素
async function copyText(input, button) {
  input.select();  // テキストを選択状態に
  try {
    await navigator.clipboard.writeText(input.value);
    button.textContent = 'コピーしました';
  } catch {
    // HTTP（非 HTTPS）環境やプライベートブラウジングではクリップボード API が使えない場合がある
    button.textContent = '選択中の文字をコピーしてください';
  }
}
