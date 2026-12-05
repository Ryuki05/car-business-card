// =====================================================================
//  db.js  データベースの読み書き
//
//  データベースは2種類のどちらかを使う
//    DATABASE_URL があるとき … PostgreSQL（Render のデータベース）
//    ないとき                 … SQLite（このパソコンの data.db）
//  どちらでも同じ SQL で動くように書いている
//
//  表は5つ
//    cars     … 車1台につき1行。userId でどのアカウントの車か分かる（このパソコンで使うときは 0）
//    customs  … カスタム1件につき1行。carId でどの車のものか分かる
//    photos   … 写真そのもの。Render はファイルを置いても再起動で消えるので DB に入れる
//    users    … アカウント1つにつき1行（公開しているときだけ使う）
//    sessions … ログイン中の印。ブラウザには合言葉（トークン）を渡し、DB にはそのハッシュを入れる
//
//  SQL に入れる値は必ず ? で渡す（SQLインジェクションを防ぐため）
//  列の名前は "ownerName" のように " で囲む
//  （PostgreSQL は囲まないと全部小文字にしてしまうため）
// =====================================================================
const path = require('path');
const { hashKey } = require('./security');

const usePg = Boolean(process.env.DATABASE_URL);

// ===== DB ごとのちがいをここで吸収する =============================
//  run(sql, 値の配列) … 結果の行の配列を返す
//  transaction(work) … work の中の処理を全部成功させるか、全部なかったことにする

let run;
let transaction;

if (usePg) {
  const { Pool } = require('pg');   // PostgreSQL につなぐライブラリ（Render のときだけ使う）
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

  // ? を PostgreSQL の書き方 $1, $2 … に置きかえる
  const toPg = (sql) => {
    let n = 0;
    return sql.replace(/\?/g, () => '$' + ++n);
  };
  const runOn = (client) => async (sql, params = []) => (await client.query(toPg(sql), params)).rows;

  run = runOn(pool);
  transaction = async (work) => {
    const client = await pool.connect();   // 最後まで同じ接続を使う
    try {
      await client.query('BEGIN');
      const result = await work(runOn(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
} else {
  const { DatabaseSync } = require('node:sqlite');   // Node.js に最初から入っている
  const sqlite = new DatabaseSync(path.join(__dirname, 'data.db'));

  run = async (sql, params = []) => {
    const statement = sqlite.prepare(sql);
    // 結果を返す文（SELECT や RETURNING 付き）は all、それ以外は run
    return /^\s*select|returning/i.test(sql) ? statement.all(...params) : (statement.run(...params), []);
  };
  transaction = async (work) => {
    sqlite.exec('BEGIN');
    try {
      const result = await work(run);
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  };
}

// ===== 表を作る ===================================================

// 自動で増える番号の列。書き方だけ DB ごとにちがう
const ID = usePg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
const BLOB = usePg ? 'BYTEA' : 'BLOB';
const text = (name) => '"' + name + '" TEXT NOT NULL DEFAULT \'\'';

const SNS_COLUMNS = ['instagram', 'x', 'youtube', 'tiktok', 'facebook', 'minkara'];

async function setup() {
  await run(`
    CREATE TABLE IF NOT EXISTS cars (
      "id"         ${ID},
      "slug"       TEXT NOT NULL UNIQUE,   -- URLに使うランダムな文字
      "editKey"    TEXT NOT NULL,          -- 編集キーを元に戻せない形にしたもの
      "ownerName"  TEXT NOT NULL,          -- ニックネーム
      "maker"      TEXT NOT NULL,          -- メーカー
      "model"      TEXT NOT NULL,          -- 車名
      "katashiki"  TEXT NOT NULL,          -- 型式
      ${['year', 'grade', 'color', 'engine', 'displacement', 'power', 'drive',
         'transmission', 'mileage', ...SNS_COLUMNS, 'sns', 'comment'].map(text).join(',\n      ')},
      "showPrice"  INTEGER NOT NULL DEFAULT 0,   -- 1なら費用を公開する
      "photo"      TEXT NOT NULL DEFAULT '',     -- 写真の名前だけを入れる
      "userId"     INTEGER NOT NULL DEFAULT 0,   -- 持ち主のアカウント
      "updatedAt"  TEXT NOT NULL
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS customs (
      "id"        ${ID},
      "carId"     INTEGER NOT NULL,
      "position"  INTEGER NOT NULL,        -- 画面に並べる順番
      "category"  TEXT NOT NULL,
      "partName"  TEXT NOT NULL,
      ${['brand', 'partNumber', 'spec', 'installedOn', 'price', 'shop', 'memo', 'photo'].map(text).join(',\n      ')}
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS photos (
      "name"  TEXT PRIMARY KEY,   -- 1700000000000-ab12cd34.jpg のような名前
      "data"  ${BLOB} NOT NULL
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS users (
      "id"            ${ID},
      "loginId"       TEXT NOT NULL UNIQUE,   -- ログインID（小文字にそろえる）
      "passwordHash"  TEXT NOT NULL,          -- パスワードを元に戻せない形にしたもの
      "createdAt"     TEXT NOT NULL
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS sessions (
      "tokenHash"  TEXT PRIMARY KEY,         -- ブラウザに渡した合言葉のハッシュ
      "userId"     INTEGER NOT NULL,         -- 管理者のときは 0
      "role"       TEXT NOT NULL,            -- user か admin
      "expiresAt"  TEXT NOT NULL             -- この時刻を過ぎたら使えない
    )
  `);

  // ここから下は、前の版で作った DB を使えるようにするためのもの
  if (usePg) {
    await run('ALTER TABLE cars ADD COLUMN IF NOT EXISTS "userId" INTEGER NOT NULL DEFAULT 0');
    return;
  }

  // 足りない列だけを後から足す（登録した内容は消えない）
  const existing = (await run('SELECT name FROM pragma_table_info(\'cars\')')).map((c) => c.name);
  for (const column of SNS_COLUMNS) {
    if (!existing.includes(column)) await run('ALTER TABLE cars ADD COLUMN ' + text(column));
  }
  if (!existing.includes('userId')) await run('ALTER TABLE cars ADD COLUMN "userId" INTEGER NOT NULL DEFAULT 0');
  // 前の版はキーをそのまま保存していたので、ハッシュに置きかえる
  for (const car of await run('SELECT "id", "editKey" FROM cars')) {
    if (!/^[0-9a-f]{64}$/.test(car.editKey)) {
      await run('UPDATE cars SET "editKey" = ? WHERE "id" = ?', [hashKey(car.editKey), car.id]);
    }
  }
}

// 起動したときに1回だけ表を用意する。ほかの関数はこれが終わるのを待ってから動く
const ready = setup();

// ===== 列の名前 ===================================================
// INSERT や UPDATE の文はこの一覧から組み立てる
const CAR_COLUMNS = [
  'ownerName', 'maker', 'model', 'katashiki', 'year', 'grade', 'color', 'engine',
  'displacement', 'power', 'drive', 'transmission', 'mileage',
  ...SNS_COLUMNS, 'sns', 'comment', 'showPrice',
];
const CUSTOM_COLUMNS = [
  'category', 'partName', 'brand', 'partNumber', 'spec', 'installedOn', 'price', 'shop', 'memo',
];

const q = (name) => '"' + name + '"';                                  // 列名を " で囲む
const list = (columns) => columns.map(q).join(', ');
const marks = (columns) => columns.map(() => '?').join(', ');         // ? を列の数だけ並べる
const sets = (columns) => columns.map((c) => q(c) + ' = ?').join(', ');

// ===== 読み書き ===================================================

async function findCar(slug) {
  await ready;
  return (await run('SELECT * FROM cars WHERE "slug" = ?', [slug]))[0];
}

async function listCustoms(carId, db = run) {
  await ready;
  return db('SELECT ' + list(['id', ...CUSTOM_COLUMNS, 'photo']) +
            ' FROM customs WHERE "carId" = ? ORDER BY "position"', [carId]);
}

function insertCustom(db, carId, position, custom) {
  const columns = ['carId', 'position', ...CUSTOM_COLUMNS];
  return db('INSERT INTO customs (' + list(columns) + ') VALUES (' + marks(columns) + ')',
            [carId, position, ...CUSTOM_COLUMNS.map((c) => custom[c])]);
}

// userId は持ち主のアカウント。このパソコンで使うときは 0
async function createCar(slug, editKey, car, customs, userId = 0) {
  await ready;
  return transaction(async (db) => {
    const columns = ['slug', 'editKey', ...CAR_COLUMNS, 'userId', 'updatedAt'];
    const rows = await db('INSERT INTO cars (' + list(columns) + ') VALUES (' + marks(columns) + ') RETURNING "id"',
                          [slug, editKey, ...CAR_COLUMNS.map((c) => car[c]), userId, new Date().toISOString()]);
    const carId = Number(rows[0].id);   // 今登録した車の番号
    for (let i = 0; i < customs.length; i++) await insertCustom(db, carId, i, customs[i]);
  });
}

// 車を書きかえる。消えたカスタムの写真の名前を返す
// カスタムは「前からあるものは UPDATE」「新しいものは INSERT」「画面から消えたものは DELETE」
// こうすると、直していないカスタムの写真がそのまま残る
async function updateCar(carId, car, customs) {
  await ready;
  return transaction(async (db) => {
    await db('UPDATE cars SET ' + sets(CAR_COLUMNS) + ', "updatedAt" = ? WHERE "id" = ?',
             [...CAR_COLUMNS.map((c) => car[c]), new Date().toISOString(), carId]);

    // 今DBにあるカスタム。画面にも残っていたものは、この中から取り除いていく
    const old = new Map((await listCustoms(carId, db)).map((c) => [c.id, c.photo]));

    for (let i = 0; i < customs.length; i++) {
      const custom = customs[i];
      if (old.has(custom.id)) {
        await db('UPDATE customs SET "position" = ?, ' + sets(CUSTOM_COLUMNS) + ' WHERE "id" = ? AND "carId" = ?',
                 [i, ...CUSTOM_COLUMNS.map((c) => custom[c]), custom.id, carId]);
        old.delete(custom.id);
      } else {
        await insertCustom(db, carId, i, custom);
      }
    }

    // 残ったものは画面で消されたカスタム
    for (const id of old.keys()) {
      await db('DELETE FROM customs WHERE "id" = ? AND "carId" = ?', [id, carId]);
    }
    return [...old.values()].filter(Boolean);
  });
}

// 車とカスタムを消して、消すべき写真の名前を返す
async function deleteCar(carId) {
  await ready;
  return transaction(async (db) => {
    const [car] = await db('SELECT "photo" FROM cars WHERE "id" = ?', [carId]);
    const photos = [car.photo, ...(await listCustoms(carId, db)).map((c) => c.photo)];
    await db('DELETE FROM customs WHERE "carId" = ?', [carId]);
    await db('DELETE FROM cars WHERE "id" = ?', [carId]);
    return photos.filter(Boolean);
  });
}

// 写真の名前を書きかえて、前の名前を返す。対象がなければ null
// customId が null なら車の写真、数字ならそのカスタムの写真
async function setPhoto(carId, customId, fileName) {
  await ready;
  if (customId === null) {
    const [car] = await run('SELECT "photo" FROM cars WHERE "id" = ?', [carId]);
    await run('UPDATE cars SET "photo" = ? WHERE "id" = ?', [fileName, carId]);
    return car.photo;
  }
  // carId も条件に入れて、他の人の車のカスタムを書きかえられないようにする
  const [custom] = await run('SELECT "photo" FROM customs WHERE "id" = ? AND "carId" = ?', [customId, carId]);
  if (!custom) return null;
  await run('UPDATE customs SET "photo" = ? WHERE "id" = ? AND "carId" = ?', [fileName, customId, carId]);
  return custom.photo;
}

// ===== 写真そのもの ===============================================

async function savePhotoData(name, data) {
  await ready;
  await run('INSERT INTO photos ("name", "data") VALUES (?, ?)', [name, data]);
}

// 写真の中身を返す。なければ null
async function loadPhotoData(name) {
  await ready;
  const [row] = await run('SELECT "data" FROM photos WHERE "name" = ?', [name]);
  return row ? Buffer.from(row.data) : null;
}

async function removePhotoData(name) {
  await ready;
  await run('DELETE FROM photos WHERE "name" = ?', [name]);
}

// ===== アカウント =================================================

// 作れたら番号を返す。同じログインIDがもうあれば null
async function createUser(loginId, passwordHash) {
  await ready;
  if (await findUserByLoginId(loginId)) return null;
  try {
    const rows = await run('INSERT INTO users ("loginId", "passwordHash", "createdAt") VALUES (?, ?, ?) RETURNING "id"',
                           [loginId, passwordHash, new Date().toISOString()]);
    return Number(rows[0].id);
  } catch {
    return null;   // 同時に同じIDで作られたとき（UNIQUE で断られる）
  }
}

async function findUserByLoginId(loginId) {
  await ready;
  return (await run('SELECT * FROM users WHERE "loginId" = ?', [loginId]))[0];
}

async function setUserPassword(userId, passwordHash) {
  await ready;
  await run('UPDATE users SET "passwordHash" = ? WHERE "id" = ?', [passwordHash, userId]);
  // パスワードを変えたら、今ログインしているブラウザも全部ログアウトさせる
  await run('DELETE FROM sessions WHERE "userId" = ? AND "role" = \'user\'', [userId]);
}

// アカウントの車の一覧（新しく直した順）
async function listCarsOfUser(userId) {
  await ready;
  return run('SELECT "slug", "maker", "model" FROM cars WHERE "userId" = ? ORDER BY "updatedAt" DESC', [userId]);
}

// ===== ログイン中の印 =============================================

async function createSession(tokenHash, userId, role, expiresAt) {
  await ready;
  // ついでに期限切れのものを消しておく
  await run('DELETE FROM sessions WHERE "expiresAt" < ?', [new Date().toISOString()]);
  await run('INSERT INTO sessions ("tokenHash", "userId", "role", "expiresAt") VALUES (?, ?, ?, ?)',
            [tokenHash, userId, role, expiresAt]);
}

// 期限内の印と、そのアカウントのログインIDを返す。なければ undefined
async function findSession(tokenHash, role) {
  await ready;
  const [row] = await run(
    'SELECT s."userId", u."loginId" FROM sessions s LEFT JOIN users u ON u."id" = s."userId" ' +
    'WHERE s."tokenHash" = ? AND s."role" = ? AND s."expiresAt" > ?',
    [tokenHash, role, new Date().toISOString()]);
  if (!row) return undefined;
  if (role === 'user' && !row.loginId) return undefined;   // アカウントが消されていた
  return { userId: Number(row.userId), loginId: row.loginId || '' };
}

async function deleteSession(tokenHash) {
  await ready;
  await run('DELETE FROM sessions WHERE "tokenHash" = ?', [tokenHash]);
}

// ===== 管理者用 ===================================================

// アカウントの一覧と、それぞれの車の台数
async function listUsers() {
  await ready;
  const rows = await run(
    'SELECT u."id", u."loginId", u."createdAt", COUNT(c."id") AS "cars" FROM users u ' +
    'LEFT JOIN cars c ON c."userId" = u."id" GROUP BY u."id", u."loginId", u."createdAt" ORDER BY u."id"');
  return rows.map((r) => ({ ...r, id: Number(r.id), cars: Number(r.cars) }));   // PostgreSQL は数を文字で返すため
}

// 全部の車と、持ち主のログインIDと、カスタムの件数
async function listAllCars() {
  await ready;
  const rows = await run(
    'SELECT c."slug", c."maker", c."model", c."ownerName", c."updatedAt", u."loginId", ' +
    '(SELECT COUNT(*) FROM customs m WHERE m."carId" = c."id") AS "customs" ' +
    'FROM cars c LEFT JOIN users u ON u."id" = c."userId" ORDER BY c."updatedAt" DESC');
  return rows.map((r) => ({ ...r, loginId: r.loginId || '', customs: Number(r.customs) }));
}

// アカウントを消す。そのアカウントの車も全部消して、消すべき写真の名前を返す
async function deleteUser(userId) {
  await ready;
  const photos = [];
  for (const car of await run('SELECT "id" FROM cars WHERE "userId" = ?', [userId])) {
    photos.push(...await deleteCar(Number(car.id)));
  }
  await run('DELETE FROM sessions WHERE "userId" = ? AND "role" = \'user\'', [userId]);
  await run('DELETE FROM users WHERE "id" = ?', [userId]);
  return photos;
}

module.exports = {
  ready, usePg, findCar, listCustoms, createCar, updateCar, deleteCar, setPhoto,
  savePhotoData, loadPhotoData, removePhotoData,
  createUser, findUserByLoginId, setUserPassword, listCarsOfUser,
  createSession, findSession, deleteSession,
  listUsers, listAllCars, deleteUser,
};
