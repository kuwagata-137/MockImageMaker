'use strict';
// v2.2.2 の K6: アイテム検索で一致した言葉（レコード一覧・関連レコード一覧・かんばん・テーブル・明細）と同じ種類の表を置く。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, plain } = require('./ai-fixtures');

async function boot(t) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) } });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  const $ = (sel) => app.document.querySelector(sel);
  $('[data-action="toggle-item-list"]').click();
  // 検索して、アイテム一覧の「表」を押して置く。戻り値は、検索で表示した言葉と、置いた表
  const place = (text) => {
    const el = $('#pal-search');
    el.value = text;
    el.dispatchEvent(new app.window.InputEvent('input', { bubbles: true }));
    const btn = $('#side-box .pal-btn[data-type="table"]');
    const word = btn.querySelector('.pal-by') ? btn.querySelector('.pal-by').textContent : '';
    btn.click();
    return { word, part: T.currentScreen().parts.find((p) => p.id === T.ui.partId) };
  };
  return { app, T, $, place };
}
const kindOf = (p) => [p.tableKind, p.props && p.props.display === 'kanban' ? 'kanban' : 'table'];

test('検索で一致した言葉の種類の表を置く', async (t) => {
  const { place } = await boot(t);
  for (const [text, word, kind] of [
    ['レコード一覧', 'レコード一覧', ['records', 'table']],
    ['れこーど', 'レコード一覧', ['records', 'table']],
    ['関連', '関連レコード一覧', ['related', 'table']],
    ['かんばん', 'かんばん', ['records', 'kanban']],
    ['テーブル', 'テーブル', ['subtable', 'table']],
    ['明細', '明細', ['subtable', 'table']],
    ['表', '', ['subtable', 'table']],
    ['', '', ['subtable', 'table']],
  ]) {
    const got = place(text);
    assert.equal(got.word, word, `「${text}」で表示する言葉`);
    assert.deepEqual(plain(kindOf(got.part)), kind, `「${text}」で置く表`);
  }
});

test('レコード一覧を置いた時は、項目「明細」を作らない。1 回の「元に戻す」で、置く前に戻る', async (t) => {
  const { T, place } = await boot(t);
  const before = plain([T.currentDesign().items, T.currentScreen().parts]);
  for (const text of ['レコード一覧', 'かんばん', '関連']) {
    const { part } = place(text);
    assert.equal(part.itemId, undefined);
    assert.deepEqual(plain(T.currentDesign().items), before[0], `${text}: 項目一覧は変わらない`);
    assert.equal(T.ui.sel.length, 1, '置いた表を選ぶ');
    T.store.undo();
    assert.deepEqual(plain([T.currentDesign().items, T.currentScreen().parts]), before, `${text}: 1 回で戻る`);
  }
  assert.equal(T.store.canUndo(), false);
});

test('ほかのアイテムと、項目一覧の表を置く時は、検索の言葉で種類を変えない', async (t) => {
  const { app, T, $, place } = await boot(t);
  const { part } = place('明細');
  const itemId = part.itemId;
  T.actions.updateItem('d1', itemId, { label: 'レコード一覧の明細' });
  T.store.commit((s) => { const sc = s.designs.find((d) => d.id === 'd1').screens[0]; sc.parts = sc.parts.filter((p) => p.itemId !== itemId); });
  const el = $('#pal-search');
  el.value = 'レコード一覧';
  el.dispatchEvent(new app.window.InputEvent('input', { bubbles: true }));
  $(`#side-box .pal-item[data-item-id="${itemId}"]`).click();
  const put = T.currentScreen().parts.find((p) => p.id === T.ui.partId);
  assert.deepEqual([put.itemId, put.tableKind], [itemId, 'subtable']);
});
