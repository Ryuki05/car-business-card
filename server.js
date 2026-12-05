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
//    登録・編集は ADMIN_PASSWORD を知っている人だけ（ブラウザがパスワードを聞いてくる）
// =====================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');        // 推測されにくいIDを作るのに使う
const db = require('./db');              // データベースの読み書き（db.js）
const { makeQrSvg } = require('./qr');   // QRコードを作る部品（qr.js）
const { makePdf } = require('./pdf');    // PDFを作る部品（pdf.js）
const security = require('./security');  // 安全のための部品（security.js）

// Render で公開しているときは true
const PUBLIC_MODE = Boolean(process.env.PUBLIC_MODE);
// 登録・編集用のパスワード。公開するときに使う。空なら公開中はだれも登録できない
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const PORT = Number(process.env.PORT || 3000);            // 編集もできる入口
const VIEW_PORT = Number(process.env.VIEW_PORT || PORT + 1);   // 見るだけの入口
// どこからの接続を受けるか。127.0.0.1 は「このパソコンの中だけ」
const ADMIN_HOST = process.env.ADMIN_HOST || '127.0.0.1';
const VIEW_HOST = process.env.VIEW_HOST || process.env.BIND_ADDR || '127.0.0.1';
// Render は RENDER_EXTERNAL_URL（https://〇〇.onrender.com）を自動で入れてくれる
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');   // 最後の / は取っておく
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

// 編集キーが合っている車だけを返す。違えばエラー
async function requireOwner(req, slug) {
  const car = await db.findCar(slug);
  if (!car) throw new HttpError(404, 'この車は登録されていません');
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

// ===== 公開しているときの登録・編集用パスワード ======================

// ブラウザが送ってくる「Authorization: Basic 〇〇」のパスワードが合っているか
// 名前の欄は何でもよい。パスワードだけ確かめる
function hasAdminPassword(req) {
  if (!ADMIN_PASSWORD) return false;
  const match = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
  if (!match) return false;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const password = decoded.slice(decoded.indexOf(':') + 1);
  return security.isSamePassword(password, ADMIN_PASSWORD);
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
// 公開しているときは、登録・編集用のパスワードが合っていたら true
async function handle(req, res, canEdit) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const method = req.method;

  const allowed = PUBLIC_MODE
    ? security.isAllowedHost(req, PORT, APP_URL)
    : security.isAllowedHost(req, canEdit ? PORT : VIEW_PORT, canEdit ? '' : APP_URL);
  if (!allowed) throw new HttpError(403, 'このアドレスからは開けません');

  const ip = clientIp(req);
  if (PUBLIC_MODE) {
    // パスワードを何度も試されないように、間違いは1分に10回まで
    const sent = Boolean(req.headers.authorization);
    canEdit = hasAdminPassword(req);
    if (sent && !canEdit && !security.checkRate('login ' + ip, 10)) {
      throw new HttpError(429, 'パスワードの間違いが多すぎます。1分ほど待ってください');
    }
  }

  const isRead = method === 'GET';
  if (!isRead) {
    // 見るだけの入口では、登録・変更・削除はできない
    if (!canEdit) throw new HttpError(403, PUBLIC_MODE ? '登録や編集にはパスワードが必要です' : '登録や編集は、アプリを動かしているパソコンで行ってください');
    if (!security.isSameOrigin(req, PUBLIC_MODE ? APP_URL : '')) throw new HttpError(403, '別のサイトからの操作はできません');
  }
  // 変更は1分に300回まで、PDF は1分に10回まで
  if (!isRead && !security.checkRate('write ' + ip, 300)) {
    throw new HttpError(429, '操作が多すぎます。1分ほど待ってください');
  }

  // 画面が「ここで編集できるか」を知るため
  if (isRead && pathname === '/api/info') {
    return sendJson(res, 200, { canEdit });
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
    await db.createCar(slug, security.hashKey(editKey), checked.car, checked.customs);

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

  // それ以外は public フォルダの中のファイル（英数字の名前だけ許可する）
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^[\w-]+\.(html|css|js)$/.test(name)) throw new HttpError(404, 'そのURLはありません');
  // 見るだけの入口では、登録・編集の画面を出さない
  if (!canEdit && name === 'index.html') {
    if (PUBLIC_MODE) {
      // ブラウザにパスワードの入力画面を出してもらう
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="car-business-card", charset="UTF-8"',
                           'Content-Type': MIME['.html'] });
      return res.end('<h1>登録・編集にはパスワードが必要です</h1>');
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
    console.log('公開モードで起動しました → ' + (APP_URL || 'port ' + PORT));
    if (!ADMIN_PASSWORD) console.log('ADMIN_PASSWORD が未設定なので、だれも登録・編集できません');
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
