'use strict';
// v2.1.0 の受入修正「プロセス管理の本来の挙動」のテスト。ユーザーの指示（原文）「実際にそのシステムを操作する時のUXを再現することを目標にしてください。」
// 「本来の挙動と併せた画面遷移を再現すること」。kintone の製品と同じく、アクションのボタン（ボタンの文字と同じ名前の操作）を押すとステータスが進み、
// 進捗バーとステータスの表示が変わり、今のステータスから実行できる操作のボタンだけを表示する。同じ名前で条件の違う操作は、ウィンドウで選ぶ。
// ボタンの移動先が今の画面と違えば移り、同じか空なら留まる。［← 戻る］でステータスも戻す。保存データは変えない。
// 画面設計の名前は架空の業務（経費申請・案件管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = () => new Promise((r) => setTimeout(r, 0));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (a, sel) => a.document.querySelector(sel);
const $$ = (a, sel) => [...a.document.querySelectorAll(sel)];

const screen = (id, name, parts = [], extra = {}) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const design = (id, name, target, look, screens, extra = {}) => ({
  id, name, target, look, bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens, mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const button = (id, label, y, to = {}) => ({ id, type: 'button', x: 40, y, w: 160, h: 40, no: null, label, props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '', ...to } });
const toScreen = (screenId) => ({ to: 'screen', screenId });
const steps = (id, itemId, current) => ({ id, type: 'steps', x: 40, y: 20, w: 900, h: 40, no: null, itemId, view: { current } });
const badge = (id, itemId, current) => ({ id, type: 'status', x: 980, y: 20, w: 200, h: 32, no: null, itemId, view: { current, showWord: true } });
const STATES = [
  { id: 't1', name: '申請前' }, { id: 't2', name: '課長承認待ち' }, { id: 't3', name: '部長承認待ち' }, { id: 't4', name: '承認済み' }, { id: 't5', name: '差し戻し' },
];
const ACTIONS = [
  { id: 'a1', name: '申請する', from: 't1', to: 't2', role: '申請者', cond: '' },
  { id: 'a2', name: '承認する', from: 't2', to: 't3', role: '課長', cond: '金額が 10 万円以上' },
  { id: 'a3', name: '承認する', from: 't2', to: 't4', role: '課長', cond: '金額が 10 万円未満' },
  { id: 'a4', name: '差し戻す', from: 't2', to: 't5', role: '課長', cond: '' },
  { id: 'a5', name: '承認する', from: 't3', to: 't4', role: '部長', cond: '' },
  { id: 'a6', name: '再申請する', from: 't5', to: 't2', role: '申請者', cond: '' },
];
const status = (id) => ({ id, name: 'ステータス', type: 'status', required: false, memo: '', props: { states: plain(STATES), actions: plain(ACTIONS) }, lookup: null, link: null });

// 経費申請（kintone）: 経費の詳細（進捗バー・ステータスの表示・アクションのボタン 4 つ・［一覧に戻る］）と経費の一覧。［差し戻す］の移動先は経費の一覧。
// 案件管理（Salesforce の見た目）: 案件の詳細（進捗バー〔パス〕と［申請する］［承認する］）
function sampleState() {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      design('d-exp', '経費申請', 'kintone', 'kintone', [
        screen('s-det', '経費の詳細', [
          steps('p-steps', 'i-st', 't1'), badge('p-badge', 'i-st', 't1'),
          button('b-apply', '申請する', 100), button('b-ok', '承認する', 150), button('b-ng', '差し戻す', 200, toScreen('s-list')),
          button('b-re', '再申請する', 250), button('b-list', '一覧に戻る', 300, toScreen('s-list')),
        ], { itemView: 'show' }),
        screen('s-list', '経費の一覧', [button('b-open', '詳細を見る', 100, toScreen('s-det'))]),
      ], { items: [status('i-st')] }),
      design('d-deal', '案件管理', 'salesforce', 'salesforce', [
        screen('s-deal', '案件の詳細', [steps('q-steps', 'i-st2', 't1'), button('c-apply', '申請する', 100), button('c-ok', '承認する', 150)]),
      ], { items: [status('i-st2')] }),
    ],
  });
}

async function boot(t, designId = 'd-exp') {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign(designId);
  return { app: a, api };
}
const part = (a, id) => $(a, `#wk-stage .part[data-part-id="${id}"]`);
const press = (a, id) => click(part(a, id));
const shown = (a, ids) => ids.filter((id) => !part(a, id).classList.contains('wk-hide'));
const stepOn = (a) => { const el = $(a, '#wk-stage .psteps span.on'); return el ? el.textContent : ''; };
const badgeText = (a) => $(a, '#wk-stage .pstatus .pbadge').textContent;
const where = (a) => $(a, '#wk-band .wk-where').textContent;
const message = (a) => ($(a, '#wk-msg').hidden ? '' : $(a, '#wk-msg').textContent);
const ACTION_BTNS = ['b-apply', 'b-ok', 'b-ng', 'b-re'];

test('押す前: 進捗バーとステータスの表示は見本の値。アクションのボタンは、今のステータスから実行できるものだけを表示する（ほかのボタンはそのまま）', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  assert.equal(stepOn(app), '申請前');
  assert.equal(badgeText(app), '申請前');
  assert.deepEqual(shown(app, ACTION_BTNS), ['b-apply']);
  assert.ok(part(app, 'b-apply').classList.contains('wk-go'), '実行できるアクションのボタンは押せる印');
  assert.ok(!part(app, 'b-list').classList.contains('wk-hide'), 'アクションでないボタンは隠さない');
  assert.deepEqual(plain(api.walkState().status), {});
});

test('ボタンでステータスが進む: 進捗バー・ステータスの表示・ボタンの表示が変わり、次の作業者を知らせる。移動先が空なら同じ画面に留まる', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  press(app, 'b-apply');
  assert.match(where(app), /画面「経費の詳細」/, '同じ画面に留まる');
  assert.deepEqual(plain(api.walkState().status), { 'd-exp': 't2' });
  assert.equal(stepOn(app), '課長承認待ち');
  assert.equal(badgeText(app), '課長承認待ち');
  assert.deepEqual(shown(app, ACTION_BTNS), ['b-ok', 'b-ng']);
  assert.equal(message(app), 'ステータスが「課長承認待ち」になりました。次の作業者: 課長');
  assert.match($(app, '#wk-band [data-walk="back"]').textContent, /← 戻る（経費の詳細）/, '［← 戻る］で押す前に戻れる');
});

test('同じ名前で条件の違う操作: 条件を並べたウィンドウ（肯定のボタンを左、キャンセルを右）で選ぶ。キャンセルではステータスを変えない', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  press(app, 'b-apply');
  press(app, 'b-ok');
  const modal = $(app, '#dialog-root .modal');
  assert.ok(modal, 'ウィンドウが開く');
  assert.equal($(app, '#dialog-root h2').textContent, '操作「承認する」の条件');
  assert.deepEqual($$(app, '#dialog-root .wk-pick').map((el) => el.textContent), [
    '金額が 10 万円以上次のステータス: 部長承認待ち', '金額が 10 万円未満次のステータス: 承認済み',
  ]);
  assert.deepEqual($$(app, '#dialog-root .modal-actions button').map((b) => b.textContent), ['承認する', 'キャンセル'], '肯定のボタンを左');
  click($(app, '#dialog-root [data-dlg="cancel"]'));
  await tick();
  assert.equal($(app, '#dialog-root .modal'), null);
  assert.deepEqual(plain(api.walkState().status), { 'd-exp': 't2' }, 'キャンセルでは変えない');
  assert.ok(api.walkState(), '操作確認モードは続く');
  assert.equal($(app, '#app').hasAttribute('inert'), true, '後ろの編集の画面は押せないまま');
  // 1 つ目（10 万円以上 → 部長承認待ち）を選ぶ
  press(app, 'b-ok');
  click($(app, '#dialog-root [data-dlg="ok"]'));
  await tick();
  assert.deepEqual(plain(api.walkState().status), { 'd-exp': 't3' });
  assert.equal(stepOn(app), '部長承認待ち');
  assert.equal(message(app), 'ステータスが「部長承認待ち」になりました。次の作業者: 部長');
  assert.deepEqual(shown(app, ACTION_BTNS), ['b-ok'], '部長の［承認する］だけ');
  assert.equal($(app, '#app').hasAttribute('inert'), true);
  // 操作が 1 つだけの時はウィンドウを表示しない。最後のステータスでは、次の作業者を書かない
  press(app, 'b-ok');
  assert.equal($(app, '#dialog-root .modal'), null);
  assert.equal(stepOn(app), '承認済み');
  assert.equal(message(app), 'ステータスが「承認済み」になりました。');
  assert.deepEqual(shown(app, ACTION_BTNS), []);
});

test('［← 戻る］で、ステータスも押す前に戻す。移動先が別の画面のアクションは、その画面へ移る', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  press(app, 'b-apply');
  press(app, 'b-ng'); // 差し戻す（移動先は経費の一覧）
  assert.match(where(app), /画面「経費の一覧」/, '移動先の画面へ移る');
  assert.deepEqual(plain(api.walkState().status), { 'd-exp': 't5' });
  assert.equal(message(app), 'ステータスが「差し戻し」になりました。次の作業者: 申請者');
  press(app, 'b-open');
  assert.equal(stepOn(app), '差し戻し', 'ほかの画面から開き直しても、同じレコードのステータス');
  assert.deepEqual(shown(app, ACTION_BTNS), ['b-re']);
  // 戻る: 経費の一覧（差し戻し）→ 経費の詳細（課長承認待ち）→ 経費の詳細（申請前。見本の値）
  click($(app, '#wk-band [data-walk="back"]'));
  assert.match(where(app), /画面「経費の一覧」/);
  assert.deepEqual(plain(api.walkState().status), { 'd-exp': 't5' });
  click($(app, '#wk-band [data-walk="back"]'));
  assert.match(where(app), /画面「経費の詳細」/);
  assert.deepEqual(plain(api.walkState().status), { 'd-exp': 't2' });
  assert.equal(stepOn(app), '課長承認待ち');
  assert.deepEqual(shown(app, ACTION_BTNS), ['b-ok', 'b-ng']);
  click($(app, '#wk-band [data-walk="back"]'));
  assert.deepEqual(plain(api.walkState().status), {});
  assert.equal(stepOn(app), '申請前');
  assert.deepEqual(shown(app, ACTION_BTNS), ['b-apply']);
  assert.equal($(app, '#wk-band [data-walk="back"]').disabled, true, '最初の画面');
});

test('保存しない: 保存データ・元に戻すの履歴・画面の見本の値は変わらない。始め直すと見本の値から', async (t) => {
  const { app, api } = await boot(t);
  const before = JSON.stringify(api.store.state);
  const saved = app.window.localStorage.getItem(KEY);
  const undo = api.store.undoStack.length;
  api.runCommand('startWalkthrough');
  press(app, 'b-apply');
  press(app, 'b-ok');
  click($(app, '#dialog-root [data-dlg="ok"]'));
  await tick();
  api.runCommand('endWalkthrough');
  assert.equal(JSON.stringify(api.store.state), before);
  assert.equal(app.window.localStorage.getItem(KEY), saved);
  assert.equal(api.store.undoStack.length, undo);
  api.runCommand('startWalkthrough');
  assert.deepEqual(plain(api.walkState().status), {});
  assert.equal(stepOn(app), '申請前');
});

test('Salesforce の見た目の画面設計も、同じ仕組みで進捗バー（パス）とボタンを変える', async (t) => {
  const { app, api } = await boot(t, 'd-deal');
  api.runCommand('startWalkthrough');
  assert.deepEqual(shown(app, ['c-apply', 'c-ok']), ['c-apply']);
  press(app, 'c-apply');
  assert.equal(stepOn(app), '課長承認待ち');
  assert.deepEqual(shown(app, ['c-apply', 'c-ok']), ['c-ok']);
  assert.equal(message(app), 'ステータスが「課長承認待ち」になりました。次の作業者: 課長');
});
