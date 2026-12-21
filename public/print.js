// =====================================================================
//  print.js  名刺印刷（print.html）の動作制御
// =====================================================================

// ===== DOM 要素の参照 ==========================================

// DOM 取得のショートカット関数
const $ = (id) => document.getElementById(id);

// ===== 名刺の HTML 生成 ========================================

// 名刺1枚分の HTML を生成
// car：車情報オブジェクト
// 戻り値：名刺の HTML 文字列（<div> タグで囲まれた1枚分）
function nameCard(car) {
  return (
    '<div class="meishi">' +
      '<div class="meishi-text">' +
        '<p class="meishi-owner">' + escapeHtml(car.ownerName) + '</p>' +
        '<p class="meishi-maker">' + escapeHtml(car.maker) + '</p>' +
        '<p class="meishi-model">' + escapeHtml(car.model) + '</p>' +
        '<p>型式：' + escapeHtml(car.katashiki) + '</p>' +
        (car.year ? '<p>年式：' + escapeHtml(car.year) + '年</p>' : '') +
      '</div>' +
      '<div class="meishi-qr">' +
        '<img src="/qr/' + encodeURIComponent(car.slug) + '.svg" ' +
        'alt="QRコード">' +
        '<p>カスタム内容はこちら</p>' +
      '</div>' +
    '</div>'
  );
}

// ===== 印刷ボタン ============================================

// 「印刷」ボタンをクリックしたら印刷ダイアログを表示
$('print').addEventListener('click', () => {
  window.print();
});

// ===== ページ読み込み・表示処理 ===================================

// common.js の startCarPage 関数で、URL パラメータから車を取得して処理
// car：取得した車情報オブジェクト
startCarPage((car) => {
  // プレビュー：名刺1枚分
  $('preview').innerHTML = nameCard(car);

  // 印刷用シート：名刺10枚分（複製）
  $('sheet').innerHTML = nameCard(car).repeat(10);
});
