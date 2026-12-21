// =====================================================================
//  pdf-page.js  PDFダウンロード画面（pdf.html）の動作制御
// =====================================================================

// ===== DOM 要素の参照 ==========================================

// DOM 取得のショートカット関数
const $ = (id) => document.getElementById(id);

// 現在表示している車の情報オブジェクト
let car = null;
let pdfRequest = null;

// ===== ダウンロード URL のコピー機能 =============================

// 「PDFリンクをコピー」ボタン
$('copy').addEventListener('click', () => {
  copyText($('pdfUrl'), $('copy'));
});

// ===== PDFダウンロードダイアログ制御 =============================

// 「PDFを開く」ボタン：ダイアログを表示（毎回チェックをリセット）
$('openPdf').addEventListener('click', () => {
  // チェックボックス「注意事項に同意」をリセット
  $('agree').checked = false;

  // ダウンロードボタンを無効化（チェック前は押せない）
  $('downloadPdf').disabled = true;

  // 前回のエラーメッセージをクリア
  $('pdfNotice').textContent = '';

  // ダイアログを表示
  $('pdfDialog').showModal();
});

// 「注意事項に同意」チェックボックスの変更
// チェックが入ったらダウンロードボタンを有効化、外れたら無効化
$('agree').addEventListener('change', () => {
  $('downloadPdf').disabled = !$('agree').checked;
});

// 「キャンセル」ボタン：ダイアログを閉じる
$('closePdf').addEventListener('click', () => {
  if (pdfRequest) pdfRequest.abort();
  $('pdfDialog').close();
});
$('pdfDialog').addEventListener('cancel', () => {
  if (pdfRequest) pdfRequest.abort();
});

// ===== PDFダウンロード処理 ======================================

// 「PDFをダウンロード」ボタン
$('downloadPdf').addEventListener('click', async () => {
  // 連続クリック（連打）を防止
  $('downloadPdf').disabled = true;

  // ユーザーに「作成中...」と表示
  $('pdfNotice').textContent = 'PDFを作っています…（30秒程度かかる場合があります）';
  const controller = new AbortController();
  pdfRequest = controller;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60000);

  try {
    // サーバーに PDF を作成・取得するリクエスト
    const res = await fetch('/pdf/' + encodeURIComponent(car.slug) + '.pdf', {
      signal: controller.signal,
    });

    if (!res.ok) {
      // エラーレスポンスから エラーメッセージを抽出
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'PDFを作れませんでした');
    }

    // レスポンスをファイルとして取得
    const blob = await res.blob();

    // <a> タグを動的に作成して、ファイルをダウンロード
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);

    // ダウンロードファイル名を「カー名刺_メーカー_車名.pdf」に設定
    // ファイルシステムで使えない文字（\/:*?"<>|' など）を _ に置換
    link.download = ('カー名刺_' + car.maker + '_' + car.model)
      .replace(/[\\/:*?"<>|'\s]/g, '_') + '.pdf';

    // ダウンロードを実行
    link.click();

    // メモリリーク防止：10秒後に オブジェクトURL を解放
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
    }, 10000);

    // ダイアログを閉じる
    $('pdfDialog').close();
  } catch (error) {
    // エラーメッセージを表示
    if (timedOut) {
      $('pdfNotice').textContent = 'PDFの作成に時間がかかりすぎました。しばらく待ってから再度お試しください。';
    } else if (!controller.signal.aborted) {
      $('pdfNotice').textContent = 'PDFをダウンロードできませんでした：' + error.message;
    }

    // チェックが入っていれば、ダウンロードボタンを再度有効化
    $('downloadPdf').disabled = !$('agree').checked;
  } finally {
    clearTimeout(timeout);
    if (pdfRequest === controller) pdfRequest = null;
  }
});

// ===== ページ読み込み・表示処理 ===================================

// common.js の startCarPage 関数で、URL パラメータから車を取得して処理
// data：取得した車情報オブジェクト
startCarPage((data) => {
  car = data;

  // 車の情報（メーカー・車名）を表示
  $('carName').textContent = car.maker + ' ' + car.model;

  // プロフィールの QRコード画像を表示
  // ?page=pdf パラメータで、PDF ページ用の QRコードを取得
  $('qr').src = '/qr/' + encodeURIComponent(car.slug) + '.svg?page=pdf';

  // PDF ダウンロードリンクをテキストボックスに入力
  $('pdfUrl').value = car.shareUrl + '/pdf';

  // ローカルモード警告の表示判定
  // localhost://(port) の場合、スマホから QR コードが読み込めない
  $('localWarning').hidden = !isLocalUrl(car.shareUrl);
});
