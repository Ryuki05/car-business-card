// pdf.html（PDFダウンロード）の動き
const $ = (id) => document.getElementById(id);
let car = null;

$('copy').addEventListener('click', () => copyText($('pdfUrl'), $('copy')));

// 押すと注意事項が出る。チェックは毎回外した状態にする
$('openPdf').addEventListener('click', () => {
  $('agree').checked = false;
  $('downloadPdf').disabled = true;
  $('pdfNotice').textContent = '';
  $('pdfDialog').showModal();
});

// チェックを入れるまでダウンロードできない
$('agree').addEventListener('change', () => {
  $('downloadPdf').disabled = !$('agree').checked;
});

$('closePdf').addEventListener('click', () => $('pdfDialog').close());

$('downloadPdf').addEventListener('click', async () => {
  $('downloadPdf').disabled = true;                // 連打を防ぐ
  $('pdfNotice').textContent = 'PDFを作っています…（数秒かかります）';
  try {
    const res = await fetch('/pdf/' + encodeURIComponent(car.slug) + '.pdf');
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'PDFを作れませんでした');
    }
    // 受け取った中身を、リンクを押したのと同じ形で端末に保存する
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await res.blob());
    link.download = ('カー名刺_' + car.maker + '_' + car.model).replace(/[\\/:*?"<>|'\s]/g, '_') + '.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    $('pdfDialog').close();
  } catch (error) {
    $('pdfNotice').textContent = error.message;
    $('downloadPdf').disabled = !$('agree').checked;
  }
});

startCarPage((data) => {
  car = data;
  $('carName').textContent = car.maker + ' ' + car.model;
  $('qr').src = '/qr/' + encodeURIComponent(car.slug) + '.svg?page=pdf';
  $('pdfUrl').value = car.shareUrl + '/pdf';
  $('localWarning').hidden = !isLocalUrl(car.shareUrl);
});
