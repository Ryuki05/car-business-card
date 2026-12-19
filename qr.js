// =====================================================================
//  qr.js  QRコードを作る部品
//
//  使い方：
//    const { makeQrSvg } = require('./qr');
//    const svg = makeQrSvg('http://localhost:3000/card/abc123');
//
//  ライブラリを入れずに済むように、中身を自分で書いている
//  対応している範囲：誤り訂正レベルM（約15%汚れても読める）、
//  バージョン1〜10（半角で213文字まで）。URLにはこれで足りる
//
//  作る順番
//    1. 文字を 0 と 1 の並びにする
//    2. 汚れても読めるように、予備のデータ（誤り訂正）を足す
//    3. マス目に、目印とデータを置く
//    4. 白黒が偏らないように一部を反転する（マスク）
// =====================================================================

// ===== バージョン（大きさ）ごとの決まった数字 =====
// 配列のインデックス：バージョン番号（1～10。0は未使用）
// TOTAL      = 全体のバイト数（このバージョンで使える最大データ量）
// ECC        = 誤り訂正用予備データの1ブロックあたりのバイト数
// BLOCKS     = データを分ける（チャンク化する）ブロック数
// ALIGN      = 小さい四角形を置く位置（ゆがみ補正用）
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// =====================================================================
// ===== ステップ1：文字をバイトの並びにする =====
// =====================================================================

// 入力文字列を、QRコード用のバイト列に変換する
// 戻り値：{ version: QRコードの大きさ, data: バイト列 }
function makeData(text) {
  // 入力を UTF-8 でエンコード（日本語対応）
  const bytes = Buffer.from(text, 'utf8');

  // 文字が入る一番小さいバージョンを選ぶ（バージョンが大きいほどたくさん入る）
  let version = 1;
  while (version <= 10) {
    // 利用可能な容量 = 全体 - 誤り訂正ブロック
    const capacity = TOTAL[version] - ECC[version] * BLOCKS[version];
    // ヘッダー部分のビット数（バージョン1～9は12ビット、10は20ビット）
    const headerBits = version < 10 ? 12 : 20;
    // 文字のバイト数 × 8 + ヘッダービット数 が容量以下なら OK
    if (bytes.length * 8 + headerBits <= capacity * 8) break;
    version++;
  }
  if (version > 10) throw new Error('QRコードに入れる文字が長すぎます');

  const capacity = TOTAL[version] - ECC[version] * BLOCKS[version];

  // ビット列を配列で作る（後で8ビットごとにまとめてバイトにする）
  const bits = [];

  // ビット列に値を追加するヘルパー関数
  // value = 追加する値、length = 何ビット追加するか
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };

  // ヘッダー部分の構築
  push(0b0100, 4);                              // 「バイトとして読む」という合図（4ビット）
  push(bytes.length, version < 10 ? 8 : 16);    // 文字の長さ（8または16ビット）
  for (const b of bytes) push(b, 8);            // 各バイトを追加

  // 終わりの合図と パディング
  push(0, Math.min(4, capacity * 8 - bits.length));   // 終わりの合図（最大4ビット）
  while (bits.length % 8 !== 0) bits.push(0);         // 8ビットの倍数になるようにゼロ詰め

  // ビット列をバイト列に変換
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  }

  // 余った容量を、決められた2つの値を交互に入れて埋める（パディング）
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  return { version, data };
}

// =====================================================================
// ===== ステップ2：誤り訂正（リード・ソロモン符号） =====
// =====================================================================

// QRコード専用の掛け算（ふつうの掛け算とは違い、答えが必ず 0～255 の範囲になる）
// GF(256)という特殊な数学体上の演算。これにより、汚れデータを復元できる
function multiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);    // 高ビットが1なら XOR で折り返す
    z ^= ((y >>> i) & 1) * x;              // y のビットに応じて x を XOR
  }
  return z;
}

// 予備データを計算するときの割る数（多項式）を作る
// degree = 誤り訂正に使うバイト数
function divisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j], root);    // root を掛ける
      if (j + 1 < degree) result[j] ^= result[j + 1];    // 多項式の計算
    }
    root = multiply(root, 2);    // root を次数に進める
  }
  return result;
}

// データを割り算した「あまり」が誤り訂正用の予備データになる
// data = 元データ（バイト列）、div = 割る数（多項式）
function remainder(data, div) {
  const result = new Array(div.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();    // データのバイトと割り算結果の先頭を XOR
    result.push(0);                        // 次数を1段階上げる
    div.forEach((d, i) => { result[i] ^= multiply(d, factor); });    // 多項式の計算
  }
  return result;
}

// データをブロックに分けて、各ブロックに予備データを付け、1バイトずつ交互に並べ直す
// （1か所がまとめて汚れても、各ブロックの被害が小さくなる工夫）
function addErrorCorrection(version, data) {
  const count = BLOCKS[version];    // ブロック数
  const shortLength = Math.floor(data.length / count);    // 1ブロックの基本長
  const longCount = data.length % count;    // 1バイト長いブロックの数

  const div = divisor(ECC[version]);    // 予備データ計算用の多項式

  // 各ブロックにデータと予備を格納
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    // 後ろのいくつかのブロックは1バイト多くする
    const length = shortLength + (i >= count - longCount ? 1 : 0);
    const part = data.slice(offset, offset + length);
    offset += length;
    blocks.push({ data: part, ecc: remainder(part, div) });    // データと予備を計算
  }

  // 1バイトずつ交互に並べ直す
  const result = [];
  // データ部分
  for (let i = 0; i <= shortLength; i++) {
    for (const block of blocks) if (i < block.data.length) result.push(block.data[i]);
  }
  // 予備データ部分
  for (let i = 0; i < ECC[version]; i++) {
    for (const block of blocks) result.push(block.ecc[i]);
  }
  return result;
}

// =====================================================================
// ===== ステップ3：マス目にデータを配置する =====
// =====================================================================

// マスク処理用の8種類のパターン
// マスク：白黒の分布が偏らないように、条件に当てはまるマスの色を反転する
const MASKS = [
  (x, y) => (x + y) % 2 === 0,                           // パターン0：チェッカー模様
  (x, y) => y % 2 === 0,                                 // パターン1：横縞
  (x, y) => x % 3 === 0,                                 // パターン2：縦縞（3ドット周期）
  (x, y) => (x + y) % 3 === 0,                           // パターン3：対角線
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,   // パターン4：大きなブロック
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,             // パターン5：複雑パターン
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,       // パターン6：複雑パターン
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,       // パターン7：複雑パターン
];

// QRコードのマトリックス（格子）を作成し、データを配置する
// version = バージョン（大きさ）、codewords = 配置するデータ、mask = マスク番号
function buildMatrix(version, codewords, mask) {
  const size = version * 4 + 17;    // QRコードのサイズ = 17 + (バージョン × 4）
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));    // true が黒
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));   // 目印の場所

  // ヘルパー：マス (x, y) に色を設定。fixed で「これは動かすな」と記録
  const set = (x, y, dark) => {
    grid[y][x] = dark;
    fixed[y][x] = true;
  };

  // 位置を数えるための目印（点線）。3ドット周期で白黒に
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);    // 縦の点線
    set(i, 6, i % 2 === 0);    // 横の点線
  }

  // 3つの角に大きな四角形（位置検出パターン）。カメラはこれでQRコードを認識し、向きを判定
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) {
          // d = 2 と 4 は白（枠），それ以外は黒
          set(x, y, d !== 2 && d !== 4);
        }
      }
    }
  }

  // 小さい四角形（タイミングパターン）。ゆがみを直すため。大きい四角と重ならないように
  const pos = ALIGN[version];
  const last = pos.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      // 3つの角の大きい四角と重なる位置は skip
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          // 中心と周辺のドット。d = 1 だけ白（枠）、それ以外は黒
          set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // 形式情報：誤り訂正レベル（Mは00）とマスク番号を、2か所に書く
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const format = ((mask << 10) | rem) ^ 0x5412;    // チェック計算
  const bit = (i) => ((format >>> i) & 1) === 1;

  // 形式情報を上辺と左辺に配置
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);    // 必ず黒にするマス

  // バージョン情報：バージョン 7 以上だけに追加
  if (version >= 7) {
    let v = version;
    for (let i = 0; i < 12; i++) v = (v << 1) ^ ((v >>> 11) * 0x1f25);
    const info = (version << 12) | v;
    for (let i = 0; i < 18; i++) {
      const dark = ((info >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);    // 2か所に配置
    }
  }

  // データを右下から2列ずつ、上→下→上とジグザグに配置していく
  // （こうすると、スキャン順序を上から下へ一直線でできて、ロボット的に読みやすい）
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;    // 点線の列は飛ばす
    for (let v = 0; v < size; v++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;    // 上向き か 下向き か
        const y = upward ? size - 1 - v : v;
        if (fixed[y][x]) continue;    // 目印の上には置かない

        let dark = false;
        if (index < codewords.length * 8) {
          // データのビットを1つずつ取る
          dark = ((codewords[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
          index++;
        }
        // データビット と マスクパターン を XOR で組み合わせる
        grid[y][x] = dark !== MASKS[mask](x, y);
      }
    }
  }
  return grid;
}

// =====================================================================
// ===== ステップ4：一番読みやすいマスクを選ぶ =====
// =====================================================================

// QRコードの読みにくさを点数化する
// 点数が高いほど読みにくい（同じ色が長く続く、大きな四角がある、など）
// 戻り値：スコア（低いほど読みやすい）
function penalty(grid) {
  const size = grid.length;
  let score = 0;
  const lines = [];

  // 全行・全列を「0と1の文字列」に変換（パターン検索用）
  for (let i = 0; i < size; i++) {
    lines.push(grid[i].map((d) => (d ? '1' : '0')).join(''));      // 横の1列
    lines.push(grid.map((row) => (row[i] ? '1' : '0')).join(''));  // 縦の1列
  }

  for (const line of lines) {
    // 同じ色が5マス以上続く：長いほどスコア加算（マイナス2 は定数）
    for (const run of line.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;

    // 大きい四角形に見えるパターン（カメラを混乱させる）
    score += 40 * (line.match(/(?=10111010000|00001011101)/g) || []).length;
  }

  // 同じ色の 2×2 のかたまり：見栄えが悪い
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y][x]) dark++;
      if (x < size - 1 && y < size - 1) {
        const c = grid[y][x];
        if (grid[y][x + 1] === c && grid[y + 1][x] === c && grid[y + 1][x + 1] === c) score += 3;
      }
    }
  }

  // 黒の割合が50% から遠い：バランスが悪い
  score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  return score;
}

// 文字列から QRコード のマトリックスを作成する
// 8種類のマスクパターンを全部試して、スコアが一番低い（読みやすい）ものを使う
function makeMatrix(text) {
  const { version, data } = makeData(text);    // 文字を QR用に変換
  const codewords = addErrorCorrection(version, data);    // 誤り訂正を追加

  // 8種類のマスクパターンを全部作成して比較
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = buildMatrix(version, codewords, mask);
    const score = penalty(grid);
    if (score < bestScore) {
      best = grid;
      bestScore = score;
    }
  }
  return best;
}

// =====================================================================
// ===== SVG 画像として出力 =====
// =====================================================================

// QRコード のマトリックスを SVG 形式の画像に変換する
// SVG は拡大してもぼやけない（ベクタ画像）ので、印刷や高解像度表示に最適
// 戻り値：SVG の XML テキスト
function makeQrSvg(text) {
  const grid = makeMatrix(text);
  const margin = 4;    // QRコード のまわりに 4 マスぶんの白い余白が必要（仕様）
  const size = grid.length + margin * 2;

  // SVG のパスコマンド（黒いマスを全部描く）
  let d = '';
  grid.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) d += 'M' + (x + margin) + ' ' + (y + margin) + 'h1v1h-1z';
    });
  });

  // SVG として返す
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges">' +
    '<rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
}

// ===== エクスポート =====
module.exports = { makeQrSvg, makeMatrix };

// データをブロックに分けて予備を付け、1バイトずつ交互に並べ直す
// （1か所がまとめて汚れても、各ブロックの被害が小さくなる）
function addErrorCorrection(version, data) {
  const count = BLOCKS[version];
  const shortLength = Math.floor(data.length / count);
  const longCount = data.length % count;        // 1バイト長いブロックの数
  const div = divisor(ECC[version]);

  const blocks = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const length = shortLength + (i >= count - longCount ? 1 : 0);
    const part = data.slice(offset, offset + length);
    offset += length;
    blocks.push({ data: part, ecc: remainder(part, div) });
  }

  const result = [];
  for (let i = 0; i <= shortLength; i++) {
    for (const block of blocks) if (i < block.data.length) result.push(block.data[i]);
  }
  for (let i = 0; i < ECC[version]; i++) {
    for (const block of blocks) result.push(block.ecc[i]);
  }
  return result;
}

// ---------- 3. マス目に置く ----------

// マスクの条件（8種類）。条件に当てはまるマスの白黒を反転する
const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];

function buildMatrix(version, codewords, mask) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));    // true が黒
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));   // 目印の場所

  const set = (x, y, dark) => {
    grid[y][x] = dark;
    fixed[y][x] = true;
  };

  // 点線（位置を数えるための目印）
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // 3つの角の大きい四角。カメラはこれでQRコードの向きを知る
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    }
  }

  // 小さい四角（ゆがみを直すための目印）。大きい四角と重なる所は置かない
  const pos = ALIGN[version];
  const last = pos.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // 形式情報：誤り訂正レベル（Mは00）とマスク番号を、2か所に書く
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const format = ((mask << 10) | rem) ^ 0x5412;
  const bit = (i) => ((format >>> i) & 1) === 1;

  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);                       // 必ず黒にするマス

  // バージョン情報：7以上の大きさだけに書く
  if (version >= 7) {
    let v = version;
    for (let i = 0; i < 12; i++) v = (v << 1) ^ ((v >>> 11) * 0x1f25);
    const info = (version << 12) | v;
    for (let i = 0; i < 18; i++) {
      const dark = ((info >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  // データを右下から2列ずつ、上→下→上とジグザグに置いていく
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;                 // 点線の列は飛ばす
    for (let v = 0; v < size; v++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - v : v;
        if (fixed[y][x]) continue;              // 目印の上には置かない
        let dark = false;
        if (index < codewords.length * 8) {
          dark = ((codewords[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
          index++;
        }
        grid[y][x] = dark !== MASKS[mask](x, y);   // 4. マスクをかける
      }
    }
  }
  return grid;
}

// ---------- 4. 一番読みやすいマスクを選ぶ ----------

// 読みにくい模様があるほど点数が高くなる
function penalty(grid) {
  const size = grid.length;
  let score = 0;
  const lines = [];
  for (let i = 0; i < size; i++) {
    lines.push(grid[i].map((d) => (d ? '1' : '0')).join(''));      // 横の1列
    lines.push(grid.map((row) => (row[i] ? '1' : '0')).join(''));  // 縦の1列
  }
  for (const line of lines) {
    // 同じ色が5マス以上続く
    for (const run of line.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
    // 大きい四角と間違えやすい並び
    score += 40 * (line.match(/(?=10111010000|00001011101)/g) || []).length;
  }
  // 同じ色の 2×2 のかたまり
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y][x]) dark++;
      if (x < size - 1 && y < size - 1) {
        const c = grid[y][x];
        if (grid[y][x + 1] === c && grid[y + 1][x] === c && grid[y + 1][x + 1] === c) score += 3;
      }
    }
  }
  // 黒の割合が50%から離れている
  score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  return score;
}

function makeMatrix(text) {
  const { version, data } = makeData(text);
  const codewords = addErrorCorrection(version, data);

  // 8種類を全部作って、点数が一番低いものを使う
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = buildMatrix(version, codewords, mask);
    const score = penalty(grid);
    if (score < bestScore) {
      best = grid;
      bestScore = score;
    }
  }
  return best;
}

// 画面や印刷できれいに出るように、SVG（拡大してもぼやけない画像）にする
function makeQrSvg(text) {
  const grid = makeMatrix(text);
  const margin = 4;                             // まわりに4マスぶんの白い余白が必要
  const size = grid.length + margin * 2;
  let d = '';
  grid.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) d += 'M' + (x + margin) + ' ' + (y + margin) + 'h1v1h-1z';
    });
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges">' +
    '<rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
}

module.exports = { makeQrSvg, makeMatrix };
