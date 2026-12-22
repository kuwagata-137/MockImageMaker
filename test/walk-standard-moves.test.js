'use strict';
// v2.1.0 段階 2（v2.1.0_開発計画.md の 3 章）: 製品の標準の移り方。
// ホーム画面のアプリ（画面設計）を押すと一覧の画面へ、レコード一覧の行を押すと同じ画面設計の詳細の画面へ、関連レコード一覧の行は関連先の詳細の画面へ移る。
// 移る先の画面種別の画面がない時・試作品に入っていない所を押した時は、帯の下の通知。
// 画面設計の名前は架空の業務（顧客管理・商談）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (app, sel) => app.document.querySelector(sel);
const $$ = (app, sel) => [...app.document.querySelectorAll(sel)];
const msg = (app) => ($(app, '#wk-msg') || {}).textContent || '';

// 顧客管理: 画面 1（その他）・顧客の一覧（ひな形「一覧」。レコード一覧を置く）・顧客の詳細（ひな形「詳細」）。商談: 商談の一覧だけ（詳細の画面なし）
async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const B = api.actions.createDesign('商談', 'kintone');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const first = d(A).screens[0].id;
  const list = api.actions.addScreen(A, 'list', first);
  api.actions.updateScreen(A, list, { name: '顧客の一覧' });
  const detail = api.actions.addScreen(A, 'detail', list);
  api.actions.updateScreen(A, detail, { name: '顧客の詳細' });
  api.actions.updateScreen(B, d(B).screens[0].id, { name: '商談の一覧' });
  api.startSystemWalk('kintone');
  const at = () => { const w = api.walkState(); return plain({ designId: w.designId, screenId: w.screenId }); };
  return { app, api, A, B, list, detail, d, at };
}

test('ホーム画面のアプリ（画面設計）を押すと、最初の画面ではなく、画面種別が一覧の画面へ移る', async (t) => {
  const { api, A, list, at } = await boot(t);
  api.pressWalkGo('design', A);
  assert.deepEqual(at(), { designId: A, screenId: list });
});

test('レコード一覧の行を押すと、同じ画面設計の詳細の画面へ移る。見出しの行は押せない', async (t) => {
  const { app, api, A, detail, at } = await boot(t);
  api.pressWalkGo('design', A);
  const rows = $$(app, '#wk-stage .wk-row');
  assert.ok(rows.length >= 3, `行に印が付く（${rows.length} 行）`);
  assert.ok(rows.every((r) => r.dataset.wgo === 'design' && r.dataset.id === A && r.dataset.sk === 'detail'));
  assert.equal($$(app, '#wk-stage tr.wk-row th').length, 0, '見出しの行には付けない');
  click(rows[1]);
  assert.deepEqual(at(), { designId: A, screenId: detail });
});

test('移る先の画面種別の画面がない時は移らず、帯の下に知らせる。一覧の画面がない時は最初の画面', async (t) => {
  const { app, api, A, B, d, at } = await boot(t);
  api.pressWalkGo('design', B);
  const here = at();
  assert.deepEqual(here, { designId: B, screenId: d(B).screens[0].id });
  api.pressWalkGo('design', B, 'detail');
  assert.deepEqual(at(), here, '移らない');
  assert.equal(msg(app), '画面設計「商談」には、画面種別が詳細の画面がありません');
  api.pressWalkGo('design', A, 'edit');
  assert.equal(msg(app), '画面設計「顧客管理」には、画面種別が追加・編集の画面がありません', '編集の画面も、代わりに開く追加の画面もない時だけ知らせる');
  const C = api.actions.createDesign('見積', 'kintone');
  assert.deepEqual(plain(api.walkDesignAt(C, 'list')), { designId: C, screenId: d(C).screens[0].id }, '一覧の画面がない時は最初の画面');
});

test('試作品に入っていない所（none）を押すと、名前を入れて知らせる', async (t) => {
  const { app, api, at } = await boot(t);
  const here = at();
  api.pressWalkGo('none', 'スレッド');
  assert.equal(msg(app), 'スレッドは、この試作品には入っていません');
  assert.deepEqual(at(), here);
});

test('関連レコード一覧の行は、つないだ元の画面設計の詳細の画面へ。レコード一覧は同じ画面設計、ほかの表は移らない', async (t) => {
  const { api, A, d } = await boot(t);
  const D = d(A);
  assert.equal(api.walkRowDesign(D, { type: 'table', tableKind: 'records' }), A);
  assert.equal(api.walkRowDesign(D, { type: 'table', tableKind: 'related', props: { db: { designId: 'd-x' } } }), 'd-x');
  assert.equal(api.walkRowDesign(D, { type: 'table', tableKind: 'related', props: { db: { name: '一覧にないデータベース' } } }), null);
  assert.equal(api.walkRowDesign(D, { type: 'table', tableKind: 'subtable' }), null);
  assert.equal(api.walkRowDesign(D, { type: 'button' }), null);
  assert.deepEqual(plain(api.walkDesignAt('d-none', 'detail')), { msg: 'この画面設計は、この試作品には入っていません' });
});
