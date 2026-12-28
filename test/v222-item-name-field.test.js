'use strict';
// v2.2.2 の K9・K19: 項目を追加した直後の項目名の欄と、項目名を変えた時の右のパネルの見出し。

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
  };
}

test('K9: 項目を追加した直後に、項目名の欄を選択した状態にする', async (t) => {
  const { app, T, $, active, rows, click, opener } = await boot(t);
  const add = (type) => {
    click(opener());
    click(rows().find((b) => b.dataset.type === type));
  };
  const nameField = () => $('#side-settings [data-pf="label"]');
  const selected = () => [active() === nameField(), nameField().selectionStart, nameField().selectionEnd, nameField().value.length];
  for (const type of ['text1', 'date', 'table']) {
    add(type);
    const [on, a, b, n] = selected();
    assert.ok(on && n > 0 && a === 0 && b === n, `${type}: 項目名の全部の文字を選択する`);
  }
  // 項目の設定の区分を閉じていても、その時だけ開いて選択する（開閉の記録は変えない）
  T.runCommand('toggleSettingFold', 'itemOnly');
  add('number');
  assert.equal(active(), nameField());
  assert.equal(nameField().closest('details').open, true);
  assert.equal(T.panelPrefs.folds.itemOnly, false);
  // 画面にアイテムを置いた時は、今までどおり項目名の欄に移らない
  app.document.activeElement.blur();
  T.runCommand('openScreenPanel');
  click($('#side-box .pal-btn[data-type="text1"]'));
  assert.ok(T.ui.partId, 'アイテムを置いて選んだ');
  assert.notEqual(active(), nameField());
});

test('K19: 項目名を変えると、右のパネルの見出しも変わる', async (t) => {
  const { app, T, $ } = await boot(t);
  const id = T.actions.addItem(T.ui.designId, 'text1');
  T.selectItem(id);
  const title = () => $('#side-settings .panel-title').textContent;
  assert.equal(title(), '選んだ項目の設定（項目名）');
  const el = $('#side-settings [data-pf="label"]');
  el.focus();
  el.value = '顧客名 <A&B>';
  el.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  assert.equal(title(), '選んだ項目の設定（顧客名 <A&B>）');
  assert.equal($('#side-settings [data-pf="label"]'), el, '入力中の欄は作り直さない');
  T.store.undo();
  assert.equal(title(), '選んだ項目の設定（項目名）');
});
