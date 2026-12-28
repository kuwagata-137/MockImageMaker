'use strict';
// 保存先のフォルダの決め方の試験（v2.2.2 のフォルダ作成ルールの見直し、v2.2.3 で中にフォルダを作らない形に変更）。
// v2.2.3 から、選んだフォルダをそのまま保存先にする（ユーザー指示 2026-12-28「保存先のディレクトリとして『モックイメージメーカー』ってディレクトリ作るのやめてほしい」）。
//  - 空のフォルダ（入れ替えられる時）は、隣のコピーのフォルダと入れ替える
//  - ほかのファイルがあるフォルダと、入れ替えられない空のフォルダは、中のコピーのフォルダから 1 つずつ直下へ移す（ほかのファイルは動かさない）
//  - アプリのファイルと同じ名前の物がある時は、'same_names' で断る
//  - 今のデータの保存先を含むフォルダ（祖先）も選べる
// 一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const L = require('../data-location');
const F = require('../data-folder');
const { checkTarget, moveData, discardCopy, finishCleanup, stagingOf } = require('../data-move');
const { initDataLocation } = require('../data-location-main');
const { initStorage } = require('../storage');

const APP_FOLDER = 'モックイメージメーカー';
const INNER_STAGING = 'モックイメージメーカーのデータ（コピー中）';
const STATE = JSON.stringify({ schemaVersion: 4, systems: [] });
const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-folder-choice-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const names = (dir) => fs.readdirSync(dir).sort();
function setup(t) {
  const userData = tmpDir(t);
  const current = L.defaultDataDir(userData);
  write(path.join(current, 'designs.json'), STATE);
  write(path.join(current, 'files', 'y-1', 'm-1.pdf'), 'pdf');
  const chosen = path.join(userData, '共有', '画面設計');
  fs.mkdirSync(chosen, { recursive: true });
  return { userData, current, chosen };
}
// 利用者のファイル（メモと、下の階層のある資料のフォルダ）を置く
function seedOthers(dir) {
  write(path.join(dir, 'メモ.txt'), 'メモ');
  write(path.join(dir, '業務の資料', '手順.txt'), '手順');
}
const othersKept = (dir) => {
  assert.equal(fs.readFileSync(path.join(dir, 'メモ.txt'), 'utf8'), 'メモ');
  assert.equal(fs.readFileSync(path.join(dir, '業務の資料', '手順.txt'), 'utf8'), '手順');
};
// fs.promises の関数を、試験の間だけ差し替える
function patch(t, name, make) {
  const orig = fs.promises[name];
  fs.promises[name] = make(orig);
  t.after(() => { fs.promises[name] = orig; });
}
// 空のフォルダの入れ替えの確認（data-folder-replace.js の canRename）だけを失敗させる
const blockReplaceCheck = (t) => patch(t, 'rename', (orig) => async (from, to) => {
  if (path.basename(to).startsWith('.mim-folder-check-')) throw Object.assign(new Error('権限がない'), { code: 'EIO' });
  return orig(from, to);
});

test('空のフォルダを選ぶと、中にフォルダを作らず、そのフォルダにデータを移す（隣のコピーのフォルダと入れ替える）', async (t) => {
  const { userData, current, chosen } = setup(t);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: false });
  assert.deepEqual(fs.readdirSync(path.dirname(chosen)), ['画面設計'], '確認のために作った名前を残さない');
  const r = await moveData({ from: current, to: chosen });
  assert.equal(r.entries, null);
  assert.deepEqual(names(chosen), ['designs.json', 'files']);
  assert.equal(fs.existsSync(stagingOf(chosen)), false);
  assert.equal((await checkTarget({ current: path.join(userData, 'ほか'), chosen, userData })).hasData, true, '次に選ぶと、データのあるフォルダになる');
});

test('ほかのファイルがあるフォルダを選ぶと、中にフォルダを作らず、そのフォルダの直下にデータを移す。ほかのファイルは残す', async (t) => {
  const { userData, current, chosen } = setup(t);
  seedOthers(chosen);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: true });
  const r = await moveData({ from: current, to: chosen });
  assert.deepEqual(r.entries, ['files', 'designs.json'], '1 つずつ移し、designs.json を最後に移す');
  assert.deepEqual(names(chosen), ['designs.json', 'files', 'メモ.txt', '業務の資料']);
  assert.equal(fs.readFileSync(path.join(chosen, 'designs.json'), 'utf8'), STATE);
  assert.equal(fs.readFileSync(path.join(chosen, 'files', 'y-1', 'm-1.pdf'), 'utf8'), 'pdf');
  othersKept(chosen);
  assert.equal(fs.existsSync(path.join(chosen, APP_FOLDER)), false, '「モックイメージメーカー」を作らない');
  assert.equal(fs.existsSync(path.join(chosen, INNER_STAGING)), false, '中のコピーのフォルダを残さない');
  assert.equal(fs.existsSync(stagingOf(chosen)), false, '隣のコピーのフォルダも作らない');
  assert.equal((await checkTarget({ current: path.join(userData, 'ほか'), chosen, userData })).hasData, true);
  // フォルダだけがあるフォルダも、同じように直下に移す
  const withFolder = path.join(userData, '共有', 'フォルダだけ');
  fs.mkdirSync(path.join(withFolder, '下の階層'), { recursive: true });
  assert.deepEqual(await checkTarget({ current, chosen: withFolder, userData }), { target: withFolder, hasData: false, hasOthers: true });
});

test('Windows が作るファイル（desktop.ini など）だけのフォルダは、ほかのファイルがあるフォルダに数えない', async (t) => {
  const { userData, current, chosen } = setup(t);
  write(path.join(chosen, 'desktop.ini'), '[.ShellClassInfo]');
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: false });
});

test('アプリのファイルと同じ名前の物（files のフォルダなど）があるフォルダは、same_names で断り、何も変えない', async (t) => {
  const { userData, current, chosen } = setup(t);
  seedOthers(chosen);
  write(path.join(chosen, 'files', '利用者の資料.txt'), '利用者');
  const before = await F.folderStats(chosen);
  await assert.rejects(checkTarget({ current, chosen, userData }), (e) => e.code === 'same_names' && /files/.test(e.message));
  // 選んだ後に同じ名前の物が置かれた時も、移す時に断る
  await assert.rejects(moveData({ from: current, to: chosen }), (e) => e.code === 'same_names');
  assert.deepEqual(await F.folderStats(chosen), before, '何も変えない');
  assert.equal(fs.readFileSync(path.join(chosen, 'files', '利用者の資料.txt'), 'utf8'), '利用者');
  assert.equal(fs.existsSync(path.join(chosen, 'designs.json')), false);
  assert.equal(fs.existsSync(path.join(chosen, INNER_STAGING)), false);
  othersKept(chosen);
  assert.ok(fs.existsSync(path.join(current, 'designs.json')), '元のデータはそのまま');
  // 大文字と小文字だけが違う名前も、同じ名前とみなす
  const upper = path.join(userData, '共有', '大文字');
  write(path.join(upper, 'Designs.JSON.bak'), 'x');
  write(path.join(current, 'designs.json.bak'), STATE);
  await assert.rejects(checkTarget({ current, chosen: upper, userData }), (e) => e.code === 'same_names');
});

test('designs.json があるフォルダを選んだ時は、今までどおりそのフォルダに切り替える', async (t) => {
  const { userData, current, chosen } = setup(t);
  write(path.join(chosen, 'designs.json'), STATE);
  seedOthers(chosen);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: true });
});

test('今のデータの保存先を含むフォルダ（1 段上の共有フォルダ）を選んで、直下にデータを移せる', async (t) => {
  const root = tmpDir(t);
  const userData = path.join(root, '設定');
  const shared = path.join(root, '共有', '共有データ');
  const current = path.join(shared, APP_FOLDER);
  write(path.join(current, 'designs.json'), STATE);
  write(path.join(current, 'files', 'y-1', 'm-1.pdf'), 'pdf');
  write(path.join(shared, 'メモ.txt'), 'メモ');
  L.writeLocation(userData, { dir: current });
  assert.deepEqual(await checkTarget({ current, chosen: shared, userData }), { target: shared, hasData: false, hasOthers: true });
  const r = await moveData({ from: current, to: shared });
  assert.deepEqual(r.entries, ['files', 'designs.json']);
  assert.deepEqual(names(shared), ['designs.json', 'files', 'メモ.txt', APP_FOLDER]);
  assert.equal(fs.readFileSync(path.join(shared, 'files', 'y-1', 'm-1.pdf'), 'utf8'), 'pdf');
  assert.ok(fs.existsSync(path.join(current, 'designs.json')), '元のフォルダは、再起動の後まで残す');
  // 再起動の後: 元のフォルダは新しい保存先の中にあるため、削除せず、指し先の cleanup だけを消す
  L.writeLocation(userData, { dir: shared, cleanup: current });
  assert.equal(await finishCleanup({ userData, currentDir: shared }), null);
  assert.ok(fs.existsSync(path.join(current, 'designs.json')));
  assert.equal(L.readLocation(userData).cleanup, null);
});

test('ほかのファイルがあるフォルダへ 1 つずつ移す途中で失敗したら、移した物を戻し、ほかのファイルを残す。元のデータはそのまま', async (t) => {
  const { userData, current, chosen } = setup(t);
  seedOthers(chosen);
  patch(t, 'rename', (orig) => async (from, to) => {
    if (path.dirname(to) === chosen && path.basename(to) === 'designs.json') throw Object.assign(new Error('ネットワークが切れた'), { code: 'ENETUNREACH' });
    return orig(from, to);
  });
  await assert.rejects(moveData({ from: current, to: chosen }), (e) => e.code === 'copy_failed' && /変わっていません/.test(e.message));
  assert.deepEqual(names(chosen), ['メモ.txt', '業務の資料'], '先に移した files を戻し、中のコピーのフォルダも片付ける');
  othersKept(chosen);
  assert.equal(fs.readFileSync(path.join(current, 'designs.json'), 'utf8'), STATE);
  assert.equal((await F.folderStats(current)).files, 2);
  assert.equal((await checkTarget({ current, chosen, userData })).hasData, false, '次に選んでも「データのあるフォルダ」にならない');
});

test('ほかのファイルがあるフォルダへのコピーが途中で止まり、片付けもできない時は、次に選んでも「データのあるフォルダ」にならず、作り直して移す', async (t) => {
  const { userData, current, chosen } = setup(t);
  seedOthers(chosen);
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
  assert.ok(fs.existsSync(path.join(chosen, INNER_STAGING)), '片付けられなかったコピーのフォルダが残っている');
  assert.equal(fs.existsSync(path.join(chosen, 'designs.json')), false);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: true });
  await moveData({ from: current, to: chosen });
  assert.deepEqual(names(chosen), ['designs.json', 'files', 'メモ.txt', '業務の資料']);
  othersKept(chosen);
});

test('空のフォルダを入れ替えられない時は、中のコピーのフォルダから直下へ移す（選んだフォルダはそのまま使う）', async (t) => {
  const { userData, current, chosen } = setup(t);
  blockReplaceCheck(t);
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: false });
  const r = await moveData({ from: current, to: chosen });
  assert.deepEqual(r.entries, ['files', 'designs.json']);
  assert.deepEqual(names(chosen), ['designs.json', 'files']);
  assert.equal(fs.existsSync(stagingOf(chosen)), false, '隣にコピーのフォルダを作らない');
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
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: false });
  await moveData({ from: current, to: chosen });
  assert.deepEqual(fs.readdirSync(path.dirname(chosen)), ['画面設計']);
  assert.equal((await F.folderStats(chosen)).files, 2);
});

test('移した後に片付ける時（指し先を書けなかった時）は、1 つずつ移した物だけを削除し、ほかのファイルを残す', async (t) => {
  const { current, chosen } = setup(t);
  seedOthers(chosen);
  const r = await moveData({ from: current, to: chosen });
  await discardCopy(chosen, r.entries);
  assert.deepEqual(names(chosen), ['メモ.txt', '業務の資料']);
  othersKept(chosen);
});

test('ドライブと共有フォルダの直下は、入れ替えられないフォルダとみなす', () => {
  const { isFolderRoot } = require('../data-folder-replace');
  assert.equal(isFolderRoot('X:\\', path.win32), true);
  assert.equal(isFolderRoot('\\\\server\\share', path.win32), true);
  assert.equal(isFolderRoot('\\\\server\\share\\', path.win32), true);
  assert.equal(isFolderRoot('\\\\server\\share\\共有データ', path.win32), false);
  assert.equal(isFolderRoot('X:\\共有データ', path.win32), false);
});

test('リンク（ジャンクション）の空のフォルダは、リンクを削除せずに、リンクの先の直下へデータを移す', async (t) => {
  const { userData, current, chosen } = setup(t);
  const link = path.join(userData, 'リンク');
  fs.symlinkSync(chosen, link, 'junction');
  assert.equal((await checkTarget({ current, chosen: link, userData })).target, link);
  const r = await moveData({ from: current, to: link });
  assert.deepEqual(r.entries, ['files', 'designs.json'], '入れ替えずに 1 つずつ移す');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'リンクは残る');
  assert.deepEqual(names(chosen), ['designs.json', 'files']);
});

test('個別の権限を設定した空のフォルダは、入れ替えずに直下へデータを移す（権限を残す）', { skip: process.platform !== 'win32' && 'Windows の権限だけの試験' }, async (t) => {
  const { canReplaceEmptyFolder } = require('../data-folder-replace');
  const { userData, current, chosen } = setup(t);
  assert.equal(await canReplaceEmptyFolder(chosen), true, '上のフォルダの権限を継承しているフォルダは入れ替えられる');
  execFileSync('icacls', [chosen, '/grant', '*S-1-5-11:(OI)(CI)(RX)'], { windowsHide: true, stdio: 'ignore' });
  assert.equal(await canReplaceEmptyFolder(chosen), false);
  assert.equal((await checkTarget({ current, chosen, userData })).target, chosen);
  const r = await moveData({ from: current, to: chosen });
  assert.deepEqual(r.entries, ['files', 'designs.json']);
  assert.equal(await canReplaceEmptyFolder(chosen), false, '個別の権限が残っている（入れ替えていない）');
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

test('受け口: ほかのファイルがあるか（hasOthers）を返し、移せなかった時は、選んだ空のフォルダと、ほかのファイルを残す', async (t) => {
  const { userData, chosen } = setup(t);
  const ipc = startMain(t, userData, chosen);
  const c = await ipc('dataLocation:choose', { useDefault: false });
  assert.deepEqual([c.target, c.hasOthers, 'makesFolder' in c], [chosen, false, false]);
  fs.mkdirSync(path.join(userData, `${L.LOCATION_FILE}.tmp`)); // 指し先を書けない
  assert.equal((await ipc('dataLocation:apply')).ok, false);
  assert.deepEqual(fs.readdirSync(chosen), [], '選んだフォルダは、空のまま残る');
  seedOthers(chosen);
  const c2 = await ipc('dataLocation:choose', { useDefault: false });
  assert.deepEqual([c2.target, c2.hasOthers], [chosen, true], '中にフォルダを作らず、選んだフォルダを保存先にする');
  assert.equal((await ipc('dataLocation:apply')).ok, false);
  assert.deepEqual(names(chosen), ['メモ.txt', '業務の資料'], '移した物だけを片付け、ほかのファイルを残す');
  othersKept(chosen);
});
