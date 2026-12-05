// =====================================================================
//  pdf-page.js  PDFダウンロードの画面（/card/車のID/pdf）の動き
//
//  プロフィールを PDF にして保存する画面。
//  すぐにダウンロードはさせず、まず注意事項（勝手に配らない など）を出して、
//  「確認しました」にチェックを入れた人だけが保存できるようにしている。
//  PDF そのものはサーバー（pdf.js）が作って送ってくる。
// =====================================================================

// document.getElementById を毎回書くと長いので、$('名前') で取れるようにしている
const $ = (id) => document.getElementById(id);
// 今見ている車のデータ。最初は空で、読み込めたら下の startCarPage で入れる
let car = null;

// 「コピー」ボタンを押したら、この画面のアドレスをコピーする
$('copy').addEventListener('click', () => copyText($('pdfUrl'), $('copy')));

// 「PDFをダウンロード」を押すと、注意事項の小さい画面（ダイアログ）が出る
// 前に開いたときのチェックや文字が残らないように、毎回まっさらにしてから開く
$('openPdf').addEventListener('click', () => {
  $('agree').checked = false;
  $('downloadPdf').disabled = true;
  $('pdfNotice').textContent = '';
  $('pdfDialog').showModal();   // showModal は、後ろの画面を押せない状態で開く
});

// 「確認しました」にチェックを入れたら、保存ボタンが押せるようになる（外すとまた押せなくなる）
$('agree').addEventListener('change', () => {
  $('downloadPdf').disabled = !$('agree').checked;
});

// 「閉じる」でダイアログを閉じる
$('closePdf').addEventListener('click', () => $('pdfDialog').close());

// 保存ボタンを押したときの処理
$('downloadPdf').addEventListener('click', async () => {
  $('downloadPdf').disabled = true;                // 連打を防ぐ（PDF を作るのは重いので）
  $('pdfNotice').textContent = 'PDFを作っています…（数秒かかります）';
  try {
    // サーバーに PDF を作ってもらう
    const res = await fetch('/pdf/' + encodeURIComponent(car.slug) + '.pdf');
    if (!res.ok) {
      // 失敗したときは、サーバーが書いた理由（混んでいます など）を出す
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'PDFを作れませんでした');
    }
    // 受け取った中身を、リンクを押したのと同じ形で端末に保存する
    // （見えないリンクを作って、download にファイル名を入れて、押したことにする）
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await res.blob());
    // ファイル名は「カー名刺_メーカー_車名.pdf」。ファイル名に使えない記号は _ にする
    link.download = ('カー名刺_' + car.maker + '_' + car.model).replace(/[\\/:*?"<>|'\s]/g, '_') + '.pdf';
    link.click();
    // 保存が始まったら、一時的に作ったアドレスは少し待ってから片付ける
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    $('pdfDialog').close();
  } catch (error) {
    // 失敗したらダイアログの中に理由を出して、もう一度押せるように戻す
    $('pdfNotice').textContent = error.message;
    $('downloadPdf').disabled = !$('agree').checked;
  }
});

// 車のデータを読み終わったら、画面に入れる（startCarPage は common.js）
startCarPage((data) => {
  car = data;   // 上の保存ボタンでも使うので、外の変数に入れておく
  $('carName').textContent = car.maker + ' ' + car.model;
  // ?page=pdf を付けると、この PDF の画面が開くQRコードになる
  $('qr').src = '/qr/' + encodeURIComponent(car.slug) + '.svg?page=pdf';
  $('pdfUrl').value = car.shareUrl + '/pdf';
  // アドレスが localhost のときは「スマホからは開けません」の注意を出す
  $('localWarning').hidden = !isLocalUrl(car.shareUrl);
});
