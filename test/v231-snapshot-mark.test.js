'use strict';
// v2.3.1 段階 1（D1）: 取り込んだ HTML の知らない欄に、写しの印 { "$mimSnapshot": 番号 } や履歴ファイルへの参照 { "$mimHistory": … } があっても、
// ほかの画面設計の履歴の写しが、保存データと出力に入らない。
//  - 写しの印に、ページを開くごとの乱数を入れる（ページと main で同じ形）
//  - 取り込みと、出力した HTML を開く時に、印の形の値を外す
//  - AI のツールの入口でも、印の形の値を受け取らない
// 架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMainStorage, bootApp } = require('./harness');
const { snapshotNoRe, createPayloadReader } = require('../storage-history-payload');

const SECRET = 'SECRET-OLD-VERSION 単価表 12345';
const row = (id, kind, snapshot, more = {}) => ({ id, kind, date: '2026-12-01T00:00:00.000Z', note: '', snapshot, ...more });
const design = (id, name, more = {}) => ({ id, name, target: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, items: [], screens: [{ id: `s-${id}`, name: '一覧', parts: [], callouts: [] }], ...more });
// 画面設計「顧客管理」（d1）に、第 1 版の履歴の行（写しの説明に SECRET）があるデータ
const seed = () => ({ schemaVersion: 5, settings: { customTargets: [], mapPos: {} }, systems: [],
  designs: [{ ...design('d1', '顧客管理'), revisions: [row('r-1', 'revision', design('d1', '顧客管理（前の版）', { description: SECRET }), { no: 1, changes: null, baseNo: null })] }] });

async function boot(t, state = seed()) {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  fs.mkdirSync(st.dataDir, { recursive: true });
  const file = path.join(st.dataDir, 'designs.json');
  fs.writeFileSync(file, JSON.stringify(state));
  const open = async (more = {}) => {
    const app = bootApp({ storage: st, ...more });
    const api = await app.api();
    t.after(async () => { await api.store.whenSaved().catch(() => {}); await new Promise((r) => setTimeout(r, 0)); app.close(); });
    return { app, api };
  };
  return { st, file, open, read: () => fs.readFileSync(file, 'utf8') };
}
const plain = (v) => JSON.parse(JSON.stringify(v));
// 出力した HTML の形のファイル（中の画面設計は d）
function exportedHtml(api, d) {
  const payload = { format: api.EMBED_FORMAT, schemaVersion: 5, appVersion: '2.3.0', exportedAt: '2026-12-30T00:00:00.000Z', data: { schemaVersion: 5, settings: { customTargets: [], mapPos: {} }, designs: [d] }, peers: [], screenPeers: [] };
  return `<!DOCTYPE html><html><head><script type="application/json" id="${api.EMBED_ID}">${JSON.stringify(payload).replace(/</g, '\\u003c')}</` + 'script></head><body></body></html>';
}
// 細工した画面設計: 知らない欄に、前の形の印（番号だけ）を 30 個と、画面の知らない欄に 1 個
function crafted(more = {}) {
  const dv = design('dv', 'ベンダーの画面設計', { memoX: Array.from({ length: 30 }, (_, i) => ({ $mimSnapshot: i + 1 })), ...more });
  dv.screens[0].zz = { $mimSnapshot: 1 };
  return dv;
}

test('ページと main の印の正規表現が同じで、印にページを開くごとの乱数が入る', async (t) => {
  const e = await boot(t);
  const a = await e.open();
  const b = await e.open();
  assert.match(a.api.SNAP_MARK, /^[0-9a-f]{32}$/);
  assert.notEqual(a.api.SNAP_MARK, b.api.SNAP_MARK, '開くごとに違う');
  assert.equal(a.api.SNAP_REF_RE.source, snapshotNoRe(a.api.SNAP_MARK).source);
  assert.equal(a.api.SNAP_REF_RE.flags, snapshotNoRe(a.api.SNAP_MARK).flags);
  const { json } = a.api.stateWithRefs(a.api.store.state);
  assert.ok(json.includes(`{"$mimSnapshot":"${a.api.SNAP_MARK}-`), '写しの所は、乱数の入った印になる');
  assert.ok(!json.includes(SECRET));
});

test('main: 乱数の合わない印と、前の形の印は、写しに置き換えない。乱数のない依頼は断る', () => {
  const jobOf = createPayloadReader();
  const mark = 'ab'.repeat(16);
  const snapshot = JSON.stringify({ id: 'd1', description: SECRET });
  const state = { schemaVersion: 5, designs: [{ id: 'd1', revisions: [{ id: 'r-1', snapshot: { $mimSnapshot: `${mark}-1` } }] },
    { id: 'dv', a: { $mimSnapshot: 1 }, b: { $mimSnapshot: '1' }, c: { $mimSnapshot: `${'cd'.repeat(16)}-1` }, d: `{"$mimSnapshot":"${mark}-1"}` }] };
  const job = jobOf({ json: JSON.stringify(state), mark, owners: [{ name: 'design-d1', nos: [1] }], snapshots: [[1, snapshot]] });
  const [text, full] = [JSON.parse(job.text), JSON.parse(job.full())];
  assert.ok(text.designs[0].revisions[0].snapshot.$mimHistory, '履歴の行は、履歴ファイルへの参照になる');
  assert.deepEqual(full.designs[0].revisions[0].snapshot, JSON.parse(snapshot));
  for (const s of [text, full]) assert.deepEqual(s.designs[1], state.designs[1], 'ほかの値は、そのまま残る');
  assert.equal(job.text.split('$mimHistory').length - 1, 1);
  assert.equal(job.full().split(SECRET).length - 1, 1);
});

test('取り込んだ HTML の知らない欄の印は、ほかの画面設計の写しに置き換わらない（保存、再起動、出力）', async (t) => {
  const e = await boot(t);
  const first = await e.open();
  const res = await first.api.importHtmlText(exportedHtml(first.api, crafted()));
  assert.equal(res.status, 'added');
  await first.api.store.whenSaved();
  await e.st.whenIdle();
  const saved = e.read();
  assert.equal(saved.split('$mimHistory').length - 1, 1, '履歴ファイルへの参照は、d1 の行の 1 つだけ');
  assert.ok(!saved.includes(SECRET));
  assert.ok(!saved.includes('$mimSnapshot'), '印の形の値は、取り込みの時に外す');
  const second = await e.open();
  const dv = second.api.store.state.designs.find((d) => d.id === 'dv');
  assert.ok(!JSON.stringify(dv).includes(SECRET), '再起動の後も、d1 の写しが入らない');
  assert.ok(!second.api.buildStandaloneHtml(dv, second.api.store.state).includes(SECRET), '出力した HTML に入らない');
  assert.equal(plain(second.api.store.state.designs.find((d) => d.id === 'd1').revisions[0].snapshot).description, SECRET, 'd1 の履歴の行は、元のまま読める');
});

test('取り込みの時に、印の形の値（写しの印と、履歴ファイルへの参照）を、どの位置でも外す。ほかの知らない欄は残す', async (t) => {
  const e = await boot(t);
  const { api } = await e.open();
  await api.actions.renameDesign('d1', '顧客管理 2'); // d1 の履歴ファイルを作る
  await api.store.whenSaved();
  await e.st.whenIdle();
  const ref = JSON.parse(e.read()).designs[0].revisions[0].snapshot; // d1 の履歴ファイルへの、本物の参照
  assert.ok(ref.$mimHistory);
  const dv = crafted({ keepMe: { memo: '残す欄', list: [1, 'a'] }, stolen: ref, nested: { deep: [{ x: ref }] },
    revisions: [row('r-x', 'revision', ref, { no: 1, changes: null, baseNo: null }), row('r-y', 'revision', { $mimSnapshot: `${api.SNAP_MARK}-1` }, { no: 2, changes: null, baseNo: null })] });
  assert.equal((await api.importHtmlText(exportedHtml(api, dv))).status, 'added');
  const got = plain(api.store.state.designs.find((d) => d.id === 'dv'));
  assert.deepEqual(got.keepMe, { memo: '残す欄', list: [1, 'a'] });
  assert.equal(JSON.stringify(got).includes('$mimHistory'), false);
  assert.equal(JSON.stringify(got).includes('$mimSnapshot'), false);
  assert.deepEqual(got.revisions.map((r) => r.snapshot), [null, null], '履歴の行の写しの所の印は、写しのない行にする');
  await api.store.whenSaved();
  await e.st.whenIdle();
  assert.equal(e.read().split('$mimHistory').length - 1, 1);
  const again = await e.open();
  assert.ok(!JSON.stringify(again.api.store.state.designs.find((d) => d.id === 'dv')).includes(SECRET));
});

test('出力した HTML を開く時も、印の形の値を外す', async (t) => {
  const e = await boot(t);
  const { api } = await e.open();
  const html = api.buildStandaloneHtml(api.store.state.designs[0], api.store.state);
  const dv = crafted({ stolen: { $mimHistory: { file: 'design-d1-0123456789abcdef.json.br', key: '00' } } });
  const payload = { format: api.EMBED_FORMAT, schemaVersion: 5, appVersion: '2.3.1', exportedAt: '2026-12-30T00:00:00.000Z', data: { schemaVersion: 5, settings: { customTargets: [], mapPos: {} }, designs: [dv] }, peers: [], screenPeers: [] };
  const swapped = html.replace(new RegExp(`(<script type="application/json" id="${api.EMBED_ID}">)[\\s\\S]*?(</` + 'script>)'), (_m, a, b) => a + JSON.stringify(payload).replace(/</g, '\\u003c') + b);
  assert.notEqual(swapped, html);
  const alone = bootApp({ html: swapped, url: 'file:///C:/work/vendor.html' });
  const api2 = await alone.api();
  t.after(() => alone.close());
  const text = JSON.stringify(api2.store.state.designs[0]);
  assert.equal(api2.store.state.designs[0].id, 'dv');
  assert.ok(!text.includes('$mimSnapshot') && !text.includes('$mimHistory'));
});

test('AI のツールの入口は、印の形の値が入った依頼を断る', async (t) => {
  const e = await boot(t);
  let onRequest = null;
  const { api } = await e.open({ aiAPI: { onRequest: (cb) => { onRequest = cb; }, ready: () => {} } });
  assert.equal(typeof onRequest, 'function');
  const before = JSON.stringify(api.store.state.designs.map((d) => d.name));
  for (const bad of [{ $mimSnapshot: 1 }, { $mimHistory: { file: 'design-d1-0123456789abcdef.json.br', key: '00' } }]) {
    const res = await onRequest({ tool: 'update_design', args: { design: 'd1', description: '説明', extra: [bad] }, session: 's1', client: 'test' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'bad_request');
  }
  assert.equal(JSON.stringify(api.store.state.designs.map((d) => d.name)), before);
});
