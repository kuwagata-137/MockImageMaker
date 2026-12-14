'use strict';
// v2.0.0 #v2-5: 業務フロー図の AI のツール（list_business_flows・get_business_flow・set_business_flow・get_view_image の flow）のテスト。
// AI は業務フロー図を読み（工程の src を含む）、工程とリンク先を変更できる。MPD から作る・取り込み直す・出力する・削除するツールはない。
// 書く変更は aiWrite を通り、1 回の依頼＝1 回の変更・「AI が変更する前の状態」の行・読んだ後に人が変更したときの断り（expect）が働く。
// 名前は架空の業務（出張申請・旅費精算・顧客管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));

const screen = (id, name) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const STATUS = {
  id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', lookup: null, link: null,
  props: { states: [{ id: 't-draft', name: '下書き' }, { id: 't-wait', name: '承認待ち' }], actions: [] },
};
const design = (id, name, target, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens: [screen(`s1-${id}`, '一覧')], mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const app = (id, name, target, designIds) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [],
});
const NO_REF = { designId: null, screenId: null, stateId: null };
const step = (id, roleId, col, kind, text, src, ref = {}) => ({ id, roleId, col, kind, text, memo: '', ref: { ...NO_REF, ...ref }, src });
const src = (box, text, role) => ({ id: box, x: 0, y: 0, w: 120, h: 37, material: 'm-1', text, role });
// 出張申請の流れ（MPD から作った業務フロー図。工程 4 つ・矢印 3 本。「旅費を精算する」は Salesforce の旅費精算アプリにリンク済み。「規程を見る」は業務フロー図で追加した工程）
const FLOW = {
  id: 'bf-trip', name: '出張申請の流れ', description: '出張の申請から精算まで', createdAt: OLD, updatedAt: OLD, trashedAt: null,
  roles: [{ id: 'l-app', name: '申請者', memo: '' }, { id: 'l-boss', name: '上長', memo: '' }, { id: 'l-acc', name: '経理', memo: '' }],
  swimlane: {
    steps: [
      step('w-1', 'l-app', 0, 'start', '出張が決まる', src('e4', '出張が決まる', '申請者')),
      step('w-2', 'l-app', 1, 'input', '出張を申請する', src('e5', '出張を申請する', '申請者')),
      step('w-3', 'l-boss', 2, 'decision', '申請を承認する', src('e7', '申請を承認する', '上長')),
      step('w-4', 'l-acc', 3, 'task', '旅費を精算する', src('e9', '旅費を精算する', '経理'), { target: 'salesforce', appId: 'y-pay' }),
      step('w-5', 'l-acc', 4, 'task', '規程を見る', null),
    ],
    edges: [{ id: 'e-1', from: 'w-1', to: 'w-2', label: '' }, { id: 'e-2', from: 'w-2', to: 'w-3', label: '申請書' }, { id: 'e-3', from: 'w-3', to: 'w-4', label: '' }],
  },
  source: { id: 'm-1', name: '出張申請の流れ.html', kind: 'bdm', size: 4096, addedAt: OLD, memo: '', file: 'm-1.html', keys: ['e4', 'e5', 'e7', 'e9'] },
  revisions: [],
};
function sampleState() {
  return plain({
    schemaVersion: 4,
    settings: { customTargets: [], mapPos: {} },
    designs: [
      design('d-trip', '出張申請', 'kintone', { screens: [screen('s-list', '申請の一覧'), screen('s-in', '申請の入力')], items: [STATUS] }),
      design('d-pay', '旅費精算', 'salesforce'),
      design('d-cust', '顧客管理', 'salesforce'),
    ],
    systems: [app('y-trip', '出張申請アプリ', 'kintone', ['d-trip']), app('y-pay', '旅費精算アプリ', 'salesforce', ['d-pay'])],
    bizFlows: [FLOW, { ...FLOW, id: 'bf-old', name: '前の流れ', trashedAt: OLD, source: null }],
  });
}
async function boot(t) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  return {
    api,
    flow: (id = 'bf-trip') => plain(api.findBizFlow(api.store.state, id)),
    stepOf: (id) => plain(api.findBizFlow(api.store.state, 'bf-trip').swimlane.steps.find((w) => w.id === id)),
    call: async (tool, args = {}, session = 's-1') => plain(await api.aiDispatch(tool, args, { session, client: 'claude-code' })),
    toast: () => a.document.querySelector('#toast').textContent,
  };
}
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const ng = (r, code) => { assert.equal(r.ok, false, JSON.stringify(r.result)); if (code) assert.equal(r.error.code, code, r.error.message); return r.error; };

test('AI: list_business_flows は一覧（ごみ箱は trashed のときだけ）。get_business_flow は工程のリンク先 ref と元にした MPD の工程 src を返す', async (t) => {
  const { call } = await boot(t);
  const list = ok(await call('list_business_flows'));
  assert.deepEqual(list, { flows: [{ id: 'bf-trip', name: '出張申請の流れ', description: '出張の申請から精算まで', roles: 3, steps: 5, edges: 3, linkedSteps: 1, source: '出張申請の流れ.html', updatedAt: OLD }], total: 1, nextCursor: null });
  assert.deepEqual(ok(await call('list_business_flows', { trashed: true })).flows.map((f) => [f.name, !!f.trashed]), [['出張申請の流れ', false], ['前の流れ', true]]);
  assert.equal(ok(await call('list_business_flows', { query: '精算' })).total, 0);
  const g = ok(await call('get_business_flow', { flow: '出張申請の流れ' }));
  assert.equal(g.id, 'bf-trip');
  assert.equal(g.orientation, 'horizontal');
  assert.deepEqual(g.source, { name: '出張申請の流れ.html', addedAt: g.source.addedAt, steps: 4 });
  assert.deepEqual(g.roles.map((r) => [r.name, r.steps]), [['申請者', 2], ['上長', 1], ['経理', 2]]);
  assert.deepEqual(g.steps[3], {
    id: 'w-4', role: '経理', roleId: 'l-acc', col: 3, kind: 'task', text: '旅費を精算する', memo: '',
    ref: { target: 'Salesforce', app: { id: 'y-pay', name: '旅費精算アプリ' }, design: null, screen: null, state: null },
    src: { id: 'e9', text: '旅費を精算する', role: '経理', inSource: true },
  });
  assert.equal(g.steps[4].src, null, '業務フロー図で追加した工程');
  assert.equal(g.steps[0].ref, null);
  assert.deepEqual(g.links, [{ kind: 'app', id: 'y-pay', name: '旅費精算アプリ', path: 'Salesforce', steps: 1 }]);
  assert.deepEqual(g.edges.map((e) => e.label), ['', '申請書', '']);
  ng(await call('get_business_flow', { flow: '在庫の流れ' }), 'not_found');
});

test('AI: set_business_flow の links で、書いた工程のリンク先だけを変える（名前で書ける）。1 回の依頼＝1 回の変更。「AI が変更する前の状態」の行を残す', async (t) => {
  const { api, call, stepOf, flow, toast } = await boot(t);
  api.openSystem('bf-trip');
  const r = ok(await call('set_business_flow', {
    flow: 'bf-trip', expect: OLD,
    links: [
      { step: '出張を申請する', ref: { target: 'kintone', app: '出張申請アプリ', design: '出張申請', screen: '申請の入力', state: '下書き' } },
      { step: 'w-3', ref: { design: 'd-trip', screen: 's-list' } },
      { step: 'w-4', ref: null },
    ],
  }));
  assert.equal(r.linkedSteps, 2);
  assert.deepEqual(stepOf('w-2').ref, { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: 's-in', stateId: 't-draft' });
  assert.deepEqual(stepOf('w-3').ref, { ...NO_REF, designId: 'd-trip', screenId: 's-list' }, 'システムを書かなければ、システムの欄は持たない（札のシステムは画面設計のシステム）');
  assert.deepEqual(stepOf('w-4').ref, NO_REF, 'null で外す');
  assert.equal(stepOf('w-2').src.id, 'e5', 'src は残す');
  assert.equal(api.store.undoStack.length, 1, '開いている業務フロー図の変更は、元に戻すの 1 回分');
  assert.deepEqual(flow().revisions.map((x) => [x.kind, x.note]), [['ai', 'Claude Code が変更する前の状態']]);
  assert.equal(flow().revisions[0].snapshot.swimlane.steps[3].ref.appId, 'y-pay');
  assert.match(toast(), /Claude Code が業務フロー図「出張申請の流れ」を変更しました/);
  // 同じ接続の 2 回目は、行を増やさない。読んだまま送り直すと何も変わらない
  const g = ok(await call('get_business_flow', { flow: 'bf-trip' }));
  const same = await call('set_business_flow', { flow: 'bf-trip', links: [{ step: 'w-2', ref: g.steps[1].ref }] });
  assert.equal(ok(same) && same.result.changed, false);
  ok(await call('set_business_flow', { flow: 'bf-trip', links: [{ step: 'w-5', ref: { app: 'y-pay' } }] }));
  assert.equal(flow().revisions.length, 1);
  api.runCommand('undo');
  assert.deepEqual(stepOf('w-5').ref, NO_REF, '元に戻す 1 回で戻る');
  // 読んだ後に人が変更したら断る
  ng(await call('set_business_flow', { flow: 'bf-trip', expect: OLD, links: [{ step: 'w-1', ref: null }] }), 'stale');
});

test('AI: set_business_flow の steps で工程と矢印を置き換える。id で書いた工程は元にした MPD の工程（src）とリンク先を残し、新しい工程は MPD にない工程', async (t) => {
  const { call, flow } = await boot(t);
  const g = ok(await call('get_business_flow', { flow: 'bf-trip' }));
  const steps = [...g.steps.slice(0, 4), { role: '経理', text: '旅費を振り込む', ref: { app: '旅費精算アプリ', design: '旅費精算' } }];
  const r = ok(await call('set_business_flow', { flow: 'bf-trip', steps, edges: [...g.edges, { from: 'w-4', to: '旅費を振り込む', label: '精算書' }], orientation: 'vertical', name: '出張の申請と精算' }));
  const f = flow();
  assert.equal(f.name, '出張の申請と精算');
  assert.equal(f.swimlane.orientation, 'vertical');
  assert.deepEqual(f.swimlane.steps.map((w) => [w.text, w.src && w.src.id]), [['出張が決まる', 'e4'], ['出張を申請する', 'e5'], ['申請を承認する', 'e7'], ['旅費を精算する', 'e9'], ['旅費を振り込む', null]]);
  assert.deepEqual(f.swimlane.steps[3].ref, { target: 'salesforce', appId: 'y-pay', ...NO_REF }, '読んだまま送り直した ref は残す');
  assert.deepEqual(f.swimlane.steps[4].ref, { target: 'salesforce', appId: 'y-pay', designId: 'd-pay', screenId: null, stateId: null });
  assert.equal(f.swimlane.edges.length, 4);
  assert.deepEqual(r.steps.map((s) => s.key), ['出張が決まる', '出張を申請する', '申請を承認する', '旅費を精算する', '旅費を振り込む']);
  assert.equal(r.updatedAt, f.updatedAt);
});

test('AI: 断る — ごみ箱の業務フロー図・steps と links の両方・システムに入らないアプリ・アプリに入らない画面設計・design のない screen・今ない役割・書くものがない', async (t) => {
  const { call } = await boot(t);
  ng(await call('set_business_flow', { flow: '前の流れ', links: [{ step: 'w-1', ref: null }] }), 'trashed');
  ng(await call('set_business_flow', { flow: 'bf-trip', steps: [], links: [{ step: 'w-1', ref: null }] }), 'bad_request');
  ng(await call('set_business_flow', { flow: 'bf-trip' }), 'bad_request');
  const e1 = ng(await call('set_business_flow', { flow: 'bf-trip', links: [{ step: 'w-1', ref: { target: 'kintone', app: '旅費精算アプリ' } }] }), 'bad_request');
  assert.match(e1.message, /links\[0\]: .*システム「kintone」のアプリ/);
  const e2 = ng(await call('set_business_flow', { flow: 'bf-trip', links: [{ step: 'w-1', ref: { app: 'y-trip', design: '顧客管理' } }] }), 'bad_request');
  assert.match(e2.message, /「出張申請アプリ」に入っている画面設計/);
  ng(await call('set_business_flow', { flow: 'bf-trip', links: [{ step: 'w-1', ref: { screen: '申請の入力' } }] }), 'bad_request');
  ng(await call('set_business_flow', { flow: 'bf-trip', links: [{ step: 'w-1', ref: { design: '旅費精算', state: '下書き' } }] }), 'bad_request');
  const e3 = ng(await call('set_business_flow', { flow: 'bf-trip', steps: [{ role: '総務', text: '旅費を確かめる' }] }), 'not_found');
  assert.match(e3.message, /人にモックイメージメーカーで追加してもらってください/);
  ng(await call('set_business_flow', { flow: 'bf-trip', links: [{ step: '在庫を数える', ref: null }] }), 'not_found');
  // MPD からの作成・取り込み直し・出力・削除のツールはない
  for (const tool of ['create_business_flow', 'import_business_flow', 'export_business_flow', 'delete_business_flow']) ng(await call(tool, {}), 'unknown_tool');
});

test('AI: get_view_image の flow で、業務フロー図の画像（工程の下にリンク先の札）を返す。view "swimlane" のほかの図や、system と一緒には書けない', async (t) => {
  const { call } = await boot(t);
  const p = await call('get_view_image', { flow: '出張申請の流れ', view: 'swimlane' });
  assert.equal(p.ok, true, JSON.stringify(p.error));
  assert.deepEqual({ ...p.result, updatedAt: null }, { flow: { id: 'bf-trip', name: '出張申請の流れ' }, updatedAt: null, view: 'swimlane', boxes: 5, arrows: 3 });
  assert.equal(p.render.kind, 'image');
  assert.match(p.render.html, /出張申請の流れ ／ 業務フロー図/);
  assert.match(p.render.html, /Salesforce › 旅費精算アプリ/);
  ng(await call('get_view_image', { flow: 'bf-trip', system: 'y-trip', view: 'swimlane' }), 'bad_request');
  ng(await call('get_view_image', { flow: 'bf-trip', view: 'map' }), 'bad_request');
});

test('AI: set_business_flow も説明文を点検する。業務フロー図の説明と工程に日付・長い文を書くと warnings で修正を促す（設計ノートは案内しない）。変えていない工程は点検しない', async (t) => {
  const { call } = await boot(t);
  const r = ok(await call('set_business_flow', { flow: 'bf-trip', description: '2026-12-01 に決めた出張の流れ', links: [{ step: 'w-1', ref: null }] }));
  assert.deepEqual(r.warnings, [
    '業務フロー図「出張申請の流れ」の説明を確認してください。日付が含まれています。検討の経緯と理由は書かないでください（業務フロー図の画面には設計ノートがありません。read_guide の "writing"）。',
  ]);
  const g = ok(await call('get_business_flow', { flow: 'bf-trip' }));
  const steps = [...g.steps, { role: '経理', text: '出張旅費の精算書を受け取って内容を確認し、仮払いと相殺する' }];
  const r2 = ok(await call('set_business_flow', { flow: 'bf-trip', steps }));
  assert.equal(r2.warnings.length, 1, '変えていない工程は点検しない');
  assert.match(r2.warnings[0], /^業務フロー図の工程「出張旅費の精算書を受け取って内容を確認し、仮払いと相殺する」が \d+ 字あります（目安 20 字）。/);
  assert.match(r2.warnings[0], /業務フロー図の画面には設計ノートがありません/);
});
