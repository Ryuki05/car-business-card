// =====================================================================
//  share.js  紹介用QRコードの画面（/card/車のID/qr）の動き
//
//  人に見せるための画面。大きいQRコードと、そのアドレス（リンク）を出す。
//  QRコードを読むか、リンクを開くと、愛車のプロフィールが見られる。
// =====================================================================

// document.getElementById を毎回書くと長いので、$('名前') で取れるようにしている
const $ = (id) => document.getElementById(id);

// 「コピー」ボタンを押したら、リンクの欄の文字をコピーする（copyText は common.js）
$('copy').addEventListener('click', () => copyText($('shareUrl'), $('copy')));

// 車のデータを読み終わったら、画面に入れる（startCarPage は common.js）
// car にはサーバーから届いた車のデータが入っている
startCarPage((car) => {
  // 上に出す車の名前。textContent は文字をそのまま入れるので、タグとして動く心配はない
  $('carName').textContent = car.maker + ' ' + car.model;
  // QRコードの画像はサーバーが作る（/qr/車のID.svg）
  $('qr').src = '/qr/' + encodeURIComponent(car.slug) + '.svg';
  // QRコードに入っているのと同じアドレスを、リンクとしても出す
  $('shareUrl').value = car.shareUrl;
  // アドレスが localhost のときは「スマホからは開けません」の注意を出す
  $('localWarning').hidden = !isLocalUrl(car.shareUrl);
});
