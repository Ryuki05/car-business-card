// =====================================================================
//  security.js  安全のための部品
//
//    ・ブラウザに「やってはいけないこと」を伝える（ヘッダー）
//    ・知らないアドレスや、別のサイトからの操作を断る
//    ・短い時間に何回も送ってくる人を断る
//    ・編集キーは、そのまま保存しない
//    ・個人情報らしい文字は登録させない
//    ・写真に入っている撮影場所などの情報を消す
// =====================================================================

// ===== モジュールのインポート =====
// crypto は暗号化・ハッシュ化などに使う Node.js の標準モジュール
const crypto = require('crypto');

// =====================================================================
// ===== セクション1：ブラウザに伝えるセキュリティルール（ヘッダー）=====
// =====================================================================

// HTTP レスポンスヘッダーで、ブラウザに「やってはいけないこと」を伝える
// 以下のルールをブラウザが守ると、危険な攻撃から守られる
const SECURITY_HEADERS = {
  // Content-Security-Policy（CSP）：
  //  - 'self' = このアプリのファイルだけ読み込める。HTML に直接書いたプログラムは動かない（XSS対策）
  //  - img-src 'self' blob: = 画像は自分のサーバーか、メモリ内のデータのみ（blob: URL）
  //  - object-src 'none' = Flash などのプラグインは一切使わない
  //  - base-uri 'none' = ベース URL を変えられない
  //  - form-action 'self' = フォームは自分のサーバーに送る
  //  - frame-ancestors 'none' = 他のサイトの枠の中に表示しない
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; object-src 'none'; " +
                             "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",

  // X-Content-Type-Options: nosniff
  // ファイルの中身を見て、拡張子と違う種類だと判断するのを禁止する
  // （例：JS と見せかけて HTML を送って、HTML として実行させる攻撃から守る）
  'X-Content-Type-Options': 'nosniff',

  // X-Frame-Options: DENY
  // 他のサイトの <iframe> の中に、このページを埋め込ませない（クリックジャッキング対策）
  'X-Frame-Options': 'DENY',

  // Referrer-Policy: no-referrer
  // SNS のリンクを開いても、このページのアドレスを相手に教えない（プライバシー保護）
  'Referrer-Policy': 'no-referrer',

  // Permissions-Policy: 各機能を使わない
  // カメラ・マイク・位置情報の使用を明示的に禁止（ブラウザが勝手に許可しない）
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',

  // Cross-Origin-Resource-Policy: same-origin
  // このサイトのファイルは、同じオリジンからのリクエストにだけ返す（CORP 対策）
  'Cross-Origin-Resource-Policy': 'same-origin',

  // Cache-Control: no-store
  // ブラウザの保存領域（キャッシュ）にこのページを残さない（ローカル PC の盗聴対策）
  'Cache-Control': 'no-store',
};

// 戻り値：セキュリティヘッダーをレスポンスに追加する処理
// server.js の各ハンドラで呼び出す
function setSecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}

// =====================================================================
// ===== セクション2：アクセス元の確認 =====
// =====================================================================

// 知っているアドレスで開かれたときだけ通す
// 悪いサイトが、別の名前を使ってこのパソコンのアプリを操作する攻撃を防ぐ
// （DNS リバインディング攻撃というもの。内部ネットワークの機器の操作などに使われる）
// req.headers.host = ブラウザが送信してくるアドレス（例：localhost:3000）
// port = サーバーがリッスンしているポート番号
// appUrl = Render.com などの公開アドレス（環境変数で指定）
function isAllowedHost(req, port, appUrl) {
  // 許可するホスト名の一覧
  const allowed = ['localhost:' + port, '127.0.0.1:' + port, '[::1]:' + port];
  if (appUrl) allowed.push(new URL(appUrl).host);    // 公開アドレスの場合、そのドメイン名も許可
  return allowed.includes(String(req.headers.host).toLowerCase());
}

// 登録や削除は、このアプリの画面から送られたものだけ通す
// Origin ヘッダー = ブラウザが自動で付ける「どのサイトから送ったか」の印
// 悪いサイトから別オリジンリクエストが来ても、このチェックで却下できる（CSRF対策）
// appUrl がある場合（公開中）は、その APP_URL からのリクエストだけ許可
// 通常は、このパソコンの http://localhost:3000 からのリクエストだけ許可
function isSameOrigin(req, appUrl) {
  const origin = req.headers.origin;
  if (!origin) return true;    // Origin ヘッダーがなければ通す（古いブラウザ対応）
  if (appUrl) return origin === new URL(appUrl).origin;    // 公開中は、その オリジン のみ許可
  return origin === 'http://' + req.headers.host;         // 通常は、同じホストのみ許可
}

// =====================================================================
// ===== セクション3：回数制限（レート制限） =====
// =====================================================================

// IP アドレスごとの送信回数を追跡するオブジェクト
// キー = IP アドレスなど、値 = { count: 回数, resetAt: リセット時刻 }
const counters = new Map();
let nextRateCleanup = 0;

// 1分間に limit 回を超えたら false を返す
// key = 追跡キー（通常は IP アドレス）。同じ相手から来た複数リクエストを追跡する
// limit = 許可する最大回数
// 1分ごとにカウンターをリセット。リセット期限を過ぎたら新しいカウンターを作成
function checkRate(key, limit) {
  const now = Date.now();
  if (now >= nextRateCleanup) {
    for (const [name, counter] of counters) {
      if (counter.resetAt <= now) counters.delete(name);
    }
    nextRateCleanup = now + 60 * 1000;
  }
  let counter = counters.get(key);

  // 初回か、リセット期限を過ぎたときは、新しいカウンターを作る
  if (!counter || now >= counter.resetAt) {
    counter = { count: 0, resetAt: now + 60 * 1000 };    // リセット：60秒後
    counters.set(key, counter);
  }

  counter.count++;    // カウントアップ
  return counter.count <= limit;    // 上限以下なら true、超えたら false
}

// =====================================================================
// ===== セクション4：編集キーのハッシュ化 =====
// =====================================================================

// 編集キーを元に戻せない形（ハッシュ）に変える
// DB を見られても、編集キー本体は分からない
function hashKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

// 送信された編集キーが、DB に保存されてるハッシュと同じかどうかを確認
// タイミング攻撃で答えを当てられないように timingSafeEqual を使う
function isSameKey(key, hash) {
  return crypto.timingSafeEqual(Buffer.from(hashKey(key), 'hex'), Buffer.from(hash, 'hex'));
}

// パスワード（編集キー）が一致するかを比較
// 両方ハッシュ化してから比較することで、タイミング攻撃から守る
function isSamePassword(sent, password) {
  return crypto.timingSafeEqual(Buffer.from(hashKey(sent), 'hex'), Buffer.from(hashKey(password), 'hex'));
}

// =====================================================================
// ===== セクション5：個人情報の検出 =====
// =====================================================================

// 形で見分けられる個人情報のパターン（正規表現）
// 名前などは形で見分けられないので、ここには入れない（画面側で注意を出す）
// 配列の形：[ 情報の種類名, 正規表現パターン ]
const PERSONAL_PATTERNS = [
  ['メールアドレス', /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ['電話番号', /(?<![\d-])0\d{1,4}[- ]\d{1,4}[- ]\d{4}(?![\d-])/],              // 固定電話（例：03-1234-5678）
  ['電話番号', /(?<!\d)0[789]0\d{8}(?!\d)/],                                     // 携帯電話（例：090-1234-5678）
  ['郵便番号', /〒\s*\d{3}-?\d{4}/],                                              // 〒100-0001
  ['住所', /(東京都|北海道|京都府|大阪府|[一-龠]{2,3}県).{0,12}[市区町村郡].*(\d+丁目|\d+番地|\d+-\d+)/],  // 住所の一部
  ['ナンバープレートの番号', /[一-龠ぁ-んァ-ヶ]{1,4}\s*\d{2,3}\s*[ぁ-ん]\s*(\d{1,2}-\d{2}|[・.]{1,3}\s*\d{1,3})/],  // 車のナンバープレート
];

// テキストに個人情報が含まれているかを調べる
// 戻り値：見つかった情報の種類（文字列）。見つからなければ null
function findPersonalInfo(text) {
  // normalize：全角の数字や記号を半角に統一する（ゆらぎに対応）
  const normalized = String(text).normalize('NFKC');

  // パターン一覧から、最初に当てはまったものを返す
  const found = PERSONAL_PATTERNS.find(([, pattern]) => pattern.test(normalized));
  return found ? found[0] : null;
}

// =====================================================================
// ===== セクション6：写真から撮影情報を消す =====
// =====================================================================

// JPEG ファイルの構造：
// 「フレーム」と呼ぶ区切り単位で構成されている。各フレームの先頭は 0xFF
// ・0xFFC0 = 画像データの大きさ
// ・0xFFD8 = ファイルの開始
// ・0xFFDA = 画像データの開始（ここから先は画像そのもの）
// ・0xFFE0～0xFFEF = 撮影情報（EXIF）、コメントなど（付加情報）
// ・0xFFD9 = ファイルの終了

// JPEG ファイルから撮影場所などのメタデータを削除する
// buffer = JPEG ファイルのデータ
// 戻り値：クリーンアップされた JPEG データ（またはエラーなら null）
function cleanJpeg(buffer) {
  // 開始の 2 バイト（0xFFD8）はそのまま保存
  const parts = [buffer.subarray(0, 2)];
  let i = 2;

  while (i + 4 <= buffer.length && buffer[i] === 0xff) {    // 次のフレーム開始を探す
    const marker = buffer[i + 1];    // フレームの種類

    // 0xFFDA は「ここから画像データ」という意味。ここまで来たら後ろ全部残す
    if (marker === 0xda) {
      parts.push(buffer.subarray(i));
      return Buffer.concat(parts);    // ここで処理終了
    }

    // フレームのサイズを読む（次の2バイト）
    const length = buffer.readUInt16BE(i + 2);

    // E1～ED = Exif などの撮影情報、EF = Huffman テーブル、FE = コメント
    // これらのフレームは削除対象
    const isExtra = (marker >= 0xe1 && marker <= 0xed) || marker === 0xef || marker === 0xfe;

    // Extra 以外のフレームは残す
    if (!isExtra) parts.push(buffer.subarray(i, i + 2 + length));

    // 次のフレームの位置に進む
    i += 2 + length;
  }

  return null;    // ファイル形式が壊れている
}

// PNG ファイルの構造：
// 「チャンク」と呼ぶブロック単位で構成されている
// チャンクは以下の構成：[ サイズ(4B) ][ 名前(4B) ][ データ(可変) ][ CRC(4B) ]
// 重要なチャンク：IHDR（画像情報）、PLTE（パレット）、IDAT（画像データ）、IEND（終了）
// 削除可能なチャンク：eXIf（EXIF）、tEXt（テキスト情報）、tIME（タイムスタンプ）など

// PNG ファイルからメタデータを削除する
// buffer = PNG ファイルのデータ
// 戻り値：クリーンアップされた PNG データ（またはエラーなら null）
function cleanPng(buffer) {
  // PNG ファイルの先頭 8 バイトはシグネチャ（PNG 識別子）。これはそのまま保存
  const parts = [buffer.subarray(0, 8)];
  let i = 8;

  while (i + 12 <= buffer.length) {
    const end = i + 12 + buffer.readUInt32BE(i);    // チャンクの終端位置を計算
    const name = buffer.toString('latin1', i + 4, i + 8);    // チャンク名を4文字読む

    if (end > buffer.length) return null;    // 形式がおかしい

    // 削除対象のチャンク：eXIf（撮影情報）、tEXt（コメント）、zTXt（圧縮テキスト）、iTXt（国際テキスト）、tIME（撮影日時）
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(name)) parts.push(buffer.subarray(i, end));

    // IEND チャンクに達したら処理終了
    if (name === 'IEND') return Buffer.concat(parts);

    // 次のチャンクへ
    i = end;
  }

  return null;    // 形式が壊れている（IEND に到達できなかった）
}

// ===== エクスポート =====
// server.js などから使える関数・定数の一覧
module.exports = {
  setSecurityHeaders, isAllowedHost, isSameOrigin, checkRate,
  hashKey, isSameKey, isSamePassword, findPersonalInfo, cleanJpeg, cleanPng,
};
