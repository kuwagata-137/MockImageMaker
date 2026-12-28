'use strict';
// 一度使ったデータの保存先が移動か削除された後に、資料・AI メモリ・追加ルール・使用中の印の書き込みが、フォルダを作り直さず、
// 画面設計の保存（v222-storage-folder-gone.test.js）と同じ案内で断ること（v2.2.2）の試験。
// 「共有フォルダ」は、一時フォルダ（.devdata/test-tmp）の中のフォルダで代える。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const L = require('../data-location');
const U = require('../data-in-use');
const { initStorage } = require('../storage');
const { initMaterials } = require('../materials-main');
const { createMemory, initAiMemory } = require('../ai-memory-main');
const { saveWritingRules } = require('../mcp-writing-rules');
const { prepareDataLocation } = require('../data-location-startup');
const { bootApp } = require('./harness');
const { detachableFolder } = require('./detachable-folder');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const STATE = JSON.stringify({ schemaVersion: 4, settings: {}, systems: [], designs: [{ id: 'd1', name: '顧客管理' }] });
const HEAD = /^データの保存先（.*）が見つからないため、保存していません。フォルダが移動か削除された可能性があります。/;
const NEXT = /フォルダを移した時は、モックイメージメーカーを再起動して［既定の場所に戻す］を押した後、［ファイル］の［データの保存先…］で移した先のフォルダを選んでください。$/;

// main.js と同じつなぎ方で、保存・資料・AI メモリの受け口を作る
async function setup(t, { useDefault = false, detachable = false } = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-writers-'));
  t.after(() => F.removeFolder(root));
  const userData = path.join(root, 'userData');
  const upper = path.join(root, 'share', '共有データ');
  const dir = useDefault ? L.defaultDataDir(userData) : path.join(upper, L.DATA_FOLDER_NAME);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const folder = detachable ? detachableFolder(dir, path.join(root, 'real')) : fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'designs.json'), STATE);
  const source = path.join(root, 'memo.txt');
  fs.writeFileSync(source, '架空の業務の資料');
  const h = {};
  const ipcMain = { handle: (ch, fn) => { h[ch] = fn; } };
  const app = { isPackaged: false, getPath: () => userData };
  const storage = initStorage(app, ipcMain, { dataDir: dir });
  const memory = createMemory({ dataDir: dir, mustExist: !useDefault, goneNotice: storage.goneNotice });
  initAiMemory({ ipcMain, memory });
  initMaterials({ app, ipcMain, storage });
  assert.equal((await h['storage:load']()).ok, true);
  const ipc = (ch, req) => h[ch](null, req);
  return { userData, dir, folder, ipc, addMaterial: () => ipc('materials:addPaths', { systemId: 'y-1', paths: [source] }), addRule: (text) => ipc('aiMemory:add', { scope: 'common', text }) };
}
const refused = (r, next = NEXT) => {
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'folder_gone');
  assert.match(r.error.message, HEAD);
  assert.match(r.error.message, next);
};

test('資料の追加と AI メモリの登録: 保存先が移動か削除された時は、フォルダを作り直さず、同じ案内で断る。戻ると保存できる', async (t) => {
  const s = await setup(t, { detachable: true });
  assert.equal((await s.addMaterial()).added.length, 1);
  assert.equal((await s.addRule('金額は税込で書く')).ok, true);
  s.folder.detach();
  refused(await s.addMaterial());
  refused(await s.addRule('敬語を使わない'));
  refused(await s.ipc('aiMemory:list'));
  assert.equal(fs.existsSync(s.dir), false);
  s.folder.attach();
  assert.equal((await s.addMaterial()).added.length, 1);
  assert.equal((await s.addRule('敬語を使わない')).ok, true);
});

test('既定の場所でも作り直さない。画面設計のデータだけがない時も、資料と AI メモリを追加しない', async (t) => {
  const s = await setup(t, { useDefault: true });
  const next = /元の場所に戻せない時は、モックイメージメーカーを再起動してください。$/;
  await F.removeFolder(s.dir);
  refused(await s.addMaterial(), next);
  refused(await s.addRule('敬語を使わない'), next);
  assert.equal(fs.existsSync(s.dir), false);
  fs.mkdirSync(s.dir);
  refused(await s.addMaterial(), next);
  refused(await s.addRule('敬語を使わない'), next);
  assert.deepEqual(fs.readdirSync(s.dir), []);
});

test('追加ルール: 選んだ保存先のフォルダがない時は、作り直さずに断る', async (t) => {
  const s = await setup(t);
  L.writeLocation(s.userData, { dir: s.dir });
  await F.removeFolder(s.dir);
  const r = saveWritingRules(s.userData, '結論から書く');
  assert.equal(r.ok, false);
  assert.match(r.error, HEAD);
  assert.equal(fs.existsSync(s.dir), false);
});

test('使用中の印: フォルダがない時は作らず、1 回だけ知らせる。戻ると印を書き、戻ったことを知らせる', async (t) => {
  const s = await setup(t, { detachable: true });
  const told = [];
  const hold = U.holdMark(s.dir, U.ownMark('test'), { onFolder: (gone) => { told.push(gone); return true; } });
  t.after(() => hold.stop());
  await hold.ready;
  assert.deepEqual(told, []);
  s.folder.detach();
  await hold.refresh();
  await hold.refresh();
  assert.deepEqual(told, [true]);
  assert.equal(fs.existsSync(s.dir), false);
  s.folder.attach();
  await hold.refresh();
  assert.deepEqual(told, [true, false]);
  assert.equal(fs.readdirSync(s.dir).filter(U.isMarkFile).length, 2);
});

test('使用中の印: 書き込みが一時的に失敗しても、やり直して書く。起動の時の確認から、知らせる関数を渡す', async (t) => {
  const s = await setup(t, { detachable: true });
  L.writeLocation(s.userData, { dir: s.dir });
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    let failed = 0;
    const real = fs.promises.writeFile;
    t.mock.method(fs.promises, 'writeFile', (f, ...rest) => {
      if (failed >= 2 || !path.basename(String(f)).startsWith('in-use')) return real(f, ...rest);
      failed += 1;
      return Promise.reject(Object.assign(new Error(code), { code }));
    });
    const told = [];
    const p = await prepareDataLocation({ userData: s.userData, ask: async (kind) => assert.fail(kind), appVersion: 'test', onFolder: (gone, dir) => { told.push([gone, dir]); return true; } });
    t.mock.restoreAll();
    assert.equal(failed, 2);
    assert.equal(fs.readdirSync(s.dir).filter(U.isMarkFile).length, 2, code);
    s.folder.detach();
    await p.holder.refresh();
    assert.deepEqual(told, [[true, s.dir]]);
    s.folder.attach();
    await p.holder.stop();
    assert.equal(fs.readdirSync(s.dir).filter(U.isMarkFile).length, 0);
  }
});

test('ページ: 保存先が見つからない通知を帯に表示し、戻ると閉じる。保存の失敗の帯は置き換えない', async (t) => {
  const app = bootApp({ storage: { ipc: async () => ({ ok: true, json: STATE, notice: null }) } });
  let notify;
  let joined;
  Object.assign(app.window.storageAPI, { onFolder: (cb) => { notify = cb; }, onJoined: (cb) => { joined = cb; } });
  await app.api();
  const banner = app.document.querySelector('#banner');
  notify('データの保存先が見つかりません。');
  assert.deepEqual([banner.hidden, banner.textContent], [false, 'データの保存先が見つかりません。']);
  joined('PC-B が使っています。');
  notify(null);
  assert.deepEqual([banner.hidden, banner.textContent], [false, 'PC-B が使っています。']);
  banner.textContent = 'ファイルへの保存に失敗しました。データの保存先が見つかりません。';
  notify('データの保存先が見つかりません。');
  assert.equal(banner.textContent, 'ファイルへの保存に失敗しました。データの保存先が見つかりません。');
});
