'use strict';
// 小さなウィンドウの背景（2026-12-17。統括役の依頼）: 操作確認モードで小さなウィンドウの画面へ移った時は、開いた元の画面（直前に表示していた画面と、
// そのレコード・ステータス）を背景にする。開いた元がない時（画面一覧から開く・操作確認モードをウィンドウの画面から始める）だけ、今の決めた画面（overlay.under）を背景にする。
// 画面遷移図・PDF・編集の画面は、今の決めた画面のまま。
// 画面設計の名前と値は架空の業務（受付管理・問い合わせ）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const screen = (id, name, kind, parts = [], extra = {}) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const go = (designId, screenId) => ({ style: 'normal', action: '', to: 'screen', designId, screenId, url: '' });
const button = (id, label, y, props) => ({ id, type: 'button', x: 40, y, w: 200, h: 40, no: null, label, props });
const heading = (id, label) => ({ id, type: 'heading', x: 40, y: 60, w: 400, h: 40, no: null, label, props: {} });
const design = (id, name, items, screens) => ({
  id, name, target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items, screens,
  mapPos: {}, processPos: {}, flowPos: {},
});

// 受付管理: 受付の一覧（［メモを書く］→ メモの入力）・受付の詳細（ステータス表示と［確認する］→ メモの入力〔操作「確認する」も実行する〕）・
// メモの入力（小さなウィンドウ。決めた背景は受付の詳細。［次へ］→ 送信の確認）・送信の確認（小さなウィンドウ。決めた背景は受付の詳細）。
// 問い合わせ: 問い合わせの一覧（［受付のメモを書く］→ 受付管理のメモの入力）
function state() {
  const st = {
    id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', lookup: null, link: null,
    props: { states: [{ id: 't1', name: '受付中' }, { id: 't2', name: '確認済み' }], actions: [{ id: 'a1', name: '確認する', from: 't1', to: 't2', role: '担当者', cond: '' }] },
  };
  const win = (id, name, parts) => screen(id, name, 'other', parts, { overlay: { under: 's-det', pos: 'center', foot: false } });
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      design('d-rec', '受付管理', [st], [
        screen('s-list', '受付の一覧', 'list', [heading('p-h1', '一覧の見出し'), button('p-memo', 'メモを書く', 120, go('', 's-memo'))]),
        screen('s-det', '受付の詳細', 'detail', [heading('p-h2', '詳細の見出し'),
          { id: 'p-st', type: 'status', itemId: 'i-st', x: 40, y: 120, w: 240, h: 40, no: null, labelPos: 'top', view: { current: 't1' } },
          button('p-ok', '確認する', 200, go('', 's-memo'))]),
        win('s-memo', 'メモの入力', [button('p-next', '次へ', 120, go('', 's-send'))]),
        win('s-send', '送信の確認', []),
      ]),
      design('d-inq', '問い合わせ', [], [
        screen('s-inq', '問い合わせの一覧', 'list', [heading('p-h3', '問い合わせの見出し'), button('p-to', '受付のメモを書く', 120, go('d-rec', 's-memo'))]),
      ]),
    ],
  });
}
async function walkFrom(t, designId, screenId) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state()) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign(designId);
  api.openScreen(screenId);
  api.runCommand('startWalkthrough');
  await settle();
  const $ = (sel) => a.document.querySelector(sel);
  return {
    a, api,
    press: async (pid) => { click($(`#wk-stage .part[data-part-id="${pid}"]`)); await settle(); },
    back: async () => { click($('#wk-band [data-walk="back"]')); await settle(); },
    here: () => norm($('#wk-band .wk-where').textContent),
    under: () => norm(($('#wk-stage .sc-under') || { textContent: '' }).textContent),
  };
}

test('一覧の画面から開いた小さなウィンドウは、一覧の画面を背景にする。詳細の画面から開いた時は詳細の画面', async (t) => {
  const w = await walkFrom(t, 'd-rec', 's-list');
  await w.press('p-memo');
  assert.match(w.here(), /画面「メモの入力」/);
  assert.match(w.under(), /一覧の見出し/, '開いた元の画面を背景にする');
  assert.doesNotMatch(w.under(), /詳細の見出し/);
  assert.equal(w.a.document.querySelectorAll('#wk-stage .sc-under [data-part-id]').length, 0, '背景のアイテムは押せない');
  await w.back();
  assert.match(w.here(), /画面「受付の一覧」/);
  w.api.runCommand('endWalkthrough');
  // 編集の画面は、今の決めた画面（受付の詳細）を背景にする
  w.api.openScreen('s-memo');
  assert.match(norm(w.a.document.querySelector('#stage .sc-under').textContent), /詳細の見出し/);
});

test('開いた元のステータスで背景を描く。小さなウィンドウから開いた小さなウィンドウは、同じ開いた元を背景にする', async (t) => {
  const w = await walkFrom(t, 'd-rec', 's-det');
  await w.press('p-ok');
  assert.match(w.here(), /画面「メモの入力」/);
  assert.match(w.under(), /詳細の見出し/);
  assert.match(w.under(), /確認済み/, '操作を実行した後のステータスで描く');
  await w.press('p-next');
  assert.match(w.here(), /画面「送信の確認」/);
  assert.match(w.under(), /詳細の見出し/);
  await w.back();
  await w.back();
  assert.match(w.here(), /画面「受付の詳細」/);
});

test('ほかの画面設計の画面から開いた小さなウィンドウは、その画面を背景にする', async (t) => {
  const w = await walkFrom(t, 'd-inq', 's-inq');
  await w.press('p-to');
  assert.match(w.here(), /画面設計「受付管理」／ 画面「メモの入力」/);
  assert.match(w.under(), /問い合わせの見出し/);
  assert.doesNotMatch(w.under(), /詳細の見出し/);
});

test('開いた元がない時（画面一覧から開く・小さなウィンドウの画面から始める）は、今の決めた画面を背景にする', async (t) => {
  const w = await walkFrom(t, 'd-rec', 's-list');
  click(w.a.document.querySelector('#wk-band [data-walk="list"]'));
  await settle();
  const row = w.a.document.querySelector('#wk-list [data-wl-design="d-rec"][data-wl-screen="s-send"]');
  assert.ok(row, '画面一覧に送信の確認の行がある');
  click(row);
  await settle();
  assert.match(w.here(), /画面「送信の確認」/);
  assert.match(w.under(), /詳細の見出し/);
  const v = await walkFrom(t, 'd-rec', 's-memo');
  assert.match(v.under(), /詳細の見出し/);
});
