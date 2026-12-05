// =====================================================================
//  print.js  名刺の印刷の画面（/card/車のID/print）の動き
//
//  ニックネーム・メーカー・車名・型式と、QRコードが入った名刺を作る。
//  画面には見本を1枚出して、印刷すると A4 の紙に同じ名刺が10枚並ぶ。
//  名刺の大きさや並び方は style.css の .meishi と @media print で決めている。
// =====================================================================

// document.getElementById を毎回書くと長いので、$('名前') で取れるようにしている
const $ = (id) => document.getElementById(id);

// 名刺1枚ぶんの HTML を作って返す
// 左に文字（ニックネーム・メーカー・車名・型式・年式）、右にQRコード
// 入力された文字は escapeHtml を通して、タグとして動かないようにしてから入れる
function nameCard(car) {
  return '<div class="meishi">' +
    '<div class="meishi-text">' +
    '<p class="meishi-owner">' + escapeHtml(car.ownerName) + '</p>' +
    '<p class="meishi-maker">' + escapeHtml(car.maker) + '</p>' +
    '<p class="meishi-model">' + escapeHtml(car.model) + '</p>' +
    '<p>型式：' + escapeHtml(car.katashiki) + '</p>' +
    // 年式は入力されているときだけ出す
    (car.year ? '<p>年式：' + escapeHtml(car.year) + '年</p>' : '') +
    '</div>' +
    '<div class="meishi-qr">' +
    '<img src="/qr/' + encodeURIComponent(car.slug) + '.svg" alt="QRコード">' +
    '<p>カスタム内容はこちら</p>' +
    '</div></div>';
}

// 「印刷する」ボタンで、ブラウザの印刷画面を開く
$('print').addEventListener('click', () => window.print());

// 車のデータを読み終わったら、名刺を作る（startCarPage は common.js）
startCarPage((car) => {
  $('preview').innerHTML = nameCard(car);              // 画面で見る見本（1枚）
  $('sheet').innerHTML = nameCard(car).repeat(10);     // 印刷する紙（同じものを10枚）
});
