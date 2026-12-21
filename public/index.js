// =====================================================================
//  index.js  登録・編集画面（index.html）の動作制御
// =====================================================================

// ===== DOM 要素の参照 ============================================

// 車情報登録フォーム
const form = document.getElementById('form');

// カスタム（車の改造・パーツ交換）入力欄を配置するエリア
const customsArea = document.getElementById('customs');

// 保存結果・エラーメッセージ表示エリア
const notice = document.getElementById('notice');

// 保存ボタン
const saveButton = document.getElementById('save');

// ===== 状態管理 ================================================

// 編集対象の車：{ slug, editKey } 形式
// null なら新規登録モード
let editing = null;

// カテゴリ（エンジン、ホイール等）の選択肢リスト
let categories = [];
// 写真欄ごとに、まだサーバーへ保存していない加工済み画像を保持
const pendingPhotos = new WeakMap();
// 編集画面を開いている間はフォームの保存を止める
let photoEditing = false;

// ===== カスタム入力欄の操作 ======================================

// カスタム1件分の入力欄を追加
// data：既存のカスタムデータ（編集時）。なければ空の新規欄を作成
function addCustom(data = {}) {
  // HTML <template> からカスタム欄のテンプレートを複製
  const box = document.getElementById('customTemplate').content.firstElementChild.cloneNode(true);

  // カテゴリのセレクトボックスに選択肢を入れる
  const select = box.querySelector('[data-key="category"]');
  select.innerHTML = '<option value="">選んでください</option>' +
    categories.map((c) => '<option>' + escapeHtml(c) + '</option>').join('');

  // テンプレートの入力欄に既存データを入力
  for (const input of box.querySelectorAll('[data-key]')) {
    input.value = data[input.dataset.key] || '';
    // 価格フィールドの場合、カンマ付きで表示
    if (input.dataset.key === 'price' && input.value) {
      input.dataset.rawValue = input.value;  // 数字のみの値を保存
      input.value = Number(input.value).toLocaleString('ja-JP');  // カンマ付きで表示
    }
  }

  // 保存済みカスタムには ID を記憶（新規作成時は空文字）
  box.dataset.id = data.id || '';

  // 既に保存済みの写真があれば表示
  showPhoto(box.querySelector('.photo-now'), data.photo);

  // DOM に追加
  customsArea.appendChild(box);

  // 見出しの番号を振り直す
  renumber();
  return box;
}

// 見出し「カスタム 1」「カスタム 2」等の番号を再計算・表示
function renumber() {
  [...customsArea.children].forEach((box, i) => {
    box.querySelector('legend').textContent = 'カスタム ' + (i + 1);
  });
}

// 保存済みの写真をプレビューで表示
// area：写真表示用の DOM 要素
// photo：写真ファイル名（サーバー上の uploads フォルダに保存）
function showPhoto(area, photo) {
  // 保存済み写真に切り替えるときは、古いプレビューを解放する
  discardPendingPhoto(area);
  area.dataset.photo = photo || '';
  area.hidden = !photo;
  if (photo) {
    area.querySelector('img').src = '/uploads/' + encodeURIComponent(photo);
  }
  // チェックボックス「写真を消す」をリセット
  area.querySelector('input').checked = false;
}

// 加工済みプレビューの URL と一時データを解放
function discardPendingPhoto(area) {
  const pending = pendingPhotos.get(area);
  if (pending) URL.revokeObjectURL(pending.url);
  pendingPhotos.delete(area);
}

// 新しい写真または登録済み写真を編集し、確定した結果だけを一時保存
async function editPhoto(area, source) {
  if (photoEditing) return;
  photoEditing = true;
  saveButton.disabled = true;
  try {
    // 再編集するときは未保存の写真を優先し、なければ登録済み写真を取得
    let blob = source || pendingPhotos.get(area)?.blob;
    if (!blob) {
      const response = await fetch('/uploads/' + encodeURIComponent(area.dataset.photo));
      if (!response.ok) throw new Error('登録済みの写真を読み込めませんでした。');
      blob = await response.blob();
    }
    const result = await openPhotoEditor(blob);
    if (!result) return;
    // キャンセル時は元の写真を残し、確定時だけプレビューを置き換える
    discardPendingPhoto(area);
    const url = URL.createObjectURL(result);
    pendingPhotos.set(area, { blob: result, url });
    area.querySelector('img').src = url;
    area.querySelector('input').checked = false;
    area.hidden = false;
  } catch (error) {
    showNotice('写真を編集できませんでした：' + error.message);
  } finally {
    photoEditing = false;
    saveButton.disabled = false;
  }
}

// ファイルを選んだら編集画面を開く。同じファイルを再選択できるよう入力値は消す
form.addEventListener('change', (event) => {
  const input = event.target;
  if (!input.matches('input[type="file"]')) return;
  const file = input.files[0];
  input.value = '';
  if (file) editPhoto(input.closest('.photo-field').querySelector('.photo-now'), file);
});

// 既存の写真・加工済みプレビューの再編集
form.addEventListener('click', (event) => {
  const button = event.target.closest('.edit-photo');
  if (button) editPhoto(button.closest('.photo-now'));
});

// カスタム欄の「上へ」「下へ」「消す」ボタンの処理
customsArea.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-action]');
  if (!button) return;

  const box = button.closest('.custom');
  const action = button.dataset.action;

  if (action === 'up' && box.previousElementSibling) {
    // 上の要素の前に移動
    box.previousElementSibling.before(box);
  }
  if (action === 'down' && box.nextElementSibling) {
    // 下の要素の後に移動
    box.nextElementSibling.after(box);
  }
  if (action === 'remove') {
    if (confirm('この項目を消しますか？（保存すると反映されます）')) {
      discardPendingPhoto(box.querySelector('.photo-now'));
      box.remove();
    }
  }

  renumber();
});

// 「カスタムを追加」ボタン
document.getElementById('addCustom').addEventListener('click', () => {
  document.getElementById('customSection').open = true;
  const newBox = addCustom();
  // 追加後、カテゴリセレクトにフォーカス
  newBox.querySelector('select').focus();
});

// ===== 価格フィールドの自動フォーマット =========================

// 価格入力欄に対して、自動でカンマ区切りを適用する
// 例：120000 → 120,000
function formatPriceDisplay(input) {
  // ユーザーの入力値から数字のみを抽出
  const numberOnly = input.value.replace(/[^\d]/g, '');

  // 数字のみの値で input の data 属性に保存（送信用）
  input.dataset.rawValue = numberOnly;

  // 表示用にカンマを入れて表示
  if (numberOnly) {
    input.value = Number(numberOnly).toLocaleString('ja-JP');
  } else {
    input.value = '';
  }
}

// 価格フィールドのイベント処理（すべての価格入力欄に適用）
customsArea.addEventListener('input', (e) => {
  if (e.target.dataset.key === 'price') {
    // 入力中は数字のみを表示（ユーザーの入力を邪魔しないため）
    e.target.value = e.target.value.replace(/[^\d]/g, '');
  }
});

// フォーカスアウト時にカンマを入れて表示
customsArea.addEventListener('blur', (e) => {
  if (e.target.dataset.key === 'price') {
    formatPriceDisplay(e.target);
  }
}, true);  // useCapture: true で、フォーカスアウトイベントをキャッチ

// フォーム送信時に、表示用の価格（カンマ付き）を数字のみの形式に戻す
form.addEventListener('submit', async (e) => {
  // submit イベントの最初に、価格フィールドを復元
  for (const input of form.querySelectorAll('[data-key="price"]')) {
    // data-rawValue に保存された数字のみの値を input.value に戻す
    if (input.dataset.rawValue) {
      input.value = input.dataset.rawValue;
    }
  }
}, true);  // useCapture: true で、イベントハンドリングの前置段階で処理

// カスタム欄が入力されているかを判定（本当に空か）
// 画面に「何も入力していない」欄は、送信時に削除するため
function isEmpty(box) {
  // テキスト入力欄に何か書かれている
  const typed = [...box.querySelectorAll('[data-key]')].some((i) => i.value.trim() !== '');
  // または写真がアップロードされている
  const area = box.querySelector('.photo-now');
  const hasFile = pendingPhotos.has(area) && !area.querySelector('input').checked;
  return !typed && !hasFile;
}

// ===== 画面から入力データを収集 ========================================

// 画面上の全入力値を、サーバー送信用の JSON オブジェクトに変換
function collect() {
  const data = {};

  // 車の基本情報（<input name="..."> で拾う）
  for (const el of form.querySelectorAll('[name]')) {
    if (el.type === 'checkbox') {
      data[el.name] = el.checked;  // チェックボックスは true/false
    } else {
      data[el.name] = el.value.trim();  // その他は文字列（前後の空白を削除）
    }
  }

  // カスタム情報（複数件）
  data.customs = [...customsArea.children].map((box) => {
    const custom = { id: box.dataset.id };  // 既存なら ID あり、新規なら空文字
    for (const input of box.querySelectorAll('[data-key]')) {
      // 価格フィールドの場合、data-rawValue から数字のみの値を取得
      if (input.dataset.key === 'price' && input.dataset.rawValue) {
        custom[input.dataset.key] = input.dataset.rawValue;
      } else {
        custom[input.dataset.key] = input.value.trim();
      }
    }
    return custom;
  });

  return data;
}

// 写真1枚の保存処理
// url：アップロード先 API エンドポイント
// fileInput：<input type="file"> 要素（新しい写真）
// deleteCheck：チェックボックス要素（「写真を消す」）
async function savePhoto(url, fileInput, deleteCheck) {
  const area = fileInput.closest('.photo-field').querySelector('.photo-now');
  const pending = pendingPhotos.get(area);
  const headers = { 'X-Edit-Key': editing.editKey || '' };

  // 削除を選んだ場合は、加工済みの写真より削除を優先
  if (deleteCheck.checked) {
    if (area.dataset.photo) await api(url, { method: 'DELETE', headers });
    showPhoto(area, '');
  } else if (pending) {
    // 画面で確定した加工済み JPEG だけをアップロード
    const form = new FormData();
    form.append('photo', pending.blob, 'photo.jpg');
    const result = await api(url, { method: 'POST', headers, body: form });
    showPhoto(area, result.photo);
  }
}

// ===== 保存処理・フォーム送信 ======================================

// メッセージを通知エリアに表示して、そこまでスクロール
function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

function clearFieldError(input) {
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
  const message = input.parentElement.querySelector('.field-error');
  if (message) message.remove();
}

form.addEventListener('input', (event) => {
  if (event.target.matches('[aria-invalid="true"]')) clearFieldError(event.target);
});
form.addEventListener('change', (event) => {
  if (event.target.matches('[aria-invalid="true"]')) clearFieldError(event.target);
});

function showFieldError(error) {
  if (!error.field) return false;
  const input = Number.isInteger(error.customIndex)
    ? customsArea.children[error.customIndex]?.querySelector('[data-key="' + error.field + '"]')
    : form.elements.namedItem(error.field);
  if (!input) return false;
  // 折りたたまれた入力欄にもエラーを表示できるようにする
  const section = input.closest('details');
  if (section) section.open = true;
  const message = document.createElement('span');
  message.className = 'field-error';
  message.id = 'fieldError';
  message.textContent = error.message;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', message.id);
  input.insertAdjacentElement('afterend', message);
  input.scrollIntoView({ block: 'center' });
  input.focus({ preventScroll: true });
  return true;
}

// フォーム送信（保存ボタンクリック）
form.addEventListener('submit', async (e) => {
  e.preventDefault();  // ページの再読み込みを防止
  if (photoEditing) {
    showNotice('写真の編集が終わってから保存してください。');
    return;
  }
  notice.textContent = '';
  form.querySelectorAll('[aria-invalid="true"]').forEach(clearFieldError);

  // 何も入力していない空のカスタム欄を削除
  for (const box of [...customsArea.children]) {
    if (!box.dataset.id && isEmpty(box)) {
      box.remove();
    }
  }
  renumber();

  // 連続送信（連打）を防止
  saveButton.disabled = true;

  try {
    // ステップ 1：車と カスタム情報（文字のみ）をサーバーに送信
    // 写真は後で、カスタムの ID が確定してから送信
    const data = collect();
    const result = await api(
      editing ? '/api/cars/' + editing.slug : '/api/cars',
      {
        method: editing ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Edit-Key': editing?.editKey || '',
        },
        body: JSON.stringify(data),
      }
    );

    // レスポンスから新しい編集キーと slug を保存
    editing = { slug: result.slug, editKey: editing ? editing.editKey : result.editKey };

    // ローカルモード時：このブラウザに編集キーを記憶
    if (!info.accounts) {
      saveMyCar({ ...editing, title: data.maker + ' ' + data.model });
    }

    // ステップ 2：サーバーが返したカスタム ID をDOM に記録
    // （先ほど作成した要素に ID を付与）
    const boxes = [...customsArea.children];
    boxes.forEach((box, i) => {
      box.dataset.id = result.customs[i].id;
    });

    // ステップ 3：写真をサーバーにアップロード
    const base = '/api/cars/' + editing.slug;
    try {
      // 車の写真
      await savePhoto(
        base + '/photo',
        document.getElementById('carPhoto'),
        document.getElementById('carPhotoDelete')
      );

      // 各カスタムの写真
      for (const box of boxes) {
        await savePhoto(
          base + '/customs/' + box.dataset.id + '/photo',
          box.querySelector('.part-photo'),
          box.querySelector('.part-photo-delete')
        );
      }
    } catch (error) {
      // 保存できなかった写真は画面に残し、再送信できるようにする
      setEditingUi();
      showNotice('内容は保存しましたが、写真を保存できませんでした。再度「保存する」を押してください：' + error.message);
      return;
    }

    // 保存完了 → 愛車プロフィール画面に遷移
    location.href = '/card/' + editing.slug + '?manage=1&saved=1';
  } catch (error) {
    // エラー時：空になったカスタム欄を1つ戻す
    if (customsArea.children.length === 0) {
      addCustom();
    }
    notice.textContent = error.message;
    if (!showFieldError(error)) showNotice(error.message);
  } finally {
    saveButton.disabled = false;
  }
});

// ===== 編集・削除 ============================================

// 保存済みの車情報を入力欄に読み込む（編集モードに切り替え）
async function openEditor(target) {
  // サーバーから車の完全な情報を取得
  const car = await api('/api/cars/' + target.slug + '/edit', {
    headers: { 'X-Edit-Key': target.editKey || '' },
  });

  editing = { slug: target.slug, editKey: target.editKey };

  // ローカルモード時：ブラウザに記憶
  if (!info.accounts) {
    saveMyCar({ ...editing, title: car.maker + ' ' + car.model });
  }

  // 入力欄に車情報を入力
  for (const el of form.querySelectorAll('[name]')) {
    if (el.type === 'checkbox') {
      el.checked = Boolean(car[el.name]);
    } else {
      el.value = car[el.name];
    }
  }

  // 別の車を開くときは、前の車の未保存プレビューを解放
  form.querySelectorAll('.photo-now').forEach(discardPendingPhoto);

  // 車の写真
  document.getElementById('carPhoto').value = '';
  showPhoto(document.getElementById('carPhotoNow'), car.photo);

  // カスタム情報をクリアして再度読み込む
  customsArea.innerHTML = '';
  car.customs.forEach(addCustom);

  setEditingUi();
  document.getElementById('customSection').open = car.customs.length > 0;

  showMyCars();
  await renderMenu(editing.slug);  // メニューの行き先をこの車に更新
}

// 新規登録後の写真保存失敗時も、同じ車を再保存できるよう編集状態にする
function setEditingUi() {
  document.getElementById('formTitle').textContent = '愛車の内容を直す';
  saveButton.textContent = '保存する';
  document.getElementById('newCar').hidden = false;      // 新規登録ボタンを表示
  document.getElementById('deleteCar').hidden = false;   // 削除ボタンを表示
  document.getElementById('deleteCarHelp').hidden = false;
}

// 「登録を消す」ボタン
document.getElementById('deleteCar').addEventListener('click', async () => {
  if (!confirm('車の登録データ自体を完全に削除します。公開ページやQRコードも使えなくなり、元に戻せません。削除しますか？')) {
    return;
  }

  try {
    // サーバーから車情報を削除
    await api('/api/cars/' + editing.slug, {
      method: 'DELETE',
      headers: { 'X-Edit-Key': editing.editKey || '' },
    });

    // ローカルメモリから削除
    forgetMyCar(editing.slug);

    // 登録画面に戻る
    location.href = '/';
  } catch (error) {
    showNotice(error.message);
  }
});

// 「登録した車」の一覧を表示
async function showMyCars() {
  const cars = await myCars();

  // 1台も登録がなければカードを非表示
  document.getElementById('myCarsCard').hidden = cars.length === 0;

  // 一覧の HTML を生成
  document.getElementById('myCars').innerHTML = cars.map((c) =>
    '<li><span>' + escapeHtml(c.title) + '</span>' +
    '<a class="btn small-btn" href="/card/' + encodeURIComponent(c.slug) + '?manage=1">見る</a>' +
    '<button type="button" class="small-btn secondary" data-edit="' + escapeHtml(c.slug) + '">編集</button></li>'
  ).join('');
}

// 一覧から「編集」ボタンをクリック
document.getElementById('myCars').addEventListener('click', async (e) => {
  const slug = e.target.dataset.edit;
  if (!slug) return;

  const target = (await myCars()).find((c) => c.slug === slug);
  try {
    notice.textContent = '';
    await openEditor(target);
    // エディタの位置までスムーズスクロール
    form.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    showNotice(error.message);
  }
});

async function showExchangedCars() {
  const notice = document.getElementById('exchangedNotice');
  try {
    const cars = await api('/api/my/exchanged');
    notice.textContent = cars.length ? '' : 'まだ名刺交換した車はありません。';
    document.getElementById('exchangedCars').innerHTML = cars.map((car) =>
      '<tr><td>' + escapeHtml(car.ownerName) + '</td>' +
      '<td>' + escapeHtml(car.maker + ' ' + car.model) + '</td>' +
      '<td>' + escapeHtml(car.katashiki) + '</td>' +
      '<td><a href="/card/' + encodeURIComponent(car.slug) + '">見る</a> ' +
      '<button type="button" class="small-btn secondary" data-remove-exchange="' +
      escapeHtml(car.slug) + '">名刺交換一覧から削除</button></td></tr>'
    ).join('');
  } catch (error) {
    notice.textContent = error.message;
  }
}

document.getElementById('exchangedCars').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-remove-exchange]');
  if (!button) return;
  if (!confirm('この車を自分の名刺交換一覧からだけ削除します。車の登録データや公開ページには影響しません。削除しますか？')) return;
  button.disabled = true;
  try {
    await api('/api/my/exchanged/' + encodeURIComponent(button.dataset.removeExchange), { method: 'DELETE' });
    await showExchangedCars();
  } catch (error) {
    document.getElementById('exchangedNotice').textContent = error.message;
    button.disabled = false;
  }
});

async function showAnnouncements() {
  const status = document.getElementById('announcementsNotice');
  try {
    const items = await api('/api/my/announcements');
    status.textContent = items.length ? '' : 'お知らせはありません。';
    document.getElementById('announcementsList').innerHTML = items.map((item) =>
      '<article class="admin-announcement"><strong>' + escapeHtml(item.title) + '</strong> ' +
      '<span class="small">' + escapeHtml(new Date(item.createdAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })) +
      (item.readAt ? ' ／ 既読' : ' ／ 未読') + '</span>' +
      '<p class="announcement-body">' + escapeHtml(item.body) + '</p>' +
      (item.readAt ? '' : '<button type="button" class="small-btn secondary" data-read-announcement="' +
        item.id + '">既読にする</button>') + '</article>'
    ).join('');
  } catch (error) {
    status.textContent = 'お知らせを読み込めませんでした：' + error.message;
  }
}

document.getElementById('announcementsList').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-read-announcement]');
  if (!button) return;
  button.disabled = true;
  try {
    await api('/api/my/announcements/' + encodeURIComponent(button.dataset.readAnnouncement) + '/read', { method: 'POST' });
    await showAnnouncements();
  } catch (error) {
    document.getElementById('announcementsNotice').textContent = error.message;
    button.disabled = false;
  }
});

// ===== 初期化 ================================================

// グローバル状態：編集権限・アカウント情報など
let info = { canEdit: true, accounts: false, loginId: '' };

// ページ読み込み時の初期化処理
async function start() {
  // サーバーから権限・設定を取得
  info = await getInfo();

  // カテゴリ選択肢をサーバーから取得
  categories = await api('/api/categories');

  // 登録済みの車一覧を表示
  await showMyCars();

  // ナビゲーションメニューを描画
  await renderMenu();

  // 公開モード時：ログイン中のアカウント名を表示
  if (info.accounts) {
    document.getElementById('accountName').textContent = info.loginId;
    document.getElementById('accountBox').hidden = false;
    if (info.canEdit) {
      document.getElementById('announcementsCard').hidden = false;
      await showAnnouncements();
      document.getElementById('exchangedCard').hidden = false;
      await showExchangedCars();
    }
  }

  // 編集用URL（/#edit=車のID.編集キー）で開かれたら、その車を読み込む
  // 公開しているときは編集キーがいらないので /#edit=車のID の形
  const match = location.hash.match(/^#edit=([\w-]+)(?:\.([\w-]+))?$/);
  if (match) {
    history.replaceState(null, '', '/');        // アドレス欄から編集キーを消す
    await openEditor({ slug: match[1], editKey: match[2] });
  } else {
    addCustom();                                // 最初から1件ぶん出しておく
  }
  document.getElementById('initialLoading').hidden = true;
  document.getElementById('topbar').hidden = false;
  document.getElementById('app').hidden = false;
}

document.getElementById('logoutButton').addEventListener('click', logout);

start().catch((error) => {
  document.getElementById('initialLoading').textContent = '読み込めませんでした：' + error.message;
});

// 同じタブで編集用URLに移動したときも読み込み直す
window.addEventListener('hashchange', () => location.reload());
