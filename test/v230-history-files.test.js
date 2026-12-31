'use strict';
// v2.3.0 段階 1: 履歴の行の写しを、designs.json から履歴ファイル（history/*.json.br）へ分離する（storage-history.js・storage-history-payload.js）。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMainStorage, bootApp } = require('./harness');
const { inflateHistory, writeHistoryFiles, snapshotEntry, historyFileName } = require('../storage-history');
const { isAppRel, skipCopy } = require('../data-app-files');

const swim = (name) => ({ steps: [{ id: 'w-1', name, laneId: null }], edges: [] });
const row = (id, kind, snapshot, more = {}) => ({ id, kind, date: '2026-12-01T00:00:00.000Z', note: '', snapshot, ...more });
const design = (id, name) => ({ id, name, target: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, items: [], screens: [{ id: `s-${id}`, name: '一覧', parts: [], callouts: [] }] });
// 4 種類の対象（画面設計・アプリ・アプリ相関図・業務フロー図）に、履歴の行がある版 4 のデータ
const seed = () => ({
  schemaVersion: 4,
  settings: { customTargets: [], mapPos: {}, targets: { kintone: { description: '今', lanes: [], swimlane: swim('今'), revisions: [row('r-t', 'ai', { description: '相関図の前の説明 $& $1', lanes: [], swimlane: swim('前') })] } } },
  systems: [{ id: 'y-1', name: '顧客管理', target: 'kintone', description: '今', roles: [], swimlane: swim('今'), designIds: ['d1'], revisions: [row('r-y', 'ai', { name: '顧客管理', target: 'kintone', description: 'アプリの前の説明', roles: [], swimlane: swim('前'), designIds: ['d1'] })] }],
  bizFlows: [{ id: 'bf-1', name: '受付', description: '今', roles: [], swimlane: swim('今'), revisions: [row('r-b', 'ai', { name: '受付', description: '業務フロー図の前の説明', roles: [], swimlane: swim('前') })] }],
  designs: [{ ...design('d1', '顧客'), revisions: [
    row('r-1', 'revision', design('d1', '第 1 版の名前'), { no: 1, changes: null, baseNo: null }),
    row('r-2', 'ai', design('d1', '改行\nと "引用符" と {"$mimHistory":{"file":"x","key":"0"}}'), { no: null, changes: null, baseNo: null }),
  ] }, design('d2', '履歴なし')],
});

async function boot(t, { state = seed(), prepare = () => {} } = {}) {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const file = path.join(st.dataDir, 'designs.json');
  const folder = path.join(st.dataDir, 'history');
  fs.mkdirSync(st.dataDir, { recursive: true });
  if (state) fs.writeFileSync(file, JSON.stringify(state));
  prepare({ file, folder });
  const open = async () => {
    const app = bootApp({ storage: st });
    const api = await app.api();
    t.after(async () => { await api.store.whenSaved().catch(() => {}); await new Promise((r) => setTimeout(r, 0)); app.close(); });
    return { app, api };
  };
  return { st, file, folder, open, read: () => fs.readFileSync(file, 'utf8'), names: () => (fs.existsSync(folder) ? fs.readdirSync(folder) : []) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const snapshotsOf = (s) => plain([...s.designs, ...s.systems, ...s.bizFlows, ...Object.values(s.settings.targets)].map((x) => (x.revisions || []).map((r) => [r.id, r.snapshot])));
const saveOnce = async (api, st, name = '変更後の名前') => { api.actions.renameDesign('d2', name); await api.store.whenSaved(); await st.whenIdle(); };

test('写しを履歴ファイルへ分離して保存し、次の起動で元の写しに戻る（4 種類の対象）', async (t) => {
  const e = await boot(t);
  const first = await e.open();
  const before = snapshotsOf(first.api.store.state);
  await saveOnce(first.api, e.st);
  const text = e.read();
  assert.equal(JSON.parse(text).schemaVersion, 5);
  for (const s of ['第 1 版の名前', 'アプリの前の説明', '相関図の前の説明', '業務フロー図の前の説明', '$mimSnapshot']) assert.ok(!text.includes(s), s);
  assert.deepEqual(e.names().map((n) => n.replace(/-[0-9a-f]{16}\.json\.br$/, '').replace(/^relation-.*/, 'relation')).sort(), ['biz-bf-1', 'design-d1', 'relation', 'system-y-1']);
  const second = await e.open();
  assert.deepEqual(snapshotsOf(second.api.store.state), before);
  assert.equal(second.app.document.querySelector('#banner').hidden, true, '通知を表示しない');
  assert.equal(second.api.actions.restoreRevision('d1', 'r-1'), true);
  assert.equal(second.api.store.state.designs[0].name, '第 1 版の名前');
  assert.equal(second.api.actions.restoreRelationRevision('kintone', 'r-t'), true);
  assert.equal(second.api.store.state.settings.targets.kintone.description, '相関図の前の説明 $& $1');
});

test('履歴が変わらない保存では履歴ファイルを作らず、写しも送り直さない。前に作ったファイルは書き換えない', async (t) => {
  const e = await boot(t);
  const { app, api } = await e.open();
  const sent = [];
  const save = app.window.storageAPI.save;
  app.window.storageAPI.save = (p) => { sent.push(p.snapshots.length); return save(p); };
  await saveOnce(api, e.st, '1 回目');
  const names = e.names();
  await saveOnce(api, e.st, '2 回目');
  assert.deepEqual(sent, [5, 0]);
  assert.deepEqual(e.names(), names);
  api.actions.restoreRevision('d1', 'r-1');
  await api.store.whenSaved();
  assert.equal(sent[2], 1, '追加した行の写しだけを送る');
  assert.equal(e.names().length, names.length + 1);
  assert.ok(names.every((n) => e.names().includes(n)), '.bak が参照する前のファイルを残す');
  api.store.undo();
  await api.store.whenSaved();
  api.store.redo(); // 一度外れた写しを、もう一度送る
  await api.store.whenSaved();
  assert.equal(sent[4], 1);
  assert.equal((await inflateHistory(e.st.dataDir, e.read())).lost.size, 0);
});

test('履歴ファイルを読めない時も画面設計を開き、参照を残したまま保存する。ファイルが戻れば履歴も戻る', async (t) => {
  for (const kind of ['missing', 'broken']) {
    const e = await boot(t);
    const first = await e.open();
    const before = snapshotsOf(first.api.store.state);
    await saveOnce(first.api, e.st);
    const targets = e.names().filter((n) => !n.startsWith('system'));
    const kept = targets.map((n) => [path.join(e.folder, n), fs.readFileSync(path.join(e.folder, n))]);
    kept.forEach(([f, data]) => (kind === 'missing' ? fs.unlinkSync(f) : fs.writeFileSync(f, data.subarray(0, data.length - 5))));
    const { app, api } = await e.open();
    assert.equal(api.store.state.designs[0].name, '顧客', kind);
    assert.match(app.document.querySelector('#banner').textContent, kind === 'missing' ? /3 件を読み込めませんでした（見つからない: 3 件）/ : /（壊れている: 3 件）/);
    assert.equal(api.actions.restoreRevision('d1', 'r-1'), false);
    assert.equal(api.actions.restoreRelationRevision('kintone', 'r-t'), false);
    assert.equal(api.actions.restoreSystemRevision('y-1', 'r-y'), true, '読めた履歴は戻せる');
    await saveOnce(api, e.st, `${kind} の後`);
    kept.forEach(([f, data]) => fs.writeFileSync(f, data));
    const last = await e.open();
    const [d, , , biz, rel] = snapshotsOf(last.api.store.state);
    assert.deepEqual([d, biz, rel], [before[0], before[3], before[4]], kind);
  }
});

test('履歴ファイルを書けない時は、designs.json を変えずに保存の失敗とし、次の保存で写しを全部送り直す', async (t) => {
  const e = await boot(t, { prepare: ({ folder }) => fs.writeFileSync(folder, 'フォルダと同じ名前のファイル') });
  const { app, api } = await e.open();
  const before = e.read();
  app.window.console.error = () => {};
  api.actions.renameDesign('d2', '失敗');
  await assert.rejects(api.store.whenSaved());
  assert.equal(e.read(), before);
  fs.unlinkSync(e.folder);
  await saveOnce(api, e.st, '成功');
  assert.equal(e.names().length, 4);
  assert.equal((await inflateHistory(e.st.dataDir, e.read())).lost.size, 0);
});

test('ほかのパソコンが履歴ファイルを削除しても、次の保存で作り直す', async (t) => {
  const e = await boot(t);
  const { api } = await e.open();
  await saveOnce(api, e.st, '1 回目');
  const names = e.names();
  names.forEach((n) => fs.unlinkSync(path.join(e.folder, n)));
  await saveOnce(api, e.st, '2 回目');
  assert.deepEqual(e.names(), names);
});

test('写しの改変を照合で見つける。名前にフォルダを含む参照は読まない', async (t) => {
  const e = await boot(t, { state: null });
  const entries = [snapshotEntry('{"a":1}'), snapshotEntry('{"a":2}'), snapshotEntry('{"a":1}')];
  const name = historyFileName('design-d/1', entries);
  await writeHistoryFiles(e.st.dataDir, new Map([[name, entries]]));
  assert.deepEqual(e.names(), [name], '一時ファイルを残さない');
  const ref = (file, key) => `{"$mimHistory":{"file":"${file}","key":"${key}"}}`;
  const good = `[${entries.map((x) => ref(name, x.key)).join(',')}]`;
  assert.equal((await inflateHistory(e.st.dataDir, good)).text, '[{"a":1},{"a":2},{"a":1}]');
  const wrong = ref(name, '00');
  assert.deepEqual([(await inflateHistory(e.st.dataDir, wrong)).text, (await inflateHistory(e.st.dataDir, wrong)).lost.get(name)], [wrong, 'broken']);
  assert.equal((await inflateHistory(e.st.dataDir, ref('../designs.json.br', '00'))).lost.get('../designs.json.br'), 'broken');
});

test('保存先を移す時に、履歴ファイルもコピーする', () => {
  assert.equal(isAppRel('history/design-d1-0.json.br'), true);
  assert.equal(skipCopy('history'), false);
});

test('保存できなかった変更のコピーは写しを含む 1 ファイルで残り、次の起動で履歴も復元する', async (t) => {
  const e = await boot(t, { prepare: ({ folder }) => fs.writeFileSync(folder, 'フォルダと同じ名前のファイル') });
  const { initStorage } = require('../storage');
  const start = () => {
    const handlers = {};
    const storage = initStorage({ getPath: () => e.st.dir }, { handle: (ch, fn) => { handlers[ch] = fn; } });
    return { ...storage, ipc: (ch, ...args) => handlers[ch](null, ...args) };
  };
  const st1 = start();
  assert.equal(JSON.parse((await st1.ipc('storage:load')).json).schemaVersion, 4);
  const state = { ...seed(), schemaVersion: 5 };
  const full = JSON.stringify(state);
  const snapshot = JSON.stringify(state.designs[0].revisions[0].snapshot);
  const mark = 'ab'.repeat(16); // 印の乱数（v2.3.1 の D1）
  const payload = { json: full.replace(snapshot, () => `{"$mimSnapshot":"${mark}-7"}`), mark, owners: [{ name: 'design-d1', nos: [7] }], snapshots: [[7, snapshot]] };
  assert.equal((await st1.ipc('storage:save', payload)).ok, false);
  const copy = await st1.flushRescue();
  assert.equal(fs.readFileSync(copy, 'utf8'), full);
  fs.unlinkSync(e.folder);
  const st2 = start();
  const r = await st2.ipc('storage:load');
  assert.equal(r.json, full);
  assert.match(r.notice, /コピーから読み込みました/);
  await st2.whenIdle();
  assert.equal(fs.existsSync(copy), false, '保存した後にコピーを削除する');
  assert.equal((await st2.ipc('storage:save', { ...payload, snapshots: [] })).ok, false, '届いていない写しがある依頼は保存しない');
  assert.equal((await st2.ipc('storage:save', payload)).ok, true);
  assert.equal((await inflateHistory(e.st.dataDir, e.read())).text, full);
});

test('実際には書けていた変更のコピーは、履歴ファイルを読んで同じ中身と判定し、何も聞かずに削除する', async (t) => {
  const e = await boot(t);
  const { chooseRescue } = require('../storage-rescue-choice');
  const { writeRescue } = require('../storage-rescue');
  const { api } = await e.open();
  await saveOnce(api, e.st);
  const { text } = await inflateHistory(e.st.dataDir, e.read());
  const copy = await writeRescue(e.st.dir, { dir: e.st.dataDir, json: text, dataHashes: [] });
  const r = await chooseRescue({ userData: e.st.dir, dir: e.st.dataDir, ask: () => assert.fail('聞かない') });
  assert.deepEqual([r.use, r.notices, fs.existsSync(copy)], [null, [], false]);
});
