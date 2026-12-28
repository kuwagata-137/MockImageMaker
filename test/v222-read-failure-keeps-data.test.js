'use strict';
// 読み取りの失敗を「ファイルがない」とみなして、削除か上書きに進まないこと（v2.2.2。検査の指摘 不具合 10 と、同じ型の処理）の試験。
// 使用中の状態は、fs の読み取りを EBUSY で失敗させて作る。見本は架空の業務だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const L = require('../data-location');
const U = require('../data-in-use');
const Rescue = require('../storage-rescue');
const { finishCleanup, keepReason, keptNotice } = require('../data-move');
const { moveUpInfo } = require('../data-move-up');
const { createMemory } = require('../ai-memory-main');
const { initStorage } = require('../storage');
const { initMaterials } = require('../materials-main');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const SYS = 'y-1';
const stateWith = (files) => JSON.stringify({ schemaVersion: 4, settings: {}, designs: [{ id: 'd1', name: '顧客管理' }], systems: [{ id: SYS, name: '営業', materials: files.map((file) => ({ file })) }] });
const C = { host: 'PC-C', user: 'user-C', pid: 4321, appVersion: '2.2.2' };
const markOf = (host) => JSON.stringify({ host, user: `user-${host}`, pid: 1, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
const ME_FILE = 'in-use-0123456789ab.json';

function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-unread-'));
  t.after(() => F.removeFolder(root));
  return root;
}
function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
// name が合うファイル（method が readdir の時はフォルダ）の読み取りを、times 回だけ EBUSY で失敗させる。戻り値の free() で終える
function busy(t, name, { times = Infinity, method = 'readFile', on = fs.promises } = {}) {
  const real = on[method];
  let left = times;
  const fails = (file) => left > 0 && (name instanceof RegExp ? name.test(path.basename(String(file))) : path.basename(String(file)) === name);
  const m = t.mock.method(on, method, (file, ...rest) => {
    if (!fails(file)) return real.call(on, file, ...rest);
    left -= 1;
    const err = Object.assign(new Error(`EBUSY: resource busy or locked, '${file}'`), { code: 'EBUSY' });
    if (on === fs) throw err;
    return Promise.reject(err);
  });
  return { free: () => m.mock.restore() };
}
const quiet = (t) => t.mock.method(console, 'warn', () => {});

function sweepSetup(t, name) {
  const userData = path.join(tmpDir(t), 'userData');
  const dir = path.join(userData, 'data');
  put(path.join(dir, 'designs.json'), stateWith(['m-now.txt']));
  put(path.join(dir, name), stateWith(['m-kept.txt']));
  ['m-now.txt', 'm-kept.txt', 'm-none.txt'].forEach((f) => put(path.join(dir, 'files', SYS, f), f));
  const h = {};
  const ipcMain = { handle: (ch, fn) => { h[ch] = fn; } };
  const app = { isPackaged: true, getPath: () => userData };
  initMaterials({ app, ipcMain, storage: initStorage(app, ipcMain, { dataDir: dir }) });
  return { sweep: () => h['materials:sweep'](null, { keep: { [SYS]: ['m-now.txt'] } }), files: () => fs.readdirSync(path.join(dir, 'files', SYS)).sort() };
}

test('不具合 10: 1 つ前の保存と、別の名前で残したデータが使用中の時は、起動時の資料の削除をしない。使用が終わると、使う資料を残して削除する', async (t) => {
  quiet(t);
  for (const name of ['designs.json.bak', 'designs-not-loaded-20261228T000000.json', 'designs.json.unreadable-20261228T000000']) {
    const s = sweepSetup(t, name);
    const lock = busy(t, name);
    const r = await s.sweep();
    assert.equal(r.ok, false, name);
    assert.deepEqual(s.files(), ['m-kept.txt', 'm-none.txt', 'm-now.txt'], name);
    lock.free();
    const short = busy(t, name, { times: 2 }); // 一時的な使用は、待って読み直す
    assert.deepEqual(await s.sweep(), { ok: true, removedFiles: 1, removedDirs: 0 }, name);
    assert.deepEqual(s.files(), ['m-kept.txt', 'm-now.txt'], name);
    short.free();
  }
});

test('別の名前で残す時: フォルダの一覧を読めない時は、同じ名前の、前に残したデータを上書きしない', async (t) => {
  const dir = tmpDir(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T00:00:00Z') });
  const first = await Rescue.keepNotLoaded(dir, stateWith(['m-1.txt']));
  const lock = busy(t, path.basename(dir), { method: 'readdir' });
  await assert.rejects(Rescue.keepNotLoaded(dir, stateWith(['m-2.txt'])), { code: 'EBUSY' });
  assert.equal(fs.readFileSync(first, 'utf8'), stateWith(['m-1.txt']));
  lock.free();
  const second = await Rescue.keepNotLoaded(dir, stateWith(['m-2.txt']));
  assert.notEqual(second, first);
});

test('コピーの付け替え: コピーの記録が使用中の時は、記録を削除しない', async (t) => {
  quiet(t);
  const root = tmpDir(t);
  const userData = path.join(root, 'userData');
  const [from, to] = [path.join(root, '共有データ', 'モックイメージメーカー'), path.join(root, '共有データ')];
  await Rescue.writeRescue(userData, { dir: from, json: stateWith([]), dataHashes: ['h1'] });
  const before = fs.readdirSync(Rescue.rescueDir(userData)).sort();
  assert.equal(before.length, 2);
  const lock = busy(t, /\.info\.json$/);
  await Rescue.rebindCopy(userData, from, to);
  assert.deepEqual(fs.readdirSync(Rescue.rescueDir(userData)).sort(), before);
  lock.free();
  await Rescue.rebindCopy(userData, from, to);
  const [copy] = await Rescue.readCopiesFor(userData, to);
  assert.deepEqual([copy.recorded, copy.dataHashes], [true, ['h1']]);
});

test('移す前のフォルダの削除: 使用中の印を読めない時は、削除せず、次の起動でもう一度確認する', async (t) => {
  quiet(t);
  const root = tmpDir(t);
  const userData = path.join(root, 'userData');
  const old = L.defaultDataDir(userData);
  const now = path.join(root, 'share');
  put(path.join(old, 'designs.json'), stateWith([]));
  put(path.join(now, 'designs.json'), stateWith([]));
  put(path.join(old, ME_FILE), markOf('PC-A'));
  L.writeLocation(userData, { dir: now, cleanup: old });
  for (const [name, method] of [[ME_FILE, 'readFile'], ['in-use.json', 'readFile'], [path.basename(old), 'readdir'], ['data-moved.json', 'readFile']]) {
    if (name === 'in-use.json') fs.renameSync(path.join(old, ME_FILE), path.join(old, name)); // 旧版の印だけがある時
    const lock = busy(t, name, { method });
    const kept = await keepReason(old, C, userData);
    assert.equal(kept.reason, 'unchecked', name);
    assert.match(keptNotice(old, kept), /使用中かを確認できないため、削除せずに残しました/);
    assert.equal(await finishCleanup({ userData, currentDir: now, me: C }), null, name);
    lock.free();
    assert.ok(fs.existsSync(path.join(old, 'designs.json')), name);
    assert.equal(L.readLocation(userData).cleanup, path.normalize(old), name);
  }
  assert.equal((await finishCleanup({ userData, currentDir: now, me: C })).reason, 'inUse');
});

test('1 段上のフォルダへの移動: 使用中の印を読めない時は、移さない', async (t) => {
  const root = tmpDir(t);
  const current = path.join(root, '共有データ', L.DATA_FOLDER_NAME);
  put(path.join(current, 'designs.json'), stateWith([]));
  put(path.join(current, ME_FILE), markOf('PC-A'));
  const lock = busy(t, ME_FILE);
  const r = await moveUpInfo({ current, userData: path.join(root, 'userData'), me: C });
  assert.deepEqual([r.show, r.ok], [true, false]);
  assert.match(r.reason, /使用しているかを確認できないため、移せません/);
  lock.free();
});

test('使用中の印: ほかのパソコンの in-use.json を読めない時は、上書きしない', async (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'in-use.json');
  put(file, markOf('PC-A'));
  const lock = busy(t, 'in-use.json');
  const hold = U.holdMark(dir, C);
  await hold.ready;
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).host, 'PC-A');
  lock.free();
  await hold.stop();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).host, 'PC-A');
});

test('データの保存先の設定: 今の設定を読めない時は、書き直さない（AI の出力の保存先が消えないように）', (t) => {
  const userData = tmpDir(t);
  const [dir, aiDir] = [path.join(userData, 'share'), path.join(userData, '出力')];
  L.writeLocation(userData, { dir, aiDir });
  const lock = busy(t, 'data-location.json', { method: 'readFileSync', on: fs });
  assert.throws(() => L.writeLocation(userData, { dir, cleanup: null }), /設定ファイルを読めない/);
  lock.free();
  assert.deepEqual(L.readLocation(userData), { dir, cleanup: null, aiDir });
});

test('AI メモリの［取消］: 有効に戻す決まりのファイルが使用中の時は、削除せずに知らせる', async (t) => {
  const dataDir = path.join(tmpDir(t), 'data');
  put(path.join(dataDir, 'designs.json'), stateWith([]));
  const memory = createMemory({ dataDir });
  const { rule: old } = await memory.add({ scope: 'item', text: '金額は税抜にする' });
  const oldId = old ? old.id : (await memory.list()).rules[0].id;
  const auto = await memory.registerRule({ scope: 'item', text: '金額は税込にする', conflictsWith: [oldId] });
  await memory.resolve({ id: auto.id, otherId: oldId, keep: 'new' });
  const lock = busy(t, `${oldId}.json`);
  await assert.rejects(memory.remove({ id: auto.id, onlyAuto: true }), { code: 'busy' });
  lock.free();
  assert.deepEqual((await memory.list()).rules.map((r) => [r.text, r.enabled]), [['金額は税抜にする', false], ['金額は税込にする', true]]);
  assert.equal((await memory.remove({ id: auto.id, onlyAuto: true })).restored.length, 1);
});
