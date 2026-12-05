// =====================================================================
//  card.js  愛車のプロフィールの画面（/card/車のID）の動き
//
//  QRコードを読んだ人やリンクを開いた人が見る、いちばん大事な画面。
//  上から順に、車の写真・メーカー・車名・型式 → SNS のボタン → 車の仕様の表
//  → カスタムの一覧（カテゴリごと）を出す。
//  自分の車を開いたときだけ、上に「内容を直す」の欄も出す。
// =====================================================================

// 仕様の表に出す項目。左が車のデータの名前、右が表に出す見出し。この順番で上から並ぶ
const SPEC_LABELS = [
  ['maker', 'メーカー'], ['model', '車名'], ['katashiki', '型式'], ['year', '年式'],
  ['grade', 'グレード'], ['color', 'ボディカラー'], ['engine', 'エンジン型式'],
  ['displacement', '排気量'], ['power', '最高出力'], ['drive', '駆動方式'],
  ['transmission', 'ミッション'], ['mileage', '走行距離'],
];

// カスタム1件ぶんの表に出す項目（パーツ名と写真と詳しい内容は、表とは別に出す）
const CUSTOM_LABELS = [
  ['brand', 'ブランド'], ['partNumber', '商品名・品番'], ['spec', 'サイズ・仕様'],
  ['installedOn', '取付日'], ['price', '費用'], ['shop', '取付店'],
];

// document.getElementById を毎回書くと長いので、$('名前') で取れるようにしている
const $ = (id) => document.getElementById(id);
// 数字を「12,000円」の形にする（toLocaleString で3けたごとに , が入る）
const yen = (n) => Number(n).toLocaleString('ja-JP') + '円';

// 表の行をまとめて作る。item は車かカスタムのデータ、labels は上の項目の一覧
// 何も入力されていない項目は、空の行が並ぶと見づらいので出さない
function rows(item, labels) {
  return labels
    .filter(([key]) => item[key])
    .map(([key, label]) => {
      // 費用だけは「円」を付けて見やすくする
      const value = key === 'price' ? yen(item[key]) : item[key];
      return '<tr><th>' + label + '</th><td>' + escapeHtml(value) + '</td></tr>';
    })
    .join('');
}

// 写真の <img> を作る。写真がなければ何も出さない
// alt は写真が出ないときや読み上げのときに使う説明（パーツ名を入れている）
function photoTag(photo, alt) {
  if (!photo) return '';
  return '<img src="/uploads/' + encodeURIComponent(photo) + '" alt="' + escapeHtml(alt) + '">';
}

// カスタム1件ぶんの HTML（パーツ名 → 写真 → 表 → 詳しい内容 の順）
function customHtml(c) {
  return '<article class="item">' +
    '<h4>' + escapeHtml(c.partName) + '</h4>' +
    photoTag(c.photo, c.partName) +
    '<table class="spec"><tbody>' + rows(c, CUSTOM_LABELS) + '</tbody></table>' +
    (c.memo ? '<p class="memo">' + escapeHtml(c.memo) + '</p>' : '') +
    '</article>';
}

// カスタムの一覧を出す。「足回り」「ホイール」のようにカテゴリごとにまとめて並べる
//   customs    … カスタムの配列
//   categories … カテゴリの一覧（サーバーから読んだもの。この順番で並べる）
function showCustoms(customs, categories) {
  $('count').textContent = '全' + customs.length + '件';
  // 1件もないときは真っ白にせず、「まだ登録されていません」と出す
  if (customs.length === 0) {
    $('customs').innerHTML = '<p class="small">まだ登録されていません。</p>';
    return;
  }
  let html = '';
  // カテゴリを1つずつ見て、そのカテゴリのカスタムがあれば見出しと一緒に足していく
  for (const category of categories) {
    const items = customs.filter((c) => c.category === category);
    if (items.length === 0) continue;   // そのカテゴリのカスタムがなければ見出しも出さない
    html += '<h3>' + escapeHtml(category) + '</h3>' + items.map(customHtml).join('');
  }
  // 費用を全部足す。費用が空のものは 0 として数える
  // （費用を公開しない設定の車は、サーバーが費用を空にして送ってくるので合計も出ない）
  const total = customs.reduce((sum, c) => sum + Number(c.price || 0), 0);
  if (total > 0) html += '<p class="total">費用の合計：' + yen(total) + '</p>';
  $('customs').innerHTML = html;
}

// SNS のボタンを並べる。入力されている SNS だけ出す（SNS_LIST は common.js）
// 念のため https で始まるものだけにする（変なアドレスに飛ばされないように）
// target="_blank" で新しいタブで開き、rel="noopener noreferrer" で開いた先からこの画面をさわれないようにする
function showSns(car) {
  $('snsLinks').innerHTML = SNS_LIST
    .filter(([key]) => String(car[key]).startsWith('https://'))
    .map(([key, label]) =>
      '<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="' + escapeHtml(car[key]) + '">' +
      label + '</a>')
    .join('');
}

// 自分の車を見ているときだけ、上に「内容を直す」の欄（本人用の欄）を出す
// 他の人がQRコードから開いたときは何も出さない
async function showOwnerBox(slug) {
  // 自分の車の一覧の中に、今見ている車があるか（myCars と getInfo は common.js）
  const mine = (await myCars()).find((c) => c.slug === slug);
  const { canEdit, accounts } = await getInfo();
  if (!mine || !canEdit) return;
  // アカウントを使うときは、ログインすればどのブラウザでも直せるので編集用URLはいらない
  // 「内容を直す」ボタンだけ出す
  if (accounts) {
    $('editLink').href = '/#edit=' + mine.slug;
    $('editUrlBox').hidden = true;
    $('ownerBox').hidden = false;
    return;
  }
  // アカウントを使わないときは、編集キー入りの「編集用URL」も出す（別のブラウザで直すとき用）
  // # より後ろはサーバーに送られないので、編集キーがアクセス記録に残らない
  const editPath = '/#edit=' + mine.slug + '.' + mine.editKey;
  $('editLink').href = editPath;
  $('editUrl').value = location.origin + editPath;
  $('ownerBox').hidden = false;
}

// 編集用URLの「コピー」ボタン
$('copyEdit').addEventListener('click', () => copyText($('editUrl'), $('copyEdit')));

// 車のデータを読み終わったら、画面に入れていく（startCarPage は common.js）
startCarPage(async (car) => {
  // カスタムを並べる順番に使うカテゴリの一覧も読む
  const categories = await api('/api/categories');
  // textContent は文字をそのまま入れるので、escapeHtml はいらない
  $('maker').textContent = car.maker;
  $('model').textContent = car.model;
  $('katashiki').textContent = car.katashiki;
  $('owner').textContent = car.ownerName;
  $('comment').textContent = car.comment;
  // 車の写真があるときだけ出す（ないときは <img> を隠したまま）
  if (car.photo) {
    $('photo').src = '/uploads/' + encodeURIComponent(car.photo);
    $('photo').hidden = false;
  }
  showSns(car);
  $('spec').innerHTML = rows(car, SPEC_LABELS);
  showCustoms(car.customs, categories);
  await showOwnerBox(car.slug);
});
