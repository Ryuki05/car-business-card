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
const crypto = require('crypto');

// ---------- ブラウザに伝えるルール ----------

const SECURITY_HEADERS = {
  // このアプリのファイルだけ読み込んでよい。HTML に直接書いたプログラムは動かない
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; object-src 'none'; " +
                             "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',       // 中身を勝手に別の種類だと判断させない
  'X-Frame-Options': 'DENY',                 // 他のサイトの枠の中に表示させない
  'Referrer-Policy': 'no-referrer',          // SNSのリンクを開いても、このページのURLを教えない
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',   // カメラや現在地は使わない
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',               // 内容をブラウザの保存領域に残さない
};

function setSecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}

// ---------- アクセス元の確認 ----------

// 知っているアドレスで開かれたときだけ通す
// （悪いサイトが、別の名前を使ってこのパソコンのアプリを操作する攻撃を防ぐ）
function isAllowedHost(req, port, appUrl) {
  const allowed = ['localhost:' + port, '127.0.0.1:' + port, '[::1]:' + port];
  if (appUrl) allowed.push(new URL(appUrl).host);
  return allowed.includes(String(req.headers.host).toLowerCase());
}

// 登録や削除は、このアプリの画面から送られたものだけ通す
// Origin は「どのサイトから送ったか」をブラウザが自動で付ける印
// 公開しているときは https の APP_URL から送られたものだけ通す
function isSameOrigin(req, appUrl) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (appUrl) return origin === new URL(appUrl).origin;
  return origin === 'http://' + req.headers.host;
}

// ---------- 回数の制限 ----------

const counters = new Map();   // 送ってきた相手ごとの回数

// 1分間に limit 回を超えたら false
function checkRate(key, limit) {
  const now = Date.now();
  let counter = counters.get(key);
  if (!counter || now > counter.resetAt) {
    counter = { count: 0, resetAt: now + 60 * 1000 };
    counters.set(key, counter);
  }
  counter.count++;
  return counter.count <= limit;
}

// ---------- 編集キー ----------

// 元に戻せない形（ハッシュ）に変える。DBを見られても、編集キーは分からない
function hashKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function isSameKey(key, hash) {
  // 比べる時間の差から中身を当てられないようにする
  return crypto.timingSafeEqual(Buffer.from(hashKey(key), 'hex'), Buffer.from(hash, 'hex'));
}

// 登録・編集用のパスワードを比べる。長さがちがっても、比べる時間で中身を当てられないようにする
function isSamePassword(sent, password) {
  return crypto.timingSafeEqual(Buffer.from(hashKey(sent), 'hex'), Buffer.from(hashKey(password), 'hex'));
}

// ---------- 個人情報 ----------

// 形で見分けられるものだけを調べる。名前などは見分けられないので、画面でも注意を出す
const PERSONAL_PATTERNS = [
  ['メールアドレス', /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ['電話番号', /(?<![\d-])0\d{1,4}[- ]\d{1,4}[- ]\d{4}(?![\d-])/],
  ['電話番号', /(?<!\d)0[789]0\d{8}(?!\d)/],
  ['郵便番号', /〒\s*\d{3}-?\d{4}/],
  ['住所', /(東京都|北海道|京都府|大阪府|[一-龠]{2,3}県).{0,12}[市区町村郡].*(\d+丁目|\d+番地|\d+-\d+)/],
  ['ナンバープレートの番号', /[一-龠ぁ-んァ-ヶ]{1,4}\s*\d{2,3}\s*[ぁ-ん]\s*(\d{1,2}-\d{2}|[・.]{1,3}\s*\d{1,3})/],
];

// 見つかった個人情報の種類を返す。なければ null
function findPersonalInfo(text) {
  const normalized = String(text).normalize('NFKC');   // 全角の数字や記号を半角にそろえる
  const found = PERSONAL_PATTERNS.find(([, pattern]) => pattern.test(normalized));
  return found ? found[0] : null;
}

// ---------- 写真の中の情報 ----------

// JPEG は「区切り」ごとに分かれている。撮影場所やカメラの情報の区切りを捨てる
function cleanJpeg(buffer) {
  const parts = [buffer.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buffer.length && buffer[i] === 0xff) {
    const marker = buffer[i + 1];
    // ここから後ろは画像そのものなので、全部残す
    if (marker === 0xda) {
      parts.push(buffer.subarray(i));
      return Buffer.concat(parts);
    }
    const length = buffer.readUInt16BE(i + 2);
    // E1〜ED と EF は付け足しの情報、FE はコメント
    const isExtra = (marker >= 0xe1 && marker <= 0xed) || marker === 0xef || marker === 0xfe;
    if (!isExtra) parts.push(buffer.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  return null;   // 形がおかしい
}

// PNG は「かたまり」に名前が付いている。文字や撮影情報のかたまりを捨てる
function cleanPng(buffer) {
  const parts = [buffer.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buffer.length) {
    const end = i + 12 + buffer.readUInt32BE(i);
    const name = buffer.toString('latin1', i + 4, i + 8);
    if (end > buffer.length) return null;
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(name)) parts.push(buffer.subarray(i, end));
    if (name === 'IEND') return Buffer.concat(parts);
    i = end;
  }
  return null;
}

module.exports = {
  setSecurityHeaders, isAllowedHost, isSameOrigin, checkRate,
  hashKey, isSameKey, isSamePassword, findPersonalInfo, cleanJpeg, cleanPng,
};
