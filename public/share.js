// share.html（紹介用QRコード）の動き
const $ = (id) => document.getElementById(id);

$('copy').addEventListener('click', () => copyText($('shareUrl'), $('copy')));

startCarPage((car) => {
  $('carName').textContent = car.maker + ' ' + car.model;
  $('qr').src = '/qr/' + encodeURIComponent(car.slug) + '.svg';
  $('shareUrl').value = car.shareUrl;
  $('localWarning').hidden = !isLocalUrl(car.shareUrl);
});
