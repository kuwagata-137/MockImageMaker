'use strict';
// v2.2.2 の K10・K31: 項目一覧の［＋ 項目を追加する ▾］のメニューの位置とキー操作。
// 実際の幅での位置は、tools/shoot-app.js の --only=item-editing で確認する（jsdom では大きさが取れないため、ここでは大きさの身代わりを入れる）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign(T.actions.createDesign('顧客管理', 'kintone'));
  T.runCommand('openItems');
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const active = () => app.document.activeElement;
  return {
    app, T, $, $$, active,
    opener: () => $('#db-view [data-action="add-item-menu"]'),
    rows: () => $$('#db-view .pop-menu [role="menuitem"]'),
    click: (el) => el.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true })),
    key: (k) => {
      const e = new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      (active() || app.document.body).dispatchEvent(e);
      return e;
    },
  };
}
// 要素の大きさの身代わり（メニューは 200×400、ボタンは buttonRect）
function fakeSizes(app, buttonRect) {
  const P = app.window.HTMLElement.prototype;
  const rect = P.getBoundingClientRect;
  P.getBoundingClientRect = function () {
    if (this.dataset && this.dataset.action === 'add-item-menu' && this.closest('#db-view')) {
      const { left, top } = buttonRect;
      return { left, top, right: left + 130, bottom: top + 30, width: 130, height: 30, x: left, y: top };
    }
    return rect.call(this);
  };
  Object.defineProperty(P, 'offsetWidth', { configurable: true, get() { return this.classList.contains('add-item-pop') ? 200 : 0; } });
  Object.defineProperty(P, 'offsetHeight', { configurable: true, get() { return this.classList.contains('add-item-pop') ? 400 : 0; } });
}
const placeOf = (el) => [parseInt(el.style.left, 10), parseInt(el.style.top, 10)];

test('K10: メニューは、ボタンの直下に左をそろえて開く。右の端では内側に寄せ、下の端では高さを縮める', async (t) => {
  const { app, T, $, click, opener } = await boot(t);
  const at = { left: 120, top: 100 };
  fakeSizes(app, at);
  click(opener());
  assert.deepEqual(placeOf($('#db-view .pop-menu')), [120, 134]);
  click(opener());
  assert.equal($('#db-view .pop-menu'), null, 'もう一度押すと閉じる');
  at.left = app.window.innerWidth - 60;
  click(opener());
  assert.equal(placeOf($('#db-view .pop-menu'))[0], app.window.innerWidth - 208, '右の端からはみ出さない');
  click(opener());
  Object.assign(at, { left: 120, top: 300 });
  T.runCommand('addItemMenu');
  const menu = $('#db-view .pop-menu');
  assert.equal(placeOf(menu)[1], 334);
  assert.equal(parseInt(menu.style.maxHeight, 10), app.window.innerHeight - 334 - 8, '下の端までの高さに収め、メニューの中をスクロールする');
});

test('K10: ボタンの行を、項目の数と説明文から分けるため、項目が増えてもボタンの位置が動かない', async (t) => {
  const { $, opener } = await boot(t);
  const row = opener().parentElement;
  assert.equal(row.firstElementChild, opener(), 'ボタンは行の先頭に置く');
  assert.equal(row.querySelector('.view-count'), null, '項目の数は、ほかの行に書く');
  assert.ok($('#db-view .itable-head .view-count'));
});

test('K31: 開くと最初の行を選ぶ。↑↓・Home・End で移動し、Enter で追加する', async (t) => {
  const { T, active, rows, key, opener } = await boot(t);
  opener().focus();
  opener().click();
  assert.equal(active(), rows()[0]);
  assert.equal(key('ArrowDown').defaultPrevented, true);
  assert.equal(active(), rows()[1]);
  key('ArrowUp');
  key('ArrowUp');
  assert.equal(active(), rows().at(-1), '最初の行の上は、最後の行');
  key('ArrowDown');
  assert.equal(active(), rows()[0]);
  key('End');
  assert.equal(active(), rows().at(-1));
  key('Home');
  key('ArrowDown');
  const type = active().dataset.type;
  assert.equal(key('Enter').defaultPrevented, false, 'Enter は、ブラウザがボタンを押す動作に任せる');
  active().click();
  assert.equal(T.currentDesign().items.at(-1).type, type);
  assert.equal(T.ui.addItemMenu, false);
});

test('K31: Esc で閉じてボタンへ戻る。Tab でも閉じる', async (t) => {
  const { T, active, key, opener } = await boot(t);
  T.runCommand('addItemMenu');
  key('Escape');
  assert.equal(T.ui.addItemMenu, false);
  assert.equal(active(), opener());
  T.runCommand('addItemMenu');
  assert.equal(key('Tab').defaultPrevented, false, '次の欄への移動は、ブラウザに任せる');
  assert.equal(T.ui.addItemMenu, false);
  assert.equal(active(), opener());
});
