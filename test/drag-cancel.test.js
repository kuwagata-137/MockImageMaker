'use strict';
// v2.2.0 段階 3 の再確認の指摘: ドラッグの取り消し（放した操作が伝わらない時・フォーカスを失った時・Esc）と、吹き出しと一緒の貼り付けのテスト。
// 全部の種類のドラッグは、本物のマウスで確かめる（tools/shoot-app-editing-release.js）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { systemState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

async function boot(t) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(systemState()) } });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  await tick();
  const $ = (sel) => app.document.querySelector(sel);
  const fire = (el, type, x, y, buttons, init = {}) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y, ...init }));
  return {
    app, T, $, fire,
    esc: () => app.document.body.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    blur: () => app.window.dispatchEvent(new app.window.Event('blur')),
    // el を押して (dx, dy) だけ動かす（放さない）
    drag: (el, dx, dy) => { fire(el, 'mousedown', 300, 300, 1); fire(app.document, 'mousemove', 300 + dx, 300 + dy, 1); },
    move: (x, y, buttons) => fire(app.document, 'mousemove', x, y, buttons),
    data: () => JSON.stringify(plain(T.store.state)),
  };
}

test('放した操作が伝わらない時: ボタンを押していない動きが来たら取り消し、保存も履歴もしない。次のドラッグは普通に動く', async (t) => {
  const b = await boot(t);
  const el = () => b.$('#stage .part[data-part-id="p2"]');
  const [before, left] = [b.data(), el().style.left];
  b.drag(el(), 160, 80);
  assert.notEqual(el().style.left, left);
  b.move(480, 400, 0);
  assert.equal(el().style.left, left, '元の位置に戻る');
  b.move(600, 500, 0);
  b.move(640, 520, 1);
  assert.equal(el().style.left, left, '付いてこない');
  assert.deepEqual([b.data(), b.T.store.canUndo(), b.app.document.body.className], [before, false, '']);
  b.drag(el(), 160, 80);
  b.fire(b.app.document, 'mouseup', 460, 380, 0);
  assert.equal(b.T.store.canUndo(), true);
});

test('フォーカスを失った時: 押したままでも取り消し、その後に放した時の click は 1 回だけ止める。次に押した時の click は止めない', async (t) => {
  const b = await boot(t);
  const n = b.T.currentScreen().parts.length;
  b.$('[data-action="toggle-item-list"]').click();
  const btn = () => b.$('.pal-btn[data-type="number"]');
  const press = () => { b.fire(btn(), 'mousedown', 100, 100, 1); };
  const release = () => { b.fire(btn(), 'mouseup', 100, 100, 0); btn().click(); };
  press();
  b.move(400, 300, 1);
  assert.ok(b.$('.place-ghost'));
  b.blur();
  assert.equal(b.$('.place-ghost'), null);
  release();
  assert.equal(b.T.currentScreen().parts.length, n, '放した時の click では追加しない');
  await tick();
  press();
  b.blur();
  press(); // 前の押しは、ウィンドウの外で放した（click が来なかった）
  release();
  assert.equal(b.T.currentScreen().parts.length, n + 1, '次に押した時は、今までどおり追加する');
});

test('Esc: 画面設計の高さの変更と、吹き出しの線の先のドラッグも取り消す', async (t) => {
  const b = await boot(t);
  const before = b.data();
  b.drag(b.$('[data-drag="resize"]'), 0, 200);
  assert.match(b.$('.screen-size').textContent, /1280 × 1000/);
  b.esc();
  assert.match(b.$('.screen-size').textContent, /1280 × 800/);
  b.move(300, 700, 1);
  b.fire(b.app.document, 'mouseup', 300, 700, 0);
  assert.deepEqual([b.data(), b.T.store.canUndo()], [before, false]);
  b.T.ui.sel = [{ k: 'c', id: 'k1' }];
  b.T.updateEditor();
  b.drag(b.$('[data-co-handle="k1"]'), 60, 60);
  assert.equal(b.app.document.body.classList.contains('linking'), true);
  b.esc();
  b.move(500, 500, 1);
  b.fire(b.app.document, 'mouseup', 500, 500, 0);
  assert.deepEqual([b.data(), b.app.document.body.className], [before, '']);
});

test('右のパネルの幅・縮小画像の並べ替え・スイムレーン図の工程も、放した操作が伝わらない時は元に戻す', async (t) => {
  const b = await boot(t);
  const before = b.data();
  const w = b.$('#side-panel').style.width;
  b.drag(b.$('#side-grip'), -40, 0);
  assert.notEqual(b.$('#side-panel').style.width, w);
  b.move(200, 300, 0);
  assert.deepEqual([b.$('#side-panel').style.width, b.app.document.body.className], [w, '']);
  b.drag(b.$('#screen-list .sl-item[data-id="s1"]'), 90, 0);
  assert.ok(b.$('#screen-list .dragging'));
  b.move(400, 300, 0);
  assert.deepEqual([b.$('#screen-list .dragging'), b.app.document.body.className], [null, '']);
  b.T.openSystem('y1', { panel: 'swimlane' });
  const step = () => b.$('#sys-swim .mnode.sw[data-node="w:w2"]');
  const left = step().style.left;
  b.drag(step(), 80, 0);
  b.move(420, 300, 0);
  assert.deepEqual([step().style.left, b.app.document.body.className, b.data()], [left, '', before]);
});

test('吹き出しと一緒の貼り付け: アイテムの枠の左上を右クリックした位置に合わせ、吹き出しは別に収める。吹き出しだけの時は、吹き出しの枠を合わせる', async (t) => {
  const { app, T, $ } = await boot(t);
  const paste = (sel, x, y) => {
    T.ui.sel = sel;
    T.updateEditor();
    T.runCommand('copyPart');
    $('#stage .screen').dispatchEvent(new app.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x * T.ui.zoom, clientY: y * T.ui.zoom }));
    $('.ctx-menu [data-action="paste-part-here"]').click();
    const s = T.currentScreen();
    return plain([s.parts.at(-1), s.callouts.at(-1)].map((o) => [o.x, o.y]));
  };
  const co = plain(T.currentScreen().callouts[0]); // (1300, 100)。画面設計の右の外
  const [p, c] = paste([{ k: 'p', id: 'p2' }, { k: 'c', id: 'k1' }], 800, 600);
  assert.deepEqual(p, [800, 600], '右の外の吹き出しがあっても、アイテムは押した位置');
  assert.ok(c[0] > co.x && c[0] + co.w <= 1280 + 480, `吹き出しは置ける範囲の内側（${c}）`);
  assert.equal(c[1], co.y + 600 - 152, '縦は、アイテムと同じだけ動かす');
  assert.deepEqual(paste([{ k: 'c', id: 'k1' }], 400, 304)[1], [400, 304], '吹き出しだけ');
});
