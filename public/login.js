// =====================================================================
//  login.js  ログイン・アカウント作成（login.html）の動作制御
// =====================================================================

// ===== メッセージ表示 ==========================================

// エラー・成功メッセージの表示エリア
const notice = document.getElementById('notice');

// メッセージを通知エリアに表示して、そこまでスクロール
function showNotice(message) {
  notice.textContent = message;
  notice.scrollIntoView({ block: 'center' });
}

// ===== ログイン・新規登録の共通処理 ==============================

// フォーム送信時の処理
// form：ログイン or 新規登録フォーム
// url：API エンドポイント（/api/auth/login または /api/auth/signup）
async function send(form, url) {
  // form の全入力欄を JavaScript オブジェクトに変換
  // <input name="loginId"> → { loginId: "..." }
  const data = Object.fromEntries(new FormData(form));

  // 新規登録時のパスワード確認チェック
  if (data.password2 !== undefined && data.password !== data.password2) {
    showNotice('パスワード（確認）が同じではありません');
    return;
  }

  // 送信ボタンを無効化（連続クリック・重複送信を防止）
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;

  try {
    // API に ログイン情報を送信
    await api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loginId: data.loginId,
        password: data.password,
      }),
    });

    // 成功したら登録・編集ページにリダイレクト
    location.href = '/';
  } catch (error) {
    // エラーメッセージを表示
    showNotice(error.message);
  } finally {
    // 送信ボタンを再度有効化
    button.disabled = false;
  }
}

// ===== ログインフォーム ========================================

// 「ログイン」フォーム送信
document.getElementById('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();  // ページ再読み込みを防止
  send(e.target, '/api/auth/login');
});

// ===== 新規登録フォーム ========================================

// 「新規登録」フォーム送信
document.getElementById('signupForm').addEventListener('submit', (e) => {
  e.preventDefault();  // ページ再読み込みを防止
  send(e.target, '/api/auth/signup');
});

// ===== 初期化 ================================================

// ページ読み込み時：既にログインしていないか確認
// 既にログイン中なら、登録・編集ページにリダイレクト
getInfo().then(async (info) => {
  if (info.canEdit) {
    // 編集権限がある＝既にログイン中
    location.href = '/';
  } else {
    // 権限なし＝ゲスト。ナビゲーションメニューを表示
    await renderMenu();
  }
}).catch((error) => showNotice(error.message));
