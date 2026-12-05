// login.html（ログイン・アカウント作成の画面）の動き
const notice = document.getElementById('notice');

function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

// フォームの内容を送って、うまくいったら登録・編集の画面へ
async function send(form, url) {
  const data = Object.fromEntries(new FormData(form));
  if (data.password2 !== undefined && data.password !== data.password2) {
    showNotice('パスワード（確認）が同じではありません');
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;                       // 連打で二重に送らない
  try {
    await api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: data.loginId, password: data.password }),
    });
    location.href = '/';
  } catch (error) {
    showNotice(error.message);
  } finally {
    button.disabled = false;
  }
}

document.getElementById('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  send(e.target, '/api/auth/login');
});
document.getElementById('signupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  send(e.target, '/api/auth/signup');
});

// もうログインしていたら、登録・編集の画面へ
getInfo().then((info) => {
  if (info.canEdit) location.href = '/';
  else renderMenu();
});
