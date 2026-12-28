'use strict';
// v2.2.2 K18: 位置が極端に大きいデータでも、線の文字の位置を探す処理が終わる。
// 終わらない処理は、同じプロセスの中では止められないため、子プロセスに時間の上限を付けて実行する
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const HARNESS = JSON.stringify(require.resolve('./harness'));
const BOOT_LIMIT = 150000; // ミリ秒。起動を含む。パソコンの負荷が高い時は、起動だけで 30 秒ほどかかる
const DRAW_LIMIT = 5000; // ミリ秒。1 つの場面の処理時間
function child(body) {
  const code = `const { bootApp } = require(${HARNESS});
    (async () => { const app = bootApp(); const api = await app.api(); const out = {}; ${body}
      process.stdout.write(JSON.stringify(out), () => process.exit(0)); })().catch((e) => { console.error(e); process.exit(1); });`;
  const r = spawnSync(process.execPath, ['-e', code], { timeout: BOOT_LIMIT, encoding: 'utf8', windowsHide: true });
  assert.equal(r.error, undefined, '上限の時間内に終わらない');
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('K18: 線・ボックス・文字の座標が極端に大きい時も、位置を探す処理が終わり、その文字は今までの位置のまま', () => {
  const out = child(`
    for (const v of [1e6, 1e9, 1e18, 1e300, -1e18, -1e300, Infinity, NaN]) {
      const wire = (id) => ({ id });
      const wires = [wire('a'), wire('b'), wire('c')];
      const routes = { a: { wps: [[0, 100], [v, 100]] }, b: { wps: [[50, 0], [50, v]] }, c: { wps: [[v, v], [v, 0], [0, 0]] } };
      const label = (w, x, y) => ({ wire: w, end: 'from', lines: ['文字'], x, y, w: 80, h: 16 });
      const labels = [label(wires[0], 6, 81), label(wires[1], 56, 6), label(wires[2], v, v)];
      const t0 = Date.now();
      api.clearWireLabels(labels, [{ x: v, y: v, w: 200, h: 64 }, { x: 0, y: v, w: 200, h: 64 }, { x: 300, y: 60, w: 200, h: 64 }], wires, routes);
      out[String(v)] = { ms: Date.now() - t0, far: Object.is(labels[2].x, v) && Object.is(labels[2].y, v) };
    }`);
  for (const [v, r] of Object.entries(out)) {
    assert.ok(r.ms < DRAW_LIMIT, `${v}: ${r.ms} ミリ秒`);
    assert.ok(r.far, `${v}: 極端な位置の文字は動かさない`);
  }
  assert.equal(Object.keys(out).length, 8);
});

test('K18: 大きい値と負の値の混じった位置（mapPos）を取り込んでも、関連図の描画が短時間で終わる', () => {
  const out = child(`
    const names = ['顧客', '商品', '見積', '請求', '受注管理'];
    const ids = names.map((n) => api.actions.createDesign(n, 'kintone'));
    const items = ids.map((id, i) => api.actions.addItem(id, 'text1', { name: names[i] + '番号' }));
    const s = JSON.parse(JSON.stringify(api.store.state));
    [[2, 0], [2, 1], [3, 2], [4, 2], [4, 0], [3, 1]].forEach(([from, to], i) => {
      const d = s.designs.find((x) => x.id === ids[from]);
      const src = s.designs.find((x) => x.id === ids[to]).items[0];
      d.items.push({ ...JSON.parse(JSON.stringify(d.items[0])), id: 'i-x' + i, name: names[to] + '番号', lookup: { db: { designId: ids[to], name: '', free: false }, key: { itemId: src.id, name: src.name }, copies: [] } });
    });
    const at = (x, y) => ({ x, y });
    s.settings.mapPos = Object.fromEntries([at(40, 40), at(1e6, 40), at(-1e7, 500), at(1e7, -1e7), at(400, 300)].map((p, i) => ['d:' + ids[i], p]));
    const y = { state: api.normalizeState(s) };
    const model = api.mapModel(y.state, null);
    const wires = api.mapWires(model);
    const t0 = Date.now();
    const pos = api.mapWireLayout(model, y.state.settings.mapPos, wires, () => 80);
    const svg = api.mapEdgesSvg(model, pos, 800, 600);
    Object.assign(out, { ms: Date.now() - t0, lines: (svg.match(/class="mw-line"/g) || []).length, kept: y.state.settings.mapPos['d:' + ids[3]] });`);
  assert.equal(out.lines, 6);
  assert.deepEqual(out.kept, { x: 1e7, y: -1e7 }, '上限以内の位置は書き換えない');
  assert.ok(out.ms < DRAW_LIMIT, `${out.ms} ミリ秒`);
});
