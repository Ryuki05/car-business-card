// =====================================================================
//  card.js  愛車プロフィール表示（card.html）の動作制御
// =====================================================================

// ===== 仕様情報の表示 ==========================================

// 仕様表に表示する項目と、画面での日本語ラベルの対応
// [データキー, 画面表示名] のペアを順番に定義
const SPEC_LABELS = [
  ['maker', 'メーカー'],
  ['model', '車名'],
  ['katashiki', '型式'],
  ['year', '年式'],
  ['grade', 'グレード'],
  ['color', 'ボディカラー'],
  ['engine', 'エンジン型式'],
  ['displacement', '排気量'],
  ['power', '最高出力'],
  ['drive', '駆動方式'],
  ['transmission', 'ミッション'],
  ['mileage', '走行距離'],
];

// カスタム（パーツ）情報の表示項目と日本語ラベル
const CUSTOM_LABELS = [
  ['brand', 'ブランド'],
  ['partNumber', '商品名・品番'],
  ['spec', 'サイズ・仕様'],
  ['installedOn', '取付日'],
  ['price', '費用'],
  ['shop', '取付店'],
];

// DOM 取得のショートカット関数
const $ = (id) => document.getElementById(id);
const publicView = new URLSearchParams(location.search).get('manage') !== '1';

// 数値を日本語の通貨形式に変換
// 例：1000 → "1,000円"
const yen = (n) => Number(n).toLocaleString('ja-JP') + '円';

// ===== テーブル行の生成 ==========================================

// 仕様・カスタム情報をテーブル行に変換
// item：データオブジェクト
// labels：表示する項目の定義（[キー名, 日本語ラベル] のペア配列）
// 戻り値：<tr> タグの HTML 文字列（複数行分を連結）
function rows(item, labels) {
  return labels
    // 値が存在する項目だけをフィルタ（空欄は表示しない）
    .filter(([key]) => item[key])
    .map(([key, label]) => {
      // 価格の場合は「円」書式に変換、それ以外は そのまま
      const value = key === 'price' ? yen(item[key]) : item[key];
      return (
        '<tr><th>' + label + '</th>' +
        '<td>' + escapeHtml(value) + '</td></tr>'
      );
    })
    .join('');
}

// ===== 写真タグの生成 ==========================================

// 写真ファイル名から <img> タグを生成
// photo：ファイル名（null/空なら何も返さない）
// alt：img タグの alt 属性（説明文）
function photoTag(photo, alt) {
  if (!photo) return '';
  return (
    '<img src="/uploads/' + encodeURIComponent(photo) + '" ' +
    'alt="' + escapeHtml(alt) + '">'
  );
}

// ===== カスタム情報の表示 ========================================

// カスタム1件分の HTML を生成
// c：カスタム情報オブジェクト
function customHtml(c) {
  return (
    '<article class="item">' +
    '<h4>' + escapeHtml(c.partName) + '</h4>' +
    photoTag(c.photo, c.partName) +
    '<table class="spec"><tbody>' + rows(c, CUSTOM_LABELS) + '</tbody></table>' +
    (c.memo ? '<p class="memo">' + escapeHtml(c.memo) + '</p>' : '') +
    '</article>'
  );
}

// カスタム情報全件を、カテゴリでグループ分けして表示
// customs：カスタムの配列
// categories：サーバーで定義されているカテゴリの順番（配列）
function showCustoms(customs, categories) {
  // 合計件数を表示
  $('count').textContent = '全' + customs.length + '件';

  if (customs.length === 0) {
    // カスタムがなければ「未登録」メッセージを表示
    $('customs').innerHTML = '<p class="small">まだ登録されていません。</p>';
    return;
  }

  let html = '';

  // サーバーで定義されたカテゴリの順番で処理
  for (const category of categories) {
    // 該当カテゴリのカスタムをフィルタ
    const items = customs.filter((c) => c.category === category);
    if (items.length === 0) continue;  // この カテゴリに登録がなければスキップ

    // カテゴリ見出しと該当商品を追加
    html += '<h3>' + escapeHtml(category) + '</h3>' + items.map(customHtml).join('');
  }

  // カスタム費用の合計を計算
  const total = customs.reduce((sum, c) => sum + Number(c.price || 0), 0);
  if (total > 0) {
    html += '<p class="total">費用の合計：' + yen(total) + '</p>';
  }

  $('customs').innerHTML = html;
}

// ===== SNS リンク =============================================

// SNS のリンクボタンを表示
// car：車情報オブジェクト（SNS キーは common.js の SNS_LIST で定義）
function showSns(car) {
  $('snsLinks').innerHTML = SNS_LIST
    // https:// で始まる URL のみ表示（不正な値を除外）
    .filter(([key]) => String(car[key]).startsWith('https://'))
    .map(([key, label]) =>
      '<a class="btn secondary" target="_blank" rel="noopener noreferrer" ' +
      'href="' + escapeHtml(car[key]) + '">' +
      label + '</a>'
    )
    .join('');
}

// ===== 本人用編集ボタン ========================================

// 自分の登録した車なら、編集用のリンク・ボタンを表示
async function showOwnerBox(slug) {
  // ローカルメモリから該当の車を検索
  const mine = (await myCars()).find((c) => c.slug === slug);
  const { canEdit, accounts } = await getInfo();

  // 自分の車でなければ、または編集権限がなければ何もしない
  if (!mine || !canEdit) return;

  // 【公開モード】アカウントログイン時
  // ブラウザ依存ではなく、ログイン状態で編集できるので、編集キーは不要
  if (accounts) {
    $('editLink').href = '/#edit=' + mine.slug;
    $('editUrlBox').hidden = true;  // 編集 URL コピーボックスは非表示
    $('ownerBox').hidden = false;
    return;
  }

  // 【ローカルモード】編集キー型
  // # 以降はサーバーに送信されないため、編集キーがログに記録されない（セキュリティ）
  const editPath = '/#edit=' + mine.slug + '.' + mine.editKey;
  $('editLink').href = editPath;
  $('editUrl').value = location.origin + editPath;  // URL をテキストボックスに入力
  $('ownerBox').hidden = false;
}

// 「編集 URL をコピー」ボタン
$('copyEdit').addEventListener('click', () => {
  copyText($('editUrl'), $('copyEdit'));
});

$('saveExchange').addEventListener('click', async () => {
  const button = $('saveExchange');
  const slug = location.pathname.split('/')[2];
  button.disabled = true;
  try {
    await api('/api/my/exchanged/' + encodeURIComponent(slug), { method: 'POST' });
    $('exchangeNotice').textContent = 'ログイン中のアカウントに保存しました。';
  } catch (error) {
    $('exchangeNotice').textContent = error.message === 'ログインしてください'
      ? '保存するには、別のタブで自分のアカウントにログインしてください。'
      : error.message;
  } finally {
    button.disabled = false;
  }
});

// ===== ページ読み込み・表示処理 ===================================

// common.js の startCarPage 関数で、URL パラメータから車を取得して処理
// car：取得した車情報オブジェクト
startCarPage(async (car) => {
  const pageUrl = new URL(location.href);
  if (pageUrl.searchParams.get('saved') === '1') {
    $('saveNotice').textContent = '保存しました。';
    pageUrl.searchParams.delete('saved');
    history.replaceState(null, '', pageUrl);
    setTimeout(() => {
      $('saveNotice').textContent = '';
    }, 4000);
  }

  // カテゴリのリストを取得（カスタムのグループ分けに使用）
  const categories = await api('/api/categories', publicView ? { credentials: 'omit' } : {});

  // 車の基本情報を表示
  // textContent は XSS 対策のため、HTML タグを入力値に含めても安全
  $('maker').textContent = car.maker;
  $('model').textContent = car.model;
  $('katashiki').textContent = car.katashiki;
  $('owner').textContent = car.ownerName;
  $('comment').textContent = car.comment;

  // 車の写真があれば表示
  if (car.photo) {
    $('photo').src = '/uploads/' + encodeURIComponent(car.photo);
    $('photo').hidden = false;
  }

  // 紹介ページから別のページへ移動するリンクは表示しない
  if (!publicView) showSns(car);

  // 仕様テーブルを生成
  $('spec').innerHTML = rows(car, SPEC_LABELS);

  // カスタム情報をカテゴリごとに表示
  showCustoms(car.customs, categories);

  // 本人ならば編集ボタンを表示
  if (publicView) {
    const info = await api('/api/info', { credentials: 'omit' });
    $('exchangeBox').hidden = !info.accounts;
  } else {
    await showOwnerBox(car.slug);
  }
}, publicView);
