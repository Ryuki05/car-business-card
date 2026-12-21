// =====================================================================
//  photo-editor.js  写真の切り抜きと塗りつぶし
//
//  選択した画像はブラウザ内だけで編集し、確定後の JPEG のみ登録画面に渡す。
//  最初に縦横比・範囲を決め、その後にナンバーなどを黒いペンで隠す。
// =====================================================================

const openPhotoEditor = (() => {
  // ===== 編集画面の部品 =========================================
  const dialog = document.getElementById('photoEditor');
  const canvas = document.getElementById('photoCanvas');
  const context = canvas.getContext('2d');
  const cropControls = document.getElementById('cropControls');
  const drawControls = document.getElementById('drawControls');
  const help = document.getElementById('photoEditorHelp');
  const notice = document.getElementById('photoEditorNotice');
  const ratio = document.getElementById('photoRatio');
  const zoom = document.getElementById('photoZoom');
  const x = document.getElementById('photoX');
  const y = document.getElementById('photoY');
  const brush = document.getElementById('photoBrush');
  const clearDrawing = document.getElementById('clearDrawing');
  const next = document.getElementById('photoNext');
  const apply = document.getElementById('photoApply');
  const back = document.getElementById('photoBack');
  const cancel = document.getElementById('photoCancel');
  // state は編集画面を開いている間だけ保持する
  let state = null;

  // ===== 切り抜き範囲の表示 =====================================

  // 選択された拡大率と写真の大きさから、白枠内の表示位置を計算
  function geometry() {
    const scale = Math.max(canvas.width / state.bitmap.width, canvas.height / state.bitmap.height) *
      Number(zoom.value) / 100;
    const width = state.bitmap.width * scale;
    const height = state.bitmap.height * scale;
    return {
      width, height,
      extraX: Math.max(0, (width - canvas.width) / 2),
      extraY: Math.max(0, (height - canvas.height) / 2),
    };
  }

  // 白枠に収まるように画像を描画。透明な部分は白にする
  function drawCrop() {
    const g = geometry();
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(state.bitmap,
      -g.extraX + g.extraX * Number(x.value) / 100,
      -g.extraY + g.extraY * Number(y.value) / 100, g.width, g.height);
  }

  // 範囲調整の画面へ切り替える
  function showCrop() {
    state.stage = 'crop';
    cropControls.hidden = false;
    drawControls.hidden = true;
    next.hidden = false;
    apply.hidden = true;
    back.hidden = true;
    help.textContent = '白枠内が保存されます。写真をドラッグするか、スライダーで位置と拡大率を調整してください。';
    drawCrop();
  }

  // スライダーや縦横比が変わったらプレビューを描き直す
  for (const control of [zoom, x, y]) control.addEventListener('input', drawCrop);
  ratio.addEventListener('change', () => {
    canvas.height = ratio.value === '16:9' ? 900 : 1200;
    drawCrop();
  });

  // ===== 塗りつぶし ============================================

  // 範囲確定時の画像を保存し、その上にペンで描く
  next.addEventListener('click', () => {
    const cropped = document.createElement('canvas');
    cropped.width = canvas.width;
    cropped.height = canvas.height;
    cropped.getContext('2d').drawImage(canvas, 0, 0);
    state.cropped = cropped;
    state.stage = 'draw';
    state.hasDrawing = false;
    cropControls.hidden = true;
    drawControls.hidden = false;
    next.hidden = true;
    apply.hidden = false;
    back.hidden = false;
    help.textContent = '指やマウスでナンバーや顔を黒く塗りつぶし、隠れていることを確認してください。';
  });

  // 範囲変更時は塗りつぶしの位置が変わるため、描き直しを確認する
  back.addEventListener('click', () => {
    if (state.hasDrawing && !confirm('範囲を変更すると塗りつぶしが消えます。変更しますか？')) return;
    state.cropped = null;
    state.hasDrawing = false;
    showCrop();
  });

  // ペンの線だけを取り消し、切り抜いた画像に戻す
  clearDrawing.addEventListener('click', () => {
    context.drawImage(state.cropped, 0, 0);
    state.hasDrawing = false;
  });

  // 画面上のマウス・タッチ位置をキャンバスの座標に変換
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - canvas.clientLeft) * canvas.width / canvas.clientWidth,
      y: (event.clientY - rect.top - canvas.clientTop) * canvas.height / canvas.clientHeight,
    };
  }

  // 押した位置に点を打つ。範囲調整中はドラッグの開始位置を記憶する
  canvas.addEventListener('pointerdown', (event) => {
    if (!state || state.pointer || event.button !== 0) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    const pos = point(event);
    state.pointer = { id: event.pointerId, ...pos };
    if (state.stage === 'draw') {
      context.fillStyle = '#000';
      context.beginPath();
      context.arc(pos.x, pos.y, Number(brush.value) / 2, 0, 2 * Math.PI);
      context.fill();
      state.hasDrawing = true;
    }
  });

  // 範囲調整中は画像を移動し、塗りつぶし中は黒線を描く
  canvas.addEventListener('pointermove', (event) => {
    if (!state || !state.pointer || state.pointer.id !== event.pointerId) return;
    const pos = point(event);
    if (state.stage === 'draw') {
      context.strokeStyle = '#000';
      context.lineWidth = Number(brush.value);
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.beginPath();
      context.moveTo(state.pointer.x, state.pointer.y);
      context.lineTo(pos.x, pos.y);
      context.stroke();
    } else {
      const g = geometry();
      if (g.extraX) x.value = Math.max(-100, Math.min(100, Number(x.value) + (pos.x - state.pointer.x) * 100 / g.extraX));
      if (g.extraY) y.value = Math.max(-100, Math.min(100, Number(y.value) + (pos.y - state.pointer.y) * 100 / g.extraY));
      drawCrop();
    }
    state.pointer.x = pos.x;
    state.pointer.y = pos.y;
  });
  // 指を離した場合や操作が中断された場合はドラッグを終了する
  for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(eventName, (event) => {
      if (state && state.pointer && state.pointer.id === event.pointerId) state.pointer = null;
    });
  }

  // ===== 編集結果の確定・キャンセル ==============================

  // プレビューを JPEG に変換。送信できるサイズかも確認する
  apply.addEventListener('click', () => {
    apply.disabled = true;
    back.disabled = true;
    cancel.disabled = true;
    clearDrawing.disabled = true;
    brush.disabled = true;
    canvas.style.pointerEvents = 'none';
    notice.textContent = '写真を準備しています…';
    const finish = (blob, error) => {
      apply.disabled = false;
      back.disabled = false;
      cancel.disabled = false;
      clearDrawing.disabled = false;
      brush.disabled = false;
      canvas.style.pointerEvents = '';
      if (!blob) {
        notice.textContent = '写真を作成できませんでした。' + (error ? error.message : 'もう一度お試しください。');
        return;
      }
      if (blob.size > 5 * 1024 * 1024) {
        notice.textContent = '加工後の写真が5MBを超えています。別の写真をお試しください。';
        return;
      }
      state.result = blob;
      dialog.close();
    };
    try {
      canvas.toBlob((blob) => finish(blob), 'image/jpeg', 0.9);
    } catch (error) {
      finish(null, error);
    }
  });
  cancel.addEventListener('click', () => dialog.close());
  // JPEG を作成している間は閉じられないようにする
  dialog.addEventListener('cancel', (event) => {
    if (apply.disabled) event.preventDefault();
  });
  // 編集を終えたら画像を解放し、確定した Blob または null を返す
  dialog.addEventListener('close', () => {
    const current = state;
    state = null;
    current.bitmap.close();
    current.resolve(current.result || null);
  });

  // 画像を読み込んで編集画面を開く。キャンセル時は元の写真を変更しない
  return async (blob) => {
    if (!['image/jpeg', 'image/png'].includes(blob.type)) {
      throw new Error('写真はJPEGかPNGを選んでください。');
    }
    const bitmap = await createImageBitmap(blob);
    return new Promise((resolve, reject) => {
      state = { bitmap, resolve, result: null, stage: 'crop', pointer: null, hasDrawing: false };
      try {
        canvas.width = 1600;
        // 16:9 の写真を再編集するときは、元の縦横比を維持する
        ratio.value = Math.abs(bitmap.width / bitmap.height - 16 / 9) < 0.001 ? '16:9' : '4:3';
        canvas.height = ratio.value === '16:9' ? 900 : 1200;
        zoom.value = '100';
        x.value = '0';
        y.value = '0';
        notice.textContent = '';
        showCrop();
        dialog.showModal();
      } catch (error) {
        state = null;
        bitmap.close();
        reject(error);
      }
    });
  };
})();
