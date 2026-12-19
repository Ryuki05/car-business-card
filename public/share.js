// =====================================================================
//  share.js  紹介用QRコード表示（share.html）の動作制御
// =====================================================================

// ===== DOM 要素の参照 ==========================================

// DOM 取得のショートカット関数
const $ = (id) => document.getElementById(id);

// ===== リンクコピー機能 ========================================

// 「リンクをコピー」ボタン
$('copy').addEventListener('click', () => {
  copyText($('shareUrl'), $('copy'));
});

// ===== ページ読み込み・表示処理 ===================================

// common.js の startCarPage 関数を「QRコードページ用」として呼び出す
// isQrPage=true により、ナビゲーションメニューを非表示、ログイン状態をリセット
// car：取得した車情報オブジェクト
startCarPage((car) => {
  // 車の情報（メーカー・車名）を表示
  $('carName').textContent = car.maker + ' ' + car.model;

  // プロフィールの QRコード画像を表示
  // /qr/{slug}.svg エンドポイントから SVG 形式で取得
  $('qr').src = '/qr/' + encodeURIComponent(car.slug) + '.svg';

  // プロフィールページのリンク URL を入力欄に表示
  $('shareUrl').value = car.shareUrl;

  // ローカルモード警告の表示判定
  // localhost://(port) の場合、スマホから QR コードが読み込めない
  $('localWarning').hidden = !isLocalUrl(car.shareUrl);
}, true);  // 第2引数 true：QRコードページ として処理
