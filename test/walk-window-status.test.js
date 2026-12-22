'use strict';
// 小さなウィンドウの画面のステータス（2026-12-21。統括役の依頼）: 操作確認モードで、ステータスの表示を置いていない小さなウィンドウの画面へ移ると、
// 画面設計の最初の画面の見本のステータスを使い、そのステータスでは表示しない操作のボタンが隠れて、先へ進めなかった。
// 小さなウィンドウの画面は、開いた元の画面（場所の欄 under・underDesign）のレコードとステータスをそのまま使う。開いた元がない時は今までどおり。
// 画面設計の名前と値は架空の業務（見積管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { crawler } = require('../tools/walk-crawl-engine');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const screen = (id, name, kind, parts = [], extra = {}) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const button = (id, label, y, screenId = '') => ({ id, type: 'button', x: 40, y, w: 200, h: 40, no: null, label, props: { style: 'normal', action: '', to: screenId ? 'screen' : '', designId: '', screenId, url: '' } });
const steps = (id, current) => ({ id, type: 'steps', x: 40, y: 100, w: 900, h: 40, no: null, itemId: 'i-st', view: { current } });
const STATES = [{ id: 't1', name: '作成中' }, { id: 't2', name: '承認待ち' }, { id: 't3', name: '書類作成待ち' }];
const ACTIONS = [{ id: 'a1', name: '承認を申請する', from: 't1', to: 't2', role: '担当者', cond: '' }];
const status = { id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', props: { states: STATES, actions: ACTIONS }, lookup: null, link: null };

// 見積管理（kintone）: 見積の一覧（進捗バーの見本は「書類作成待ち」。画面設計の最初の画面）→ 見積確認（進捗バーの見本は「作成中」）→
// 小さなウィンドウ「承認申請」（ステータスの表示なし。［承認を申請する］は申請済みへ）→ 申請済み
function state() {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-est', name: '見積管理', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [status],
      screens: [
        screen('s-list', '見積の一覧', 'list', [steps('p-st1', 't3'), button('b-open', '見積確認', 160, 's-check')]),
        screen('s-check', '見積確認', 'detail', [steps('p-st2', 't1'), button('b-win', '承認申請を開く', 160, 's-win')]),
        screen('s-win', '承認申請', 'other', [button('b-apply', '承認を申請する', 420, 's-done')], { overlay: { under: 's-list', pos: 'center', foot: false } }),
        screen('s-done', '申請済み', 'other'),
      ],
      mapPos: {}, processPos: {}, flowPos: {},
    }],
  });
}
async function boot(t) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state()) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
const where = (a) => norm(a.document.querySelector('#wk-band .wk-where').textContent);
const part = (a, pid) => a.document.querySelector(`#wk-stage .part[data-part-id="${pid}"]`);

test('見積確認（作成中）から開いた小さなウィンドウは、作成中のまま。［承認を申請する］を表示し、押すとステータスを進めて移る', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-est');
  api.openScreen('s-check');
  api.runCommand('startWalkthrough');
  await settle();
  click(part(a, 'b-win'));
  await settle();
  assert.match(where(a), /画面「承認申請」/);
  const btn = part(a, 'b-apply');
  assert.ok(btn && !btn.classList.contains('wk-hide') && btn.classList.contains('wk-go'), '開いた元のステータス（作成中）で実行できるので表示する');
  click(btn);
  await settle();
  assert.match(where(a), /画面「申請済み」/);
  assert.equal(plain(api.walkState().status)['d-est'], 't2', '承認待ちに進む');
});

test('開いた元がない時（画面一覧から開いた時）は、今までどおり画面設計の最初の画面の見本のステータス（書類作成待ち）で、［承認を申請する］を隠す', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-est');
  api.openScreen('s-check');
  api.runCommand('startWalkthrough');
  await settle();
  api.walkGoTo({ designId: 'd-est', screenId: 's-win', under: '' });
  await settle();
  assert.match(where(a), /画面「承認申請」/);
  assert.ok(part(a, 'b-apply').classList.contains('wk-hide'));
});

test('巡回ツール: 小さなウィンドウの［承認を申請する］を押して、申請済みの画面にたどり着く（check_walkthrough と同じく、たどり着けない画面は 0）', async (t) => {
  const { a, api } = await boot(t);
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  const check = plain(await api.aiDispatch('check_walkthrough', { target: 'kintone' })).result;
  a.close();
  const r = await crawler(html).run();
  assert.deepEqual(check.unreachable, []);
  assert.deepEqual({ unreachable: r.unreachable, pageErrors: r.pageErrors, stuck: r.stuck }, { unreachable: [], pageErrors: [], stuck: [] });
});
