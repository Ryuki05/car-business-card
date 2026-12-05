// =====================================================================
//  login.js  ログイン・アカウント作成の画面（/login）の動き
//
//  画面には2つの入力フォームがある。
//    上：ログイン（もうアカウントがある人）
//    下：アカウントを作る（はじめての人）
//  どちらも、うまくいったら登録・編集の画面（/）に移る。
//  ログインの印（Cookie）はサーバーが付けてくれるので、この画面では何も覚えなくていい。
// =====================================================================

// エラーなどを出す黄色い欄
const notice = document.getElementById('notice');

// エラーのメッセージを出して、見える位置までスクロールする
function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

// フォームの内容をサーバーに送る。うまくいったら登録・編集の画面へ
//   form … 送るフォーム（ログインかアカウント作成か）
//   url  … 送り先（/api/auth/login か /api/auth/signup）
async function send(form, url) {
  // フォームの入力欄を { loginId: '…', password: '…' } の形にまとめる
  const data = Object.fromEntries(new FormData(form));
  // アカウント作成のときだけ「パスワード（確認）」の欄がある。同じか確かめる
  if (data.password2 !== undefined && data.password !== data.password2) {
    showNotice('パスワード（確認）が同じではありません');
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;                       // 連打で二重に送らない
  try {
    // 確認用のパスワードはサーバーには送らない（IDとパスワードだけ）
    await api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: data.loginId, password: data.password }),
    });
    location.href = '/';
  } catch (error) {
    // 「パスワードが違います」「そのIDはもう使われています」などを出す
    showNotice(error.message);
  } finally {
    button.disabled = false;                    // うまくいってもいかなくても、ボタンを元に戻す
  }
}

// ログインのフォーム。e.preventDefault() で、ふつうのフォーム送信（画面の切りかえ）を止めて、
// 代わりに上の send で送る
document.getElementById('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  send(e.target, '/api/auth/login');
});
// アカウント作成のフォーム
document.getElementById('signupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  send(e.target, '/api/auth/signup');
});

// 画面を開いたとき、もうログインしていたらこの画面はいらないので、登録・編集の画面へ
// ログインしていなければ、上のメニューを作る
getInfo().then((info) => {
  if (info.canEdit) location.href = '/';
  else renderMenu();
});
