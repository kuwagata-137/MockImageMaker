'use strict';
// v2.3.1 の B9（質問 q225 の答え「案A ボタンを表示する」）: 項目一覧（データベースの項目）の下に、直前に追加した種類と同じ種類の項目を追加する
// ボタン［＋ 同じ種類の項目を追加する（数値）］を表示する。追加した後の動作は、［＋ 項目を追加する］のメニューから追加した時と同じ
// （追加した行を選び、右のパネルの項目名の欄を、全部の文字を選択した状態にする）。項目名の欄の Enter では追加しない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  api.runCommand('openItems');
  const items = () => JSON.parse(JSON.stringify(api.currentDesign().items.map((it) => it.type)));
  const same = () => $('#db-view [data-action="add-item"][data-same]');
  const addByMenu = (type) => { $('#db-view [data-action="add-item-menu"]').click(); $(`#db-view .add-item-pop [data-type="${type}"]`).click(); };
  const field = () => $('#side-settings [data-pf="label"]');
  return { app, api, $, id, items, same, addByMenu, field };
}

test('項目を追加する前は、ボタンを表示しない。メニューから「数値」を追加すると、項目一覧の下に［＋ 同じ種類の項目を追加する（数値）］を表示する', async (t) => {
  const { $, same, addByMenu } = await boot(t);
  assert.equal(same(), null);
  addByMenu('number');
  assert.equal(same().textContent.trim(), '＋ 同じ種類の項目を追加する（数値）');
  assert.equal(same().dataset.type, 'number');
  assert.ok($('#db-view .itable table').compareDocumentPosition(same()) & 4, '表の下に置く');
  assert.match($('#db-view .item-more').textContent, /最後に追加した項目と同じ種類の項目を、1 回で追加します。/);
  addByMenu('date');
  assert.equal(same().textContent.trim(), '＋ 同じ種類の項目を追加する（日付）', '最後に追加した種類に合わせる');
});

test('ボタンを押すと、同じ種類の項目を 1 個追加し、追加した行を選んで、項目名の欄を全部の文字を選択した状態にする（メニューから追加した時と同じ）', async (t) => {
  const { app, api, items, same, addByMenu, field } = await boot(t);
  addByMenu('number');
  const after = (label) => {
    const el = field();
    assert.equal(app.document.activeElement, el, label);
    assert.deepEqual([el.value, el.selectionStart, el.selectionEnd], ['項目名', 0, 3], label);
    assert.equal(api.ui.itemId, api.currentDesign().items.at(-1).id, label);
  };
  after('メニューから追加した時');
  same().click();
  assert.deepEqual(items(), ['number', 'number']);
  after('ボタンで追加した時');
  same().click();
  assert.deepEqual(items(), ['number', 'number', 'number']);
  api.runCommand('undo');
  assert.deepEqual(items(), ['number', 'number'], '1 回の元に戻すで、1 個だけ戻る');
});

test('項目名の欄の Enter では、項目を追加しない。ほかの画面設計を開いた時は、ボタンを表示しない', async (t) => {
  const { app, api, items, same, addByMenu, field } = await boot(t);
  addByMenu('number');
  field().dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.deepEqual(items(), ['number']);
  api.openDesign(api.actions.createDesign('備品の貸出', 'kintone'));
  api.runCommand('openItems');
  assert.equal(same(), null);
});

// 段階監査の指摘: 項目が多い時に、ボタンが表示の範囲のすぐ下になり、追加のたびにスクロールが必要だった
test('追加した後、追加した行と［＋ 同じ種類の項目を追加する］の行の両方が見える位置へスクロールする。フォーカスは項目名の欄のまま', async (t) => {
  const { app, $, same, addByMenu, field } = await boot(t);
  const seen = [];
  app.window.Element.prototype.scrollIntoView = function scrollIntoView(opt) { seen.push([this.matches('#db-view tr.sel') ? '追加した行' : this.matches('#db-view .item-more') ? 'ボタンの行' : this.tagName, opt && opt.block]); };
  addByMenu('number');
  assert.deepEqual(seen.slice(-2), [['追加した行', 'nearest'], ['ボタンの行', 'nearest']]);
  seen.length = 0;
  same().click();
  assert.deepEqual(seen.slice(-2), [['追加した行', 'nearest'], ['ボタンの行', 'nearest']]);
  assert.ok($('#db-view .item-more').contains(same()));
  assert.equal(app.document.activeElement, field());
});
