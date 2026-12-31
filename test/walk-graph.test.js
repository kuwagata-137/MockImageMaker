'use strict';
// グラフの移動先と通知文（2026-12-17。別セッションの報告による追加）: ダッシュボードのグラフに移動先の欄がなく、押しても何も起きなかった。
// 製品では、グラフを押すと元のレポート（一覧）が開くので、グラフにもボタンと同じ移動先（画面・前の画面に戻る。URL は除く）と通知文を持たせた。
//   1. 操作確認モード: 移動先のあるグラフは押せる印を付け、押すと移って通知文を表示する。移動先も通知文もないグラフは、今までどおり何もしない
//   2. walkMovesOf・画面遷移図の線・get_flow・check_walkthrough（移動先も通知文もないグラフは deadEnds に数えない）
//   3. 右のパネル（URL を選べない）・設定一覧・AI の edit_parts（to・notice。URL は断る）と get_screen
// 画面設計の名前と値は架空の業務（販売管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const NOTICE = '元のレポートを開きました。';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const screen = (id, name, kind, parts = []) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const graph = (id, label, x, extra = {}) => ({
  id, type: 'graph', x, y: 104, w: 480, h: 320, no: null, label,
  props: { chart: 'bar', byItem: '', byUnit: '', agg: 'sum', aggItem: '', samples: '4月, 120\n5月, 180', unit: '', target: '', series: '', ...extra },
});

// 販売管理（kintone）: ダッシュボード（グラフ 2 つ。売上の推移 → 売上の一覧〔通知文つき〕・件数の推移〔移動先なし〕）・売上の一覧
function state() {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-sales', name: '販売管理', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
      screens: [
        screen('s-dash', 'ダッシュボード', 'other', [
          graph('p-g1', '売上の推移', 24, { to: 'screen', designId: '', screenId: 's-list', notice: NOTICE }),
          graph('p-g2', '件数の推移', 528),
        ]),
        screen('s-list', '売上の一覧', 'list'),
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
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const props = (api, pid) => plain(api.store.state.designs[0].screens[0].parts.find((p) => p.id === pid).props);

test('操作確認: 移動先のあるグラフを押すと、元の一覧へ移って通知文を表示する。移動先も通知文もないグラフは何もしない', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-sales');
  api.openScreen('s-dash');
  api.runCommand('startWalkthrough');
  await settle();
  const el = (pid) => a.document.querySelector(`#wk-stage .part[data-part-id="${pid}"]`);
  assert.ok(el('p-g1').classList.contains('wk-go'), '移動先のあるグラフに押せる印');
  assert.ok(!el('p-g2').classList.contains('wk-go'), '移動先のないグラフには印を付けない');
  click(el('p-g2'));
  await settle();
  assert.match(norm(a.document.querySelector('#wk-band .wk-where').textContent), /画面「ダッシュボード」/, '移らない');
  assert.ok(a.document.querySelector('#wk-msg').hidden, '「移動先がありません」も表示しない');
  click(el('p-g1'));
  await settle();
  assert.match(norm(a.document.querySelector('#wk-band .wk-where').textContent), /画面「売上の一覧」/);
  assert.match(a.document.querySelector('#walk-root').textContent, new RegExp(NOTICE));
});

test('押して移れる先・画面遷移図・get_flow・check_walkthrough: 移動先のあるグラフを数え、移動先のないグラフは deadEnds に数えない', async (t) => {
  const { api } = await boot(t);
  const d = api.store.state.designs[0];
  assert.deepEqual(plain(api.walkMovesOf(d, d.screens[0], 'kintone').filter((m) => m.part && m.part.type === 'graph').map((m) => [m.via, m.label, m.to.screenId])),
    [['to', '売上の推移', 's-list']]);
  const flow = ok(await call(api, 'get_flow', { design: '販売管理' }));
  assert.ok(JSON.stringify(flow).includes('売上の推移'), 'get_flow に移動先のあるグラフ');
  assert.ok(!JSON.stringify(flow).includes('件数の推移'), 'get_flow に移動先のないグラフは入れない');
  const edges = plain(api.flowModel(api.store.state, d).edges);
  assert.ok(edges.some((e) => e.from === 's:s-dash' && e.to === 's:s-list' && e.labels.includes('売上の推移')), '画面遷移図の線');
  const r = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  assert.deepEqual(r.deadEnds.filter((x) => x.item && /^p-g/.test(x.item.id)), []);
});

test('右のパネルと設定一覧と AI: グラフの移動先は画面・前の画面に戻るだけ（URL は選べない・断る）。通知文も書ける', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-sales');
  api.openScreen('s-dash');
  api.selectPart('p-g1');
  const sel = a.document.querySelector('#side-settings [data-pf="props.to"]');
  assert.deepEqual([...sel.options].map((o) => o.value).filter((v) => !v.startsWith('screen:')), ['', 'back', 'screen'], 'URL を選べない（この画面設計の画面の選択肢〔v2.3.1 の B3〕は、除いて比べる）');
  assert.ok(a.document.querySelector('#side-settings [data-pf="props.notice"]'), '通知文の欄');
  const g1 = ok(await call(api, 'get_screen', { design: '販売管理', screen: 'ダッシュボード' })).parts;
  assert.match(g1.find((p) => p.id === 'p-g1').setting, /移動先＝売上の一覧の画面/);
  assert.match(g1.find((p) => p.id === 'p-g1').setting, /通知文＝元のレポートを開きました。/);
  assert.equal(g1.find((p) => p.id === 'p-g1').notice, NOTICE);
  assert.ok(g1.find((p) => p.id === 'p-g1').to, 'get_screen の to');
  assert.equal('to' in g1.find((p) => p.id === 'p-g2'), false, '移動先も通知文もないグラフには to を書かない');
  const edit = (op) => call(api, 'edit_parts', { design: '販売管理', screen: 'ダッシュボード', ops: [{ op: 'update', part: 'p-g2', ...op }] });
  ok(await edit({ to: { back: true }, props: { notice: '戻りました。' } }));
  assert.equal(props(api, 'p-g2').to, 'back');
  assert.equal(props(api, 'p-g2').notice, '戻りました。');
  assert.equal((await edit({ to: { url: 'https://example.com' } })).ok, false, 'URL は断る');
  assert.equal((await edit({ props: { noAction: true } })).ok, false, 'グラフに noAction は書けない');
});
