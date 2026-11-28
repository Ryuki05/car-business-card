// print.html（名刺の印刷）の動き
const $ = (id) => document.getElementById(id);

// 名刺1枚ぶんの HTML
function nameCard(car) {
  return '<div class="meishi">' +
    '<div class="meishi-text">' +
    '<p class="meishi-owner">' + escapeHtml(car.ownerName) + '</p>' +
    '<p class="meishi-maker">' + escapeHtml(car.maker) + '</p>' +
    '<p class="meishi-model">' + escapeHtml(car.model) + '</p>' +
    '<p>型式：' + escapeHtml(car.katashiki) + '</p>' +
    (car.year ? '<p>年式：' + escapeHtml(car.year) + '年</p>' : '') +
    '</div>' +
    '<div class="meishi-qr">' +
    '<img src="/qr/' + encodeURIComponent(car.slug) + '.svg" alt="QRコード">' +
    '<p>カスタム内容はこちら</p>' +
    '</div></div>';
}

$('print').addEventListener('click', () => window.print());

startCarPage((car) => {
  $('preview').innerHTML = nameCard(car);
  $('sheet').innerHTML = nameCard(car).repeat(10);
});
