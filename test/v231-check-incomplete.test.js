'use strict';
// v2.3.1 の A7: 画面設計点検に、種類「設定が途中の項目とアイテム」を追加する。表示するのは、検索に使う元の項目を選んでいないルックアップと、
// 列のないレコード一覧の 2 種類だけ（絞り込む項目のない絞り込み欄は追加しない）。AI のツール check_design には、並び incomplete を追加する
// （今ある欄は変えない）。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { screen, item, ipart, design, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const table = (id, columns) => ({ id, type: 'table', tableKind: 'records', x: 32, y: 200, w: 800, h: 200, no: 4, label: '顧客の一覧', labelPos: 'top', sample: '', placeholder: '',
  props: { columns, sort: '', perPage: '20', limit: '5', db: { designId: null, name: '', free: false }, cond: { from: { itemId: null, name: '' }, to: { itemId: null, name: '' } } }, view: { rows: 3 } });
const lookup = (key) => ({ db: { designId: 'd2', name: '', free: false }, key, copies: [] });
function state({ key = { itemId: null, name: '' }, columns = [] } = {}) {
  return {
    schemaVersion: 2, settings: { customTargets: [], mapPos: {} },
    designs: [design('d1', '案件管理', 'claude', {
      items: [item('i1', '会社名', 'text1', { lookup: lookup(key) }), item('i2', '件名', 'text1')],
      screens: [
        screen('s1', '一覧', [table('t1', columns)]),
        screen('s2', '入力', [ipart('p1', 32, 64, 1, 'i1'), ipart('p2', 32, 164, 2, 'i2')]),
        screen('s3', '詳細', [ipart('p3', 32, 64, 1, 'i2')]),
      ],
    }), design('d2', '顧客', 'claude', { items: [item('c1', '顧客名', 'text1')] })],
  };
}
async function boot(t, st) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(st) } });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (s) => app.document.querySelector(s);
  const $$ = (s) => [...app.document.querySelectorAll(s)];
  T.openDesign('d1');
  await tick();
  const groups = () => $$('#side-check .ck-group').map((g) => [g.querySelector('h4 span').textContent, g.querySelector('h4 .n').textContent, [...g.querySelectorAll('.ck-row')].map((r) => [r.querySelector('b').textContent, ...[...r.querySelectorAll('small')].map((x) => x.textContent)])]);
  const call = async (tool, args = {}) => plain(await T.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  return { app, T, $, $$, groups, call };
}

test('［点検］に、検索に使う元の項目のないルックアップと、列のないレコード一覧を「設定が途中の項目とアイテム」として表示する', async (t) => {
  const { T, groups } = await boot(t, state());
  T.runCommand('designCheck');
  assert.deepEqual(groups().at(-1), ['設定が途中の項目とアイテム', '2', [
    ['入力 ＞ 1 会社名', 'ルックアップの「検索に使う元の項目」を選んでいません。', '検索に使う元の項目を選びます。'],
    ['一覧 ＞ 4 顧客の一覧', 'レコード一覧に列がありません。', '列を追加します。'],
  ]]);
  assert.deepEqual(groups().map((g) => g[0]), ['移動先のないボタン・リンク', '画面に置いていない項目', '名前のない項目', '設定が途中の項目とアイテム']);
});

test('行を押すと、その場所を開き、直す欄へフォーカスを移す。直した行は消える', async (t) => {
  const { app, T, $, $$, groups } = await boot(t, state());
  T.runCommand('designCheck');
  const row = (text) => $$('#side-check .ck-row').find((r) => r.querySelector('b').textContent === text);
  row('入力 ＞ 1 会社名').click();
  assert.equal(T.currentScreen().name, '入力');
  assert.equal(app.document.activeElement, $('#side-settings [data-lk="key"]'), '検索に使う元の項目の欄');
  row2(T, $);
  T.actions.updateLookup('d1', 'i1', { db: { designId: 'd2', name: '', free: false }, key: { itemId: 'c1', name: '顧客名' }, copies: [] });
  T.actions.updatePart('d1', 's1', 't1', { props: { columns: [{ id: 'c-1', ref: { itemId: 'i2', name: '件名' } }] } });
  T.runCommand('showCheckTab');
  assert.equal($('#side-check .ck-title').textContent, '点検結果 0 件');
  assert.match($('#side-check .ck-ok').textContent, /設定が途中の項目とアイテム/, '点検した内容に、種類の名前を表示する');
  assert.deepEqual(groups(), []);
});
// 列のないレコード一覧の行を開くと、レコード一覧を選ぶ
function row2(T, $) {
  T.runCommand('designCheck');
  [...$('#side-check').querySelectorAll('.ck-row')].find((r) => r.querySelector('b').textContent === '一覧 ＞ 4 顧客の一覧').click();
  assert.equal(T.currentScreen().name, '一覧');
  assert.equal(T.ui.partId, 't1');
}

test('設定が済んでいる画面設計には、表示しない。絞り込む項目のない絞り込み欄は、点検に入れない', async (t) => {
  const st = state({ key: { itemId: 'c1', name: '顧客名' }, columns: [{ id: 'c-1', ref: { itemId: 'i2', name: '件名' } }] });
  st.designs[0].screens[0].parts.push({ id: 'f1', type: 'filter', x: 32, y: 64, w: 320, h: 40, no: null, label: '絞り込み', labelPos: 'top', sample: '', placeholder: '', props: { items: [] } });
  const { T } = await boot(t, st);
  assert.deepEqual(plain(T.designCheckRows(T.store.state, T.currentDesign()).map((r) => r.kind)), []);
});

test('AI のツール check_design: 並び incomplete と summary.incomplete を追加する（今ある欄は変えない）', async (t) => {
  const { call } = await boot(t, state());
  const r = await call('check_design', { design: 'd1' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(r.result.summary, { total: 2, deadEnds: 0, unplacedItems: 0, unnamedItems: 0, incomplete: 2 });
  assert.deepEqual(r.result.incomplete, [
    { screen: { id: 's2', name: '入力' }, dbItem: { id: 'i1', name: '会社名', type: 'text1' }, reason: 'ルックアップの「検索に使う元の項目」を選んでいません。', todo: '検索に使う元の項目を選びます。' },
    { screen: { id: 's1', name: '一覧' }, item: { id: 't1', type: 'table', label: '顧客の一覧' }, reason: 'レコード一覧に列がありません。', todo: '列を追加します。' },
  ]);
  assert.deepEqual([r.result.deadEnds, r.result.unplacedItems, r.result.unnamedItems], [[], [], []]);
});

// ── 段階監査の指摘 ──
test('列のないレコード一覧の行を押すと、「列を追加する」の欄へフォーカスを移す', async (t) => {
  const { app, T, $ } = await boot(t, state());
  row2(T, $);
  const a = app.document.activeElement;
  assert.ok(a && a.closest('#side-settings') && (a.dataset.tb === 'addCol' || a.dataset.tb === 'addColName' || a.dataset.action === 'tb-col-add'), `列を追加する欄（${a && (a.dataset.tb || a.dataset.action || a.tagName)}）`);
});

test('データベースを選んでいないルックアップ: 理由は「ルックアップ元のデータベースを選んでいません。」で、行を押すと、データベースの選択欄へフォーカスを移す', async (t) => {
  const st = state();
  st.designs[0].items[0].lookup = { db: { designId: null, name: '', free: false }, key: { itemId: null, name: '' }, copies: [] };
  const { app, T, $, $$, groups, call } = await boot(t, st);
  T.runCommand('designCheck');
  assert.deepEqual(groups().at(-1)[2][0], ['入力 ＞ 1 会社名', 'ルックアップ元のデータベースを選んでいません。', 'ルックアップ元のデータベースを選びます。']);
  $$('#side-check .ck-row').find((r) => r.querySelector('b').textContent === '入力 ＞ 1 会社名').click();
  assert.equal(app.document.activeElement, $('#side-settings [data-lk="db"]'), 'データベースの選択欄');
  const r = await call('check_design', { design: 'd1' });
  assert.equal(r.result.incomplete[0].reason, 'ルックアップ元のデータベースを選んでいません。');
});

test('一覧にないデータベース（名前を書く）のルックアップ: 行を押すと、検索に使う元の項目の名前の欄へフォーカスを移す', async (t) => {
  const st = state();
  st.designs[0].items[0].lookup = { db: { designId: null, name: '取引先の台帳', free: true }, key: { itemId: null, name: '' }, copies: [] };
  const { app, T, $, $$, groups } = await boot(t, st);
  T.runCommand('designCheck');
  assert.deepEqual(groups().at(-1)[2][0], ['入力 ＞ 1 会社名', 'ルックアップの「検索に使う元の項目」を選んでいません。', '検索に使う元の項目を選びます。']);
  $$('#side-check .ck-row').find((r) => r.querySelector('b').textContent === '入力 ＞ 1 会社名').click();
  assert.ok($('#side-settings [data-lk="keyName"]'), '名前を書く欄がある');
  assert.equal(app.document.activeElement, $('#side-settings [data-lk="keyName"]'));
});
