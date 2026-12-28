'use strict';
// v2.2.2 の K20: 列を追加する欄を列の並びより上に置き、テーブルでは、追加した列の名前の欄を選択した状態にする。
// 続けて追加してもボタンの位置が動かないことは、tools/shoot-app.js の --only=item-editing（K20）で確認する。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign(T.actions.createDesign('顧客管理', 'kintone'));
  const $ = (sel) => app.document.querySelector(sel);
  const click = (el) => el.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const before = (a, b) => !!(a.compareDocumentPosition(b) & app.window.Node.DOCUMENT_POSITION_FOLLOWING);
  const add = () => T.actions.addPart(T.ui.designId, T.currentScreen().id, 'table', { x: 0, y: 80 });
  return { app, T, $, click, before, add };
}
const ADD = '#side-settings [data-action="tb-col-add"]';
const NAME = '#side-settings [data-tb="col.name"]';

for (const where of ['画面のテーブル', '項目一覧のテーブル']) {
  test(`${where}: ボタンは列の並びより上にあり、追加した列の名前の全部の文字を選択する`, async (t) => {
    const { app, T, $, click, before, add } = await boot(t);
    const pid = add();
    const item = () => T.currentDesign().items[0];
    if (where === '画面のテーブル') T.selectPart(pid);
    else T.selectItem(item().id);
    const n = item().props.columns.length;
    for (let i = 1; i <= 2; i++) {
      assert.ok(before($(ADD), $('#side-settings [data-action="tb-col"]')), '列の並びより上');
      click($(ADD));
      const el = $(NAME);
      assert.equal(app.document.activeElement, el);
      assert.deepEqual([el.value, el.selectionStart, el.selectionEnd], [`列 ${n + i}`, 0, `列 ${n + i}`.length]);
    }
    assert.equal(item().props.columns.length, n + 2);
  });
}

test('レコード一覧と関連レコード一覧: 列を追加する欄も、列の並びより上に置く', async (t) => {
  const { T, $, before, add } = await boot(t);
  T.actions.addItem(T.ui.designId, 'text1');
  const pid = add();
  T.actions.setTableKind(T.ui.designId, T.currentScreen().id, pid, 'records');
  T.selectPart(pid);
  assert.ok(before($('#side-settings [data-tb="addCol"]'), $('#side-settings [data-action="tb-col"]')));
  T.actions.setTableKind(T.ui.designId, T.currentScreen().id, pid, 'related');
  T.actions.updatePart(T.ui.designId, T.currentScreen().id, pid, { props: { db: { designId: null, name: '受注管理', free: true }, columns: [{ id: 'c1', ref: { itemId: null, name: '受注番号' } }] } });
  assert.ok(before($('#side-settings [data-tb="addColName"]'), $('#side-settings [data-action="tb-col"]')));
});
