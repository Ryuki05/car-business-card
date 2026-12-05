// =====================================================================
//  auth.js  アカウントとログインの部品
//
//    ・パスワードは scrypt で元に戻せない形にして保存する（Node.js に最初から入っている）
//    ・ログインしたら、ブラウザに合言葉（トークン）を Cookie で渡す
//      DB にはそのハッシュだけを入れるので、DB を見られてもログインはできない
//    ・メールや外のサービスは使わない
// =====================================================================
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

// パスワードを「scrypt$塩$ハッシュ」の形にする
// 塩（ランダムな文字）を混ぜるので、同じパスワードでも毎回ちがう形になる
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(password), salt, 64);
  return 'scrypt$' + salt.toString('hex') + '$' + hash.toString('hex');
}

async function verifyPassword(password, stored) {
  const [type, saltHex, hashHex] = String(stored).split('$');
  if (type !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = await scrypt(String(password), Buffer.from(saltHex, 'hex'), 64);
  // 比べる時間の差から中身を当てられないようにする
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

// ログインIDがないときも同じくらい時間をかける（IDがあるかどうかを時間で当てられないように）
const DUMMY_HASH = 'scrypt$' + '00'.repeat(16) + '$' + '00'.repeat(64);

// 合言葉を作る。ブラウザには token、DB には tokenHash を入れる
function newToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// 「a=1; b=2」の形の Cookie を読む
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

// Cookie を作る
//   HttpOnly … ページのプログラムから読めない（入力欄にプログラムを書かれても盗まれない）
//   Secure   … https のときだけ送る
//   SameSite … 別のサイトから送られた操作には付けない
function makeCookie(name, value, { path = '/', maxAge, secure }) {
  return name + '=' + encodeURIComponent(value) + '; Path=' + path + '; Max-Age=' + maxAge +
         '; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '');
}

// ログインIDとパスワードの決まり。問題があれば理由を返す
function checkLoginId(loginId) {
  if (!/^[a-z0-9_-]{3,20}$/.test(loginId)) return 'ログインIDは半角の英小文字・数字・_ ・- で3〜20文字にしてください';
  return null;
}

function checkPassword(password) {
  if (password.length < 8 || password.length > 100) return 'パスワードは8〜100文字にしてください';
  return null;
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, newToken, hashToken,
  readCookie, makeCookie, checkLoginId, checkPassword,
};
