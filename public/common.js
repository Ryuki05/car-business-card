// どの画面でも使う関数

// SNSの欄の名前と、ボタンに出す文字
const SNS_LIST = [
  ['instagram', 'Instagram'], ['x', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'],
  ['facebook', 'Facebook'], ['minkara', 'みんカラ'], ['sns', 'その他のリンク'],
];

// 入力された文字を HTML に入れる前に、タグとして扱われない形に変える
// （名前欄に <script> などを書かれても動かないようにする）
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// サーバーを呼び出す。失敗したときはサーバーのメッセージをエラーにする
async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'うまくいきませんでした');
  return data;
}

// ===== このブラウザで登録した車の一覧（編集キーもここに覚えておく） =====

const STORAGE_KEY = 'myCars';

function loadMyCars() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function saveMyCar(car) {
  const others = loadMyCars().filter((c) => c.slug !== car.slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify([car, ...others]));
}

function forgetMyCar(slug) {
  const others = loadMyCars().filter((c) => c.slug !== slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(others));
}

// ===== アカウント（公開しているとき） =====

// 「編集できるか」「アカウントを使うか」「ログインID」。何度も聞かないように覚えておく
let infoCache;
function getInfo() {
  infoCache ||= api('/api/info').catch(() => ({ canEdit: false, accounts: false, loginId: '' }));
  return infoCache;
}

// 自分の車の一覧 [{ slug, title, editKey? }]
//   公開しているとき … ログインしているアカウントの車をサーバーから読む
//   このパソコンで使うとき … このブラウザに覚えている車
async function myCars() {
  const info = await getInfo();
  if (!info.accounts) return loadMyCars();
  if (!info.canEdit) return [];
  const cars = await api('/api/my/cars').catch(() => []);
  return cars.map((c) => ({ slug: c.slug, title: c.maker + ' ' + c.model }));
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  location.href = '/login';
}

// ===== ハンバーガーメニュー =====

// 上のバーを作る。slug は、メニューから開く車のID
async function renderMenu(slug) {
  // 編集できるかどうか。分からないときは「できない」にする
  const { canEdit, accounts } = await getInfo();
  const target = slug || (await myCars())[0]?.slug;

  const links = [];
  if (canEdit) links.push(['/', '登録・編集']);
  if (target) {
    const base = '/card/' + encodeURIComponent(target);
    links.push(
      [base, '愛車のプロフィール'],
      [base + '/qr', '紹介用QRコード'],
      [base + '/pdf', 'PDFダウンロード'],
      [base + '/print', '名刺の印刷'],
    );
  }
  if (accounts) links.push(canEdit ? ['#logout', 'ログアウト'] : ['/login', 'ログイン・アカウント作成']);

  const home = canEdit ? '/' : links[0]?.[0] || '#';
  const bar = document.getElementById('topbar');
  bar.innerHTML =
    '<a class="brand" href="' + home + '">カー名刺</a>' +
    '<button type="button" class="menu-button" aria-expanded="false" aria-controls="menu">' +
    '<span class="bars" aria-hidden="true"></span>メニュー</button>' +
    '<ul class="menu" id="menu" hidden>' +
    links.map(([href, label]) =>
      '<li><a href="' + href + '"' + (location.pathname === href ? ' aria-current="page"' : '') + '>' + label + '</a></li>'
    ).join('') +
    '</ul>';
}

function setMenu(open) {
  const menu = document.getElementById('menu');
  if (!menu) return;
  menu.hidden = !open;
  document.querySelector('.menu-button').setAttribute('aria-expanded', String(open));
}

// ボタンで開け閉めする。メニューの外を押すか Esc キーでも閉じる
document.addEventListener('click', (e) => {
  if (e.target.closest('a[href="#logout"]')) {
    e.preventDefault();
    logout();
    return;
  }
  if (e.target.closest('.menu-button')) setMenu(document.getElementById('menu').hidden);
  else if (!e.target.closest('.menu')) setMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setMenu(false);
});

// ===== 車ごとのページ =====

// URL（/card/車のID/…）の車を読み込んで、render に渡す
async function startCarPage(render) {
  const slug = location.pathname.split('/')[2];
  const loading = document.getElementById('loading');
  try {
    renderMenu(slug);
    const car = await api('/api/cars/' + encodeURIComponent(slug));
    document.title = car.maker + ' ' + car.model + '｜カー名刺';
    await render(car);
    loading.hidden = true;
    document.getElementById('page').hidden = false;
  } catch (error) {
    loading.textContent = error.message;
  }
}

// QRコードのアドレスが localhost だと、スマホからは開けない
function isLocalUrl(url) {
  return /\/\/(localhost|127\.0\.0\.1)/.test(url);
}

// 入力欄の中身をコピーして、ボタンの文字で結果を知らせる
async function copyText(input, button) {
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    button.textContent = 'コピーしました';
  } catch {
    // http でスマホから開いたときは自動コピーが使えないことがある
    button.textContent = '選択中の文字をコピーしてください';
  }
}
