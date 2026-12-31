'use strict';
// v2.3.1 の C9: AI のツール create_design に、省略できる引数 template（最初の画面のひな形）を追加する。書くと、最初の画面をそのひな形で作り、
// 白紙の「画面 1」が残らない（人の［ひな形を選ぶ］と同じ結果）。書かない時は、今までどおり白紙の画面が 1 つ。ツールの数は 45 個のまま。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { TOOLS } = require('../mcp-tools');

const plain = (v) => JSON.parse(JSON.stringify(v));
async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const T = await app.api();
  const call = async (tool, args = {}) => plain(await T.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  const d = (id) => plain(T.store.state.designs.find((x) => x.id === id));
  return { T, call, d };
}
// 画面設計の中身を、id を除いて比べられる形にする
const shape = (x) => ({ items: x.items.map((it) => [it.type, it.name]), screens: x.screens.map((s) => [s.name, s.kind, s.parts.map((p) => [p.type, p.label, p.x, p.y, p.w, p.h, p.props && p.props.to])]) });

test('create_design の template: 最初の画面をひな形で作り、白紙の「画面 1」が残らない。続けて add_screen すると、人の操作と同じ 3 画面になる', async (t) => {
  const { T, call, d } = await boot(t);
  const r = await call('create_design', { name: '顧客管理', target: 'kintone', template: 'list' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.result.firstScreen.name, '一覧');
  assert.deepEqual(d(r.result.id).screens.map((s) => s.name), ['一覧']);
  assert.ok(d(r.result.id).screens[0].parts.length > 0);
  await call('add_screen', { design: r.result.id, template: 'input' });
  await call('add_screen', { design: r.result.id, template: 'detail' });
  // 人の操作: 新しい画面設計 →［ひな形を選ぶ］で一覧 →［画面を追加する］で入力・詳細
  const h = T.actions.createDesign('顧客管理（人）', 'kintone', { look: 'kintone' });
  T.actions.applyTemplate(h, d(h).screens[0].id, 'list');
  [['input', 0], ['detail', 1]].forEach(([tpl, i]) => T.actions.addScreen(h, tpl, d(h).screens[i].id, { moves: [] }));
  assert.deepEqual(shape(d(r.result.id)), shape(d(h)));
  assert.deepEqual(d(r.result.id).screens.map((s) => s.name), ['一覧', '入力', '詳細']);
});

test('template を書かない時は、今までどおり白紙の「画面 1」が 1 つ。書けないひな形は断り、画面設計を作らない', async (t) => {
  const { T, call, d } = await boot(t);
  const r = await call('create_design', { name: '備品の貸出' });
  assert.deepEqual(d(r.result.id).screens.map((s) => [s.name, s.parts.length]), [['画面 1', 0]]);
  const n = T.store.state.designs.length;
  for (const template of ['blank', 'winApproval', 'nothing']) {
    const x = await call('create_design', { name: '備品の貸出 2', template });
    assert.equal(x.ok, false, template);
    assert.equal(x.error.code, 'bad_request');
    assert.match(x.error.message, /最初の画面のひな形（template）は .*"list"（一覧）/);
  }
  assert.equal(T.store.state.designs.length, n);
});

test('ツールの数は 45 個のまま。create_design の入力に、省略できる template がある', () => {
  assert.equal(TOOLS.length, 45);
  const cd = TOOLS.find((x) => x.name === 'create_design');
  assert.ok((cd.input.shape || cd.input).template.isOptional());
});
