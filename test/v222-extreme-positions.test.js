'use strict';
// v2.2.2 K18: 図の位置と大きさが極端に大きいデータを読み込んだ時は、その値を捨てて自動の位置・大きさに戻し、図の描画が終わる。
// 終わらない処理は、同じプロセスの中では止められないため、子プロセスに時間の上限を付けて実行する
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const HARNESS = JSON.stringify(require.resolve('./harness'));
const BOOT_LIMIT = 150000; // ミリ秒。起動を含む
const DRAW_LIMIT = 5000; // ミリ秒。1 つの図の描画時間
const HUGE = '[1e18, -1e18, 1e300, 1.1e7, -1.1e7]';

// 子プロセスで使う部分: CRM の見本から、位置を持つ図の全部（描く関数と、位置・大きさの入れ方）を作る
const SETUP = `
  api.buildCrmSample({ name: '顧客管理システム', target: 'salesforce', look: 'salesforce' });
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const base = copy(api.store.state);
  const sw = base.systems[0].swimlane;
  base.bizFlows = [api.normalizeBizFlow({ id: 'bf-1', name: '商談の業務', roles: copy(base.systems[0].roles), swimlane: copy(sw) })];
  base.settings.targets = { salesforce: { id: 'rel-1', description: '', lanes: [{ id: base.systems[0].id }], swimlane: { steps: [
    { id: 'w-1', roleId: base.systems[0].id, col: 0, kind: 'task', text: '登録する' }, { id: 'w-2', roleId: base.systems[0].id, col: 1, kind: 'task', text: '確認する' }], edges: [{ id: 'e-1', from: 'w-1', to: 'w-2', label: '' }] } } };
  const flowD = base.designs.reduce((a, b) => (b.screens.length > a.screens.length ? b : a)).id;
  const procD = base.designs.find((d) => api.processModel(d).nodes.length > 2).id;
  const D = (s, id) => s.designs.find((d) => d.id === id);
  const spread = (keys, v) => Object.fromEntries(keys.map((k, i) => [k, i % 2 ? { x: v, y: 200 * i } : { x: 300 * i, y: v }]));
  const maps = {
    関連図: { set: (s, v) => { s.settings.mapPos = spread(base.designs.map((d) => 'd:' + d.id), v); }, get: (s) => s.settings.mapPos,
      draw: (s) => { const m = api.mapModel(s); const pos = api.mapWireLayout(m, s.settings.mapPos, api.mapWires(m), () => 80); return api.mapEdgesSvg(m, pos, 800, 600); } },
    編集の画面の関連図: { set: (s, v) => { D(s, flowD).mapPos = spread(base.designs.map((d) => 'd:' + d.id), v); }, get: (s) => D(s, flowD).mapPos,
      draw: (s) => { const m = api.mapModel(s, flowD); const pos = api.mapWireLayout(m, D(s, flowD).mapPos, api.mapWires(m), () => 80); return api.mapEdgesSvg(m, pos, 800, 600); } },
    アプリ関連図: { set: (s, v) => { s.systems[0].mapPos = spread(base.designs.map((d) => 'd:' + d.id), v); }, get: (s) => s.systems[0].mapPos, draw: (s) => api.appMapHtml(s, s.systems[0]) },
    ステータスの流れ: { set: (s, v) => { D(s, procD).processPos = spread(api.processModel(D(base, procD)).nodes.map((n) => n.key), v); }, get: (s) => D(s, procD).processPos,
      draw: (s) => api.viewHtml('process', s, D(s, procD), D(s, procD).processPos) },
  };
  for (const vertical of [false, true]) {
    maps['画面遷移図' + (vertical ? '（縦向き）' : '（横向き）')] = { set: (s, v) => { D(s, flowD).flowPos = spread(D(base, flowD).screens.map((x) => 's:' + x.id), v); if (vertical) D(s, flowD).flowVertical = true; else delete D(s, flowD).flowVertical; },
      get: (s) => D(s, flowD).flowPos, draw: (s) => api.viewHtml('flow', s, D(s, flowD), D(s, flowD).flowPos) };
    maps['アプリ画面遷移図' + (vertical ? '（縦向き）' : '（横向き）')] = { set: (s, v) => { s.systems[0].flowPos = spread(api.appFlowModel(base, base.systems[0]).nodes.map((n) => n.key), v); if (vertical) delete s.systems[0].flowOrientation; else s.systems[0].flowOrientation = 'horizontal'; },
      get: (s) => s.systems[0].flowPos, draw: (s) => api.appFlowHtml(s, s.systems[0]) };
  }
  const swims = { スイムレーン図: (s) => s.systems[0], 業務フロー図: (s) => s.bizFlows[0], アプリ相関図: (s) => ({ ...s.settings.targets.salesforce, roles: s.settings.targets.salesforce.lanes }) };
  const drawSwim = (s, name) => api.swimlaneHtml(s, name === 'アプリ相関図' ? api.relationOwner(s, 'salesforce') : swims[name](s));
  const swimSets = {
    位置: (y, o, v) => y.swimlane.steps.forEach((w, i) => { w.pos = { [o]: i % 2 ? { flow: v, cross: 60, roleId: w.roleId, col: w.col } : { flow: 100 + i * 80, cross: v, roleId: w.roleId, col: w.col } }; }),
    工程の大きさ: (y, o, v) => { y.swimlane.steps[1].size = { [o]: { w: Math.abs(v), h: Math.abs(v) } }; },
    レーンの太さ: (y, o, v) => { y.roles[0].laneW = { [o]: Math.abs(v) }; },
  };
  const swimGet = (y, o) => ({ 位置: y.swimlane.steps.map((w) => (w.pos ? w.pos[o] : null)), 大きさ: y.swimlane.steps.map((w) => (w.size ? w.size[o] : null)), 太さ: y.roles.map((r) => (r.laneW ? r.laneW[o] : null)) });
  const turn = (y, o) => { if (o === 'vertical') y.swimlane.orientation = 'vertical'; else delete y.swimlane.orientation; };`;

function child(body) {
  const code = `const { bootApp } = require(${HARNESS});
    (async () => { const app = bootApp(); const api = await app.api(); const out = {}; ${SETUP} ${body}
      process.stdout.write(JSON.stringify(out), () => process.exit(0)); })().catch((e) => { console.error(e); process.exit(1); });`;
  const r = spawnSync(process.execPath, ['-e', code], { timeout: BOOT_LIMIT, encoding: 'utf8', windowsHide: true });
  assert.equal(r.error, undefined, '上限の時間内に終わらない');
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const checkRows = (out, names) => {
  names.forEach((n) => assert.ok(out[n], `${n} を調べていない`));
  Object.entries(out).forEach(([n, r]) => {
    assert.ok(r.same, `${n}: 極端に大きい値を捨て、自動の位置・大きさの図と同じになる`);
    assert.ok(r.ms < DRAW_LIMIT, `${n}: ${r.ms} ミリ秒`);
  });
};

test('K18: ボックスの位置が極端に大きいデータを読み込むと、その位置を捨て、関連図・画面遷移図・ステータスの流れ・アプリの図の描画が終わる', () => {
  const out = child(`
    for (const [name, m] of Object.entries(maps)) for (const v of ${HUGE}) {
      const s = copy(base); m.set(s, v); const n = api.normalizeState(s);
      const plain = copy(base); m.set(plain, 0); Object.keys(m.get(plain)).forEach((k) => delete m.get(plain)[k]);
      const kept = Object.keys(m.get(n)).length; const t0 = Date.now();
      out[name + ' ' + v] = { same: !kept && m.draw(n) === m.draw(api.normalizeState(plain)), ms: Date.now() - t0 };
    }`);
  checkRows(out, ['関連図 1000000000000000000', '画面遷移図（横向き） 1e+300', '画面遷移図（縦向き） 1e+300', 'アプリ画面遷移図（横向き） -1000000000000000000', 'アプリ画面遷移図（縦向き） 1e+300', 'アプリ関連図 1e+300', 'ステータスの流れ 1e+300']);
});

test('K18: スイムレーン図・業務フロー図・アプリ相関図は、工程の位置・工程の大きさ・レーンの太さが極端に大きい時に、その値を捨てて描画が終わる', () => {
  const out = child(`
    for (const [name, of] of Object.entries(swims)) for (const o of ['horizontal', 'vertical']) for (const [k, set] of Object.entries(swimSets)) for (const v of ${HUGE}) {
      const s = copy(base); turn(of(s), o); const plain = api.normalizeState(copy(s)); set(of(s), o, v);
      const n = api.normalizeState(s); const same = JSON.stringify(swimGet(of(n), o)) === JSON.stringify(swimGet(of(plain), o)); const t0 = Date.now();
      out[[name, o, k, v].join(' ')] = { same: same && drawSwim(n, name) === drawSwim(plain, name), ms: Date.now() - t0 };
    }`);
  checkRows(out, ['スイムレーン図 horizontal 位置 1e+300', '業務フロー図 vertical 工程の大きさ 1e+300', 'アプリ相関図 vertical レーンの太さ 1000000000000000000']);
  assert.equal(Object.keys(out).length, 3 * 2 * 3 * 5);
});

test('K18: 上限（1e7）以内の位置・大きさは、読み込んでも 1 つも変わらない', () => {
  const out = child(`
    out.bad = []; out.count = 0;
    for (const v of [0, 0.5, -0.5, 123.4, 1510000, -1510000, 9999999.9, 1e7, -1e7]) {
      for (const [name, m] of Object.entries(maps)) { const s = copy(base); m.set(s, v); const want = JSON.stringify(m.get(s)); out.count++; if (JSON.stringify(m.get(api.normalizeState(copy(s)))) !== want) out.bad.push(name + ' ' + v); }
      for (const [name, of] of Object.entries(swims)) for (const o of ['horizontal', 'vertical']) {
        const s = copy(base); turn(of(s), o); swimSets.位置(of(s), o, v); if (v > 100) { swimSets.工程の大きさ(of(s), o, v); swimSets.レーンの太さ(of(s), o, Math.round(v)); }
        const want = JSON.stringify(swimGet(of(s), o)); out.count++; if (JSON.stringify(swimGet(of(api.normalizeState(copy(s))), o)) !== want) out.bad.push(name + ' ' + o + ' ' + v);
      }
    }
    const y = api.store.state.systems[0]; const r = y.roles[0];
    out.wide = api.actions.setLaneWidth(y.id, r.id, 1e18); out.laneW = api.store.state.systems[0].roles[0].laneW || null; out.ok = api.actions.setLaneWidth(y.id, r.id, 300);`);
  assert.deepEqual(out.bad, []);
  assert.equal(out.count, 9 * (8 + 6));
  assert.equal(out.wide, false, 'レーンの太さの欄にも、上限を超える値を入れられない');
  assert.equal(out.laneW, null);
  assert.equal(out.ok, true);
});
