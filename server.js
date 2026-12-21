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
// 標準モジュールのインポート
const http = require('http');      // HTTP サーバーを立てるため
const fs = require('fs');           // HTMLなどのファイルを読むため
const path = require('path');       // ファイルパスの組み立てに使う
const crypto = require('crypto');   // 推測されにくいトークン・IDを生成するため

// カスタムモジュール（このプロジェクト内）
const db = require('./db');              // SQLite データベースへの読み書きを担当
const { makeQrSvg } = require('./qr');   // QRコード画像を SVG形式で作成する処理
const { makePdf } = require('./pdf');    // PDFファイルを生成する処理
const security = require('./security');  // 入力値の検証やセキュリティ関連の処理
const auth = require('./auth');          // アカウント作成・ログイン・パスワードハッシュ化の処理

// ===== 動作モード・ログイン設定 ====================================

// Render.com で公開中かどうか。true なら HTTPS＆アカウント必須、false なら localhost で編集キー方式
const PUBLIC_MODE = Boolean(process.env.PUBLIC_MODE);

// 管理画面（/Caradmin）ログイン用の ID＆パスワード
// パスワード未設定なら管理画面には入れない（セキュリティ対策）
const ADMIN_ID = process.env.ADMIN_ID || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_PATH = '/Caradmin';   // 管理画面の URL（メニューには非表示、直リンクでのみアクセス可）

// ログイン状態の有効期限。ユーザーは30日間、管理者は2時間のみ有効
const USER_SESSION_SECONDS = 30 * 24 * 60 * 60;    // 30 日（秒単位）
const ADMIN_SESSION_SECONDS = 2 * 60 * 60;         // 2 時間（秒単位）

// ブラウザに渡す Cookie の名前（ブラウザがこの名前で保存してくれる）
const USER_COOKIE = 'cbc_session';    // 通常ユーザーのセッション用
const ADMIN_COOKIE = 'cbc_admin';     // 管理者のセッション用

// ===== ネットワーク設定 ========================================

// サーバーがリッスンするポート番号
const PORT = Number(process.env.PORT || 3000);          // 編集できる画面用（localhost:3000）
const VIEW_PORT = Number(process.env.VIEW_PORT || PORT + 1);   // 見るだけ用（localhost:3001）

// サーバーがどのアドレスから接続を受け付けるか
// 127.0.0.1 = ローカルホストのみ（このパソコンの中だけ）
// 0.0.0.0 = 全インターフェース（他のマシンからもアクセス可能）
const ADMIN_HOST = process.env.ADMIN_HOST || '127.0.0.1';
const VIEW_HOST = process.env.VIEW_HOST || process.env.BIND_ADDR || '127.0.0.1';

// アプリのベース URL（QRコードやメール内のリンクで使う）
// Render.com 環境では自動で https://〇〇.onrender.com が設定される
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');

// ファイルの格納場所
const PUBLIC_DIR = path.join(__dirname, 'public');     // HTML・CSS・JS などの公開ファイル
const UPLOAD_DIR = path.join(__dirname, 'uploads');    // 旧バージョンの写真保存フォルダ（今は不使用）

// ===== ファイルサイズ・データ量の上限 ============================

// 写真 1 枚の最大サイズ
const MAX_PHOTO = 5 * 1024 * 1024;    // 5MB

// JSON データ（車情報など）の最大サイズ
const MAX_JSON = 1024 * 1024;         // 1MB

// 1 台の車に対して登録できるカスタム件数の上限
const MAX_CUSTOMS = 100;

// ===== MIME タイプ（ファイル形式と Content-Type の対応表） =====

const MIME = {
  '.html': 'text/html; charset=utf-8',       // HTML ファイル用
  '.css': 'text/css; charset=utf-8',         // スタイルシート用
  '.js': 'text/javascript; charset=utf-8',   // JavaScript ファイル用
  '.json': 'application/json; charset=utf-8', // JSON データ用
  '.svg': 'image/svg+xml; charset=utf-8',    // SVG画像（QRコード等）用
  '.jpg': 'image/jpeg',                      // JPEG 画像用
  '.png': 'image/png',                       // PNG 画像用
};

// ===== 入力欄の定義（バリデーション対象） =========================

// 車の登録画面に表示される入力欄の一覧
// 形式：[ キー名, 画面での表示名, 最大文字数, 必須フラグ ]
// 注：欄を追加するときは db.js と HTML ファイルにも同時に追加する
const CAR_FIELDS = [
  ['ownerName', 'ニックネーム', 20, true],           // 本名は禁止（個人情報保護）
  ['maker', 'メーカー', 40, true],
  ['model', '車名', 60, true],
  ['katashiki', '型式', 40, true],
  ['year', '年式', 4, false],                        // 西暦の最後4けた（例：1998）
  ['grade', 'グレード', 60, false],
  ['color', 'ボディカラー', 40, false],
  ['engine', 'エンジン型式', 40, false],
  ['displacement', '排気量', 20, false],
  ['power', '最高出力', 40, false],
  ['drive', '駆動方式', 10, false],
  ['transmission', 'ミッション', 40, false],
  ['mileage', '走行距離', 20, false],
  ['instagram', 'InstagramのURL', 200, false],     // 本人のInstagramなど
  ['x', 'XのURL', 200, false],                      // X（旧Twitter）など
  ['youtube', 'YouTubeのURL', 200, false],
  ['tiktok', 'TikTokのURL', 200, false],
  ['facebook', 'FacebookのURL', 200, false],
  ['minkara', 'みんカラのURL', 200, false],       // 国内の自動車SNS
  ['sns', 'その他のURL', 200, false],              // 上記以外のサイト
  ['comment', 'ひとこと', 1000, false],             // 自由記述欄
];

// カスタム（車の改造・パーツ交換）1件分の入力欄
// 形式：[ キー名, 画面での表示名, 最大文字数, 必須フラグ ]
const CUSTOM_FIELDS = [
  ['category', 'カテゴリ', 20, true],               // 下の CATEGORIES から選択
  ['partName', 'パーツ名', 80, true],               // 交換・装着したパーツの名称
  ['brand', 'ブランド', 60, false],                 // メーカー名（例：Yokohama）
  ['partNumber', '品番', 60, false],                // 型番・品番
  ['spec', 'サイズ・仕様', 200, false],             // ホイールサイズ、タイヤ幅など
  ['installedOn', '取付日', 10, false],             // YYYY-MM-DD 形式
  ['price', '費用', 9, false],                      // 金額（数字のみ、最大999,999,999円）
  ['shop', '取付店', 80, false],                    // 交換・取り付け店
  ['memo', '詳しい内容', 2000, false],              // その他の詳細説明
];

// カスタムのカテゴリ選択肢。ドロップダウンメニューで表示される
const CATEGORIES = [
  'エンジン', '吸排気', '冷却', '駆動系', '足回り', 'ブレーキ', 'ホイール', 'タイヤ',
  '外装（エアロ）', '塗装・ラッピング', 'ライト', '内装', 'オーディオ・電装', 'ECU・制御', '補強', 'その他',
];

// ===== SNS ログの安全性チェック ================================

// 各 SNS ごとに「許可するドメイン」を定義
// 例：Instagram のボタンから別の詐欺サイトに飛ばされるのを防ぐ
// 値が null のときは（「その他」なので）どのサイトでもOK
const SNS_SITES = {
  instagram: ['instagram.com'],                   // 公式サイトのドメイン
  x: ['x.com', 'twitter.com'],                    // X 公式（旧Twitter）
  youtube: ['youtube.com', 'youtu.be'],           // YouTube の短縮 URL も許可
  tiktok: ['tiktok.com'],
  facebook: ['facebook.com'],
  minkara: ['minkara.carview.co.jp'],             // 日本の自動車 SNS
  sns: null,                                       // その他はドメイン制限なし
};

// ===== バリデーション関数（入力値の安全性チェック） ==============

// URL が安全かどうかをチェック
// 戻り値：エラーなら理由文字列、OK なら null
function checkUrl(key, value) {
  // URL として正しい形式か判定（JavaScript の URL オブジェクトでテスト）
  let url;
  try {
    url = new URL(value);
  } catch {
    // URL が不正な形式（例：スペース混在、プロトコルなし等）
    return 'の形が正しくありません';
  }

  // javascript: や data: といった危ないプロトコルを防止
  // また、URL にログイン ID やパスワードが含まれていないか確認
  if (url.protocol !== 'https:' || url.username || url.password) {
    return 'は https:// で始まるものを入力してください';
  }

  // 許可するドメインをチェック（詐欺サイトリンクの防止）
  const sites = SNS_SITES[key];
  if (sites && !sites.some((s) => url.hostname === s || url.hostname.endsWith('.' + s))) {
    // sites が指定されているのに、ホストが一致しない場合
    return 'は ' + sites.join(' か ') + ' のアドレスを入力してください';
  }

  // エラーなし
  return null;
}

// 欄の定義リストに基づいて、送信データから値を抽出＆検証
// prefix：エラーメッセージの先頭に付ける文字（例：「カスタム1件目：」）
// 戻り値：{ result: {...抽出済みデータ} } または { error: 'エラーメッセージ' }
function pickFields(data, fields, prefix) {
  const result = {};

  for (const [key, label, max, required] of fields) {
    // 未送信項目は空文字にそろえて処理を継続（統一的に扱うため）
    if (data[key] !== undefined && typeof data[key] !== 'string') {
      return { error: prefix + label + 'は文字列で入力してください', field: key };
    }
    const value = (data[key] === undefined ? '' : data[key]).trim();

    // 必須項目が空でないか確認
    if (required && value === '') {
      return { error: prefix + label + 'を入力してください', field: key };
    }

    // 最大文字数を超えていないか確認
    if (value.length > max) {
      return { error: prefix + label + 'は' + max + '文字以内で入力してください', field: key };
    }

    // 個人情報が含まれていないかチェック
    // （ただし URL 欄は別の checkUrl 関数でチェック）
    const personal = key in SNS_SITES ? null : security.findPersonalInfo(value);
    if (personal) {
      return { error: prefix + label + 'に' + personal + 'のような文字があります。個人情報は入力しないでください', field: key };
    }

    result[key] = value;
  }

  return { result };
}

// 車情報全体のバリデーション
// 戻り値：{ car: {...}, customs: [...] } または { error: 'エラーメッセージ' }
function checkCard(data) {
  // 送信データの基本形式チェック
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { error: 'データの形が正しくありません' };
  }

  // 車の基本情報をチェック
  const picked = pickFields(data, CAR_FIELDS, '');
  if (picked.error) return picked;
  const car = picked.result;

  // 年式が西暦4けたの整数か確認
  if (car.year && !/^(19|20)\d{2}$/.test(car.year)) {
    return { error: '年式は西暦4けたで入力してください（例：1998）', field: 'year' };
  }

  if (!['', 'FF', 'FR', 'MR', 'RR', '4WD'].includes(car.drive)) {
    return { error: '駆動方式を選んでください', field: 'drive' };
  }

  // 各 SNS URL の安全性をチェック
  for (const [key, label] of CAR_FIELDS) {
    if (!(key in SNS_SITES) || !car[key]) continue;  // URL 欄以外、または空の場合はスキップ
    const problem = checkUrl(key, car[key]);
    if (problem) return { error: label + problem, field: key };
  }

  // カスタム情報をチェック
  if (!Array.isArray(data.customs)) {
    return { error: 'カスタムの形が正しくありません' };
  }
  if (data.customs.length > MAX_CUSTOMS) {
    return { error: 'カスタムは' + MAX_CUSTOMS + '件までです' };
  }

  const customs = [];
  for (let i = 0; i < data.customs.length; i++) {
    const item = data.customs[i];
    const prefix = 'カスタム' + (i + 1) + '件目：';
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: prefix + 'データの形が正しくありません' };
    }

    // カスタム1件の基本情報をチェック
    const checked = pickFields(item, CUSTOM_FIELDS, prefix);
    if (checked.error) return { ...checked, customIndex: i };
    const custom = checked.result;

    // カテゴリが許可されたものか確認
    if (!CATEGORIES.includes(custom.category)) {
      return { error: prefix + 'カテゴリを選んでください', field: 'category', customIndex: i };
    }

    if (custom.installedOn) {
      const date = new Date(custom.installedOn + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(custom.installedOn) ||
          custom.installedOn.startsWith('0000-') ||
          Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== custom.installedOn) {
        return { error: prefix + '取付日は実在する日付を入力してください', field: 'installedOn', customIndex: i };
      }
    }

    // 費用が整数か確認
    if (custom.price && !/^\d+$/.test(custom.price)) {
      return { error: prefix + '費用は数字だけで入力してください', field: 'price', customIndex: i };
    }

    // ID: 0 は新規作成、0以外は既存のカスタムを更新
    custom.id = Number(item.id) || 0;
    customs.push(custom);
  }

  if (data.showPrice !== undefined && ![true, false, 0, 1].includes(data.showPrice)) {
    return { error: '費用の公開設定が正しくありません', field: 'showPrice' };
  }
  car.showPrice = data.showPrice ? 1 : 0;
  return { car, customs };
}

// ===== HTTP リクエスト・レスポンス処理 ==========================

// JSON データをレスポンスで返す
// status：HTTP ステータスコード（200 = OK、404 = 見つからない等）
// data：レスポンス本体（自動的に JSON 文字列に変換される）
function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': MIME['.json'] });
  res.end(JSON.stringify(data));
}

// リクエストの本体（POST データなど）をバイナリバッファで受け取る
// limit：最大バイト数（超過したら途中で中断）
// 戻り値：受け取ったデータを連結した Buffer オブジェクト
async function readBuffer(req, limit) {
  const chunks = [];    // 受け取ったデータの断片を蓄積
  let size = 0;         // 受け取った総バイト数

  // リクエストボディをストリーム処理（大容量対応）
  for await (const chunk of req) {
    size += chunk.length;

    // サイズ制限超過なら処理中断
    if (size > limit) {
      throw new HttpError(413, '送られたデータが大きすぎます');
    }

    chunks.push(chunk);
  }

  // 全データを連結して返す
  return Buffer.concat(chunks);
}

// JSON データをリクエストから読み込む
// CSRF（別サイトからの不正リクエスト）防止：Content-Type をチェック
async function readJson(req) {
  // Content-Type が application/json でないものは受け取らない
  // （別サイトのフォームから誤送信されるのを防止）
  if (!String(req.headers['content-type']).startsWith('application/json')) {
    throw new HttpError(415, 'データの種類が違います');
  }

  // JSON の最大サイズまでバッファ読み込み
  const buffer = await readBuffer(req, MAX_JSON);

  // JSON を解析（不正な形式なら例外発生）
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new HttpError(400, 'データを読み取れませんでした');
  }
}

// HTTP エラーを表現するクラス
// ステータスコード（400、404 等）とエラーメッセージを格納
class HttpError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;  // HTTP ステータスコード（上位の catch で使用）
    this.field = details.field;
    this.customIndex = details.customIndex;
  }
}

// ===== 認可・所有者確認 =========================================

// リクエストが本当にその車の所有者からのものかを確認
// 本人が確認できればその車の情報を返す、違えば HttpError を投げる
// 公開モード時：ログイン中のアカウントが所有しているか
// ローカルモード時：リクエストヘッダの編集キーが一致しているか
async function requireOwner(req, slug) {
  // 車をスラッグ（短い ID）で検索
  const car = await db.findCar(slug);
  if (!car) throw new HttpError(404, 'この車は登録されていません');

  if (PUBLIC_MODE) {
    // 公開モード：ログインしているか、かつそのアカウントが所有者か確認
    if (!req.user || Number(car.userId) !== req.user.userId) {
      throw new HttpError(403, 'この車を直せるのは、登録したアカウントだけです');
    }
    return car;
  }

  // ローカルモード：リクエストヘッダの編集キーを照合
  if (!security.isSameKey(req.headers['x-edit-key'] || '', car.editKey)) {
    throw new HttpError(403, '編集キーが違います');
  }
  return car;
}

// 見た人に返すデータ（非表示情報を削除）
// 本人以外が見るときは、編集キーと DB上の ID を隠す
// また、個人情報保護のため、所有者が「費用非公開」に設定した場合は金額を削除
async function publicCard(car) {
  // 編集キーと内部 ID を除外（...car で他の全フィールドを取得）
  const { editKey, id, userId, ...card } = car;
  // カスタム情報を加えて返す（DB から該当レコードを全て取得）
  card.customs = (await db.listCustoms(car.id)).map((c) => {
    // 所有者が費用非公開に設定した場合、金額を空文字にして隠す
    if (!car.showPrice) c.price = '';
    return c;
  });
  return card;
}

// QRコードと共有リンク用の base URL を生成
// ローカルテスト時：localhost:3001
// Render.com 公開時：env で指定された https:// のドメイン
function baseUrl(req) {
  // APP_URL が .env で指定されていれば使用、なければリクエストの Host ヘッダから組み立て
  return APP_URL || 'http://' + req.headers.host;
}

// ===== セッション・ログイン管理 ================================

// Cookie から読み込んだトークンを DB で検証して、ログイン情報を取得
// 戻り値：セッション情報オブジェクト、または undefined（ログイン状態でない場合）
async function findLogin(req, cookieName, role) {
  // ブラウザの Cookie から合言葉（トークン）を抽出
  const token = auth.readCookie(req, cookieName);
  if (!token) return undefined;  // Cookie がなければ未ログイン

  // トークンをハッシュ化して DB で検索（元のトークンは保存しない for セキュリティ）
  return db.findSession(auth.hashToken(token), role);
}

// ユーザーまたは管理者をログイン状態にする
// 新しいセッションを DB に記録し、ブラウザに Cookie で返す
async function startSession(res, userId, role) {
  // セッションの有効期間を決定（管理者は短く、ユーザーは長く）
  const seconds = role === 'admin' ? ADMIN_SESSION_SECONDS : USER_SESSION_SECONDS;

  // 新しい合言葉（トークン）を生成
  const { token, tokenHash } = auth.newToken();

  // DB にセッション情報を記録（トークンはハッシュ化して保存）
  await db.createSession(
    tokenHash,
    userId,
    role,
    new Date(Date.now() + seconds * 1000).toISOString()  // 有効期限
  );

  // ブラウザに Cookie を設定して返す
  const cookie = role === 'admin'
    ? auth.makeCookie(ADMIN_COOKIE, token, { path: ADMIN_PATH, maxAge: seconds, secure: PUBLIC_MODE })
    : auth.makeCookie(USER_COOKIE, token, { maxAge: seconds, secure: PUBLIC_MODE });
  res.setHeader('Set-Cookie', cookie);
}

// ログアウト：DB からセッション記録を削除、ブラウザの Cookie も消す
async function endSession(req, res, role) {
  // 削除対象の Cookie 名を決定
  const name = role === 'admin' ? ADMIN_COOKIE : USER_COOKIE;

  // ブラウザから現在の合言葉を読み込んで DB から削除
  const token = auth.readCookie(req, name);
  if (token) await db.deleteSession(auth.hashToken(token));

  // ブラウザの Cookie を削除（maxAge: 0 で上書きして消す）
  res.setHeader('Set-Cookie', auth.makeCookie(name, '', {
    path: role === 'admin' ? ADMIN_PATH : '/',
    maxAge: 0,
    secure: PUBLIC_MODE,
  }));
}

// ログイン画面から送信された ID とパスワードを抽出
// ID は比較時に小文字にそろえる（統一・単純化のため）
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
  if ((pathname === '/api/auth/login' || pathname === '/api/auth/signup') &&
      !auth.checkLoginId(loginId) && !security.checkRate('auth id ' + loginId, 10)) {
    throw new HttpError(429, '短い時間に何度も試しています。1分ほど待ってください');
  }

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
    return sendJson(res, 200, {
      users: await db.listUsers(), cars: await db.listAllCars(),
      announcements: await db.listAdminAnnouncements(), audit: await db.listAdminActions(),
    });
  }

  if (method === 'POST' && api === '/announcements') {
    const data = await readJson(req);
    if (!data || typeof data.title !== 'string' || typeof data.body !== 'string' ||
        !(data.recipientId === null || (Number.isSafeInteger(data.recipientId) && data.recipientId > 0))) {
      throw new HttpError(400, 'お知らせの内容または送信先が正しくありません');
    }
    const title = data.title.trim();
    const body = data.body.trim();
    if (!title || title.length > 100 || !body || body.length > 2000) {
      throw new HttpError(400, '件名は100文字以内、本文は2000文字以内で入力してください');
    }
    const id = await db.createAnnouncement(data.recipientId, title, body);
    if (id === null) throw new HttpError(404, '送信先のアカウントが見つかりません');
    return sendJson(res, 201, { id });
  }

  const announcement = api.match(/^\/announcements\/(\d+)$/);
  if (announcement && method === 'DELETE') {
    if (!await db.deleteAnnouncement(Number(announcement[1]))) throw new HttpError(404, 'お知らせが見つかりません');
    return sendJson(res, 200, { ok: true });
  }

  // 車を消す
  const car = api.match(/^\/cars\/([\w-]+)$/);
  if (car && method === 'DELETE') {
    const found = await db.findCar(car[1]);
    if (!found) throw new HttpError(404, 'この車は登録されていません');
    const photos = await db.deleteCar(found.id, found.slug);
    if (!photos) throw new HttpError(404, 'この車は登録されていません');
    for (const photo of photos) await removePhotoFile(photo);
    return sendJson(res, 200, { ok: true });
  }

  // アカウントを消す（そのアカウントの車も全部消える）
  const user = api.match(/^\/users\/(\d+)$/);
  if (user && method === 'DELETE') {
    const found = await db.findUser(Number(user[1]));
    if (!found) throw new HttpError(404, 'アカウントが見つかりません');
    const photos = await db.deleteUser(Number(user[1]), found.loginId);
    if (!photos) throw new HttpError(404, 'アカウントが見つかりません');
    for (const photo of photos) await removePhotoFile(photo);
    return sendJson(res, 200, { ok: true });
  }

  // パスワードを決め直す（パスワードを忘れた人のため。メールは使わない）
  const reset = api.match(/^\/users\/(\d+)\/password$/);
  if (reset && method === 'POST') {
    const { password } = await readLoginForm(req);
    const problem = auth.checkPassword(password);
    if (problem) throw new HttpError(400, problem);
    const found = await db.findUser(Number(reset[1]));
    if (!found) throw new HttpError(404, 'アカウントが見つかりません');
    if (!await db.setUserPassword(Number(reset[1]), await auth.hashPassword(password), found.loginId)) {
      throw new HttpError(404, 'アカウントが見つかりません');
    }
    return sendJson(res, 200, { ok: true });
  }

  throw new HttpError(404, 'そのURLはありません');
}

// Render のプロキシが追加した末尾のアドレスを使う
function clientIp(req) {
  if (PUBLIC_MODE) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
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
    // 紹介ページを開くだけではログイン情報を使用しない
    const publicProfile = method === 'GET' && /^\/card\/[\w-]+$/.test(pathname) &&
      url.searchParams.get('manage') !== '1';
    if (!publicProfile) req.user = await findLogin(req, USER_COOKIE, 'user');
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

  if (pathname === '/api/my/announcements' && method === 'GET' && PUBLIC_MODE) {
    if (!req.user) throw new HttpError(401, 'ログインしてください');
    return sendJson(res, 200, await db.listAnnouncements(req.user.userId));
  }

  const readAnnouncement = pathname.match(/^\/api\/my\/announcements\/(\d+)\/read$/);
  if (readAnnouncement && method === 'POST' && PUBLIC_MODE) {
    if (!req.user) throw new HttpError(401, 'ログインしてください');
    if (!await db.markAnnouncementRead(req.user.userId, Number(readAnnouncement[1]))) {
      throw new HttpError(404, 'お知らせが見つかりません');
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/my/exchanged' && method === 'GET' && PUBLIC_MODE) {
    if (!req.user) throw new HttpError(401, 'ログインしてください');
    return sendJson(res, 200, await db.listExchangedCars(req.user.userId));
  }

  const exchanged = pathname.match(/^\/api\/my\/exchanged\/([\w-]+)$/);
  if (exchanged && PUBLIC_MODE && (method === 'POST' || method === 'DELETE')) {
    if (!req.user) throw new HttpError(401, 'ログインしてください');
    if (method === 'POST') {
      const car = await db.findCar(exchanged[1]);
      if (!car) throw new HttpError(404, 'この車は登録されていません');
      await db.saveExchangedCar(req.user.userId, car.id);
    } else {
      await db.removeExchangedCar(req.user.userId, exchanged[1]);
    }
    return sendJson(res, 200, { ok: true });
  }

  // 画面の選択肢に使うカテゴリの一覧
  if (method === 'GET' && pathname === '/api/categories') {
    return sendJson(res, 200, CATEGORIES);
  }

  // 新しく登録する
  if (method === 'POST' && pathname === '/api/cars') {
    const checked = checkCard(await readJson(req));
    if (checked.error) throw new HttpError(400, checked.error, checked);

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
    if (checked.error) throw new HttpError(400, checked.error, checked);
    const car = await requireOwner(req, m[1]);        // 受け取っている間に消されていないか、もう一度確かめる

    const removed = await db.updateCar(car.id, checked.car, checked.customs);
    for (const photo of removed) await removePhotoFile(photo);   // 消したカスタムの写真も消す
    return sendJson(res, 200, { slug: car.slug, customs: await db.listCustoms(car.id) });
  }

  // 登録を消す（本人だけ）
  if (m && method === 'DELETE') {
    const car = await requireOwner(req, m[1]);
    const photos = await db.deleteCar(car.id);
    if (!photos) throw new HttpError(404, 'この車は登録されていません');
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
    return sendCacheable(req, res, data, MIME[path.extname(up[1])], 'private');
  }

  // 車ごとのページ。どの車でも同じ HTML を返して、中身は画面側で読み込む
  //   /card/〇〇        プロフィール
  //   /card/〇〇/qr     紹介用QRコード
  //   /card/〇〇/pdf    PDFのダウンロード
  //   /card/〇〇/print  名刺の印刷
  const page = pathname.match(/^\/card\/([\w-]+)(?:\/(qr|pdf|print))?$/);
  if (page) {
    const files = { qr: 'share.html', pdf: 'pdf.html', print: 'print.html' };
    if (!page[2]) {
      const car = await db.findCar(page[1]);
      if (!car) throw new HttpError(404, 'この車は登録されていません');
      const html = await fs.promises.readFile(path.join(PUBLIC_DIR, 'card.html'), 'utf8');
      const escape = (value) => String(value).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      const title = car.maker + ' ' + car.model + '｜カー名刺';
      const description = car.ownerName + 'さんの愛車の仕様とカスタム内容を紹介します。';
      const image = /^[\w-]+\.(?:jpg|png)$/.test(car.photo)
        ? '/uploads/' + car.photo : '/og-default.png';
      const tags = [
        ['og:type', 'website'],
        ['og:title', title],
        ['og:description', description],
        ['og:image', baseUrl(req) + image],
        ['og:url', baseUrl(req) + '/card/' + car.slug],
      ].map(([property, content]) => '<meta property="' + property + '" content="' + escape(content) + '">').join('\n');
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      return res.end(html.replace('</head>', tags + '\n</head>'));
    }
    return sendFile(res, path.join(PUBLIC_DIR, files[page[2]]));
  }

  // ログイン画面（公開しているときだけ）
  if (pathname === '/login' && PUBLIC_MODE) return sendFile(res, path.join(PUBLIC_DIR, 'login.html'));

  // それ以外は public フォルダの中のファイル（英数字の名前だけ許可する）
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^[\w-]+\.(html|css|js)$/.test(name) && name !== 'og-default.png') {
    throw new HttpError(404, 'そのURLはありません');
  }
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
  return sendFile(res, path.join(PUBLIC_DIR, name), req);
}

function sendCacheable(req, res, data, type, scope) {
  const etag = '"' + crypto.createHash('sha256').update(data).digest('hex') + '"';
  res.setHeader('Cache-Control', scope + ', max-age=0, must-revalidate');
  res.setHeader('ETag', etag);
  const matches = String(req.headers['if-none-match'] || '').split(',')
    .some((tag) => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag);
  if (matches) {
    res.writeHead(304);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': type });
  return res.end(data);
}

function sendFile(res, filePath, req) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': MIME['.html'] });
      return res.end('<h1>404 Not Found</h1>');
    }
    const type = MIME[path.extname(filePath)] || 'application/octet-stream';
    if (req && ['.js', '.css', '.png'].includes(path.extname(filePath))) {
      return sendCacheable(req, res, data, type, 'public');
    }
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  });
}

function startServer(port, host, canEdit) {
  const server = http.createServer((req, res) => {
    // 編集キーが残らないように、記録するのは操作の種類と場所だけ
    console.log(req.method + ' ' + req.url);
    security.setSecurityHeaders(res);
    if (PUBLIC_MODE && APP_URL.startsWith('https://')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // エラーはここでまとめて受け取る（サーバーが止まらないようにする）
    handle(req, res, canEdit).catch((error) => {
      if (!error.status) console.error(error);
      const message = error.status ? error.message : 'サーバーでエラーが起きました';
      sendJson(res, error.status || 500, { error: message, field: error.field, customIndex: error.customIndex });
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
