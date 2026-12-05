// =====================================================================
//  common.js  どの画面でも使う関数をまとめたファイル
//
//  登録画面・プロフィール・QRコード・PDF・印刷・ログイン・管理画面と、
//  どの HTML からも <script src="/common.js"> で最初に読み込んでいる。
//  同じ処理を画面ごとに書くと、直すときに全部直さないといけなくなるので、ここに1つだけ置いている。
// =====================================================================


// ---------------------------------------------------------------------
//  SNS の一覧
// ---------------------------------------------------------------------

// 左が DB の列の名前（サーバーから届くデータの名前）、右がボタンに出す文字。
// プロフィール画面でボタンを並べるときに、この順番で使う。
// SNS を増やすときは、ここと server.js と db.js に1行ずつ足せばいい。
const SNS_LIST = [
  ['instagram', 'Instagram'], ['x', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'],
  ['facebook', 'Facebook'], ['minkara', 'みんカラ'], ['sns', 'その他のリンク'],
];


// ---------------------------------------------------------------------
//  escapeHtml  入力された文字を、画面に安全に出せる形にする
// ---------------------------------------------------------------------

// innerHTML に文字をそのまま入れると、「<script>」みたいな文字が
// 本物のタグとして動いてしまう（いたずらでプログラムを書かれる）。
// そこで < や > などの記号を「&lt;」のような“ただの文字”に置きかえてから入れる。
// 例：<b>太字</b> → &lt;b&gt;太字&lt;/b&gt;（画面にはそのまま「<b>太字</b>」と出る）
// & を一番先に置きかえているのは、あとで作った &lt; の & まで置きかえないようにするため。
function escapeHtml(value) {
  return String(value)           // 数字などが来ても文字にそろえる
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')   // href="..." の中に入れたときに、" で閉じられないように
    .replaceAll("'", '&#039;');
}


// ---------------------------------------------------------------------
//  api  サーバーにお願いを送って、返事（JSON）を受け取る
// ---------------------------------------------------------------------

// fetch をそのまま使うと、毎回「JSON にする」「失敗か調べる」を書くことになるので、まとめた。
//   url     … 送り先（例：'/api/cars'）
//   options … 送り方（POST にする、中身を付ける など）。何も渡さなければふつうの GET
// サーバーが「失敗」（400 や 403 など）を返したときは、サーバーが書いたメッセージ
// （例：「メーカーを入力してください」）でエラーにする。呼んだ側は try / catch で受け取って画面に出す。
async function api(url, options = {}) {
  const res = await fetch(url, options);
  // 返事が JSON じゃなかったとき（サーバーが落ちているときなど）は、空のデータにしておく
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'うまくいきませんでした');
  return data;
}


// ---------------------------------------------------------------------
//  このブラウザで登録した車のメモ（アカウントを使わないときだけ使う）
// ---------------------------------------------------------------------

// アカウントがない動かし方では、「どの車が自分のか」をサーバーは知らない。
// なので登録したときに、車のID（slug）と編集キーをこのブラウザの localStorage に覚えておく。
// localStorage は、ブラウザを閉じても消えない小さなメモ帳のようなもの。
// 中身はこんな形の配列：[{ slug: 'ab12…', editKey: 'xy34…', title: '日産 シルビア' }, …]

// メモ帳のどのページに書くか（名前）
const STORAGE_KEY = 'myCars';

// 覚えている車の一覧を読む。何も書いていない・中身が壊れているときは空の配列にする
function loadMyCars() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

// 車を1台覚える。同じ車がもうあれば消してから、いちばん上（最新）に入れ直す
function saveMyCar(car) {
  const others = loadMyCars().filter((c) => c.slug !== car.slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify([car, ...others]));
}

// 車を消したときに、メモからも消す
function forgetMyCar(slug) {
  const others = loadMyCars().filter((c) => c.slug !== slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(others));
}


// ---------------------------------------------------------------------
//  アカウントまわり（ログインしているか、自分の車はどれか）
// ---------------------------------------------------------------------

// サーバーの /api/info に「今の自分」の情報を聞く。返ってくるのはこの3つ。
//   canEdit  … 登録や編集ができるか（ログインしていれば true）
//   accounts … アカウントを使う動かし方か（true ならログインが必要）
//   loginId  … ログイン中のログインID。していなければ空
// メニューを作るときやプロフィール画面など、1つの画面で何回も使うので、
// 1回目の答えを infoCache に取っておいて、2回目からはそれを返す（サーバーに何度も聞かない）。
// 聞けなかったときは、安全なほう（編集できない）にしておく。
let infoCache;
function getInfo() {
  infoCache ||= api('/api/info').catch(() => ({ canEdit: false, accounts: false, loginId: '' }));
  return infoCache;
}

// 自分の車の一覧を返す。形は [{ slug: 車のID, title: 'メーカー 車名' }, …]
// 動かし方によって、どこから持ってくるかが変わる。
//   アカウントを使うとき   … ログイン中のアカウントの車を、サーバーに聞く
//   アカウントを使わないとき … このブラウザの localStorage に覚えている車（上のメモ）
// ログインしていないときは、自分の車はないので空の配列。
async function myCars() {
  const info = await getInfo();
  if (!info.accounts) return loadMyCars();
  if (!info.canEdit) return [];
  const cars = await api('/api/my/cars').catch(() => []);
  // サーバーからはメーカーと車名が別々に来るので、画面に出しやすいように1つの文字にする
  return cars.map((c) => ({ slug: c.slug, title: c.maker + ' ' + c.model }));
}

// ログアウト。サーバーに「ログインの印を消して」と頼んでから、ログイン画面に移る。
// 失敗しても（通信が切れていても）ログイン画面には移る。
async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  location.href = '/login';
}


// ---------------------------------------------------------------------
//  上のバーとハンバーガーメニュー
// ---------------------------------------------------------------------

// 画面のいちばん上のバー（<header id="topbar">）の中身を作る。
// 左に「カー名刺」のロゴ、右に「メニュー」ボタンがあって、押すと行き先の一覧が開く。
// slug はメニューから開く車のID。プロフィール画面なら、今見ている車のIDが入る。
// 渡されなかったときは、自分の車のいちばん新しいものを使う。
async function renderMenu(slug) {
  // 編集できるか・アカウントを使うかで、出す行き先が変わる
  const { canEdit, accounts } = await getInfo();
  // ?. は「前が空っぽならエラーにせず undefined にする」書き方。車が1台もないときのため
  const target = slug || (await myCars())[0]?.slug;

  // メニューの行き先を [アドレス, 出す文字] の形で集めていく
  const links = [];
  if (canEdit) links.push(['/', '登録・編集']);   // 編集できる人だけ
  if (target) {
    // 車のIDがわかっているときだけ、その車のページを並べる
    // encodeURIComponent は、IDに変な記号が入っていてもアドレスが壊れないようにするため
    const base = '/card/' + encodeURIComponent(target);
    links.push(
      [base, '愛車のプロフィール'],
      [base + '/qr', '紹介用QRコード'],
      [base + '/pdf', 'PDFダウンロード'],
      [base + '/print', '名刺の印刷'],
    );
  }
  // アカウントを使うときは、ログインしていれば「ログアウト」、していなければ「ログイン」を出す
  // #logout はページを移るアドレスじゃなくて、下のクリックの処理で見分けるための目印
  if (accounts) links.push(canEdit ? ['#logout', 'ログアウト'] : ['/login', 'ログイン・アカウント作成']);

  // ロゴを押したときの行き先。編集できる人は登録画面、それ以外はメニューの1つ目
  const home = canEdit ? '/' : links[0]?.[0] || '#';
  const bar = document.getElementById('topbar');
  // ここで入れている文字は、全部このファイルに書いた決まった文字だけ（入力された文字は入らない）
  // aria-〇〇 は、画面読み上げソフトに「開いている／閉じている」「今いるページ」を伝えるためのもの
  bar.innerHTML =
    '<a class="brand" href="' + home + '">カー名刺</a>' +
    '<button type="button" class="menu-button" aria-expanded="false" aria-controls="menu">' +
    '<span class="bars" aria-hidden="true"></span>メニュー</button>' +
    '<ul class="menu" id="menu" hidden>' +
    links.map(([href, label]) =>
      // 今いるページの行には aria-current を付ける（CSS で色を変えて目立たせている）
      '<li><a href="' + href + '"' + (location.pathname === href ? ' aria-current="page"' : '') + '>' + label + '</a></li>'
    ).join('') +
    '</ul>';
}

// メニューを開く（open が true）か閉じる（false）
// hidden を付け外しして見せたり隠したりして、ボタンの aria-expanded も合わせて変える
function setMenu(open) {
  const menu = document.getElementById('menu');
  if (!menu) return;   // まだメニューを作っていない画面では何もしない
  menu.hidden = !open;
  document.querySelector('.menu-button').setAttribute('aria-expanded', String(open));
}

// 画面のどこかが押されたときの処理（画面全体で1つだけ見張っている）
document.addEventListener('click', (e) => {
  // メニューの「ログアウト」が押されたら、ページは移らずにログアウトの処理をする
  if (e.target.closest('a[href="#logout"]')) {
    e.preventDefault();   // アドレスに #logout が付かないようにする
    logout();
    return;
  }
  // 「メニュー」ボタンなら開け閉めを切りかえる。メニューの外を押したら閉じる
  if (e.target.closest('.menu-button')) setMenu(document.getElementById('menu').hidden);
  else if (!e.target.closest('.menu')) setMenu(false);
});
// Esc キーでもメニューを閉じる
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setMenu(false);
});


// ---------------------------------------------------------------------
//  車ごとのページ（プロフィール・QRコード・PDF・印刷）の共通の始め方
// ---------------------------------------------------------------------

// アドレスが /card/車のID/… の画面は、どれも「車のデータを読んでから画面を作る」流れが同じ。
// なのでその流れをここにまとめて、画面ごとにちがう「作り方」だけを render として受け取る。
//   1. アドレスから車のIDを取り出す（/card/ab12/qr なら 'ab12'）
//   2. 上のメニューを作る
//   3. サーバーから車のデータを読む
//   4. タブの名前を「メーカー 車名｜カー名刺」にする
//   5. render に車のデータを渡して、画面ごとの中身を作ってもらう
//   6. 「読み込み中…」を隠して、本体を見せる
// 車が見つからないなどで失敗したら、「読み込み中…」のところにエラーのメッセージを出す。
async function startCarPage(render) {
  // '/card/ab12/qr'.split('/') は ['', 'card', 'ab12', 'qr'] になるので、[2] が車のID
  const slug = location.pathname.split('/')[2];
  const loading = document.getElementById('loading');
  try {
    renderMenu(slug);   // メニューは待たずに作り始める（車のデータを読むのと同時に進む）
    const car = await api('/api/cars/' + encodeURIComponent(slug));
    document.title = car.maker + ' ' + car.model + '｜カー名刺';
    await render(car);
    loading.hidden = true;
    document.getElementById('page').hidden = false;
  } catch (error) {
    loading.textContent = error.message;
  }
}


// ---------------------------------------------------------------------
//  ちょっとした道具
// ---------------------------------------------------------------------

// アドレスが localhost（このパソコン自身）かどうか。
// QRコードに localhost のアドレスが入っていると、スマホで読んでもスマホ自身を見に行ってしまって開けない。
// QRコードの画面で「スマホからは開けません」と注意を出すのに使っている。
function isLocalUrl(url) {
  return /\/\/(localhost|127\.0\.0\.1)/.test(url);
}

// 入力欄の中身をコピーするボタンの処理。
// 先に文字を選んだ状態にしてからコピーするので、自動コピーができなかったときも
// 自分で Ctrl + C（スマホなら長押し）すればコピーできる。結果はボタンの文字で知らせる。
async function copyText(input, button) {
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    button.textContent = 'コピーしました';
  } catch {
    // http でスマホから開いたときなどは、ブラウザが自動コピーを許してくれないことがある
    button.textContent = '選択中の文字をコピーしてください';
  }
}
