// =====================================================================
//  db.js  データベース（SQLite）の読み書き
//
//  表は2つ
//    cars    … 車1台につき1行
//    customs … カスタム1件につき1行。carId でどの車のものか分かる
//
//  SQL に入れる値は必ず ? で渡す（SQLインジェクションを防ぐため）
// =====================================================================
const path = require('path');
const { DatabaseSync } = require('node:sqlite');   // Node.js に最初から入っている
const { hashKey } = require('./security');

const db = new DatabaseSync(path.join(__dirname, 'data.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS cars (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    slug         TEXT NOT NULL UNIQUE,   -- URLに使うランダムな文字
    editKey      TEXT NOT NULL,          -- 編集キーを元に戻せない形にしたもの
    ownerName    TEXT NOT NULL,          -- ニックネーム
    maker        TEXT NOT NULL,          -- メーカー
    model        TEXT NOT NULL,          -- 車名
    katashiki    TEXT NOT NULL,          -- 型式
    year         TEXT NOT NULL DEFAULT '',
    grade        TEXT NOT NULL DEFAULT '',
    color        TEXT NOT NULL DEFAULT '',
    engine       TEXT NOT NULL DEFAULT '',
    displacement TEXT NOT NULL DEFAULT '',
    power        TEXT NOT NULL DEFAULT '',
    drive        TEXT NOT NULL DEFAULT '',
    transmission TEXT NOT NULL DEFAULT '',
    mileage      TEXT NOT NULL DEFAULT '',
    sns          TEXT NOT NULL DEFAULT '',
    comment      TEXT NOT NULL DEFAULT '',
    showPrice    INTEGER NOT NULL DEFAULT 0,   -- 1なら費用を公開する
    photo        TEXT NOT NULL DEFAULT '',     -- 写真のファイル名だけを入れる
    updatedAt    TEXT NOT NULL
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS customs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    carId       INTEGER NOT NULL,
    position    INTEGER NOT NULL,        -- 画面に並べる順番
    category    TEXT NOT NULL,
    partName    TEXT NOT NULL,
    brand       TEXT NOT NULL DEFAULT '',
    partNumber  TEXT NOT NULL DEFAULT '',
    spec        TEXT NOT NULL DEFAULT '',
    installedOn TEXT NOT NULL DEFAULT '',
    price       TEXT NOT NULL DEFAULT '',
    shop        TEXT NOT NULL DEFAULT '',
    memo        TEXT NOT NULL DEFAULT '',
    photo       TEXT NOT NULL DEFAULT ''
  )
`);

// 前の版で作った data.db も使えるようにする
// 足りない列だけを後から足す（登録した内容は消えない）
const existing = db.prepare('PRAGMA table_info(cars)').all().map((c) => c.name);
for (const column of ['instagram', 'x', 'youtube', 'tiktok', 'facebook', 'minkara']) {
  if (!existing.includes(column)) db.exec('ALTER TABLE cars ADD COLUMN ' + column + " TEXT NOT NULL DEFAULT ''");
}
// 前の版はキーをそのまま保存していたので、ハッシュに置きかえる
for (const car of db.prepare('SELECT id, editKey FROM cars').all()) {
  if (!/^[0-9a-f]{64}$/.test(car.editKey)) {
    db.prepare('UPDATE cars SET editKey = ? WHERE id = ?').run(hashKey(car.editKey), car.id);
  }
}

// 列の名前。INSERT や UPDATE の文はこの一覧から組み立てる
const CAR_COLUMNS = [
  'ownerName', 'maker', 'model', 'katashiki', 'year', 'grade', 'color', 'engine',
  'displacement', 'power', 'drive', 'transmission', 'mileage',
  'instagram', 'x', 'youtube', 'tiktok', 'facebook', 'minkara', 'sns', 'comment', 'showPrice',
];
const CUSTOM_COLUMNS = [
  'category', 'partName', 'brand', 'partNumber', 'spec', 'installedOn', 'price', 'shop', 'memo',
];

// 途中で失敗したら全部なかったことにする（トランザクション）
// 車は保存できたのにカスタムは保存できなかった、という状態を防ぐ
function transaction(work) {
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function findCar(slug) {
  return db.prepare('SELECT * FROM cars WHERE slug = ?').get(slug);
}

function listCustoms(carId) {
  const columns = ['id', ...CUSTOM_COLUMNS, 'photo'].join(', ');
  return db.prepare('SELECT ' + columns + ' FROM customs WHERE carId = ? ORDER BY position').all(carId);
}

function insertCustom(carId, position, custom) {
  const columns = ['carId', 'position', ...CUSTOM_COLUMNS];
  const marks = columns.map(() => '?').join(', ');   // ? を列の数だけ並べる
  db.prepare('INSERT INTO customs (' + columns.join(', ') + ') VALUES (' + marks + ')')
    .run(carId, position, ...CUSTOM_COLUMNS.map((c) => custom[c]));
}

function createCar(slug, editKey, car, customs) {
  transaction(() => {
    const columns = ['slug', 'editKey', ...CAR_COLUMNS, 'updatedAt'];
    const marks = columns.map(() => '?').join(', ');
    const result = db.prepare('INSERT INTO cars (' + columns.join(', ') + ') VALUES (' + marks + ')')
      .run(slug, editKey, ...CAR_COLUMNS.map((c) => car[c]), new Date().toISOString());

    const carId = Number(result.lastInsertRowid);   // 今登録した車の番号
    customs.forEach((custom, i) => insertCustom(carId, i, custom));
  });
}

// 車を書きかえる。消えたカスタムの写真の名前を返す
// カスタムは「前からあるものは UPDATE」「新しいものは INSERT」「画面から消えたものは DELETE」
// こうすると、直していないカスタムの写真がそのまま残る
function updateCar(carId, car, customs) {
  return transaction(() => {
    const sets = CAR_COLUMNS.map((c) => c + ' = ?').join(', ');
    db.prepare('UPDATE cars SET ' + sets + ', updatedAt = ? WHERE id = ?')
      .run(...CAR_COLUMNS.map((c) => car[c]), new Date().toISOString(), carId);

    // 今DBにあるカスタム。画面にも残っていたものは、この中から取り除いていく
    const old = new Map(listCustoms(carId).map((c) => [c.id, c.photo]));

    customs.forEach((custom, i) => {
      if (old.has(custom.id)) {
        const customSets = CUSTOM_COLUMNS.map((c) => c + ' = ?').join(', ');
        db.prepare('UPDATE customs SET position = ?, ' + customSets + ' WHERE id = ? AND carId = ?')
          .run(i, ...CUSTOM_COLUMNS.map((c) => custom[c]), custom.id, carId);
        old.delete(custom.id);
      } else {
        insertCustom(carId, i, custom);
      }
    });

    // 残ったものは画面で消されたカスタム
    for (const id of old.keys()) {
      db.prepare('DELETE FROM customs WHERE id = ? AND carId = ?').run(id, carId);
    }
    return [...old.values()].filter(Boolean);
  });
}

// 車とカスタムを消して、消すべき写真の名前を返す
function deleteCar(carId) {
  return transaction(() => {
    const car = db.prepare('SELECT photo FROM cars WHERE id = ?').get(carId);
    const photos = [car.photo, ...listCustoms(carId).map((c) => c.photo)];
    db.prepare('DELETE FROM customs WHERE carId = ?').run(carId);
    db.prepare('DELETE FROM cars WHERE id = ?').run(carId);
    return photos.filter(Boolean);
  });
}

// 写真の名前を書きかえて、前の名前を返す。対象がなければ null
// customId が null なら車の写真、数字ならそのカスタムの写真
function setPhoto(carId, customId, fileName) {
  if (customId === null) {
    const car = db.prepare('SELECT photo FROM cars WHERE id = ?').get(carId);
    db.prepare('UPDATE cars SET photo = ? WHERE id = ?').run(fileName, carId);
    return car.photo;
  }
  // carId も条件に入れて、他の人の車のカスタムを書きかえられないようにする
  const custom = db.prepare('SELECT photo FROM customs WHERE id = ? AND carId = ?').get(customId, carId);
  if (!custom) return null;
  db.prepare('UPDATE customs SET photo = ? WHERE id = ? AND carId = ?').run(fileName, customId, carId);
  return custom.photo;
}

module.exports = { findCar, listCustoms, createCar, updateCar, deleteCar, setPhoto };
