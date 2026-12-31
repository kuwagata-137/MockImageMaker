'use strict';
// v2.3.0 段階 3: 参照されない履歴ファイルの削除・保存先の移動・1 段上への移動・保存できなかった変更のコピーの復元・資料の削除

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const L = require('../data-location');
const { initStorage } = require('../storage');
const { initMaterials } = require('../materials-main');
const { sweepHistory, KEEP_MS } = require('../storage-history-sweep');
const { splitJob } = require('../storage-history-payload');
const { inflateHistory, writeHistoryFiles, historyFilesIn, lostNotice } = require('../storage-history');
const { writeRescue, hashOf } = require('../storage-rescue');
const { moveData, verifyCopy } = require('../data-move');
const { moveUp } = require('../data-move-up');
const { prepareDataLocation } = require('../data-location-startup');
const { ownMark } = require('../data-in-use');
const { createMainStorage, bootApp } = require('./harness');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const LATER = Date.now() + KEEP_MS + 60000; // 今作ったファイルの、残す期間が過ぎた時刻
const row = (id, snapshot) => ({ id, kind: 'ai', date: '2026-12-01T00:00:00.000Z', note: '', snapshot });
// 写しを含む版 5 のデータ。texts は画面設計 d1 の履歴の中身
const full = (...texts) => JSON.stringify({
  schemaVersion: 5, settings: { targets: { kintone: { description: '', revisions: [row('r-t', { description: '相関図の前の説明' })] } } },
  systems: [{ id: 'y-1', name: 'アプリ', revisions: [], materials: [{ id: 'm-1', name: 'a.pdf', file: 'm-1.pdf' }] }], bizFlows: [],
  designs: [{ id: 'd1', name: '顧客', revisions: texts.map((x, i) => row(`r-${i}`, { id: 'd1', name: x })) }],
});
function place(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v230-sweep-'));
  t.after(() => F.removeFolder(root));
  return root;
}
// text のデータを dir に置く。戻り値は、履歴ファイルの名前の並び
async function put(dir, text, name = 'designs.json') {
  const job = splitJob(text);
  fs.mkdirSync(dir, { recursive: true });
  await writeHistoryFiles(dir, job.files);
  fs.writeFileSync(path.join(dir, name), job.text);
  return [...job.files.keys()];
}
const names = (dir) => fs.readdirSync(path.join(dir, 'history')).sort();
const designFile = (list) => list.find((n) => n.startsWith('design-'));
const read = (dir, name = 'designs.json') => fs.readFileSync(path.join(dir, name), 'utf8');
const readFull = async (dir, name) => { const r = await inflateHistory(dir, read(dir, name)); assert.equal(lostNotice(r.lost), null); return r.text; };

test('どのデータも参照しない履歴ファイルだけを、期間が過ぎた後に削除する', async (t) => {
  const dir = path.join(place(t), 'data');
  const kept = [...await put(dir, full('今')), ...await put(dir, full('1 つ前'), 'designs.json.bak'), ...await put(dir, full('別名'), 'designs-not-loaded-x.json')];
  const unused = designFile(await put(dir, full('不要'), 'x.json'));
  const folder = path.join(dir, 'history');
  for (const n of ['利用者のメモ.txt', 'design-x.json', 'note.json.br']) fs.writeFileSync(path.join(folder, n), 'x');
  fs.writeFileSync(path.join(folder, `${unused}.0123abcd.tmp`), 'x');
  const listKept = async () => [path.join(dir, 'designs-not-loaded-x.json')];
  assert.equal(await sweepHistory({ dir, listKept }), 0, '作成から 7 日以内は残す');
  assert.ok(names(dir).includes(unused));
  assert.equal(await sweepHistory({ dir, listKept, now: LATER }), 2);
  assert.deepEqual(names(dir), [...new Set([...kept, '利用者のメモ.txt', 'design-x.json', 'note.json.br'])].sort());
});

test('参照元を読めない時・ほかのパソコンが使用中の時は、1 件も削除しない', async (t) => {
  const dir = path.join(place(t), 'data');
  await put(dir, full('不要'), 'x.json');
  await put(dir, full('今'));
  const before = names(dir);
  const run = (listKept) => sweepHistory({ dir, listKept, now: LATER });
  await assert.rejects(run(async () => [path.join(dir, 'ない.json')]));
  await assert.rejects(run(async () => { throw new Error('一覧を読めない'); }));
  fs.writeFileSync(path.join(dir, 'designs.json.bak'), '{"壊れた');
  await assert.rejects(run(), /\.bak を読めません/);
  fs.unlinkSync(path.join(dir, 'designs.json.bak'));
  const mark = path.join(dir, 'in-use-0123456789ab.json');
  fs.writeFileSync(mark, JSON.stringify({ host: 'OTHER-PC', user: 'x', pid: 1, updatedAt: new Date().toISOString() }));
  assert.equal(await run(), 0);
  assert.deepEqual(names(dir), before);
  fs.unlinkSync(mark);
  assert.equal(await run(), 1);
  fs.renameSync(path.join(dir, 'designs.json'), path.join(dir, 'y.json'));
  await assert.rejects(run(), /designs\.json がありません/);
});

test('起動の後に削除し、削除した履歴ファイルは、同じ履歴を保存する時に作り直す', async (t) => {
  const dir = path.join(place(t), 'data');
  await put(dir, full('今'));
  const old = designFile(await put(dir, full('前の履歴'), 'x.json'));
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => LATER;
  const h = {};
  const storage = initStorage({ getPath: () => path.dirname(dir) }, { handle: (n, f) => { h[n] = f; } }, { dataDir: dir });
  assert.equal((await h['storage:load']()).json, full('今'));
  await storage.whenIdle();
  Date.now = realNow;
  assert.ok(!names(dir).includes(old));
  const refs = JSON.parse(full('前の履歴'));
  const mark = 'ab'.repeat(16); // 印の乱数（v2.3.1 の D1）
  refs.designs[0].revisions[0].snapshot = { $mimSnapshot: `${mark}-1` };
  refs.settings.targets.kintone.revisions = [];
  assert.deepEqual(await h['storage:save'](null, { json: JSON.stringify(refs), mark, owners: [{ name: 'design-d1', nos: [1] }], snapshots: [[1, JSON.stringify({ id: 'd1', name: '前の履歴' })]] }), { ok: true });
  assert.ok(names(dir).includes(old));
});

test('保存先の移動: 履歴ファイルを一緒に移し、中身が違うコピーは、大きさが同じでも断る', async (t) => {
  const root = place(t);
  const [from, to, copy] = ['from', 'to', 'copy'].map((n) => path.join(root, n));
  const [name] = await put(from, full('今'));
  await F.copyFolder(from, copy, {});
  const file = path.join(copy, 'history', name);
  const data = fs.readFileSync(file);
  data[data.length - 1] ^= 1;
  fs.writeFileSync(file, data);
  await assert.rejects(verifyCopy(from, copy, () => false), /履歴ファイル .* の中身が合いません/);
  await moveData({ from, to });
  assert.equal(await readFull(to), full('今'));
});

test('1 段上への移動の後: 前のフォルダに保存された変更の履歴ファイルを、移した先で削除済みの物も含めてコピーする', async (t) => {
  for (const choice of ['old', 'target']) {
    const root = place(t);
    const to = path.join(root, '共有');
    const old = path.join(to, 'モックイメージメーカー');
    const [pc1, pc2] = ['pc1', 'pc2'].map((n) => path.join(root, n));
    for (const u of [pc1, pc2]) L.writeLocation(u, { dir: old });
    const first = designFile(await put(old, full('移す前')));
    await moveUp({ current: old, userData: pc1, me: ownMark() });
    assert.equal(await readFull(to), full('移す前'));
    // 移した先では、別のパソコンが履歴を変え、前の履歴ファイルを削除した
    await put(to, full('移した先の変更'));
    fs.unlinkSync(path.join(to, 'history', first));
    const changed = JSON.stringify({ ...JSON.parse(full('移す前')), 前のフォルダの変更: true });
    await put(old, changed); // 休止していたパソコンの保存。履歴ファイルは、移した時の物をそのまま参照する
    const place2 = await prepareDataLocation({ userData: pc2, ask: async (kind) => (kind === 'movedChanged' ? choice : null) });
    assert.equal(place2.dir, to);
    await place2.holder.stop();
    const kept = fs.readdirSync(to).filter((n) => /^designs-not-loaded-/.test(n));
    assert.equal(kept.length, 1);
    const [now, other] = choice === 'old' ? [changed, full('移した先の変更')] : [full('移した先の変更'), changed];
    assert.equal(await readFull(to), now, choice);
    assert.equal(await readFull(to, kept[0]), other, choice);
    assert.match(place2.notice, /履歴ファイル 1 件/);
  }
});

test('コピーの復元: 写しを含むコピーを、履歴ファイルに分けて保存する。版 4 のコピーは分けない', async (t) => {
  for (const version of [5, 4]) {
    const userData = place(t);
    const dir = path.join(userData, 'share');
    const copy = JSON.stringify({ ...JSON.parse(full('コピーの履歴')), schemaVersion: version });
    await put(dir, full('今'));
    await writeRescue(userData, { dir, json: copy, dataHashes: [hashOf(read(dir))] });
    const h = {};
    const storage = initStorage({ getPath: () => userData }, { handle: (n, f) => { h[n] = f; } }, { dataDir: dir });
    assert.equal((await h['storage:load']()).json, copy, 'ページには、写しを含む内容を渡す');
    await storage.whenIdle();
    assert.equal(read(dir).includes('コピーの履歴'), version === 4);
    assert.equal(await readFull(dir), copy);
    assert.deepEqual(fs.readdirSync(path.join(userData, 'unsaved-changes')), []);
  }
});

test('コピーの復元の履歴ファイルは、ページの保存と同じ名前になる（4 種類の対象）', async (t) => {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const file = path.join(st.dataDir, 'designs.json');
  const swim = { steps: [], edges: [] };
  const flow = { name: '受付', description: '', roles: [], swimlane: swim };
  const app0 = { name: 'アプリ', target: '独自', description: '', roles: [], swimlane: swim, designIds: [] };
  const design = { id: 'd1', name: '顧客', target: '独自', description: '', trashedAt: null, items: [], screens: [{ id: 's1', name: '一覧', parts: [] }] };
  fs.mkdirSync(st.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 5, settings: { customTargets: ['独自'], mapPos: {}, targets: { 独自: { description: '', lanes: [], swimlane: swim, revisions: [row('r-t', { description: '前', lanes: [], swimlane: swim })] } } },
    systems: [{ id: 'y1', ...app0, revisions: [row('r-y', app0)] }], bizFlows: [{ id: 'b1', ...flow, revisions: [row('r-b', flow)] }], designs: [{ ...design, revisions: [row('r-d', design)] }] }));
  const app = bootApp({ storage: st });
  const api = await app.api();
  t.after(() => app.close());
  api.actions.renameDesign('d1', '変更後');
  await api.store.whenSaved();
  await st.whenIdle();
  const saved = names(st.dataDir);
  assert.equal(saved.length, 4);
  assert.deepEqual([...splitJob(await readFull(st.dataDir)).files.keys()].sort(), saved);
  assert.deepEqual(historyFilesIn(read(st.dataDir)).sort(), saved);
});

test('資料の削除: 版 5 のデータと、別の名前で残した版 5 のデータの資料を残し、ほかの資料を削除する', async (t) => {
  const userData = place(t);
  const dir = path.join(userData, 'share');
  await put(dir, full('今'));
  await put(dir, full('別名').replace('m-1.pdf', 'm-2.pdf'), 'designs-not-loaded-x.json');
  const files = path.join(dir, 'files', 'y-1');
  fs.mkdirSync(files, { recursive: true });
  for (const n of [1, 2, 3]) fs.writeFileSync(path.join(files, `m-${n}.pdf`), 'x');
  const h = {};
  const ipcMain = { handle: (n, f) => { h[n] = f; } };
  const app = { getPath: () => userData, isPackaged: true };
  const storage = initStorage(app, ipcMain, { dataDir: dir });
  initMaterials({ app, ipcMain, storage });
  await h['storage:load']();
  assert.equal((await h['materials:sweep'](null, { keep: { 'y-1': ['m-1.pdf'] } })).ok, true);
  assert.deepEqual(fs.readdirSync(files).sort(), ['m-1.pdf', 'm-2.pdf']);
});
