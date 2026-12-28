'use strict';
// v2.2.2 の K7: 表の右の列が幅に収まらない時に、表示されない列の数を右のパネルに書く。
// jsdom では描いた幅が取れないため、見出しのセルと表の枠の位置の身代わりを入れる。実際の幅は tools/shoot-app.js の --only=item-editing（K7）で確認する。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const COL = 100; // 身代わりの列の幅

async function boot(t, kind = 'records') {
  const app = bootApp();
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign(T.actions.createDesign('顧客管理', 'kintone'));
  const d = () => T.currentDesign();
  const names = ['番号', '顧客名', '担当', '住所', '電話', '備考'];
  const ids = names.map((label) => { const id = T.actions.addItem(d().id, 'text1'); T.actions.updateItem(d().id, id, { label }); return id; });
  const wrap = { w: 640 }; // 表の枠の幅
  const P = app.window.HTMLElement.prototype;
  const old = P.getBoundingClientRect;
  P.getBoundingClientRect = function () {
    const box = (left, w) => ({ left, right: left + w, top: 0, bottom: 34, width: w, height: 34, x: left, y: 0 });
    if (this.matches('#stage .ptbl-wrap')) return box(0, wrap.w);
    if (this.matches('#stage .ptbl th')) return box([...this.parentElement.children].indexOf(this) * COL, COL);
    return old.call(this);
  };
  const pid = T.actions.addPart(d().id, T.currentScreen().id, 'table', { x: 0, y: 80 });
  if (kind !== 'subtable') {
    T.actions.setTableKind(d().id, T.currentScreen().id, pid, kind);
    T.actions.updatePart(d().id, T.currentScreen().id, pid, { props: { columns: names.map((name, i) => ({ id: 'c' + i, ref: { itemId: ids[i], name } })) } });
  }
  const show = (w) => { wrap.w = w; T.selectPart(null); T.selectPart(pid); };
  const note = () => app.document.querySelector('#tb-hidden-cols').textContent;
  return { app, T, pid, show, note, d, wrap };
}

test('レコード一覧: 幅の外にある列の数を書く。途中で切れる列は、名前を書く。全部が見える時は何も書かない', async (t) => {
  const { show, note } = await boot(t);
  // 1 列目は書類の印の列なので、列 n の右端は (n + 1) × 100
  show(700);
  assert.equal(note(), '');
  show(400);
  assert.equal(note(), '右の 3 列は、画面設計と出力では表示されません。');
  show(450);
  assert.equal(note(), '「住所」の列は、途中で切れます。右の 2 列は、画面設計と出力では表示されません。');
  show(650);
  assert.equal(note(), '「備考」の列は、途中で切れます。');
});

test('列の数を減らすと、すぐに書き直す。かんばんでは書かない', async (t) => {
  const { app, T, pid, show, note, d } = await boot(t);
  show(400);
  app.document.querySelector('#side-settings [data-action="tb-col-del"]').click();
  assert.equal(note(), '右の 2 列は、画面設計と出力では表示されません。');
  T.actions.updatePart(d().id, T.currentScreen().id, pid, { props: { display: 'kanban' } });
  assert.equal(note(), '');
});

test('幅の欄を変えた時（右のパネルを作り直さない変更）も書き直す', async (t) => {
  const { app, T, show, note, wrap } = await boot(t);
  show(700);
  app.document.querySelector('#side-settings [data-action="tb-col"]').click();
  const el = app.document.querySelector('#side-settings [data-tb="width"]');
  wrap.w = 500; // 列を広げた結果、右の 2 列が外へ出たことの身代わり
  el.value = '240';
  el.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  assert.equal(app.document.querySelector('#side-settings [data-tb="width"]'), el);
  assert.equal(note(), '右の 2 列は、画面設計と出力では表示されません。');
  assert.ok(T.ui.partId);
});

test('テーブルにも書く。点検の行は増やさない', async (t) => {
  const { T, show, note } = await boot(t, 'subtable');
  show(700);
  assert.equal(note(), '');
  const n = T.currentPart().props.columns.length;
  const rows = T.designCheckRows(T.store.state, T.currentDesign()).length;
  show(100);
  assert.equal(note(), `右の ${n - 1} 列は、画面設計と出力では表示されません。`);
  assert.equal(T.designCheckRows(T.store.state, T.currentDesign()).length, rows);
});
