'use strict';
// v2.1.0 段階 1（v2.1.0_開発計画.md の 4 章）: 画面種別（一覧・追加・詳細・編集・その他）。
// 画面の欄 kind に持ち、持たない画面は画面の名前から決める（データの形の版は上げない）。ひな形から作った画面は、ひな形から決める。
// 右のパネルの選択欄「画面種別」と、AI の get_design・get_screen・edit_screen の kind。
// 画面設計の名前は架空の業務（顧客管理・商談）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const change = (el, value) => { el.value = value; el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true })); };

async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const call = async (tool, args = {}) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  return { app, api, call };
}

test('画面の名前から決める画面種別: 一覧・追加・詳細・編集・ホーム・その他', async (t) => {
  const { api } = await boot(t);
  const cases = [
    ['一覧', 'list'], ['顧客の一覧', 'list'], ['商談リスト', 'list'],
    ['新規登録', 'add'], ['顧客の登録', 'add'], ['明細の追加', 'add'], ['入力', 'add'],
    ['詳細', 'detail'], ['顧客の詳細', 'detail'],
    ['編集', 'edit'], ['顧客の詳細を編集', 'edit'],
    // ホーム（v2.1.0 段階 4）: 名前に「ホーム」がある時だけ。「ダッシュボード」はその他
    ['ホーム', 'home'], ['営業のホーム', 'home'], ['ダッシュボード', 'other'],
    ['画面 1', 'other'], ['', 'other'],
  ];
  cases.forEach(([name, kind]) => assert.equal(api.screenKindFromName(name), kind, name));
  assert.deepEqual(Object.keys(api.SCREEN_KINDS), ['list', 'add', 'detail', 'edit', 'home', 'other']);
  assert.equal(api.SCREEN_KINDS.home, 'ホーム');
  assert.equal(api.screenKindOf({ name: '顧客の一覧', kind: 'detail' }), 'detail', '欄 kind があれば、名前より先');
  assert.equal(api.screenKindOf({ name: '顧客の一覧', kind: 'zzz' }), 'list', '知らない値は、名前から決める');
});

// v2.1.0 の受入修正: 名前に「確認」がある画面と、項目の表示が「値だけ表示」（itemView 'show'）の画面は詳細。規則は 一覧 → 編集 → 詳細・確認 → 追加 → ホーム の順
test('画面種別の規則の順: 「確認」は詳細。「登録」と「確認」・「登録」と「詳細」の両方がある時は詳細。項目の表示が「値だけ表示」の画面は、追加かその他になる時も詳細', async (t) => {
  const { api } = await boot(t);
  const cases = [
    ['確認', 'detail'], ['申請内容の確認', 'detail'], ['登録内容の確認', 'detail'], ['新規登録の確認', 'detail'], ['入力確認', 'detail'],
    ['登録の詳細', 'detail'], ['登録済み顧客の詳細', 'detail'],
    ['確認待ちの一覧', 'list'], ['確認済みリスト', 'list'], ['確認内容を編集', 'edit'],
    ['顧客の登録', 'add'], ['ホーム', 'home'],
  ];
  cases.forEach(([name, kind]) => assert.equal(api.screenKindFromName(name), kind, name));
  const of = (name, extra = {}) => api.screenKindOf({ name, itemView: 'show', ...extra });
  assert.equal(of('画面 2'), 'detail', '名前でその他になる画面');
  assert.equal(of('顧客の登録'), 'detail', '名前で追加になる画面');
  assert.equal(of('顧客の一覧'), 'list', '一覧はそのまま');
  assert.equal(of('顧客の編集'), 'edit', '編集はそのまま');
  assert.equal(of('営業のホーム'), 'home', 'ホームはそのまま');
  assert.equal(of('顧客の登録', { kind: 'add' }), 'add', '画面種別を設定した画面は、設定のまま');
  assert.equal(api.screenKindOf({ name: '顧客の登録', itemView: 'input' }), 'add', '入力欄で表示の画面は名前のまま');
});

test('ひな形から作った画面は、ひな形の画面種別を持つ。白紙は持たず、名前から決める', async (t) => {
  const { api } = await boot(t);
  const D = api.actions.createDesign('顧客管理', 'kintone');
  const d = () => api.store.state.designs.find((x) => x.id === D);
  const first = d().screens[0].id;
  const kinds = {};
  ['list', 'input', 'detail', 'crmDetail', 'crmCase', 'crmKanban', 'blank', 'graph'].forEach((tpl) => {
    const id = api.actions.addScreen(D, tpl, first);
    kinds[tpl] = d().screens.find((s) => s.id === id).kind;
  });
  assert.deepEqual(plain(kinds), { list: 'list', input: 'add', detail: 'detail', crmDetail: 'detail', crmCase: 'detail', crmKanban: 'list' });
  assert.equal(api.screenOfKind(d(), 'add').kind, 'add');
  assert.equal(api.screenOfKind(d(), 'edit'), null, 'ない種別は null');
});

test('読み込み: 欄 kind は残し、知らない値は外す。持たない画面は持たないまま（保存データを変えない）', async (t) => {
  const { api } = await boot(t);
  const screen = (id, name, extra = {}) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [], ...extra });
  const raw = {
    schemaVersion: api.SCHEMA_VERSION, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{ id: 'd1', name: '商談', target: 'kintone', description: '', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
      trashedAt: null, revisions: [], items: [], mapPos: {}, processPos: {}, flowPos: {},
      screens: [screen('s1', '商談の一覧'), screen('s2', '画面 2', { kind: 'detail' }), screen('s3', '画面 3', { kind: 'zzz' })] }],
  };
  const st = api.migrate(raw).state;
  const ss = st.designs[0].screens;
  assert.equal('kind' in ss[0], false, '持たない画面は持たないまま');
  assert.equal(ss[1].kind, 'detail');
  assert.equal('kind' in ss[2], false, '知らない値は外す');
  assert.deepEqual(ss.map(api.screenKindOf), ['list', 'detail', 'other']);
  assert.equal(api.SCHEMA_VERSION, 4, 'データの形の版は上げない');
});

test('右のパネルの選択欄「画面種別」で変えると、元に戻すで戻せる。同じ値を選んでも変更しない', async (t) => {
  const { app, api } = await boot(t);
  const D = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(D);
  const s = () => api.currentScreen();
  const sel = () => app.document.querySelector('#side-settings [data-field="screen-kind"]');
  assert.ok(sel(), '画面の設定に選択欄がある');
  assert.deepEqual([...sel().options].map((o) => o.textContent), ['一覧', '追加', '詳細', '編集', 'ホーム', 'その他']);
  assert.equal(sel().value, 'other', '最初の画面「画面 1」はその他');
  const before = api.store.state.designs[0].updatedAt;
  change(sel(), 'other');
  assert.equal('kind' in s(), false, '同じ値なら変更しない');
  assert.equal(api.store.state.designs[0].updatedAt, before);
  change(sel(), 'list');
  assert.equal(s().kind, 'list');
  assert.equal(sel().value, 'list');
  api.runCommand('undo');
  assert.equal('kind' in s(), false, '元に戻すで戻る');
});

test('AI: get_design・get_screen は kind を返し、edit_screen の kind で変える。知らない値は断る', async (t) => {
  const { api, call } = await boot(t);
  const D = api.actions.createDesign('顧客管理', 'kintone');
  const d = () => api.store.state.designs.find((x) => x.id === D);
  api.actions.updateScreen(D, d().screens[0].id, { name: '顧客の一覧' });
  const g = await call('get_design', { design: D });
  assert.equal(g.ok, true, JSON.stringify(g.error));
  assert.deepEqual(g.result.screens.map((s) => s.kind), ['list']);
  const e = await call('edit_screen', { design: D, expect: d().updatedAt, ops: [{ op: 'update', screen: '顧客の一覧', kind: 'detail' }] });
  assert.equal(e.ok, true, JSON.stringify(e.error));
  assert.equal(e.result.screens[0].kind, 'detail');
  assert.equal(d().screens[0].kind, 'detail');
  const sc = await call('get_screen', { design: D, screen: '顧客の一覧' });
  assert.equal(sc.result.kind, 'detail');
  const bad = await call('edit_screen', { design: D, expect: d().updatedAt, ops: [{ op: 'update', screen: '顧客の一覧', kind: 'zzz' }] });
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /"home"（ホーム）/, '断る文に、ホームも書く');
  // ホーム（v2.1.0 段階 4）にも変えられる
  const home = await call('edit_screen', { design: D, expect: d().updatedAt, ops: [{ op: 'update', screen: '顧客の一覧', kind: 'home' }] });
  assert.equal(home.ok, true, JSON.stringify(home.error));
  assert.equal(d().screens[0].kind, 'home');
});

test('AI の入口の入力の形と説明: edit_screen の kind に "home" があり、手引きにホームの段落がある（v2.1.0 段階 4）', () => {
  const { GUIDES } = require('../mcp-guide');
  const { TOOLS } = require('../mcp-tools');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'mcp-schemas.js'), 'utf8');
  assert.match(src, /const SCREEN_KINDS = \['list', 'add', 'detail', 'edit', 'home', 'other'\];/);
  assert.ok(Object.values(GUIDES).some((g) => String(g.text).includes('"home"（ホーム）の画面は、Salesforce のアプリのホームに表示する')), '手引き');
  assert.match(JSON.stringify(TOOLS.find((x) => x.name === 'edit_screen')), /home\\" にすると Salesforce のアプリのホームに表示する/, 'edit_screen の説明');
});
