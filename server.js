// =====================================================================
//  server.js  カー名刺（車版の名刺サービス）のサーバー
//
//  できること
//    ・愛車の情報とカスタム内容を登録して、DB（SQLite）に保存する
//    ・登録すると、その車専用のページ（リンク）と QRコードができる
//    ・リンクか QRコードを開いた人は、内容を見るだけ（直せない）
//    ・直したり消したりできるのは「編集キー」を持っている本人だけ
//    ・名前や住所などの個人情報は登録しない
//
//  動かし方は2つ
//  ① このパソコンで動かす（PUBLIC_MODE なし）
//    3000番 … 登録・編集もできる。このパソコンからだけ開ける
//    3001番 … 見るだけ。.env で許可すると、同じ Wi-Fi のスマホから開ける
//    起動：docker compose up　→　http://localhost:3000
//  ② Render で公開する（PUBLIC_MODE=1）
//    入口は1つ。だれでも見られる
//    登録・編集は、アカウントを作ってログインした人だけ（/login）。自分の車だけ直せる
//    管理者は /Caradmin から ADMIN_PASSWORD でログインして、全部のアカウントと車を管理する
// =====================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');        // 推測されにくいIDを作るのに使う
const db = require('./db');              // データベースの読み書き（db.js）
const { makeQrSvg } = require('./qr');   // QRコードを作る部品（qr.js）
const { makePdf } = require('./pdf');    // PDFを作る部品（pdf.js）
const security = require('./security');  // 安全のための部品（security.js）
const auth = require('./auth');          // アカウントとログインの部品（auth.js）

// Render で公開しているときは true
const PUBLIC_MODE = Boolean(process.env.PUBLIC_MODE);
// 管理画面（/Caradmin）のログインIDとパスワード。パスワードが空なら管理画面には入れない
const ADMIN_ID = process.env.ADMIN_ID || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_PATH = '/Caradmin';                  // 管理画面のアドレス（メニューには出さない）

// ログインしている時間。アカウントは30日、管理者は2時間
const USER_SESSION_SECONDS = 30 * 24 * 60 * 60;
const ADMIN_SESSION_SECONDS = 2 * 60 * 60;
const USER_COOKIE = 'cbc_session';
const ADMIN_COOKIE = 'cbc_admin';

const PORT = Number(process.env.PORT || 3000);            // 編集もできる入口
const VIEW_PORT = Number(process.env.VIEW_PORT || PORT + 1);   // 見るだけの入口
// どこからの接続を受けるか。127.0.0.1 は「このパソコンの中だけ」
const ADMIN_HOST = process.env.ADMIN_HOST || '127.0.0.1';
const VIEW_HOST = process.env.VIEW_HOST || process.env.BIND_ADDR || '127.0.0.1';
// Render は RENDER_EXTERNAL_URL（https://〇〇.onrender.com）を自動で入れてくれる
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');   // 最後の / は取っておく
// https のときだけ Cookie に Secure を付ける（このパソコンの http://localhost でもログインできるように）
const SECURE_COOKIE = APP_URL.startsWith('https://');
const PUBLIC_DIR = path.join(__dirname, 'public');
// 前の版で写真を置いていたフォルダ。今の写真は DB に入れるので、古い写真を読むときだけ使う
const UPLOAD_DIR = path.join(__dirname, 'uploads');

const MAX_PHOTO = 5 * 1024 * 1024;   // 写真は1枚 5MB まで
const MAX_JSON = 1024 * 1024;        // 文字のデータは 1MB まで
const MAX_CUSTOMS = 100;             // カスタムは1台につき100件まで

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};

// ===== 入力のチェック =============================================

// 車の入力欄の一覧：[名前, 画面での呼び方, 最大の文字数, 必須かどうか]
// 欄を増やしたいときは、ここと db.js と画面に1つずつ足す
const CAR_FIELDS = [
  ['ownerName', 'ニックネーム', 20, true],   // 本名は入れない
  ['maker', 'メーカー', 40, true],
  ['model', '車名', 60, true],
  ['katashiki', '型式', 40, true],
  ['year', '年式', 4, false],
  ['grade', 'グレード', 60, false],
  ['color', 'ボディカラー', 40, false],
  ['engine', 'エンジン型式', 40, false],
  ['displacement', '排気量', 20, false],
  ['power', '最高出力', 40, false],
  ['drive', '駆動方式', 10, false],
  ['transmission', 'ミッション', 40, false],
  ['mileage', '走行距離', 20, false],
  ['instagram', 'InstagramのURL', 200, false],
  ['x', 'XのURL', 200, false],
  ['youtube', 'YouTubeのURL', 200, false],
  ['tiktok', 'TikTokのURL', 200, false],
  ['facebook', 'FacebookのURL', 200, false],
  ['minkara', 'みんカラのURL', 200, false],
  ['sns', 'その他のURL', 200, false],
  ['comment', 'ひとこと', 1000, false],
];

// カスタム1件ぶんの入力欄
const CUSTOM_FIELDS = [
  ['category', 'カテゴリ', 20, true],
  ['partName', 'パーツ名', 80, true],
  ['brand', 'ブランド', 60, false],
  ['partNumber', '品番', 60, false],
  ['spec', 'サイズ・仕様', 200, false],
  ['installedOn', '取付日', 10, false],
  ['price', '費用', 9, false],
  ['shop', '取付店', 80, false],
  ['memo', '詳しい内容', 2000, false],
];

const CATEGORIES = [
  'エンジン', '吸排気', '冷却', '駆動系', '足回り', 'ブレーキ', 'ホイール', 'タイヤ',
  '外装（エアロ）', '塗装・ラッピング', 'ライト', '内装', 'オーディオ・電装', 'ECU・制御', '補強', 'その他',
];

// SNSごとに、リンク先として認めるサイト
// 「Instagram」と書いたボタンから、にせのサイトに飛ばされないようにする
const SNS_SITES = {
  instagram: ['instagram.com'],
  x: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  facebook: ['facebook.com'],
  minkara: ['minkara.carview.co.jp'],
  sns: null,                                   // その他はどのサイトでもよい
};

// URL に問題があれば理由を返す
function checkUrl(key, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'の形が正しくありません';
  }
  // javascript: などは危ないので https だけ。ID やパスワード入りの URL も断る
  if (url.protocol !== 'https:' || url.username || url.password) return 'は https:// で始まるものを入力してください';
  const sites = SNS_SITES[key];
  if (sites && !sites.some((s) => url.hostname === s || url.hostname.endsWith('.' + s))) {
    return 'は ' + sites.join(' か ') + ' のアドレスを入力してください';
  }
  return null;
}

// 欄の一覧に沿って値を取り出す。問題があれば error を返す
function pickFields(data, fields, prefix) {
  const result = {};
  for (const [key, label, max, required] of fields) {
    // 送られてこなかった項目は空文字にそろえる
    const value = String(data[key] ?? '').trim();
    if (required && value === '') return { error: prefix + label + 'を入力してください' };
    if (value.length > max) return { error: prefix + label + 'は' + max + '文字以内で入力してください' };
    // URL の欄は別の方法で調べる。それ以外は個人情報が入っていないか調べる
    const personal = key in SNS_SITES ? null : security.findPersonalInfo(value);
    if (personal) return { error: prefix + label + 'に' + personal + 'のような文字があります。個人情報は入力しないでください' };
    result[key] = value;
  }
  return { result };
}

// 画面から送られてきた内容を全部チェックする
function checkCard(data) {
  if (!data || typeof data !== 'object') return { error: 'データの形が正しくありません' };

  const picked = pickFields(data, CAR_FIELDS, '');
  if (picked.error) return picked;
  const car = picked.result;

  if (car.year && !/^(19|20)\d{2}$/.test(car.year)) {
    return { error: '年式は西暦4けたで入力してください（例：1998）' };
  }
  for (const [key, label] of CAR_FIELDS) {
    if (!(key in SNS_SITES) || !car[key]) continue;
    const problem = checkUrl(key, car[key]);
    if (problem) return { error: label + problem };
  }

  if (!Array.isArray(data.customs)) return { error: 'カスタムの形が正しくありません' };
  if (data.customs.length > MAX_CUSTOMS) return { error: 'カスタムは' + MAX_CUSTOMS + '件までです' };

  const customs = [];
  for (let i = 0; i < data.customs.length; i++) {
    const item = data.customs[i] || {};
    const prefix = 'カスタム' + (i + 1) + '件目：';
    const checked = pickFields(item, CUSTOM_FIELDS, prefix);
    if (checked.error) return checked;
    const custom = checked.result;

    if (!CATEGORIES.includes(custom.category)) return { error: prefix + 'カテゴリを選んでください' };
    if (custom.installedOn && !/^\d{4}-\d{2}-\d{2}$/.test(custom.installedOn)) {
      return { error: prefix + '取付日の形が正しくありません' };
    }
    if (custom.price && !/^\d+$/.test(custom.price)) {
      return { error: prefix + '費用は数字だけで入力してください' };
    }
    custom.id = Number(item.id) || 0;   // 0 なら新しく追加するカスタム
    customs.push(custom);
  }

  car.showPrice = data.showPrice ? 1 : 0;   // 費用を他の人にも見せるか
  return { car, customs };
}

// ===== 返事を送る・受け取る =======================================

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': MIME['.json'] });
  res.end(JSON.stringify(data));
}

// 送られてきた中身を最後まで受け取る。大きすぎたら途中でやめる
async function readBuffer(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, '送られたデータが大きすぎます');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  // JSON と名乗っていないものは受け取らない（別のサイトのフォームから送れないようにする）
  if (!String(req.headers['content-type']).startsWith('application/json')) {
    throw new HttpError(415, 'データの種類が違います');
  }
  const buffer = await readBuffer(req, MAX_JSON);
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new HttpError(400, 'データを読み取れませんでした');
  }
}

// エラーの番号（400 や 404）とメッセージをまとめて投げるためのもの
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ===== 本人かどうかの確認 =========================================

// 本人の車だけを返す。違えばエラー
//   公開しているとき … ログインしているアカウントの車か
//   このパソコンで使うとき … 編集キーが合っているか
async function requireOwner(req, slug) {
  const car = await db.findCar(slug);
  if (!car) throw new HttpError(404, 'この車は登録されていません');
  if (PUBLIC_MODE) {
    if (!req.user || Number(car.userId) !== req.user.userId) {
      throw new HttpError(403, 'この車を直せるのは、登録したアカウントだけです');
    }
    return car;
  }
  if (!security.isSameKey(req.headers['x-edit-key'] || '', car.editKey)) {
    throw new HttpError(403, '編集キーが違います');
  }
  return car;
}

// 見るだけの人に返すデータ。編集キーと、非公開の費用は取り除く
async function publicCard(car) {
  const { editKey, id, ...card } = car;
  card.customs = (await db.listCustoms(car.id)).map((c) => {
    if (!car.showPrice) c.price = '';
    return c;
  });
  return card;
}

// QRコードに入れるアドレスの前半部分
// スマホから読むときは localhost では開けないので、.env の APP_URL を使う
function baseUrl(req) {
  return APP_URL || 'http://' + req.headers.host;
}

// ===== ログイン =================================================

// Cookie の合言葉から、ログイン中のアカウント（または管理者）を調べる
async function findLogin(req, cookieName, role) {
  const token = auth.readCookie(req, cookieName);
  if (!token) return undefined;
  return db.findSession(auth.hashToken(token), role);
}

// ログインさせる。合言葉を作って DB に入れ、Cookie でブラウザに渡す
async function startSession(res, userId, role) {
  const seconds = role === 'admin' ? ADMIN_SESSION_SECONDS : USER_SESSION_SECONDS;
  const { token, tokenHash } = auth.newToken();
  await db.createSession(tokenHash, userId, role, new Date(Date.now() + seconds * 1000).toISOString());
  const cookie = role === 'admin'
    ? auth.makeCookie(ADMIN_COOKIE, token, { path: ADMIN_PATH, maxAge: seconds, secure: SECURE_COOKIE })
    : auth.makeCookie(USER_COOKIE, token, { maxAge: seconds, secure: SECURE_COOKIE });
  res.setHeader('Set-Cookie', cookie);
}

// ログアウトさせる。DB の印を消して、Cookie も消す
async function endSession(req, res, role) {
  const name = role === 'admin' ? ADMIN_COOKIE : USER_COOKIE;
  const token = auth.readCookie(req, name);
  if (token) await db.deleteSession(auth.hashToken(token));
  res.setHeader('Set-Cookie', auth.makeCookie(name, '', {
    path: role === 'admin' ? ADMIN_PATH : '/', maxAge: 0, secure: SECURE_COOKIE,
  }));
}

// 送られてきたログインIDとパスワードを取り出す（IDは小文字にそろえる）
async function readLoginForm(req) {
  const data = await readJson(req);
  return {
    loginId: String(data?.loginId ?? '').trim().toLowerCase(),
    password: String(data?.password ?? ''),
  };
}

// アカウントを作る・ログイン・ログアウト（/api/auth/〇〇）
async function handleAuth(req, res, pathname, ip) {
  if (pathname === '/api/auth/logout') {
    await endSession(req, res, 'user');
    return sendJson(res, 200, { ok: true });
  }
  // 何度も試されないように、1分に10回まで
  if (!security.checkRate('auth ' + ip, 10)) {
    throw new HttpError(429, '短い時間に何度も試しています。1分ほど待ってください');
  }
  const { loginId, password } = await readLoginForm(req);

  if (pathname === '/api/auth/signup') {
    const problem = auth.checkLoginId(loginId) || auth.checkPassword(password);
    if (problem) throw new HttpError(400, problem);
    const userId = await db.createUser(loginId, await auth.hashPassword(password));
    if (!userId) throw new HttpError(409, 'そのログインIDはもう使われています');
    await startSession(res, userId, 'user');
    return sendJson(res, 201, { loginId });
  }

  if (pathname === '/api/auth/login') {
    const user = await db.findUserByLoginId(loginId);
    // IDがなくても同じくらい時間をかけてから断る
    const ok = await auth.verifyPassword(password, user ? user.passwordHash : auth.DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, 'ログインIDかパスワードが違います');
    await startSession(res, Number(user.id), 'user');
    return sendJson(res, 200, { loginId });
  }
  throw new HttpError(404, 'そのURLはありません');
}

// ===== 管理画面（/Caradmin） ======================================

async function handleAdmin(req, res, pathname, method, ip) {
  // 画面とプログラム。ログインしていなくても開ける（中でログインの欄を出す）
  if (method === 'GET' && (pathname === ADMIN_PATH || pathname === ADMIN_PATH + '/')) {
    return sendFile(res, path.join(PUBLIC_DIR, 'caradmin.html'));
  }
  if (method === 'GET' && pathname === ADMIN_PATH + '/app.js') {
    return sendFile(res, path.join(PUBLIC_DIR, 'caradmin.js'));
  }

  const api = pathname.slice((ADMIN_PATH + '/api').length);   // /login や /data の部分
  if (!pathname.startsWith(ADMIN_PATH + '/api/')) throw new HttpError(404, 'そのURLはありません');

  if (method === 'POST' && api === '/login') {
    // 管理者のパスワードは特に大事なので、1分に5回まで
    if (!security.checkRate('admin ' + ip, 5)) {
      throw new HttpError(429, '短い時間に何度も試しています。1分ほど待ってください');
    }
    const { loginId, password } = await readLoginForm(req);
    const ok = ADMIN_PASSWORD && loginId === ADMIN_ID.toLowerCase() &&
               security.isSamePassword(password, ADMIN_PASSWORD);
    if (!ok) throw new HttpError(401, 'ログインIDかパスワードが違います');
    await startSession(res, 0, 'admin');
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && api === '/logout') {
    await endSession(req, res, 'admin');
    return sendJson(res, 200, { ok: true });
  }

  // ここから下は管理者としてログインしている人だけ
  if (!(await findLogin(req, ADMIN_COOKIE, 'admin'))) throw new HttpError(401, 'ログインしてください');

  // アカウントと車の一覧
  if (method === 'GET' && api === '/data') {
    return sendJson(res, 200, { users: await db.listUsers(), cars: await db.listAllCars() });
  }

  // 車を消す
  const car = api.match(/^\/cars\/([\w-]+)$/);
  if (car && method === 'DELETE') {
    const found = await db.findCar(car[1]);
    if (!found) throw new HttpError(404, 'この車は登録されていません');
    for (const photo of await db.deleteCar(found.id)) await removePhotoFile(photo);
    return sendJson(res, 200, { ok: true });
  }

  // アカウントを消す（そのアカウントの車も全部消える）
  const user = api.match(/^\/users\/(\d+)$/);
  if (user && method === 'DELETE') {
    for (const photo of await db.deleteUser(Number(user[1]))) await removePhotoFile(photo);
    return sendJson(res, 200, { ok: true });
  }

  // パスワードを決め直す（パスワードを忘れた人のため。メールは使わない）
  const reset = api.match(/^\/users\/(\d+)\/password$/);
  if (reset && method === 'POST') {
    const { password } = await readLoginForm(req);
    const problem = auth.checkPassword(password);
    if (problem) throw new HttpError(400, problem);
    await db.setUserPassword(Number(reset[1]), await auth.hashPassword(password));
    return sendJson(res, 200, { ok: true });
  }

  throw new HttpError(404, 'そのURLはありません');
}

// アクセスしてきた相手の IP。Render では間にサーバーが入るので、元の IP は x-forwarded-for にある
function clientIp(req) {
  if (PUBLIC_MODE) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress;
}

// ページの種類と URL の後ろの部分
const PAGES = { profile: '', pdf: '/pdf' };

// ===== 写真 =======================================================

// ファイル名ではなく中身の先頭を見て、本当に画像かを確かめる
function imageType(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
  if (buffer.length > 8 && buffer.subarray(0, 4).toString('hex') === '89504e47') return '.png';
  return null;
}

async function removePhotoFile(fileName) {
  if (!fileName) return;
  await db.removePhotoData(fileName);
  // 前の版の写真ならファイルも消す（basename でファイル名だけにするので、uploads の外は消せない）
  fs.rmSync(path.join(UPLOAD_DIR, path.basename(fileName)), { force: true });
}

// 写真の中身を読む。DB になければ前の版の uploads フォルダを見る
async function loadPhoto(fileName) {
  if (!fileName) return null;
  const data = await db.loadPhotoData(fileName);
  if (data) return data;
  const file = path.join(UPLOAD_DIR, path.basename(fileName));
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

// 送られてきた写真を DB に保存して、名前を返す
async function receivePhoto(req) {
  // フォームの区切りのぶん、写真の上限より少し大きめに受け取る
  const body = await readBuffer(req, MAX_PHOTO + 100 * 1024);
  let file;
  try {
    const request = new Request('http://localhost', { method: 'POST', headers: req.headers, body });
    file = (await request.formData()).get('photo');
  } catch {
    throw new HttpError(400, '写真を受け取れませんでした');
  }
  if (!file || typeof file === 'string') throw new HttpError(400, '写真を選んでください');

  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_PHOTO) throw new HttpError(413, '写真は5MBまでです');
  const ext = imageType(buffer);
  if (!ext) throw new HttpError(400, '写真は JPEG か PNG だけです');

  // 撮影場所などの情報を消してから保存する
  const clean = ext === '.jpg' ? security.cleanJpeg(buffer) : security.cleanPng(buffer);
  if (!clean) throw new HttpError(400, '写真が壊れているようです');

  // 保存する名前はサーバーで決める（送られてきた名前は使わない）
  const fileName = Date.now() + '-' + crypto.randomBytes(4).toString('hex') + ext;
  await db.savePhotoData(fileName, clean);
  return fileName;
}

// ===== PDF =======================================================

const MAX_PDF = 2;       // 同時に作る PDF の数の上限
let pdfRunning = 0;      // 今作っている数

// ダウンロードするときのファイル名（カー名刺_日産_シルビア.pdf）
// ファイル名に使えない記号は _ に置きかえる
function pdfName(car) {
  return ('カー名刺_' + car.maker + '_' + car.model).replace(/[\\/:*?"<>|'\s]/g, '_') + '.pdf';
}

// ===== URL ごとの処理 =============================================

// canEdit は、編集もできる入口（3000番）から来たら true
// 公開しているときは、アカウントでログインしていたら true
async function handle(req, res, canEdit) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const method = req.method;

  const allowed = PUBLIC_MODE
    ? security.isAllowedHost(req, PORT, APP_URL)
    : security.isAllowedHost(req, canEdit ? PORT : VIEW_PORT, canEdit ? '' : APP_URL);
  if (!allowed) throw new HttpError(403, 'このアドレスからは開けません');

  const ip = clientIp(req);
  const isRead = method === 'GET';
  if (!isRead) {
    if (!security.isSameOrigin(req, PUBLIC_MODE ? APP_URL : '')) throw new HttpError(403, '別のサイトからの操作はできません');
    // 変更は1分に300回まで、PDF は1分に10回まで
    if (!security.checkRate('write ' + ip, 300)) throw new HttpError(429, '操作が多すぎます。1分ほど待ってください');
  }

  if (PUBLIC_MODE) {
    // 管理画面
    if (pathname === ADMIN_PATH || pathname.startsWith(ADMIN_PATH + '/')) {
      return handleAdmin(req, res, pathname, method, ip);
    }
    // アカウントを作る・ログイン・ログアウト
    if (method === 'POST' && pathname.startsWith('/api/auth/')) {
      return handleAuth(req, res, pathname, ip);
    }
    // ログインしているアカウント。していなければ見るだけ
    req.user = await findLogin(req, USER_COOKIE, 'user');
    canEdit = Boolean(req.user);
  }

  // 登録・変更・削除は、編集できる人だけ
  if (!isRead && !canEdit) {
    throw new HttpError(403, PUBLIC_MODE ? 'ログインしてください' : '登録や編集は、アプリを動かしているパソコンで行ってください');
  }

  // 画面が「ここで編集できるか」「アカウントを使うか」を知るため
  if (isRead && pathname === '/api/info') {
    return sendJson(res, 200, { canEdit, accounts: PUBLIC_MODE, loginId: req.user ? req.user.loginId : '' });
  }

  // ログインしているアカウントの車の一覧
  if (isRead && pathname === '/api/my/cars' && PUBLIC_MODE) {
    if (!req.user) throw new HttpError(401, 'ログインしてください');
    return sendJson(res, 200, await db.listCarsOfUser(req.user.userId));
  }

  // 画面の選択肢に使うカテゴリの一覧
  if (method === 'GET' && pathname === '/api/categories') {
    return sendJson(res, 200, CATEGORIES);
  }

  // 新しく登録する
  if (method === 'POST' && pathname === '/api/cars') {
    const checked = checkCard(await readJson(req));
    if (checked.error) throw new HttpError(400, checked.error);

    // 番号を 1, 2, 3 にすると他の人の車が当てられるので、ランダムな文字にする
    const slug = crypto.randomBytes(9).toString('base64url');
    const editKey = crypto.randomBytes(24).toString('base64url');
    await db.createCar(slug, security.hashKey(editKey), checked.car, checked.customs, req.user ? req.user.userId : 0);

    const car = await db.findCar(slug);
    return sendJson(res, 201, { slug, editKey, customs: await db.listCustoms(car.id) });
  }

  // /api/cars/〇〇 の形（〇〇は車のID）
  const m = pathname.match(/^\/api\/cars\/([\w-]+)$/);

  // 内容を見る（だれでも）
  if (m && method === 'GET') {
    const car = await db.findCar(m[1]);
    if (!car) throw new HttpError(404, 'この車は登録されていません');
    return sendJson(res, 200, { ...(await publicCard(car)), shareUrl: baseUrl(req) + '/card/' + car.slug });
  }

  // 編集画面に読み込む（本人だけ。非公開の費用も返す）
  const own = pathname.match(/^\/api\/cars\/([\w-]+)\/edit$/);
  if (own && method === 'GET' && canEdit) {
    const car = await requireOwner(req, own[1]);
    const { editKey, id, ...data } = car;
    return sendJson(res, 200, { ...data, customs: await db.listCustoms(car.id) });
  }

  // 内容を直す（本人だけ）
  if (m && method === 'PUT') {
    await requireOwner(req, m[1]);                    // 受け取る前に本人か確かめる
    const checked = checkCard(await readJson(req));
    if (checked.error) throw new HttpError(400, checked.error);
    const car = await requireOwner(req, m[1]);        // 受け取っている間に消されていないか、もう一度確かめる

    const removed = await db.updateCar(car.id, checked.car, checked.customs);
    for (const photo of removed) await removePhotoFile(photo);   // 消したカスタムの写真も消す
    return sendJson(res, 200, { slug: car.slug, customs: await db.listCustoms(car.id) });
  }

  // 登録を消す（本人だけ）
  if (m && method === 'DELETE') {
    const car = await requireOwner(req, m[1]);
    const photos = await db.deleteCar(car.id);
    for (const photo of photos) await removePhotoFile(photo);
    return sendJson(res, 200, { ok: true });
  }

  // 写真の登録・削除
  //   /api/cars/〇〇/photo                … 車の写真
  //   /api/cars/〇〇/customs/12/photo     … 12番のカスタムの写真
  const p = pathname.match(/^\/api\/cars\/([\w-]+)(?:\/customs\/(\d+))?\/photo$/);
  if (p && (method === 'POST' || method === 'DELETE')) {
    await requireOwner(req, p[1]);
    const customId = p[2] ? Number(p[2]) : null;
    const fileName = method === 'POST' ? await receivePhoto(req) : '';

    try {
      const car = await requireOwner(req, p[1]);
      const old = await db.setPhoto(car.id, customId, fileName);
      if (old === null) throw new HttpError(404, 'そのカスタムはありません');
      await removePhotoFile(old);                     // 差し替える前の写真を消す
    } catch (error) {
      await removePhotoFile(fileName);                // 登録できなかった写真は残さない
      throw error;
    }
    return sendJson(res, 200, { ok: true, photo: fileName });
  }

  // プロフィールを PDF でダウンロード（/pdf/〇〇.pdf）
  const pdfMatch = pathname.match(/^\/pdf\/([\w-]+)\.pdf$/);
  if (pdfMatch && method === 'GET') {
    const car = await db.findCar(pdfMatch[1]);
    if (!car) throw new HttpError(404, 'この車は登録されていません');
    // ブラウザを動かすのは重いので、同時に作るのは2つまで
    if (!security.checkRate('pdf ' + ip, 10)) {
      throw new HttpError(429, '短い時間に何度も作っています。1分ほど待ってください');
    }
    if (pdfRunning >= MAX_PDF) throw new HttpError(503, 'ほかのPDFを作っています。少し待ってからもう一度押してください');

    pdfRunning++;
    try {
      // 公開ページと同じ内容を使う（非公開の費用は PDF にも載らない）
      const data = await publicCard({ ...car });
      const pdf = await makePdf(data, CATEGORIES, baseUrl(req) + '/card/' + car.slug, loadPhoto);
      // 日本語のファイル名は、そのまま書けないので encodeURIComponent で包む
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="car-' + car.slug + '.pdf"; ' +
                               "filename*=UTF-8''" + encodeURIComponent(pdfName(car)),
      });
      return res.end(pdf);
    } catch (error) {
      console.error(error);
      throw new HttpError(500, 'PDFを作れませんでした');
    } finally {
      pdfRunning--;                 // 成功しても失敗しても数を戻す
    }
  }

  // QRコードの画像（/qr/〇〇.svg はプロフィール、?page=pdf は PDF のページ）
  const qr = pathname.match(/^\/qr\/([\w-]+)\.svg$/);
  if (qr && method === 'GET') {
    if (!(await db.findCar(qr[1]))) throw new HttpError(404, 'この車は登録されていません');
    const suffix = PAGES[url.searchParams.get('page') || 'profile'];
    if (suffix === undefined) throw new HttpError(404, 'そのページはありません');
    res.writeHead(200, { 'Content-Type': MIME['.svg'] });
    return res.end(makeQrSvg(baseUrl(req) + '/card/' + qr[1] + suffix));
  }

  if (method !== 'GET') throw new HttpError(404, 'そのURLはありません');

  // アップロードされた写真を返す
  const up = pathname.match(/^\/uploads\/([\w-]+\.(?:jpg|png))$/);
  if (up) {
    const data = await loadPhoto(up[1]);
    if (!data) throw new HttpError(404, '写真がありません');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(up[1])] });
    return res.end(data);
  }

  // 車ごとのページ。どの車でも同じ HTML を返して、中身は画面側で読み込む
  //   /card/〇〇        プロフィール
  //   /card/〇〇/qr     紹介用QRコード
  //   /card/〇〇/pdf    PDFのダウンロード
  //   /card/〇〇/print  名刺の印刷
  const page = pathname.match(/^\/card\/[\w-]+(?:\/(qr|pdf|print))?$/);
  if (page) {
    const files = { qr: 'share.html', pdf: 'pdf.html', print: 'print.html' };
    return sendFile(res, path.join(PUBLIC_DIR, files[page[1]] || 'card.html'));
  }

  // ログイン画面（公開しているときだけ）
  if (pathname === '/login' && PUBLIC_MODE) return sendFile(res, path.join(PUBLIC_DIR, 'login.html'));

  // それ以外は public フォルダの中のファイル（英数字の名前だけ許可する）
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^[\w-]+\.(html|css|js)$/.test(name)) throw new HttpError(404, 'そのURLはありません');
  // 管理画面のファイルは /Caradmin からだけ開ける
  if (name.startsWith('caradmin')) throw new HttpError(404, 'そのURLはありません');
  // 見るだけの入口では、登録・編集の画面を出さない
  if (!canEdit && name === 'index.html') {
    if (PUBLIC_MODE) {
      // ログインしていなければ、ログイン画面に移る
      res.writeHead(302, { Location: '/login' });
      return res.end();
    }
    throw new HttpError(403, '登録や編集は、アプリを動かしているパソコンで行ってください');
  }
  return sendFile(res, path.join(PUBLIC_DIR, name));
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': MIME['.html'] });
      return res.end('<h1>404 Not Found</h1>');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

function startServer(port, host, canEdit) {
  const server = http.createServer((req, res) => {
    // 編集キーが残らないように、記録するのは操作の種類と場所だけ
    console.log(req.method + ' ' + req.url);
    security.setSecurityHeaders(res);

    // エラーはここでまとめて受け取る（サーバーが止まらないようにする）
    handle(req, res, canEdit).catch((error) => {
      if (!error.status) console.error(error);
      const message = error.status ? error.message : 'サーバーでエラーが起きました';
      sendJson(res, error.status || 500, { error: message });
    });
  });
  server.requestTimeout = 30000;   // 送るのに30秒以上かかる接続は切る
  server.listen(port, host);
  return server;
}

// DB の準備ができてから受付を始める（つながらなければ止める）
db.ready.then(() => {
  console.log('データベース：' + (db.usePg ? 'PostgreSQL' : 'SQLite（data.db）'));
  if (PUBLIC_MODE) {
    // Render は外から来た接続を PORT 番に渡してくれる。全部の接続を受ける
    startServer(PORT, '0.0.0.0', false);
    console.log('カー名刺を起動しました（アカウントを使うモード） → ' + (APP_URL || 'http://localhost:' + PORT));
    console.log('管理画面 → ' + (APP_URL || 'http://localhost:' + PORT) + ADMIN_PATH);
    if (!ADMIN_PASSWORD) console.log('ADMIN_PASSWORD が未設定なので、管理画面（' + ADMIN_PATH + '）には入れません');
    return;
  }
  startServer(PORT, ADMIN_HOST, true);
  startServer(VIEW_PORT, VIEW_HOST, false);
  console.log('カー名刺を起動しました → http://localhost:' + PORT);
  console.log('見るだけの入口 → http://localhost:' + VIEW_PORT);
  console.log('QRコードのアドレス：' + (APP_URL || '（APP_URL が未設定なので、開いたときのアドレス）'));
}).catch((error) => {
  console.error('データベースを準備できませんでした', error);
  process.exit(1);
});
