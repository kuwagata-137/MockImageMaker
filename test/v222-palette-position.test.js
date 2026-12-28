'use strict';
// v2.2.2 の K40: アイテムを置いて「データベースの項目」の行が増えた時に、アイテム一覧の見える位置を保つ。
// jsdom では位置が取れないため、アイテムの組の上の端の身代わりを入れる。実際の位置は tools/shoot-app.js の --only=item-editing（K40）で確認する。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const ROW = 31;

async function boot(t) {
  const app = bootApp();
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign(T.actions.createDesign('顧客管理', 'kintone'));
  Object.defineProperty(app.window.HTMLElement.prototype, 'offsetTop', { configurable: true, get() {
    if (!this.matches('#side-box .pal-group:not(.items)')) return 0;
    return 40 + app.document.querySelectorAll('#side-box .pal-group.items .pal-item').length * ROW;
  } });
  const box = app.document.querySelector('#side-box');
  const click = (sel) => app.document.querySelector(sel).dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const placeDate = () => T.actions.addPart(T.ui.designId, T.currentScreen().id, 'date', { x: 0, y: 80 });
  return { app, T, box, click, placeDate };
}

test('項目が増えた高さだけスクロール位置を進め、元に戻すと戻す', async (t) => {
  const { T, box, placeDate } = await boot(t);
  placeDate();
  box.scrollTop = 200;
  placeDate();
  assert.equal(box.scrollTop, 200 + ROW);
  placeDate();
  assert.equal(box.scrollTop, 200 + ROW * 2);
  T.store.undo();
  assert.equal(box.scrollTop, 200 + ROW);
});

test('組の開閉と検索で高さが変わる時と、項目が増えない時は、位置を変えない', async (t) => {
  const { app, T, box, click, placeDate } = await boot(t);
  placeDate();
  placeDate();
  box.scrollTop = 200;
  click('#side-box [data-action="toggle-palette"][data-id="items"]');
  assert.equal(box.scrollTop, 200);
  click('#side-box [data-action="toggle-palette"][data-id="items"]');
  assert.equal(box.scrollTop, 200);
  T.actions.addPart(T.ui.designId, T.currentScreen().id, 'heading', { x: 0, y: 300 });
  assert.equal(box.scrollTop, 200);
  assert.ok(app.document.querySelector('#side-box .pal-item'));
});
