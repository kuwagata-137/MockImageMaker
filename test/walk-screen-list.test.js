'use strict';
// v2.1.0 段階 5（v2.1.0_開発計画.md の 6 章・8 章）: 画面一覧と AI のツール check_walkthrough。
// 上の帯の［画面一覧 確かめた数／範囲の数］で右の欄を開閉し、確かめた画面（✓）と、ホーム画面から押してたどり着けない画面（「つながっていない」）を表示する。
// 画面の行を押すと、その画面へ移る（［← 戻る］で戻れる）。check_walkthrough は同じ判定を AI に返す。
// 画面設計の名前は架空の業務（顧客管理・商談）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (app, sel) => app.document.querySelector(sel);
const $$ = (app, sel) => [...app.document.querySelectorAll(sel)];
const flat = (s) => s.replace(/\s+/g, ' ').trim();

// kintone の（アプリ未登録）の画面設計 2 つ。
// 顧客管理: 顧客の一覧（ひな形「一覧」。レコード一覧の行 → 詳細）・顧客の詳細（ひな形「詳細」）・顧客の追加（追加。kintone の［＋］でたどれる）・メモ（その他。つながっていない）
// 商談: 商談の一覧（ひな形「一覧」。詳細の画面がない）
async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const B = api.actions.createDesign('商談', 'kintone');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const memo = d(A).screens[0].id;
  api.actions.updateScreen(A, memo, { name: 'メモ' });
  const list = api.actions.addScreen(A, 'list', memo);
  api.actions.updateScreen(A, list, { name: '顧客の一覧' });
  const detail = api.actions.addScreen(A, 'detail', list);
  api.actions.updateScreen(A, detail, { name: '顧客の詳細' });
  const add = api.actions.addScreen(A, 'input', detail);
  api.actions.updateScreen(A, add, { name: '顧客の追加' });
  const b0 = d(B).screens[0].id;
  const blist = api.actions.addScreen(B, 'list', b0);
  api.actions.updateScreen(B, blist, { name: '商談の一覧' });
  api.actions.deleteScreen ? api.actions.deleteScreen(B, b0) : null;
  const call = async (tool, args = {}) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  return { app, api, A, B, memo, list, detail, add, blist, d, call };
}
const listBtn = (app) => $(app, '#wk-band [data-walk="list"]');

test('画面一覧: 帯のボタンに「確認済みの画面の数／範囲の画面の数」。押すと右の欄を開閉する', async (t) => {
  const { app, api, d, A, B } = await boot(t);
  api.startSystemWalk('kintone');
  const total = d(A).screens.length + d(B).screens.length;
  assert.equal(flat(listBtn(app).textContent), `画面一覧 0／${total}`, 'ホーム画面だけでは 0');
  assert.equal($(app, '#wk-list').hidden, true);
  click(listBtn(app));
  assert.equal($(app, '#wk-list').hidden, false);
  assert.equal(listBtn(app).getAttribute('aria-pressed'), 'true');
  assert.ok($(app, '#walk-root').classList.contains('wl-open'));
  assert.match(flat($(app, '#wk-list .wl-head').textContent), new RegExp(`確認済み 0／${total}`));
  click(listBtn(app));
  assert.equal($(app, '#wk-list').hidden, true);
  assert.equal($(app, '#walk-root').classList.contains('wl-open'), false);
});

test('画面一覧: たどり着けない画面に「つながっていない」。表示した画面に ✓。行を押すとその画面へ移り、［← 戻る］で戻る', async (t) => {
  const { app, api, A, memo, list, detail } = await boot(t);
  api.startSystemWalk('kintone');
  click(listBtn(app));
  const row = (sid) => $(app, `#wk-list [data-wl-screen="${sid}"]`);
  assert.ok(row(memo).querySelector('.wl-lost'), 'メモ（その他）はつながっていない');
  assert.equal(row(list).querySelector('.wl-lost'), null, '一覧はホーム画面からたどれる');
  assert.equal(row(detail).querySelector('.wl-lost'), null, '詳細はレコード一覧の行からたどれる');
  assert.match(flat($(app, '#wk-list .wl-note').textContent), /たどり着けない画面が 1 件あり、一覧で「つながっていない」を付けています。/);
  // 行を押す → その画面へ
  click(row(memo));
  const w = api.walkState();
  assert.deepEqual({ designId: w.designId, screenId: w.screenId }, { designId: A, screenId: memo });
  assert.equal(row(memo).querySelector('.wl-check').textContent, '✓', '表示した画面に ✓');
  assert.ok(row(memo).classList.contains('on'), '今の画面に印');
  assert.match(flat(listBtn(app).textContent), /^画面一覧 1／/);
  click($(app, '#wk-band [data-walk="back"]'));
  assert.equal(api.walkState().page, 'home', '［← 戻る］でホーム画面へ');
  assert.equal($(app, '#wk-list').hidden, false, '欄は開いたまま');
});

test('check_walkthrough: 画面一覧と同じ判定で、たどり着けない画面と、詳細の画面がない画面設計を返す', async (t) => {
  const { call, A, B, memo } = await boot(t);
  const r = await call('check_walkthrough', { target: 'kintone' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.result.target, 'kintone');
  assert.deepEqual(r.result.unreachable.map((x) => [x.design.id, x.screen.id, x.kind]).filter((x) => x[0] === A), [[A, memo, 'other']]);
  assert.deepEqual(r.result.noDetail.map((x) => x.id), [B], '商談はレコード一覧の行があるのに詳細の画面がない');
  assert.equal(typeof r.result.screens, 'number');
});
