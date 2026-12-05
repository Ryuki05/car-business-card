// card.html（愛車のプロフィール）の動き

// 仕様の表に出す順番と、画面での呼び方
const SPEC_LABELS = [
  ['maker', 'メーカー'], ['model', '車名'], ['katashiki', '型式'], ['year', '年式'],
  ['grade', 'グレード'], ['color', 'ボディカラー'], ['engine', 'エンジン型式'],
  ['displacement', '排気量'], ['power', '最高出力'], ['drive', '駆動方式'],
  ['transmission', 'ミッション'], ['mileage', '走行距離'],
];

const CUSTOM_LABELS = [
  ['brand', 'ブランド'], ['partNumber', '商品名・品番'], ['spec', 'サイズ・仕様'],
  ['installedOn', '取付日'], ['price', '費用'], ['shop', '取付店'],
];

const $ = (id) => document.getElementById(id);
const yen = (n) => Number(n).toLocaleString('ja-JP') + '円';

// 表の1行ぶん。値が空の項目は出さない
function rows(item, labels) {
  return labels
    .filter(([key]) => item[key])
    .map(([key, label]) => {
      const value = key === 'price' ? yen(item[key]) : item[key];
      return '<tr><th>' + label + '</th><td>' + escapeHtml(value) + '</td></tr>';
    })
    .join('');
}

function photoTag(photo, alt) {
  if (!photo) return '';
  return '<img src="/uploads/' + encodeURIComponent(photo) + '" alt="' + escapeHtml(alt) + '">';
}

// カスタム1件ぶんの HTML
function customHtml(c) {
  return '<article class="item">' +
    '<h4>' + escapeHtml(c.partName) + '</h4>' +
    photoTag(c.photo, c.partName) +
    '<table class="spec"><tbody>' + rows(c, CUSTOM_LABELS) + '</tbody></table>' +
    (c.memo ? '<p class="memo">' + escapeHtml(c.memo) + '</p>' : '') +
    '</article>';
}

// カスタムをカテゴリごとにまとめて表示する
function showCustoms(customs, categories) {
  $('count').textContent = '全' + customs.length + '件';
  if (customs.length === 0) {
    $('customs').innerHTML = '<p class="small">まだ登録されていません。</p>';
    return;
  }
  let html = '';
  // サーバーのカテゴリの順番に並べる
  for (const category of categories) {
    const items = customs.filter((c) => c.category === category);
    if (items.length === 0) continue;
    html += '<h3>' + escapeHtml(category) + '</h3>' + items.map(customHtml).join('');
  }
  const total = customs.reduce((sum, c) => sum + Number(c.price || 0), 0);
  if (total > 0) html += '<p class="total">費用の合計：' + yen(total) + '</p>';
  $('customs').innerHTML = html;
}

// SNSのボタン。念のため https で始まるものだけ出す
function showSns(car) {
  $('snsLinks').innerHTML = SNS_LIST
    .filter(([key]) => String(car[key]).startsWith('https://'))
    .map(([key, label]) =>
      '<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="' + escapeHtml(car[key]) + '">' +
      label + '</a>')
    .join('');
}

// 自分の車なら、本人用の欄を出す
async function showOwnerBox(slug) {
  const mine = (await myCars()).find((c) => c.slug === slug);
  const { canEdit, accounts } = await getInfo();
  if (!mine || !canEdit) return;
  // 公開しているときは、ログインすればどのブラウザでも直せるので編集用URLはいらない
  if (accounts) {
    $('editLink').href = '/#edit=' + mine.slug;
    $('editUrlBox').hidden = true;
    $('ownerBox').hidden = false;
    return;
  }
  // # より後ろはサーバーに送られないので、編集キーがアクセス記録に残らない
  const editPath = '/#edit=' + mine.slug + '.' + mine.editKey;
  $('editLink').href = editPath;
  $('editUrl').value = location.origin + editPath;
  $('ownerBox').hidden = false;
}

$('copyEdit').addEventListener('click', () => copyText($('editUrl'), $('copyEdit')));

startCarPage(async (car) => {
  const categories = await api('/api/categories');
  // textContent は文字をそのまま入れるので、escapeHtml はいらない
  $('maker').textContent = car.maker;
  $('model').textContent = car.model;
  $('katashiki').textContent = car.katashiki;
  $('owner').textContent = car.ownerName;
  $('comment').textContent = car.comment;
  if (car.photo) {
    $('photo').src = '/uploads/' + encodeURIComponent(car.photo);
    $('photo').hidden = false;
  }
  showSns(car);
  $('spec').innerHTML = rows(car, SPEC_LABELS);
  showCustoms(car.customs, categories);
  await showOwnerBox(car.slug);
});
