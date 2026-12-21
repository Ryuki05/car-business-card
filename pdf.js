// =====================================================================
//  pdf.js  愛車のプロフィールを PDF にする部品
//
//  作り方は授業の帳票（10/31）と同じで、
//  画面のないブラウザに HTML を開かせて、PDF に印刷させる
//    1. PDF用の HTML を作る（写真と QRコードも中に埋め込む）
//    2. その HTML を一時フォルダに保存する
//    3. Chromium / Edge / Chrome のどれかで印刷する
//    4. できた PDF を読んで、一時フォルダを消す
// =====================================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { pathToFileURL } = require('url');
const { makeQrSvg } = require('./qr');

const run = promisify(execFile);   // ブラウザが終わるまで await で待てるようにする

const CSS_FILE = path.join(__dirname, 'public', 'report.css');

// 使えるブラウザを探す。上から順に見て、最初にあったものを使う
// Docker の中は chromium、Docker を使わないときは PC に入っている Edge か Chrome
const BROWSERS = [
  process.env.CHROME_PATH,                                            // .env で指定したいとき
  '/usr/bin/chromium',                                                // Docker の中
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',     // Windows の Edge
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',            // Windows の Chrome
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',     // Mac の Chrome
];

// PDF に出す仕様の順番と呼び方
const SPEC_LABELS = [
  ['maker', 'メーカー'], ['model', '車名'], ['katashiki', '型式'], ['year', '年式'],
  ['grade', 'グレード'], ['color', 'ボディカラー'], ['engine', 'エンジン型式'],
  ['displacement', '排気量'], ['power', '最高出力'], ['drive', '駆動方式'],
  ['transmission', 'ミッション'], ['mileage', '走行距離'],
  ['instagram', 'Instagram'], ['x', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'],
  ['facebook', 'Facebook'], ['minkara', 'みんカラ'], ['sns', 'その他のURL'],
];
const CUSTOM_LABELS = [
  ['brand', 'ブランド'], ['partNumber', '商品名・品番'], ['spec', 'サイズ・仕様'],
  ['installedOn', '取付日'], ['price', '費用'], ['shop', '取付店'],
];

// 入力された文字がタグとして扱われないようにする
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

const yen = (n) => Number(n).toLocaleString('ja-JP') + '円';

// 表の行を作る。何も入っていない項目は出さない
function rows(item, labels) {
  return labels
    .filter(([key]) => item[key])
    .map(([key, label]) => {
      const value = key === 'price' ? yen(item[key]) : item[key];
      return '<tr><th>' + label + '</th><td>' + escapeHtml(value) + '</td></tr>';
    })
    .join('');
}

// 写真を文字（base64）にして HTML の中に直接入れる
// photos は「写真の名前 → 中身」の表。先に DB から読んでおく
function photoTag(photos, fileName, className) {
  const buffer = photos.get(fileName);
  if (!buffer) return '';
  const type = path.extname(fileName) === '.png' ? 'image/png' : 'image/jpeg';
  const data = buffer.toString('base64');
  return '<img class="' + className + '" src="data:' + type + ';base64,' + data + '" alt="写真">';
}

// PDF用の HTML。car は公開してよい内容だけ（非公開の費用は入っていない）
function reportHtml(car, categories, shareUrl, photos) {
  // カスタムはカテゴリごとにまとめる
  let customs = '';
  for (const category of categories) {
    const items = car.customs.filter((c) => c.category === category);
    if (items.length === 0) continue;
    customs += '<h3>' + escapeHtml(category) + '</h3>' + items.map((c) =>
      '<article class="item">' +
      '<h4>' + escapeHtml(c.partName) + '</h4>' +
      '<table><tbody>' + rows(c, CUSTOM_LABELS) + '</tbody></table>' +
      (c.memo ? '<p class="memo">' + escapeHtml(c.memo) + '</p>' : '') +
      photoTag(photos, c.photo, 'part-photo') +
      '</article>'
    ).join('');
  }
  const total = car.customs.reduce((sum, c) => sum + Number(c.price || 0), 0);
  const today = new Date().toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' });

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(car.maker + ' ' + car.model)}</title>
<style>${fs.readFileSync(CSS_FILE, 'utf8')}</style>
</head>
<body>
<header class="head">
  <div class="title">
    <p class="maker">${escapeHtml(car.maker)}</p>
    <h1>${escapeHtml(car.model)}</h1>
    <p>型式：<strong>${escapeHtml(car.katashiki)}</strong></p>
    <p>ニックネーム：${escapeHtml(car.ownerName)}</p>
  </div>
  <div class="qr">
    ${makeQrSvg(shareUrl)}
    <p>最新の内容はこちら</p>
  </div>
</header>
<p class="url">${escapeHtml(shareUrl)}</p>
${photoTag(photos, car.photo, 'car-photo')}
${car.comment ? '<p class="memo comment">' + escapeHtml(car.comment) + '</p>' : ''}
<h2>車の仕様</h2>
<table><tbody>${rows(car, SPEC_LABELS)}</tbody></table>
<h2>カスタム内容（全${car.customs.length}件）</h2>
${customs || '<p>まだ登録されていません。</p>'}
${total > 0 ? '<p class="total">費用の合計：' + yen(total) + '</p>' : ''}
<p class="note">作成日：${today}　内容は登録者が入力したものです。</p>
</body>
</html>`;
}

// loadPhoto は写真の名前を渡すと中身を返す関数（server.js から渡す）
async function makePdf(car, categories, shareUrl, loadPhoto) {
  const browser = BROWSERS.find((file) => file && fs.existsSync(file));
  if (!browser) throw new Error('PDFを作るブラウザ（Chromium / Edge / Chrome）が見つかりません');

  // 使う写真を先に全部読んでおく
  const photos = new Map();
  for (const name of [car.photo, ...car.customs.map((c) => c.photo)]) {
    if (name && !photos.has(name)) photos.set(name, await loadPhoto(name));
  }

  // 毎回ちがう名前のフォルダを作る（同時に押されても混ざらない）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'car-pdf-'));
  try {
    const htmlFile = path.join(dir, 'report.html');
    const pdfFile = path.join(dir, 'report.pdf');
    fs.writeFileSync(htmlFile, reportHtml(car, categories, shareUrl, photos));

    const args = [
      '--headless',                       // 画面を出さない
      '--disable-gpu',
      '--no-pdf-header-footer',           // 日付や URL を紙のふちに出さない
      '--user-data-dir=' + path.join(dir, 'profile'),   // ふだん使っている Edge とは別の設定で動かす
      '--print-to-pdf=' + pdfFile,
      pathToFileURL(htmlFile).href,
    ];
    // コンテナの中で動かすのに必要。Render の小さいサーバーでもメモリ不足で止まりにくくする
    if (process.platform === 'linux') args.unshift('--no-sandbox', '--disable-dev-shm-usage');

    await run(browser, args, { timeout: 30000 });   // 30秒たっても終わらなければやめる
    return fs.readFileSync(pdfFile);
  } finally {
    // 失敗しても一時フォルダは消す。ブラウザが使い終わるまで少し待つことがある
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      console.error('一時フォルダを消せませんでした：' + error.message);
    }
  }
}

module.exports = { makePdf };
