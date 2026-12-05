// index.html（登録・編集の画面）の動き
const form = document.getElementById('form');
const customsArea = document.getElementById('customs');
const notice = document.getElementById('notice');
const saveButton = document.getElementById('save');

// 編集中の車。null なら新しく登録する
let editing = null;
let categories = [];

// ===== カスタムの入力欄 =====

// 入力欄を1件ぶん増やす。data があれば中身も入れる
function addCustom(data = {}) {
  const box = document.getElementById('customTemplate').content.firstElementChild.cloneNode(true);

  const select = box.querySelector('[data-key="category"]');
  select.innerHTML = '<option value="">選んでください</option>' +
    categories.map((c) => '<option>' + escapeHtml(c) + '</option>').join('');

  for (const input of box.querySelectorAll('[data-key]')) {
    input.value = data[input.dataset.key] || '';
  }
  box.dataset.id = data.id || '';          // 保存済みのカスタムは番号を覚えておく
  showPhoto(box.querySelector('.photo-now'), data.photo);

  customsArea.appendChild(box);
  renumber();
  return box;
}

// 見出しの「カスタム 1」「カスタム 2」を振り直す
function renumber() {
  [...customsArea.children].forEach((box, i) => {
    box.querySelector('legend').textContent = 'カスタム ' + (i + 1);
  });
}

// 保存済みの写真があれば表示する
function showPhoto(area, photo) {
  area.hidden = !photo;
  if (photo) area.querySelector('img').src = '/uploads/' + encodeURIComponent(photo);
  area.querySelector('input').checked = false;
}

// 上へ・下へ・消す のボタン
customsArea.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-action]');
  if (!button) return;
  const box = button.closest('.custom');
  const action = button.dataset.action;
  if (action === 'up' && box.previousElementSibling) box.previousElementSibling.before(box);
  if (action === 'down' && box.nextElementSibling) box.nextElementSibling.after(box);
  if (action === 'remove' && confirm('この項目を消しますか？（保存すると反映されます）')) box.remove();
  renumber();
});

document.getElementById('addCustom').addEventListener('click', () => {
  addCustom().querySelector('select').focus();
});

// 何も入力していない欄かどうか
function isEmpty(box) {
  const typed = [...box.querySelectorAll('[data-key]')].some((i) => i.value.trim() !== '');
  return !typed && !box.querySelector('.part-photo').files[0];
}

// 画面の入力内容を、サーバーに送る形にまとめる
function collect() {
  const data = {};
  for (const el of form.querySelectorAll('[name]')) {
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  data.customs = [...customsArea.children].map((box) => {
    const custom = { id: box.dataset.id };
    for (const input of box.querySelectorAll('[data-key]')) {
      custom[input.dataset.key] = input.value.trim();
    }
    return custom;
  });
  return data;
}

// ===== 写真 =====

// 送る前に写真を小さくする
// 描き直すことで、撮影場所（GPS）などの隠れた情報も消える
async function shrinkPhoto(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';                       // PNGの透明な部分は白にする
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

// 写真1枚ぶんの処理。新しい写真があれば送り、「消す」にチェックがあれば消す
async function savePhoto(url, fileInput, deleteCheck) {
  const file = fileInput.files[0];
  const headers = { 'X-Edit-Key': editing.editKey || '' };
  if (file) {
    const form = new FormData();
    form.append('photo', await shrinkPhoto(file), 'photo.jpg');
    await api(url, { method: 'POST', headers, body: form });
    fileInput.value = '';                       // もう一度保存しても二重に送らない
  } else if (deleteCheck.checked) {
    await api(url, { method: 'DELETE', headers });
  }
}

// ===== 保存 =====

function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();                           // 画面が切り替わらないようにする
  notice.textContent = '';

  // 何も書いていないカスタム欄は送らない
  for (const box of [...customsArea.children]) {
    if (!box.dataset.id && isEmpty(box)) box.remove();
  }
  renumber();

  saveButton.disabled = true;                   // 連打で2台登録されないようにする
  try {
    // 先に文字の内容を保存する。写真はカスタムの番号が決まってから送る
    const data = collect();
    const result = await api(editing ? '/api/cars/' + editing.slug : '/api/cars', {
      method: editing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Edit-Key': editing?.editKey || '' },
      body: JSON.stringify(data),
    });

    editing = { slug: result.slug, editKey: editing ? editing.editKey : result.editKey };
    // このパソコンで使うときは、編集キーをこのブラウザに覚えておく（公開しているときはアカウントで分かる）
    if (!info.accounts) saveMyCar({ ...editing, title: data.maker + ' ' + data.model });

    // サーバーが返す順番は画面の順番と同じなので、番号を入れておく
    const boxes = [...customsArea.children];
    boxes.forEach((box, i) => { box.dataset.id = result.customs[i].id; });

    const base = '/api/cars/' + editing.slug;
    try {
      await savePhoto(base + '/photo', document.getElementById('carPhoto'), document.getElementById('carPhotoDelete'));
      for (const box of boxes) {
        await savePhoto(base + '/customs/' + box.dataset.id + '/photo',
          box.querySelector('.part-photo'), box.querySelector('.part-photo-delete'));
      }
    } catch (error) {
      await openEditor(editing);                // 保存できた内容を読み直して、写真を選び直せるようにする
      showNotice('内容は保存しましたが、写真を保存できませんでした：' + error.message);
      return;
    }

    // 保存できたら、愛車のプロフィール画面を開く
    location.href = '/card/' + editing.slug;
  } catch (error) {
    // 空欄を取り除いて1件もなくなっていたら、入力欄を1つ戻す
    if (customsArea.children.length === 0) addCustom();
    showNotice(error.message);
  } finally {
    saveButton.disabled = false;
  }
});

// ===== 編集・削除 =====

// 登録済みの車を入力欄に読み込む
async function openEditor(target) {
  const car = await api('/api/cars/' + target.slug + '/edit', { headers: { 'X-Edit-Key': target.editKey || '' } });
  editing = { slug: target.slug, editKey: target.editKey };
  if (!info.accounts) saveMyCar({ ...editing, title: car.maker + ' ' + car.model });

  for (const el of form.querySelectorAll('[name]')) {
    if (el.type === 'checkbox') el.checked = Boolean(car[el.name]);
    else el.value = car[el.name];
  }
  document.getElementById('carPhoto').value = '';
  showPhoto(document.getElementById('carPhotoNow'), car.photo);
  customsArea.innerHTML = '';
  car.customs.forEach(addCustom);

  document.getElementById('formTitle').textContent = '愛車の内容を直す';
  saveButton.textContent = '保存する';
  document.getElementById('newCar').hidden = false;
  document.getElementById('deleteCar').hidden = false;
  showMyCars();
  renderMenu(editing.slug);                     // メニューの行き先をこの車にする
}

document.getElementById('deleteCar').addEventListener('click', async () => {
  if (!confirm('登録を消すと、QRコードを読んでも見られなくなります。元には戻せません。消しますか？')) return;
  try {
    await api('/api/cars/' + editing.slug, { method: 'DELETE', headers: { 'X-Edit-Key': editing.editKey || '' } });
    forgetMyCar(editing.slug);
    location.href = '/';
  } catch (error) {
    showNotice(error.message);
  }
});

// 「登録した車」の一覧
async function showMyCars() {
  const cars = await myCars();
  document.getElementById('myCarsCard').hidden = cars.length === 0;
  document.getElementById('myCars').innerHTML = cars.map((c) =>
    '<li><span>' + escapeHtml(c.title) + '</span>' +
    '<a class="btn small-btn" href="/card/' + escapeHtml(c.slug) + '">見る</a>' +
    '<button type="button" class="small-btn secondary" data-edit="' + escapeHtml(c.slug) + '">編集</button></li>'
  ).join('');
}

document.getElementById('myCars').addEventListener('click', async (e) => {
  const slug = e.target.dataset.edit;
  if (!slug) return;
  const target = (await myCars()).find((c) => c.slug === slug);
  try {
    notice.textContent = '';
    await openEditor(target);
    form.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    showNotice(error.message);
  }
});

// ===== 最初の準備 =====

// 公開しているかどうかなど（start で読み込む）
let info = { canEdit: true, accounts: false, loginId: '' };

async function start() {
  info = await getInfo();
  categories = await api('/api/categories');
  showMyCars();
  renderMenu();

  // 公開しているときは、ログインしているアカウントを出す
  if (info.accounts) {
    document.getElementById('accountName').textContent = info.loginId;
    document.getElementById('accountBox').hidden = false;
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
}

document.getElementById('logoutButton').addEventListener('click', logout);

start().catch((error) => showNotice(error.message));

// 同じタブで編集用URLに移動したときも読み込み直す
window.addEventListener('hashchange', () => location.reload());
