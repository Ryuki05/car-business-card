// index.html と card.html の両方で使う関数

// 入力された文字を HTML に入れる前に、タグとして扱われない形に変える
// （名前欄に <script> などを書かれても動かないようにする）
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// サーバーを呼び出す。失敗したときはサーバーのメッセージをエラーにする
async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'うまくいきませんでした');
  return data;
}

// このブラウザで登録した車の一覧（編集キーもここに覚えておく）
const STORAGE_KEY = 'myCars';

function loadMyCars() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function saveMyCar(car) {
  const others = loadMyCars().filter((c) => c.slug !== car.slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify([car, ...others]));
}

function forgetMyCar(slug) {
  const others = loadMyCars().filter((c) => c.slug !== slug);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(others));
}
