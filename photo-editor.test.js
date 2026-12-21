const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function makeEditor() {
  const elements = new Map();
  const draws = [];
  const fills = [];
  const context2d = {
    fillRect() {},
    drawImage(...args) { draws.push(args); },
    beginPath() {},
    arc(...args) { fills.push(args); },
    fill() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
  };
  function element(id) {
    if (!elements.has(id)) {
      const handlers = {};
      elements.set(id, {
        id, handlers, value: '0', hidden: false, disabled: false, style: {},
        width: 1600, height: 1200, clientWidth: 800, clientHeight: 600, clientLeft: 0, clientTop: 0,
        addEventListener(name, callback) { handlers[name] = callback; },
        dispatch(name, event = {}) { return handlers[name]({ preventDefault() {}, ...event }); },
        getContext() { return context2d; },
        getBoundingClientRect() { return { left: 0, top: 0 }; },
        setPointerCapture() {},
        showModal() { this.open = true; },
        close() { this.open = false; this.dispatch('close'); },
        toBlob(callback, type) { callback({ size: 10, type }); },
      });
    }
    return elements.get(id);
  }
  const bitmap = { width: 1600, height: 900, closed: false, close() { this.closed = true; } };
  const context = vm.createContext({
    document: { getElementById: element, createElement: () => ({ getContext: () => ({ drawImage() {} }) }) },
    createImageBitmap: async () => bitmap,
    confirm: () => false,
  });
  vm.runInContext(fs.readFileSync(require.resolve('./public/photo-editor.js'), 'utf8'), context);
  return { element, draws, fills, bitmap, open: vm.runInContext('openPhotoEditor', context) };
}

test('写真の比率と位置を調整し、塗りつぶした結果を確定できる', async () => {
  const editor = makeEditor();
  const pending = editor.open({ type: 'image/png' });
  await new Promise((resolve) => setImmediate(resolve));
  const canvas = editor.element('photoCanvas');
  assert.equal(editor.element('photoRatio').value, '16:9');
  assert.equal(canvas.height, 900);
  editor.element('photoRatio').value = '4:3';
  editor.element('photoRatio').dispatch('change');
  assert.equal(canvas.height, 1200);
  editor.element('photoX').value = '100';
  editor.element('photoX').dispatch('input');
  assert.equal(editor.draws.at(-1)[1], 0);
  editor.element('photoNext').dispatch('click');
  canvas.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: 400, clientY: 300 });
  assert.equal(editor.fills.length, 1);
  editor.element('photoBack').dispatch('click');
  assert.equal(editor.element('photoApply').hidden, false);
  editor.element('photoApply').dispatch('click');
  const result = await pending;
  assert.equal(result.type, 'image/jpeg');
  assert.equal(editor.bitmap.closed, true);
});

test('写真の編集をキャンセルすると画像は確定されない', async () => {
  const editor = makeEditor();
  const pending = editor.open({ type: 'image/png' });
  await new Promise((resolve) => setImmediate(resolve));
  editor.element('photoCancel').dispatch('click');
  assert.equal(await pending, null);
  assert.equal(editor.bitmap.closed, true);
  await assert.rejects(editor.open({ type: 'image/gif' }), /JPEGかPNG/);
});
