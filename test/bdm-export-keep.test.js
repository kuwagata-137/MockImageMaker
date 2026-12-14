'use strict';
// bdm-export.js の keepOriginal・dropBoxes（v2.0.0 #v2-5。業務フロー図の MPD への出力）のテスト。
// 元の MPD の、工程と対応しない箱（グループ枠・補足〔メモ〕・業務フロー図に取り込んでいない工程の箱）を出力に残し、
// 業務フロー図で削除した工程の箱（dropBoxes）は外すことを確かめる。組み方は bdm-compose.js。
// MPD（MultipurposeDiagramMaker で保存した HTML）は、テストの中で文字として組み立てる。図の中身は架空の業務（出張申請）だけ。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { extractBdmState } = require('../bdm-state');
const { bdmPlan, planFromHtml } = require('../bdm-swimlane');
const { exportBdmHtml } = require('../bdm-export');

const TRIP = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'materials', 'bdm-trip-state.json'), 'utf8'));
const BACKSLASH = String.fromCharCode(92);

// ── HTML の見本（test/bdm-export.test.js と同じ組み立て方）──
const page = (head) => `<!DOCTYPE html>\n<html><head><title>図</title>${head}</head>\n<body>\n<div id="app"></div>\n</body></html>`;
const bdmJson = (st) => JSON.stringify(st).replace(/<\/script>/gi, '<' + BACKSLASH + '/script>');
const saved = (st) => page(`<script id="swimlane-state">window.__SWIMLANE_STATE__=${bdmJson(st)};</script>`);

// ── 元の MPD の見本 ──
// 出張申請の図に、グループ枠（申請者のレーン）と、補足（上長のレーン。「上長が承認する」へ矢印。矢印には経路の欄）を追加した物
const GROUP = { id: 'e20', type: 'group_box', x: 10, y: 60, w: 200, h: 200, text: '申請の手続き', lid: 'e1' };
const MEMO = { id: 'e21', type: 'supplement', x: 230, y: 200, w: 100, h: 40, text: '旅費規程を確認する', lid: 'e2' };
const MEMO_EDGE = { id: 'e22', from: 'e21', to: 'e7', label: '', fromLabel: '', toLabel: '', fromLid: null, toLid: null, waypoints: [{ x: 280, y: 270 }] };
const FRAMED = { ...TRIP, nodes: [...TRIP.nodes, GROUP, MEMO], edges: [...TRIP.edges, MEMO_EDGE], uid: 22 };
// 業務フロー図に取り込んでいない工程の箱にする箱（出張精算書）と、それにつながる矢印（概算払いを処理する → 出張精算書）
const SHEET = TRIP.nodes.find((n) => n.text === '出張精算書');
const SHEET_EDGE = TRIP.edges.find((e) => e.to === SHEET.id);

// ── 渡す形の見本 ──
// 読み取りの案（bdmPlan）を、業務フロー図に取り込んだときと同じ形にする（作業の key は 'w-' ＋ 箱の id・box は元の箱の id）。
// skip の箱は取り込まない（工程にしない）。noBox の箱は、box なし（業務フロー図で新しく描いた工程）にする
function payloadOf(state, { skip = [], noBox = [], ...extra } = {}) {
  const plan = bdmPlan(state);
  const used = (key) => !skip.includes(key);
  return {
    name: '出張申請', lanes: plan.roles.slice(),
    steps: plan.steps.filter((s) => used(s.key)).map((s) => ({
      key: `w-${s.key}`, lane: plan.roles.indexOf(s.role), col: s.col, kind: s.kind, text: s.text, box: noBox.includes(s.key) ? null : s.key,
    })),
    edges: plan.edges.filter((e) => used(e.from) && used(e.to)).map((e) => ({ from: `w-${e.from}`, to: `w-${e.to}`, label: e.label })),
    ...extra,
  };
}
const nodeById = (st, id) => st.nodes.find((n) => n.id === id);
const allIds = (st) => [...st.lanes, ...st.nodes, ...st.edges].map((o) => o.id);
const idNumber = (id) => Number(id.slice(1));

test('keepOriginal なし: 今までと同じ（グループ枠・補足・取り込んでいない工程の箱は出力に入らない）。true 以外の値と dropBoxes は働かない', () => {
  const base = payloadOf(FRAMED, { skip: [SHEET.id] });
  const out = exportBdmHtml(saved(FRAMED), base);
  const st = extractBdmState(out.html);
  assert.deepEqual(st.nodes.filter((n) => [GROUP.id, MEMO.id, SHEET.id].includes(n.id)), [], 'グループ枠・補足・出張精算書の箱は消える');
  assert.equal(st.edges.some((e) => e.id === MEMO_EDGE.id || e.id === SHEET_EDGE.id), false);
  assert.deepEqual(out.warnings, []);
  for (const keepOriginal of ['true', 1, {}, false]) {
    const other = exportBdmHtml(saved(FRAMED), { ...base, keepOriginal, dropBoxes: ['e5'] });
    assert.equal(other.html, out.html, `keepOriginal が ${JSON.stringify(keepOriginal)} のときは、出力が 1 文字も変わらない`);
  }
});

test('keepOriginal: true — 工程に対応しないグループ枠・補足・工程の箱を元の欄のまま残し、補足と工程をつなぐ矢印も残す', () => {
  const payload = payloadOf(FRAMED, { skip: [SHEET.id], keepOriginal: true });
  const out = exportBdmHtml(saved(FRAMED), payload);
  assert.deepEqual(out.warnings, [], '残した箱の分だけで食い違いを知らせない');
  const st = extractBdmState(out.html);
  for (const n of [GROUP, MEMO, SHEET]) assert.deepEqual(nodeById(st, n.id), n, `箱 ${n.id}（${n.text}）は id・位置・大きさ・ほかの欄が元のまま`);
  assert.deepEqual(st.nodes.slice(-3).map((n) => n.id), [SHEET.id, GROUP.id, MEMO.id], '残した箱は、工程の箱の後ろに、元の並びの順');
  assert.deepEqual(st.edges.find((e) => e.id === MEMO_EDGE.id), MEMO_EDGE, '補足 → 上長が承認する の矢印は元の欄のまま（端の工程の箱が動いていないので経路も残す）');
  assert.deepEqual(st.edges.find((e) => e.id === SHEET_EDGE.id), SHEET_EDGE, '概算払いを処理する → 出張精算書 の矢印も残す');
  assert.deepEqual(st.lanes, TRIP.lanes, 'レーンは追加しない（残した箱のレーンは出力にある）');
  assert.deepEqual(out.counts, { lanes: st.lanes.length, steps: st.nodes.length, edges: st.edges.length }, '件数は出力した図全体の数');
  assert.deepEqual(out.counts, { lanes: 3, steps: 10, edges: 9 });
});

test('keepOriginal: true — 端の工程の箱が動いた、残した矢印は、経路の欄を消す（工程どうしの矢印と同じ）', () => {
  const payload = payloadOf(FRAMED, { keepOriginal: true });
  payload.steps = payload.steps.map((s) => (s.box === 'e7' ? { ...s, col: 20 } : s));
  const out = exportBdmHtml(saved(FRAMED), payload);
  assert.deepEqual(out.warnings, []);
  const edge = extractBdmState(out.html).edges.find((e) => e.id === MEMO_EDGE.id);
  assert.deepEqual([edge.from, edge.to, 'waypoints' in edge, edge.fromLid, edge.toLid], [MEMO.id, 'e7', false, null, null]);
});

test('dropBoxes — 書いた箱（業務フロー図で削除した工程の箱）と、その箱につながる矢印は出力に入らない', async (t) => {
  const SHEET_MEMO_EDGE = { id: 'e23', from: MEMO.id, to: SHEET.id, label: '' };
  const orig = { ...FRAMED, edges: [...FRAMED.edges, SHEET_MEMO_EDGE], uid: 23 };
  await t.test('並びの中の文字でない物は外し、文字の id だけを使う', () => {
    const out = exportBdmHtml(saved(orig), payloadOf(orig, { skip: [SHEET.id], keepOriginal: true, dropBoxes: [5, null, SHEET.id, ''] }));
    assert.deepEqual(out.warnings, []);
    const st = extractBdmState(out.html);
    assert.equal(nodeById(st, SHEET.id), undefined, '出張精算書の箱は入らない');
    assert.equal(st.edges.some((e) => e.id === SHEET_EDGE.id || e.id === SHEET_MEMO_EDGE.id), false, '出張精算書につながる矢印は入らない');
    assert.deepEqual(nodeById(st, MEMO.id), MEMO, 'ほかの残す箱は残る');
    assert.ok(st.edges.some((e) => e.id === MEMO_EDGE.id));
  });
  await t.test('並びでない値は空の並びとして扱う（bad_request にしない）', () => {
    const out = exportBdmHtml(saved(orig), payloadOf(orig, { skip: [SHEET.id], keepOriginal: true, dropBoxes: SHEET.id }));
    const st = extractBdmState(out.html);
    assert.deepEqual(nodeById(st, SHEET.id), SHEET);
    assert.ok(st.edges.some((e) => e.id === SHEET_MEMO_EDGE.id));
  });
  await t.test('工程が使っている箱は、dropBoxes に書いても工程の箱として出力する', () => {
    const out = exportBdmHtml(saved(orig), payloadOf(orig, { keepOriginal: true, dropBoxes: ['e5'] }));
    assert.equal(extractBdmState(out.html).nodes.filter((n) => n.id === 'e5').length, 1);
    assert.deepEqual(out.warnings, []);
  });
});

test('keepOriginal: true — 残した箱のレーンが出力のレーンにないとき、元のレーンを後ろに 1 回だけ追加する', () => {
  const extraLane = { id: 'e24', name: '総務', bg: '#fdf4ff', hd: '#e9d5ff', w: 220 };
  const frame = { id: 'e25', type: 'group_box', x: 670, y: 60, w: 200, h: 100, text: '手配', lid: 'e24' };
  const cross = { id: 'e26', type: 'crosslane', x: 220, y: 640, w: 660, h: 37, mainPos: 640, thick: 37, text: '出張を手配する', lid: 'e2', fromLid: 'e2', toLid: 'e24' };
  const orig = { ...FRAMED, lanes: [...TRIP.lanes, extraLane], nodes: [...FRAMED.nodes, frame, cross], uid: 26 };
  const payload = payloadOf(FRAMED, { keepOriginal: true }); // 業務フロー図の役割は 申請者・上長・経理（総務はない）
  const out = exportBdmHtml(saved(orig), payload);
  assert.deepEqual(out.warnings, [], '追加したレーンは、役割の並びの比べる対象から外す');
  const st = extractBdmState(out.html);
  assert.deepEqual(st.lanes, [...TRIP.lanes, extraLane], '総務のレーンを元の欄のまま後ろに追加する（2 つの箱が指しても 1 回）');
  assert.deepEqual(nodeById(st, frame.id), frame);
  assert.deepEqual(nodeById(st, cross.id), cross, '複数レーンの箱の fromLid・toLid もそのまま');
  assert.deepEqual(planFromHtml(out.html).roles, ['申請者', '上長', '経理', '総務'], 'MPD で読み直すと、追加したレーンも役割として読める');
});

test('keepOriginal: true — 新しく振る id は、残した箱・矢印の id と重ならない', async (t) => {
  await t.test('業務フロー図で新しく描いた工程（box なし）があるとき', () => {
    const payload = payloadOf(FRAMED, { noBox: ['e5'], keepOriginal: true });
    const out = exportBdmHtml(saved(FRAMED), payload);
    const st = extractBdmState(out.html);
    const ids = allIds(st);
    assert.equal(new Set(ids).size, ids.length, 'id が重ならない');
    assert.deepEqual(nodeById(st, 'e5'), TRIP.nodes.find((n) => n.id === 'e5'), '工程が使わなかった元の「出張を申請する」の箱は残る');
    const fresh = st.nodes.find((n) => n.text === '出張を申請する' && n.id !== 'e5');
    assert.ok(idNumber(fresh.id) > FRAMED.uid, '新しい工程の箱は、元の番号より後の id');
    assert.equal(st.uid, Math.max(...ids.map(idNumber)), 'uid は最後に使った番号');
    assert.deepEqual(out.warnings, []);
  });
  await t.test('元の図で、残す箱・矢印の id がレーンの id と重なっているとき（壊れた保存データ）は、新しい id にして矢印もつなぎ直す', () => {
    const memo = { ...MEMO, id: 'e1' };
    const edge = { ...MEMO_EDGE, id: 'e2', from: 'e1' };
    const orig = { ...TRIP, nodes: [...TRIP.nodes, memo], edges: [...TRIP.edges, edge] };
    const out = exportBdmHtml(saved(orig), payloadOf(orig, { keepOriginal: true }));
    const st = extractBdmState(out.html);
    const ids = allIds(st);
    assert.equal(new Set(ids).size, ids.length, 'id が重ならない');
    const keptMemo = st.nodes.find((n) => n.type === 'supplement');
    const keptEdge = st.edges.find((e) => e.to === 'e7' && e.from === keptMemo.id);
    assert.ok(idNumber(keptMemo.id) > TRIP.uid && idNumber(keptEdge.id) > TRIP.uid, '重なった id は、元の番号より後の新しい id');
    assert.deepEqual({ ...keptMemo, id: memo.id }, memo, 'id のほかは元の欄のまま');
    assert.equal(st.uid, Math.max(...ids.map(idNumber)));
    assert.deepEqual(out.warnings, []);
  });
});

test('keepOriginal: true — 出力を planFromHtml で読み直すと、業務フロー図の工程・矢印と、残した工程の箱の両方が読める', () => {
  const payload = payloadOf(FRAMED, { skip: [SHEET.id], keepOriginal: true });
  const out = exportBdmHtml(saved(FRAMED), payload);
  const read = planFromHtml(out.html);
  const readKeys = read.steps.map((s) => s.key).sort();
  assert.deepEqual(readKeys, [...payload.steps.map((s) => s.box), SHEET.id].sort(), '業務フロー図の工程の箱と、残した出張精算書の箱を読む（グループ枠・補足は工程にならない）');
  const pairs = read.edges.map((e) => `${e.from}→${e.to}`);
  for (const e of payload.edges) assert.ok(pairs.includes(`${e.from.slice(2)}→${e.to.slice(2)}`), `矢印 ${e.from} → ${e.to} を読む`);
  assert.ok(pairs.includes(`${SHEET_EDGE.from}→${SHEET.id}`), '残した矢印（概算払いを処理する → 出張精算書）も読む');
  assert.equal(read.edges.length, payload.edges.length + 1);
  assert.match(read.steps.find((s) => s.key === 'e7').memo, /補足: 旅費規程を確認する/, '残した補足は、MPD で読み直すと、つながる工程のメモに入る');
  assert.equal(read.steps.find((s) => s.key === SHEET.id).text, '出張精算書');
});
