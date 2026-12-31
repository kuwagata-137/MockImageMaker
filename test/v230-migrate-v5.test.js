'use strict';
// v2.3.0 段階 2: 版 4 の保存データから版 5 への移行（storage-migrate-v5.js）。控えの作成・照合・使用中の時の停止・強制終了

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');
const { createMainStorage, bootApp } = require('./harness');
const { inflateHistory } = require('../storage-history');
const { readStateFiles } = require('../storage-read');
const { KEEP_MS, removeOldBackups } = require('../storage-migrate-v5');
const { skipCopy } = require('../data-app-files');

const design = (id, name) => ({ id, name, target: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, items: [], screens: [{ id: `s-${id}`, name: '一覧', parts: [] }] });
const row = (id, no, snapshot) => ({ id, kind: 'revision', no, date: '2026-12-01T00:00:00.000Z', note: '', changes: null, baseNo: null, snapshot });
const seed = () => ({
  schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, bizFlows: [],
  systems: [{ id: 'y-1', name: '顧客管理', target: 'kintone', description: '', roles: [], designIds: ['d1'], revisions: [], materials: [{ id: 'm-1', name: '旧.pdf', file: 'm-1.pdf' }] }],
  designs: [{ ...design('d1', '顧客'), revisions: [row('r-1', 1, design('d1', '第 1 版')), row('r-2', 2, design('d1', '第 2 版'))] }, design('d2', '別の画面設計')],
});
const OTHER = () => ({ host: 'OTHER-PC', user: 'other', pid: 1, appVersion: '2.2.3', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });

function setup(t, state = seed()) {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const file = path.join(st.dataDir, 'designs.json');
  fs.mkdirSync(st.dataDir, { recursive: true });
  const text = JSON.stringify(state);
  fs.writeFileSync(file, text);
  const open = async () => {
    const app = bootApp({ storage: st });
    const api = await app.api();
    t.after(async () => { await api.store.whenSaved().catch(() => {}); await new Promise((r) => setTimeout(r, 0)); app.close(); });
    return { app, api, banner: app.document.querySelector('#banner') };
  };
  const rename = async (api, name) => { api.actions.renameDesign('d2', name); await api.store.whenSaved().catch(() => {}); await st.whenIdle(); };
  return { st, file, text, open, rename, mark: path.join(st.dataDir, 'in-use.json'), read: () => fs.readFileSync(file, 'utf8'), backups: () => fs.readdirSync(st.dataDir).filter((n) => /\.v\d.*br/.test(n)) };
}
// 保存の失敗の console.error を確認して、記録から外す
const takeErrors = (app, re) => { assert.ok(app.errors.length && app.errors.every((x) => re.test(x)), app.errors.join('\n')); app.errors.length = 0; };
const expand = (file) => zlib.brotliDecompressSync(fs.readFileSync(file)).toString('utf8');

test('最初の保存で控えを作り、版 5 に移行する。開いただけでは変更しない', async (t) => {
  const e = setup(t);
  const { api } = await e.open();
  assert.equal(e.read(), e.text);
  assert.deepEqual(e.backups(), []);
  await e.rename(api, '変更 1');
  assert.deepEqual(e.backups(), ['designs.json.v4.br']);
  const backup = path.join(e.st.dataDir, 'designs.json.v4.br');
  assert.equal(expand(backup), e.text);
  assert.equal(JSON.parse(e.read()).schemaVersion, 5);
  const { mtimeMs } = fs.statSync(backup);
  await e.rename(api, '変更 2');
  assert.deepEqual(e.backups(), ['designs.json.v4.br'], '2 回目の保存では作らない');
  assert.equal(fs.statSync(backup).mtimeMs, mtimeMs);
  assert.equal(skipCopy('designs.json.v4.br'), false, '保存先を移す時にコピーする');
});

test('版 4 に戻したデータの移行では、内容の違う控えを上書きしない。同じ内容の控えは使う', async (t) => {
  const e = setup(t);
  await e.rename((await e.open()).api, '変更');
  fs.writeFileSync(e.file, e.text);
  const again = createSibling(t, e);
  await again.save('2 回目');
  assert.equal(e.backups().length, 1);
  const other = JSON.stringify({ ...seed(), designs: [design('d1', '別の内容'), design('d2', 'x')] });
  fs.writeFileSync(e.file, other);
  await createSibling(t, e).save('3 回目');
  assert.deepEqual(e.backups().map((n) => expand(path.join(e.st.dataDir, n))).sort(), [e.text, other].sort());
});

// 同じ保存先を、別の起動として開く（移行が済んだかの記憶を引き継がない）
function createSibling(t, e) {
  const { initStorage } = require('../storage');
  const handlers = {};
  const s = initStorage({ getPath: () => path.dirname(e.st.dataDir) }, { handle: (ch, fn) => { handlers[ch] = fn; } }, { dataDir: e.st.dataDir });
  t.after(() => s.whenIdle());
  return {
    load: () => handlers['storage:load'](),
    save: async (name) => {
      const r = await handlers['storage:load']();
      const state = JSON.parse(r.json);
      state.schemaVersion = 5;
      state.designs[1].name = name;
      return handlers['storage:save'](null, { json: JSON.stringify(state), mark: 'ab'.repeat(16), owners: [], snapshots: [] }); // mark は写しの印の乱数（v2.3.1 の D1）
    },
  };
}

test('ほかのパソコンの使用中は、内容を表示し、その起動の保存を停止する。版 5 のデータでは停止しない', async (t) => {
  const e = setup(t);
  fs.writeFileSync(e.mark, JSON.stringify(OTHER()));
  const { api, banner } = await e.open();
  assert.equal(api.store.state.designs.length, 2);
  assert.match(banner.textContent, /OTHER-PC（other）が、データの保存先を使用しています。.*保存を止めています/);
  await e.rename(api, '保存されない変更');
  assert.equal(e.read(), e.text);
  const r = await createSibling(t, e).save('main でも断る');
  assert.equal(r.ok, false);
  assert.match(r.error, /OTHER-PC/);
  assert.deepEqual(e.backups(), []);

  fs.writeFileSync(e.file, JSON.stringify({ ...seed(), schemaVersion: 5 }));
  assert.equal((await createSibling(t, e).load()).blocked, undefined);
});

test('起動の後にほかのパソコンが使用を始めた時は、保存の失敗にし、終了を確認できてから移行する', async (t) => {
  const e = setup(t);
  const { app, api } = await e.open();
  fs.writeFileSync(e.mark, JSON.stringify(OTHER()));
  await e.rename(api, '変更');
  takeErrors(app, /OTHER-PC/);
  assert.equal(e.read(), e.text);
  assert.deepEqual(e.backups(), []);
  fs.unlinkSync(e.mark);
  await e.rename(api, '変更 2');
  assert.equal(JSON.parse(e.read()).designs[1].name, '変更 2');
  assert.equal(JSON.parse(e.read()).schemaVersion, 5);
});

test('控えを作成できない時と、履歴ファイルを照合できない時は、版 4 のデータを変更しない', async (t) => {
  const e = setup(t);
  const { app, api } = await e.open();
  const { rename, writeFile } = fs.promises;
  t.after(() => Object.assign(fs.promises, { rename, writeFile }));
  fs.promises.rename = async (a, b) => { if (/\.v4\.br$/.test(b)) throw Object.assign(new Error('x'), { code: 'ENOSPC' }); return rename(a, b); };
  await e.rename(api, '変更 1');
  takeErrors(app, /移行前の控えを作成できないため/);
  assert.equal(e.read(), e.text);
  assert.deepEqual(e.backups(), []);
  fs.promises.rename = rename;
  fs.promises.writeFile = async (f, data, o) => writeFile(f, /history/.test(f) ? Buffer.from(data).subarray(0, 30) : data, o); // 途中までしか書けていない
  await e.rename(api, '変更 2');
  takeErrors(app, /履歴ファイル 1 件を照合できないため/);
  assert.equal(e.read(), e.text);
  fs.promises.writeFile = writeFile;
  await e.rename(api, '変更 3');
  const { text, lost } = await inflateHistory(e.st.dataDir, e.read());
  assert.equal(lost.size, 0, '壊れた履歴ファイルを作り直す');
  assert.deepEqual(JSON.parse(text).designs[0].revisions.map((r) => r.snapshot.name), ['第 1 版', '第 2 版']);
});

test('移行のどの操作の直前で強制終了しても、現在の内容と履歴が残り、次の起動で移行できる', async (t) => {
  const text = JSON.stringify(seed());
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mim-kill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (name, at) => new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'v230-migrate-kill.js'), path.join(root, name), String(at)]);
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
  const prepare = (name) => { const dir = path.join(root, name, 'data'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'designs.json'), text); return dir; };
  const check = async (dir, label) => {
    const current = await readStateFiles(dir);
    const { text: full, lost } = await inflateHistory(dir, current.text);
    assert.equal(lost.size, 0, label);
    assert.deepEqual({ ...JSON.parse(full), schemaVersion: 4 }, seed(), label);
    return current;
  };
  prepare('all');
  const all = await run('all', 0);
  assert.equal(all.code, 0, all.out);
  const steps = Number(all.out);
  assert.equal(steps, 7, '控え 2・履歴ファイル 2・designs.json 3');
  for (let from = 1; from <= steps; from += 4) {
    await Promise.all(Array.from({ length: Math.min(4, steps - from + 1) }, async (_, i) => {
      const at = from + i;
      const dir = prepare(`k${at}`);
      assert.equal((await run(`k${at}`, at)).code, 9);
      await check(dir, `${at} 回目の直前`);
      const again = await run(`k${at}`, 0);
      assert.equal(again.code, 0, again.out);
      assert.equal((await check(dir, `${at} 回目の後の再起動`)).version, 5);
      assert.equal(expand(path.join(dir, 'designs.json.v4.br')), text);
      assert.deepEqual(fs.readdirSync(dir).filter((n) => /\.br\..*tmp$/.test(n)), []);
    }));
  }
});

test('控えは 30 日間残し、過ぎた後に、履歴ファイルを全部読めた起動で削除する', async (t) => {
  const e = setup(t);
  await e.rename((await e.open()).api, '変更');
  const backup = path.join(e.st.dataDir, 'designs.json.v4.br');
  await removeOldBackups(e.st.dataDir, Date.now() + KEEP_MS - 60000);
  assert.ok(fs.existsSync(backup));
  const old = new Date(Date.now() - KEEP_MS - 60000);
  fs.utimesSync(backup, old, old);
  const folder = path.join(e.st.dataDir, 'history');
  fs.renameSync(folder, `${folder}-x`);
  await createSibling(t, e).load();
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(backup), '読めない履歴ファイルがある間は残す');
  fs.renameSync(`${folder}-x`, folder);
  await createSibling(t, e).load();
  for (let i = 0; i < 50 && fs.existsSync(backup); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.ok(!fs.existsSync(backup));
});

test('起動時の資料の削除では、控えが参照する資料を残す', async (t) => {
  const e = setup(t);
  await e.rename((await e.open()).api, '変更');
  const { initMaterials } = require('../materials-main');
  const folder = path.join(e.st.dataDir, 'files', 'y-1');
  fs.mkdirSync(folder, { recursive: true });
  const old = new Date(Date.now() - 86400000 * 60);
  for (const n of ['m-1.pdf', 'm-2.pdf']) { fs.writeFileSync(path.join(folder, n), 'x'); fs.utimesSync(path.join(folder, n), old, old); }
  const { initStorage } = require('../storage');
  const storage = initStorage({ getPath: () => path.dirname(e.st.dataDir) }, { handle: () => {} }, { dataDir: e.st.dataDir });
  fs.rmSync(`${e.file}.bak`); // 1 つ前の保存ではなく、控えだけが参照する状態にする
  const handlers = {};
  initMaterials({ app: { getPath: () => path.dirname(e.st.dataDir) }, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, storage, headless: true });
  const sweep = Object.keys(handlers).find((ch) => /sweep/.test(ch));
  const r = await handlers[sweep]({}, { keep: { 'y-1': [] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(fs.readdirSync(folder), ['m-1.pdf']);
});

test('控えを展開するツールは、元の内容を別のファイルに作り、すでにあるファイルを上書きしない', async (t) => {
  const e = setup(t);
  await e.rename((await e.open()).api, '変更');
  const out = path.join(e.st.dataDir, 'expanded.json');
  const run = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'expand-state-backup.js'), path.join(e.st.dataDir, 'designs.json.v4.br'), out], { encoding: 'utf8' });
  assert.equal(run().status, 0);
  assert.equal(fs.readFileSync(out, 'utf8'), e.text);
  assert.equal(run().status, 1);
});
