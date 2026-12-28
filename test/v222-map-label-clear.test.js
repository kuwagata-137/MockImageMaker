'use strict';
// v2.2.2 K18: 関連図の線の文字を、ほかの線と重ならない位置に置く。線と文字の位置は、描いた SVG から読む
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

// 線 [{ id, pts }] と、文字の下地 [{ x, y, w, h, text }]
function readSvg(svg) {
  const lines = [...svg.matchAll(/<path class="mw-line"[^>]*data-wire="([^"]*)" data-wps="([^"]*)"/g)]
    .map((m) => ({ id: m[1], pts: m[2].split(' ').map((p) => p.split(',').map(Number)) }));
  const labels = [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="3" fill="#fff" opacity=".92"\/><text[^>]*>([^<]*)/g)]
    .map((m) => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4], text: m[5] }));
  return { lines, labels };
}
const crosses = (r, a, b) => Math.min(a[0], b[0]) < r.x + r.w && Math.max(a[0], b[0]) > r.x && Math.min(a[1], b[1]) < r.y + r.h && Math.max(a[1], b[1]) > r.y;
const hidden = ({ lines, labels }) => labels.filter((r) => lines.some((l) => l.pts.slice(1).some((p, i) => crosses(r, l.pts[i], p))));
const overlaps = (labels) => labels.filter((r, i) => labels.some((q, j) => j > i && r.x < q.x + q.w && q.x < r.x + r.w && r.y < q.y + q.h && q.y < r.y + r.h));

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  return app.api();
}
const node = (key) => ({ key, name: key });
const edge = (from, to, label) => ({ from, to, kind: 'lookup', labels: [label] });
// a → b の横の線を、c → d の縦の線が、a のすぐ右で横切る図。gap は a と b の間
function crossing(api, gap = 460, more = null) {
  const model = { nodes: ['a', 'b', 'c', 'd'].map(node), edges: [edge('a', 'b', 'ルックアップ'), edge('c', 'd', '担当者')] };
  const at = { a: { x: 40, y: 240 }, b: { x: 240 + gap, y: 240 }, c: { x: 190, y: 40 }, d: { x: 190, y: 440 } };
  if (more) more(model, at);
  const pos = api.mapWireLayout(model, at, api.mapWires(model), () => 64);
  return { model, pos, svg: (o) => readSvg(api.mapEdgesSvg(model, pos, 1000, 700, o)) };
}
const labelOf = (r, text) => r.labels.find((l) => l.text === text);

test('K18: 線の文字がほかの線と重なる時は、同じ線に沿った、ほかの線と重ならない位置に置く', async (t) => {
  const api = await boot(t);
  const r = crossing(api).svg();
  assert.deepEqual(hidden(r), []);
  assert.equal(r.labels.length, 2);
  const l = labelOf(r, 'ルックアップ');
  const own = r.lines.find((x) => x.id.startsWith('a|b'));
  const y = own.pts[0][1];
  assert.ok(Math.min(Math.abs(l.y + l.h - y), Math.abs(l.y - y)) <= 4, '自分の線のすぐ上か、すぐ下');
  assert.ok(l.x >= own.pts[0][0] && l.x + l.w <= own.pts[own.pts.length - 1][0] - 16, '自分の線の範囲の中。矢印の先にも重ねない');
});

test('K18: 空いた位置がない時と、線が 1,000 本を超える図では、今までの位置のまま。画面遷移図の文字は変えない', async (t) => {
  const api = await boot(t);
  const right = 240 + 6; // 今までの位置: ボックスの右の辺から 6 離した、線のすぐ上
  const at = (r) => labelOf(r, 'ルックアップ').x;
  assert.equal(at(crossing(api, 110).svg()), right, 'a と b の間が狭い時');
  assert.equal(at(crossing(api).svg({ style: () => ({ col: '#1d3f6e', w: 2, mark: 'n' }), label: (e) => e.labels })), right, '画面遷移図の描き方の時');
  const many = crossing(api, 460, (model, pos) => {
    for (let i = 0; i < 40; i++) {
      model.nodes.push(node('n' + i));
      pos['n' + i] = { x: 40 + (i % 8) * 400, y: 3000 + Math.floor(i / 8) * 1500 };
    }
    for (let i = 0; model.edges.length < 1001; i++) {
      const [p, q] = [Math.floor(i / 39), i % 39];
      model.edges.push(edge('n' + p, 'n' + (q >= p ? q + 1 : q), '参照'));
    }
  });
  assert.equal(many.model.edges.length, 1001);
  assert.equal(at(many.svg()), right, '線が 1,001 本の時');
});

test('K18: 線の多い図でも、線に重なる文字が減り、文字どうしの重なりは増えない', async (t) => {
  const api = await boot(t);
  const model = { nodes: Array.from({ length: 12 }, (_, i) => node('d' + i)), edges: [] };
  for (let i = 0; i < 12; i++) [3, 5].forEach((k) => model.edges.push(edge('d' + i, 'd' + ((i + k) % 12), `項目${i}_${k}`)));
  const wires = api.mapWires(model);
  const pos = api.mapWireLayout(model, {}, wires, () => 64);
  const before = readSvg(api.mapEdgesSvg(model, pos, 1000, 700, { style: () => ({ col: '#1d3f6e', w: 2, mark: 'n' }) }));
  const after = readSvg(api.mapEdgesSvg(model, pos, 1000, 700));
  assert.ok(hidden(before).length > 0, '見本に、改修前に重なる文字がある');
  assert.ok(hidden(after).length < hidden(before).length, `${hidden(before).length} → ${hidden(after).length}`);
  assert.ok(overlaps(after.labels).length <= overlaps(before.labels).length);
  assert.equal(after.labels.length, before.labels.length);
});
