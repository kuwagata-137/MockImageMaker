'use strict';
// v2.2.0 段階 3: 設定一括変更（いくつか選んだ時に、必須・項目名の位置・表示対象をまとめて変更する）のテスト。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, systemState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

async function boot(t, state = sampleState()) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state) } });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  await tick();
  const $ = (sel) => app.document.querySelector(sel);
  const part = (id) => T.currentScreen().parts.find((p) => p.id === id);
  const item = (id) => T.currentDesign().items.find((x) => x.id === id);
  return {
    app, T, $, part, item,
    $$: (sel) => [...app.document.querySelectorAll(sel)],
    select: (...ids) => { T.ui.sel = ids.map((id) => ({ k: 'p', id })); T.runCommand('showSettingsTab'); T.updateEditor(); },
    bulk: (k) => $(`#side-settings [data-bulk="${k}"]`),
    note: (k) => $(`#side-settings [data-bulk-note="${k}"]`).textContent,
    pick: (el, on = true) => { el.checked = on; el.dispatchEvent(new app.window.Event('change', { bubbles: true })); },
    undoCount: () => { let n = 0; while (T.store.canUndo()) { T.store.undo(); n++; } return n; },
  };
}

test('必須: 値が違う時は「複数の値」と表示し、変更すると選んだ項目を全部同じにする。1 回で元に戻せる', async (t) => {
  const { T, select, bulk, note, pick, item, undoCount } = await boot(t);
  const before = JSON.stringify(plain(T.currentDesign().items));
  select('p1', 'p2', 'p3');
  assert.equal(bulk('required').indeterminate, true);
  assert.match(note('required'), /複数の値/);
  assert.match(note('required'), /3 個に適用/);
  pick(bulk('required'));
  assert.deepEqual(['i1', 'i2', 'i3'].map((id) => item(id).required), [true, true, true]);
  assert.deepEqual([bulk('required').indeterminate, bulk('required').checked], [false, true]);
  assert.doesNotMatch(note('required'), /複数の値/);
  assert.equal(T.ui.sel.length, 3, '選んだまま');
  pick(bulk('required'), false);
  assert.deepEqual(['i1', 'i2', 'i3'].map((id) => item(id).required), [false, false, false]);
  assert.equal(undoCount(), 2, '1 回の変更ごとに 1 回で元に戻る');
  assert.equal(JSON.stringify(plain(T.currentDesign().items)), before);
});

test('項目名の位置: 値が違う時は、どちらも選ばない形で「複数の値」と表示する', async (t) => {
  const { T, $$, select, note, pick, part } = await boot(t);
  T.actions.updatePart('d1', 's1', 'p2', { labelPos: 'left' });
  select('p1', 'p2');
  const radios = () => $$('#side-settings [data-bulk="labelPos"]');
  assert.deepEqual(radios().map((r) => [r.value, r.checked]), [['top', false], ['left', false]]);
  assert.match(note('labelPos'), /複数の値/);
  pick(radios()[1]);
  assert.deepEqual(['p1', 'p2', 'p3'].map((id) => part(id).labelPos), ['left', 'left', 'top'], '選んでいないアイテムは変えない');
  assert.deepEqual(radios().map((r) => r.checked), [false, true]);
});

test('設定を持たないアイテムが混ざる時は、持つ物だけを変え、何個に適用するかを表示する', async (t) => {
  const { T, select, bulk, note, pick, item, part } = await boot(t);
  const button = T.actions.addPart('d1', 's1', 'button', { x: 40, y: 500 });
  select('p2', 'p3', button);
  assert.match(note('required'), /選んだアイテム 3 個のうち、2 個に適用/);
  assert.match(note('labelPos'), /3 個のうち、2 個に適用/);
  assert.match(note('viewers'), /3 個に適用/);
  const before = JSON.stringify(part(button));
  pick(bulk('required'));
  assert.deepEqual([item('i2').required, item('i3').required], [true, true]);
  assert.equal(JSON.stringify(part(button)), before);
  const heading = T.actions.addPart('d1', 's1', 'heading', { x: 40, y: 600 });
  select(button, heading);
  assert.equal(bulk('required').disabled, true);
  assert.match(note('required'), /ありません/);
});

test('取り込んだ項目の必須は、元の画面設計の設定なので変えない', async (t) => {
  const { T, select, bulk, note, pick } = await boot(t);
  T.openDesign('d2');
  const sid = T.currentScreen().id;
  const linked = T.actions.addItemPart('d2', sid, 'o1', { x: 40, y: 80 });
  const own = T.actions.addPart('d2', sid, 'number', { x: 40, y: 200 });
  select(linked, own);
  assert.match(note('required'), /2 個のうち、1 個に適用/);
  pick(bulk('required'));
  assert.deepEqual(plain(T.currentDesign().items.map((x) => x.required)), [false, true]);
});

test('表示対象: 役割ごとに、まとめて付け外しする。ほかの役割は変えない', async (t) => {
  const { T, $$, select, note, pick, part, undoCount } = await boot(t, systemState());
  T.actions.updatePart('d1', 's1', 'p1', { viewers: ['上長'] });
  T.actions.updatePart('d1', 's1', 'p2', { viewers: ['営業', '課長'] });
  select('p1', 'p2');
  const box = (name) => $$('#side-settings [data-bulk="viewers"]').find((x) => x.value === name);
  assert.deepEqual($$('#side-settings [data-bulk="viewers"]').map((x) => x.value), ['営業', '上長', '課長']);
  assert.deepEqual(['営業', '上長', '課長'].map((n) => box(n).indeterminate), [true, true, true]);
  assert.match(note('viewers'), /複数の値/);
  pick(box('営業'));
  assert.deepEqual([plain(part('p1').viewers), plain(part('p2').viewers)], [['営業', '上長'], ['営業', '課長']]);
  assert.deepEqual([box('営業').checked, box('営業').indeterminate, box('上長').indeterminate], [true, false, true]);
  pick(box('営業'), false);
  assert.deepEqual([plain(part('p1').viewers), plain(part('p2').viewers)], [['上長'], ['課長']]);
  assert.equal(undoCount(), 4);
});

test('今までの操作（配置・大きさをそろえる・番号・まとめて削除する）は全部残る。吹き出しだけを選んだ時は、設定の区分を表示しない', async (t) => {
  const { T, $, $$, select, app } = await boot(t);
  select('p1', 'p2', 'p3');
  for (const a of ['align-left', 'align-hcenter', 'align-right', 'align-top', 'align-vcenter', 'align-bottom', 'same-width', 'same-height', 'distribute-h', 'distribute-v', 'number-on', 'number-off', 'delete-many']) {
    assert.ok($(`#side-settings [data-action="${a}"]`), a);
  }
  assert.equal($$('#side-settings [data-fold-key="multiSize"] button').length, 2);
  const c2 = T.actions.addCallout('d1', 's1', { x: 1300, y: 300 }, null);
  T.ui.sel = [{ k: 'c', id: 'k1' }, { k: 'c', id: c2 }];
  T.updateEditor();
  assert.equal($('#side-settings [data-fold-key="multiSettings"]'), null);
  assert.ok(app);
});

test('前の版を見ている間は、まとめて変更できない', async (t) => {
  const { T, $$, select } = await boot(t);
  T.actions.addRevision('d1', { day: '2026-12-22', note: '' });
  T.startViewRevision(T.currentDesign().revisions[0].id);
  select('p1', 'p2');
  assert.ok($$('#side-settings [data-bulk]').length);
  assert.ok($$('#side-settings [data-bulk]').every((x) => x.disabled));
});

test('変更範囲の説明: 1 個を選んだ時と同じ言葉で、必須はどの画面でも同じこと、表示対象はチェックしない時は全員に表示することを書く', async (t) => {
  const { select, bulk } = await boot(t);
  select('p1', 'p2');
  assert.match(bulk('required').closest('.field').textContent, /どの画面でも同じ/);
  const texts = [...bulk('required').closest('.fold-body').querySelectorAll('.field')].map((e) => e.textContent);
  assert.match(texts.at(-1), /どれもチェックしない時は、全員に表示します。/);
});
