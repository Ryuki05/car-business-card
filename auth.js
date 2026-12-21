// =====================================================================
//  auth.js  アカウントとログインの部品
//
//    ・パスワードは scrypt で元に戻せない形にして保存する（Node.js に最初から入っている）
//    ・ログインしたら、ブラウザに合言葉（トークン）を Cookie で渡す
//      DB にはそのハッシュだけを入れるので、DB を見られてもログインはできない
//    ・メールや外のサービスは使わない
// =====================================================================

// ===== モジュールのインポート =====
// crypto は Node.js に最初から入っているセキュリティ関連の部品
// scrypt はパスワードのハッシュ化に使う暗号学的に安全な関数
const crypto = require('crypto');
const { promisify } = require('util');

// scrypt 関数は非同期処理（時間がかかる）なので、async/await で待てるようにする
// （PromiseWrapper でコールバック形式から Promise 形式に変換）
const scrypt = promisify(crypto.scrypt);

// ===== パスワードのハッシュ化 =====

// パスワードを「scrypt$塩$ハッシュ」の形にする
// 塩（salt）：ランダムな文字を混ぜるので、同じパスワードでも毎回ちがう形になる
// こうすることで、同じパスワードで複数の人が登録してても DB から当てられない
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);    // 16バイト（128ビット）のランダムな塩を生成
  const hash = await scrypt(String(password), salt, 64);    // パスワード + 塩 から 64バイトのハッシュ値を計算
  return 'scrypt$' + salt.toString('hex') + '$' + hash.toString('hex');    // 形式：プロトコル$塩$ハッシュ
}

// 送信されたパスワードが、保存されているハッシュと同じかどうかを確認する
// DB に保存してある hash から salt を取り出して、送信パスワードで同じハッシュ化をし、比較する
async function verifyPassword(password, stored) {
  const [type, saltHex, hashHex] = String(stored).split('$');    // 保存されてる形式を分解
  if (type !== 'scrypt' || !saltHex || !hashHex) return false;   // 形式が違ったらエラー

  // 保存されてる塩を使って、送信されたパスワードをハッシュ化
  const hash = await scrypt(String(password), Buffer.from(saltHex, 'hex'), 64);

  // 一致を調べるときに「時間で結果を当てられない」ようにする
  // timingSafeEqual を使わないと、ハッシュ値の各バイトを順に比較するとき時間で答えが分かってしまう危険がある
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

// ===== ダミーハッシュ（セキュリティ対策） =====

// ログインIDがないときも、ハッシュ化と同じくらい時間をかける処理
// 存在しないIDか、ID はあるけどパスワード違いなのかを時間で当てられないようにするため
// （タイミング攻撃という手法から保護）
const DUMMY_HASH = 'scrypt$' + '00'.repeat(16) + '$' + '00'.repeat(64);

// ===== セッション用の合言葉（トークン） =====

// ログイン成功時に使う合言葉を新しく作成する
// ブラウザには token を渡して Cookie に入れさせる
// サーバー側 DB には tokenHash だけを保存する（トークン本体は入れない）
// こうすると、DB を盗まれてもトークンは分からない
function newToken() {
  const token = crypto.randomBytes(32).toString('base64url');    // 推測不可能な32バイトのランダムな値
  return { token, tokenHash: hashToken(token) };                 // トークンとそのハッシュ値をペアで返す
}

// トークンを元に戻せない形（ハッシュ）に変える
// DB に保存するときはこのハッシュ値だけを入れる
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// ===== Cookie の読み書き =====

// リクエストヘッダーから Cookie の値を読み取る
// Cookie は「a=1; b=2」みたいなセミコロン区切りの形で送られてくる
// 指定した name の値を見つけて返す。なければ空文字を返す
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {    // セミコロンで分割
    const i = part.indexOf('=');    // 最初の = の位置を探す
    // その前が指定された name なら、後ろの値をデコードして返す
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';    // 見つからなければ空文字
}

// Cookie を作る。HTTP のヘッダーに入れるための形式に整える
//   HttpOnly … ページのプログラム（JavaScript）から読めない。入力欄にプログラムを書かれても盗まれない（XSS対策）
//   Secure   … https のときだけ送る。HTTP では送らない
//   SameSite … 別のサイトから送られた操作には付けない。自分のサイトから送られたときだけ（CSRF対策）
//   options パラメータ：path（パス）、maxAge（有効期限、秒）、secure（https限定か）を指定可能
function makeCookie(name, value, { path = '/', maxAge, secure }) {
  return name + '=' + encodeURIComponent(value) + '; Path=' + path + '; Max-Age=' + maxAge +
         '; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '');
}

// ===== ログイン ID とパスワードのルール =====

// ログイン ID が使える形式かどうかをチェック
// 戻り値：OKなら null、ダメなら理由を文字列で返す
// 決まり：半角の英小文字・数字・_ ・- で 3～20 文字
function checkLoginId(loginId) {
  if (!/^[a-z0-9_-]{3,20}$/.test(loginId)) return 'ログインIDは半角の英小文字・数字・_ ・- で3〜20文字にしてください';
  return null;
}

// パスワードが使える形式かどうかをチェック
// 戻り値：OKなら null、ダメなら理由を文字列で返す
// 決まり：8～100 文字。短すぎるとセキュリティが低く、長すぎるとバッファオーバーフローの可能性があるから
function checkPassword(password) {
  if (password.length < 8 || password.length > 100) return 'パスワードは8〜100文字にしてください';
  return null;
}

// ===== エクスポート =====
// server.js や db.js などから使える関数・定数の一覧
module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, newToken, hashToken,
  readCookie, makeCookie, checkLoginId, checkPassword,
};
