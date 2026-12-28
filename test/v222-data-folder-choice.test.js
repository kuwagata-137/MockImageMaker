'use strict';
// 保存先のフォルダの決め方（v2.2.2 のフォルダ作成ルールの見直し）の試験。
// 選んだフォルダが空の時は、そのフォルダを保存先にする。ほかのファイルがある時と、空のフォルダを入れ替えられない時は、中に「モックイメージメーカー」を作る。
// 一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const L = require('../data-location');
const F = require('../data-folder');
const { checkTarget, moveData, stagingOf } = require('../data-move');
const { initDataLocation } = require('../data-location-main');
const { initStorage } = require('../storage');

const APP_FOLDER = 'モックイメージメーカー';
const STATE = JSON.stringify({ schemaVersion: 4, systems: [] });
const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-folder-choice-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
function setup(t) {
  const userData = tmpDir(t);
  const current = L.defaultDataDir(userData);
  write(path.join(current, 'designs.json'), STATE);
  write(path.join(current, 'files', 'y-1', 'm-1.pdf'), 'pdf');
  const chosen = path.join(userData, '共有', '画面設計');
  fs.mkdirSync(chosen, { recursive: true });
  return { userData, current, chosen };
}
// fs.promises の関数を、試験の間だけ差し替える
function patch(t, name, make) {
  const orig = fs.promises[name];
  fs.promises[name] = make(orig);
  t.after(() => { fs.promises[name] = orig; });
}

test('空のフォルダを選ぶと、「モックイメージメーカー」を作らず、そのフォルダにデータを移す', async (t) => {
  const { userData, current, chosen } = setup(t);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false });
  assert.deepEqual(fs.readdirSync(path.dirname(chosen)), ['画面設計'], '確認のために作った名前を残さない');
  await moveData({ from: current, to: chosen });
  assert.deepEqual(fs.readdirSync(chosen).sort(), ['designs.json', 'files']);
  assert.equal(fs.existsSync(stagingOf(chosen)), false);
  assert.equal((await checkTarget({ current: path.join(userData, 'ほか'), chosen, userData })).hasData, true, '次に選ぶと、データのあるフォルダになる');
});

test('ほかのファイルかフォルダがあるフォルダを選ぶと、今までどおり中に「モックイメージメーカー」を作る', async (t) => {
  const { userData, current, chosen } = setup(t);
  write(path.join(chosen, 'メモ.txt'), 'x');
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: path.join(chosen, APP_FOLDER), hasData: false });
  const withFolder = path.join(userData, '共有', 'フォルダだけ');
  fs.mkdirSync(path.join(withFolder, '下の階層'), { recursive: true });
  assert.equal((await checkTarget({ current, chosen: withFolder, userData })).target, path.join(withFolder, APP_FOLDER));
});

test('designs.json があるフォルダを選んだ時は、今までどおりそのフォルダに切り替える', async (t) => {
  const { userData, current, chosen } = setup(t);
  write(path.join(chosen, 'designs.json'), STATE);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: true });
});

test('空のフォルダを入れ替えられない時（隣に作れない・削除できない）は、中に「モックイメージメーカー」を作る', async (t) => {
  const { userData, current, chosen } = setup(t);
  patch(t, 'rename', () => async () => { throw Object.assign(new Error('権限がない'), { code: 'EPERM' }); });
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: path.join(chosen, APP_FOLDER), hasData: false });
  assert.deepEqual(fs.readdirSync(chosen), [], '選んだフォルダは空のまま残る');
});

test('空のフォルダへのコピーが途中で止まり、片付けもできない時は、次に選んでも「データのあるフォルダ」にならず、作り直して移す', async (t) => {
  const { userData, current, chosen } = setup(t);
  const orig = { copyFile: fs.promises.copyFile, unlink: fs.promises.unlink };
  const cut = async () => { throw Object.assign(new Error('ネットワークが切れた'), { code: 'ENETUNREACH' }); };
  let n = 0;
  fs.promises.copyFile = async (...a) => { n += 1; return n === 2 ? cut() : orig.copyFile(...a); };
  fs.promises.unlink = cut;
  try {
    await assert.rejects(moveData({ from: current, to: chosen }), (e) => e.code === 'copy_failed');
  } finally {
    Object.assign(fs.promises, orig);
  }
  assert.ok(fs.existsSync(stagingOf(chosen)));
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false });
  await moveData({ from: current, to: chosen });
  assert.deepEqual(fs.readdirSync(path.dirname(chosen)), ['画面設計']);
  assert.equal((await F.folderStats(chosen)).files, 2);
});

test('ドライブと共有フォルダの直下は、入れ替えられないフォルダとみなす', () => {
  const { isFolderRoot } = require('../data-folder-replace');
  assert.equal(isFolderRoot('X:\\', path.win32), true);
  assert.equal(isFolderRoot('\\\\server\\share', path.win32), true);
  assert.equal(isFolderRoot('\\\\server\\share\\', path.win32), true);
  assert.equal(isFolderRoot('\\\\server\\share\\共有データ', path.win32), false);
  assert.equal(isFolderRoot('X:\\共有データ', path.win32), false);
});

test('リンク（ジャンクション）の空のフォルダは、リンクを削除しないように、中に「モックイメージメーカー」を作る', async (t) => {
  const { userData, current, chosen } = setup(t);
  const link = path.join(userData, 'リンク');
  fs.symlinkSync(chosen, link, 'junction');
  assert.equal((await checkTarget({ current, chosen: link, userData })).target, path.join(link, APP_FOLDER));
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});

test('個別の権限を設定した空のフォルダは、入れ替えると権限が消えるため、中に「モックイメージメーカー」を作る', { skip: process.platform !== 'win32' && 'Windows の権限だけの試験' }, async (t) => {
  const { canReplaceEmptyFolder } = require('../data-folder-replace');
  const { userData, current, chosen } = setup(t);
  assert.equal(await canReplaceEmptyFolder(chosen), true, '上のフォルダの権限を継承しているフォルダは入れ替えられる');
  execFileSync('icacls', [chosen, '/grant', '*S-1-5-11:(OI)(CI)(RX)'], { windowsHide: true, stdio: 'ignore' });
  assert.equal(await canReplaceEmptyFolder(chosen), false);
  assert.equal((await checkTarget({ current, chosen, userData })).target, path.join(chosen, APP_FOLDER));
});

test('今のデータの保存先の中の空のフォルダは、入れ替えを試さずに断る', async (t) => {
  const { userData, current } = setup(t);
  const inside = path.join(current, 'files', '空');
  fs.mkdirSync(inside);
  let renamed = 0;
  patch(t, 'rename', (orig) => async (...a) => { renamed += 1; return orig(...a); });
  await assert.rejects(checkTarget({ current, chosen: inside, userData }), (e) => e.code === 'nested');
  assert.equal(renamed, 0);
});

function startMain(t, userData, folder) {
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const app = { getPath: () => userData };
  const storage = initStorage(app, ipcMain);
  initDataLocation({ app, ipcMain, storage, holder: { stop: async () => {} }, headless: true, restart: () => {} });
  process.env.MIM_DATA_FOLDER = folder;
  t.after(() => { delete process.env.MIM_DATA_FOLDER; });
  return (ch, ...args) => handlers[ch]({}, ...args);
}

test('受け口: フォルダを作るかどうか（makesFolder）を返し、移せなかった時は、選んだ空のフォルダを残す', async (t) => {
  const { userData, chosen } = setup(t);
  const ipc = startMain(t, userData, chosen);
  const c = await ipc('dataLocation:choose', { useDefault: false });
  assert.deepEqual([c.target, c.makesFolder], [chosen, false]);
  fs.mkdirSync(path.join(userData, `${L.LOCATION_FILE}.tmp`)); // 指し先を書けない
  assert.equal((await ipc('dataLocation:apply')).ok, false);
  assert.deepEqual(fs.readdirSync(chosen), [], '選んだフォルダは、空のまま残る');
  write(path.join(chosen, 'メモ.txt'), 'x');
  const c2 = await ipc('dataLocation:choose', { useDefault: false });
  assert.deepEqual([c2.target, c2.makesFolder], [path.join(chosen, APP_FOLDER), true]);
});
