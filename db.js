// =====================================================================
//  db.js  データベース操作（読み書き）
//
//  データベースは環境に応じて2つの実装に切り替える
//    DATABASE_URL が設定されていれば → PostgreSQL（Render.com のマネージドDB）
//    DATABASE_URL が無ければ         → SQLite（ローカルの data.db ファイル）
//  どちらを使っても同じ SQL 記法で動作するように設計
//
//  データベース スキーマ（5つのテーブル）
//    cars     … 1台の車 = 1行。userId でオーナーを追跡
//               （このPC運用時は userId = 0 で固定）
//    customs  … 車の改造記録。1件 = 1行。carId で所属する車を指定
//    photos   … 写真ファイルの実体。Render は再起動で /uploads を失うため DB に保存
//    users    … ユーザーアカウント。公開運用時のみ使用
//    sessions … ログイン状態。Cookie 合言葉のハッシュをここに記録
//
//  セキュリティ対策
//    - SQL 値は必ず ? プレースホルダで渡す（SQLインジェクション防止）
//    - PostgreSQL で列名を保持するため " で列名を囲む（小文字化されるのを防止）
// =====================================================================

const path = require('path');
const { hashKey } = require('./security');  // 編集キーやトークンのハッシュ化に使用

// DATABASE_URL が設定されているかで、使用する DB を判定
const usePg = Boolean(process.env.DATABASE_URL);

// ===== DB 抽象化レイヤー（PostgreSQL と SQLite の違いを吸収） ===========

// DB ライブラリから提供される統一インターフェース
let run;         // SQL を実行してその結果行を返す関数
let transaction; // トランザクション処理（全成功 or 全ロールバック）

if (usePg) {
  // PostgreSQL 接続池の初期化（Render のデータベースに接続）
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,  // 同時接続数の上限
  });

  // SQL の ? を PostgreSQL の $1, $2 ... に変換する関数
  // PostgreSQL の プレースホルダ記法に合わせる必要がある
  const toPg = (sql) => {
    let n = 0;
    return sql.replace(/\?/g, () => '$' + ++n);
  };

  // PostgreSQL 用の run 関数ジェネレータ
  const runOn = (client) => async (sql, params = []) => {
    const result = await client.query(toPg(sql), params);
    return result.rows;  // PostgreSQL は .rows で結果行配列を取得
  };

  run = runOn(pool);

  // PostgreSQL のトランザクション実行
  transaction = async (work) => {
    const client = await pool.connect();  // 専用接続を取得（トランザクション用）
    try {
      await client.query('BEGIN');        // トランザクション開始
      const result = await work(runOn(client));  // ユーザーの処理を実行
      await client.query('COMMIT');       // 成功したらコミット
      return result;
    } catch (error) {
      await client.query('ROLLBACK');     // エラーなら全ロールバック
      throw error;
    } finally {
      client.release();                   // 接続を返却
    }
  };
} else {
  // SQLite ローカルファイル版
  const { DatabaseSync } = require('node:sqlite');  // Node.js v18 以上で標準搭載
  const sqlite = new DatabaseSync(path.join(__dirname, 'data.db'));

  // SQLite 用の run 関数
  run = async (sql, params = []) => {
    const statement = sqlite.prepare(sql);
    // SELECT または RETURNING を含む SQL は .all() で結果行配列を返す
    // INSERT/UPDATE/DELETE は実行だけして空配列を返す
    if (/^\s*select|returning/i.test(sql)) {
      return statement.all(...params);
    } else {
      statement.run(...params);
      return [];
    }
  };

  // SQLite のトランザクション実行
  transaction = async (work) => {
    sqlite.exec('BEGIN');
    try {
      const result = await work(run);  // ユーザーの処理を実行
      sqlite.exec('COMMIT');           // 成功したらコミット
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');         // エラーなら全ロールバック
      throw error;
    }
  };
}

// ===== テーブル定義・初期化 ========================================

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

  await run(`
    CREATE TABLE IF NOT EXISTS exchanged_cars (
      "userId" INTEGER NOT NULL REFERENCES users("id") ON DELETE CASCADE,
      "carId" INTEGER NOT NULL REFERENCES cars("id") ON DELETE CASCADE,
      "savedAt" TEXT NOT NULL,
      PRIMARY KEY ("userId", "carId")
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS announcements (
      "id" ${ID},
      "recipientId" INTEGER REFERENCES users("id") ON DELETE CASCADE,
      "title" TEXT NOT NULL,
      "body" TEXT NOT NULL,
      "createdAt" TEXT NOT NULL
    )
  `);
  await run(`
    CREATE TABLE IF NOT EXISTS announcement_reads (
      "announcementId" INTEGER NOT NULL REFERENCES announcements("id") ON DELETE CASCADE,
      "userId" INTEGER NOT NULL REFERENCES users("id") ON DELETE CASCADE,
      "readAt" TEXT NOT NULL,
      PRIMARY KEY ("announcementId", "userId")
    )
  `);
  await run(`
    CREATE TABLE IF NOT EXISTS admin_audit (
      "id" ${ID},
      "action" TEXT NOT NULL,
      "target" TEXT NOT NULL,
      "createdAt" TEXT NOT NULL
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
async function deleteCarRows(db, carId) {
  const [car] = await db('SELECT "photo" FROM cars WHERE "id" = ?', [carId]);
  if (!car) return null;
  const photos = [car.photo, ...(await listCustoms(carId, db)).map((c) => c.photo)];
  await db('DELETE FROM exchanged_cars WHERE "carId" = ?', [carId]);
  await db('DELETE FROM customs WHERE "carId" = ?', [carId]);
  await db('DELETE FROM cars WHERE "id" = ?', [carId]);
  return photos.filter(Boolean);
}

async function deleteCar(carId, auditTarget = null) {
  await ready;
  return transaction(async (db) => {
    const photos = await deleteCarRows(db, carId);
    if (!photos) return null;
    if (auditTarget !== null) await recordAdminAction('車削除', auditTarget, db);
    return photos;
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

async function setUserPassword(userId, passwordHash, auditTarget = null) {
  await ready;
  return transaction(async (db) => {
    const rows = await db('UPDATE users SET "passwordHash" = ? WHERE "id" = ? RETURNING "id"', [passwordHash, userId]);
    if (!rows.length) return false;
    await db('DELETE FROM sessions WHERE "userId" = ? AND "role" = \'user\'', [userId]);
    if (auditTarget !== null) await recordAdminAction('パスワード再設定', auditTarget, db);
    return true;
  });
}

// アカウントの車の一覧（新しく直した順）
async function listCarsOfUser(userId) {
  await ready;
  return run('SELECT "slug", "maker", "model" FROM cars WHERE "userId" = ? ORDER BY "updatedAt" DESC', [userId]);
}

async function listExchangedCars(userId) {
  await ready;
  return run(
    'SELECT c."slug", c."maker", c."model", c."katashiki", c."ownerName", e."savedAt" ' +
    'FROM exchanged_cars e JOIN cars c ON c."id" = e."carId" ' +
    'WHERE e."userId" = ? ORDER BY e."savedAt" DESC, c."slug"',
    [userId]);
}

async function saveExchangedCar(userId, carId) {
  await ready;
  await run('INSERT INTO exchanged_cars ("userId", "carId", "savedAt") VALUES (?, ?, ?) ' +
            'ON CONFLICT ("userId", "carId") DO NOTHING', [userId, carId, new Date().toISOString()]);
}

async function removeExchangedCar(userId, slug) {
  await ready;
  await run('DELETE FROM exchanged_cars WHERE "userId" = ? AND "carId" IN ' +
            '(SELECT "id" FROM cars WHERE "slug" = ?)', [userId, slug]);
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
async function deleteUser(userId, auditTarget = null) {
  await ready;
  return transaction(async (db) => {
    const [user] = await db('SELECT "id" FROM users WHERE "id" = ?', [userId]);
    if (!user) return null;
    const photos = [];
    for (const car of await db('SELECT "id" FROM cars WHERE "userId" = ?', [userId])) {
      const carPhotos = await deleteCarRows(db, Number(car.id));
      if (carPhotos) photos.push(...carPhotos);
    }
    await db('DELETE FROM exchanged_cars WHERE "userId" = ?', [userId]);
    await db('DELETE FROM sessions WHERE "userId" = ? AND "role" = \'user\'', [userId]);
    await db('DELETE FROM announcement_reads WHERE "userId" = ? OR "announcementId" IN ' +
             '(SELECT "id" FROM announcements WHERE "recipientId" = ?)', [userId, userId]);
    await db('DELETE FROM announcements WHERE "recipientId" = ?', [userId]);
    await db('DELETE FROM users WHERE "id" = ?', [userId]);
    if (auditTarget !== null) await recordAdminAction('アカウント削除', auditTarget, db);
    return photos;
  });
}

async function findUser(userId) {
  await ready;
  return (await run('SELECT "id", "loginId" FROM users WHERE "id" = ?', [userId]))[0];
}

async function recordAdminAction(action, target, db = run) {
  await db('INSERT INTO admin_audit ("action", "target", "createdAt") VALUES (?, ?, ?)',
    [action, target, new Date().toISOString()]);
}

async function listAdminActions() {
  await ready;
  return run('SELECT "action", "target", "createdAt" FROM admin_audit ORDER BY "id" DESC LIMIT 100');
}

async function createAnnouncement(recipientId, title, body) {
  await ready;
  return transaction(async (db) => {
    let destination = '全ユーザー';
    if (recipientId !== null) {
      const users = await db('SELECT "id", "loginId" FROM users WHERE "id" = ?', [recipientId]);
      if (!users.length) return null;
      destination = users[0].loginId;
    }
    const [row] = await db(
      'INSERT INTO announcements ("recipientId", "title", "body", "createdAt") VALUES (?, ?, ?, ?) RETURNING "id"',
      [recipientId, title, body, new Date().toISOString()]);
    await recordAdminAction('お知らせ送信', 'お知らせ #' + row.id + ' ／ ' + destination, db);
    return Number(row.id);
  });
}

async function listAdminAnnouncements() {
  await ready;
  return run('SELECT a."id", a."title", a."body", a."createdAt", a."recipientId", u."loginId" ' +
    'FROM announcements a LEFT JOIN users u ON u."id" = a."recipientId" ORDER BY a."id" DESC LIMIT 100');
}

async function deleteAnnouncement(id) {
  await ready;
  return transaction(async (db) => {
    const [row] = await db('SELECT "id" FROM announcements WHERE "id" = ?', [id]);
    if (!row) return false;
    await db('DELETE FROM announcement_reads WHERE "announcementId" = ?', [id]);
    await db('DELETE FROM announcements WHERE "id" = ?', [id]);
    await recordAdminAction('お知らせ削除', 'お知らせ #' + id, db);
    return true;
  });
}

async function listAnnouncements(userId) {
  await ready;
  return run('SELECT a."id", a."title", a."body", a."createdAt", r."readAt" ' +
    'FROM announcements a LEFT JOIN announcement_reads r ON r."announcementId" = a."id" AND r."userId" = ? ' +
    'WHERE a."recipientId" IS NULL OR a."recipientId" = ? ORDER BY a."id" DESC LIMIT 100', [userId, userId]);
}

async function markAnnouncementRead(userId, id) {
  await ready;
  const rows = await run(
    'INSERT INTO announcement_reads ("announcementId", "userId", "readAt") ' +
    'SELECT "id", ?, ? FROM announcements WHERE "id" = ? AND ("recipientId" IS NULL OR "recipientId" = ?) ' +
    'ON CONFLICT ("announcementId", "userId") DO NOTHING RETURNING "announcementId"',
    [userId, new Date().toISOString(), id, userId]);
  if (rows.length) return true;
  return Boolean((await run(
    'SELECT "id" FROM announcements WHERE "id" = ? AND ("recipientId" IS NULL OR "recipientId" = ?)',
    [id, userId])).length);
}

module.exports = {
  ready, usePg, findCar, listCustoms, createCar, updateCar, deleteCar, setPhoto,
  savePhotoData, loadPhotoData, removePhotoData,
  createUser, findUserByLoginId, setUserPassword, listCarsOfUser,
  listExchangedCars, saveExchangedCar, removeExchangedCar,
  createSession, findSession, deleteSession,
  listUsers, listAllCars, deleteUser, findUser,
  createAnnouncement, listAdminAnnouncements, deleteAnnouncement, listAnnouncements, markAnnouncementRead,
  listAdminActions,
};
