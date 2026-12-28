'use strict';
// データの保存先（2026-12-21・v2.1.0 の計画外の追加）の試験: 指し先の読み書き・フォルダのコピーと削除・移す流れ（成功・途中の失敗）・
// すでにデータがある所への切り替え・資料の参照が切れないこと・再起動の後の元のフォルダの削除・追加ルールと designs.json の場所。
// 一時フォルダ（.devdata/test-tmp）だけを使う。実際の共有フォルダには触らない（UNC のパスは文字の判定だけを確かめる）。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const { checkTarget, moveData, finishCleanup, DataLocationError } = require('../data-move');
const { createMaterialFiles } = require('../material-files');
const { saveWritingRules, readWritingRules } = require('../mcp-writing-rules');
const { initStorage } = require('../storage');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'data-location-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const STATE = JSON.stringify({ schemaVersion: 4, systems: [{ id: 'y-1', materials: [{ id: 'a', file: 'm-a.pdf' }] }] });
// 今のデータのフォルダの見本（designs.json・資料 1 つ・追加ルール・使っている印）
function seedData(dir) {
  write(path.join(dir, 'designs.json'), STATE);
  write(path.join(dir, 'designs.json.bak'), STATE);
  write(path.join(dir, 'files', 'y-1', 'm-a.pdf'), Buffer.from('%PDF-1.4 見本'));
  write(path.join(dir, 'writing-rules.json'), JSON.stringify({ version: 1, rules: ['結論から書く'] }));
  write(path.join(dir, 'in-use.json'), '{}');
}

test('指し先: ないときは既定の場所。書いたフォルダを読み、既定の場所を書くとファイルを削除する。壊れた指し先と相対のパスは使わない', (t) => {
  const userData = tmpDir(t);
  assert.equal(L.dataDirOf(userData), path.join(userData, 'data'));
  const dir = path.join(userData, '別のドライブ', 'モックイメージメーカー');
  L.writeLocation(userData, { dir });
  assert.equal(L.dataDirOf(userData), dir);
  L.writeLocation(userData, { dir: path.join(userData, 'data') });
  assert.equal(fs.existsSync(path.join(userData, L.LOCATION_FILE)), false);
  write(path.join(userData, L.LOCATION_FILE), '{broken');
  assert.equal(L.dataDirOf(userData), path.join(userData, 'data'));
  write(path.join(userData, L.LOCATION_FILE), JSON.stringify({ dir: 'relative\\folder' }));
  assert.equal(L.dataDirOf(userData), path.join(userData, 'data'));
});

test('パスの判定: UNC はネットワークの共有フォルダ。大文字と小文字を区別せずに比べ、中のフォルダを見分ける', () => {
  assert.equal(L.isNetworkPath('\\\\server\\share\\共有データ\\モックイメージメーカー'), true);
  assert.equal(L.isNetworkPath('C:\\Users\\a'), false);
  assert.equal(L.isNetworkPath('\\\\?\\C:\\long'), false);
  assert.equal(L.samePath('C:\\A\\b\\', 'c:\\a\\B'), true);
  assert.equal(L.isInsidePath('C:\\a', 'C:\\a\\b\\c'), true);
  assert.equal(L.isInsidePath('C:\\a', 'C:\\ab'), false);
});

test('designs.json と追加ルールは、指し先のフォルダに読み書きする（storage.js・mcp-writing-rules.js）', async (t) => {
  const userData = tmpDir(t);
  const dir = path.join(userData, '保存先', 'モックイメージメーカー');
  fs.mkdirSync(dir, { recursive: true });
  L.writeLocation(userData, { dir });
  const handlers = {};
  const st = initStorage({ getPath: () => userData }, { handle: (ch, fn) => { handlers[ch] = fn; } });
  assert.equal(st.dataDir(), dir);
  assert.equal((await handlers['storage:save'](null, STATE)).ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'designs.json'), 'utf8'), STATE);
  assert.equal(fs.existsSync(path.join(userData, 'data', 'designs.json')), false);
  assert.equal(saveWritingRules(userData, '結論から書く').ok, true);
  assert.ok(fs.existsSync(path.join(dir, 'writing-rules.json')));
  assert.deepEqual(readWritingRules(userData), ['結論から書く']);
});

test('選んだ保存先に接続できない時は、空のデータで始めず ok: false を返す', async (t) => {
  const userData = tmpDir(t);
  L.writeLocation(userData, { dir: path.join(userData, 'つながらないフォルダ') });
  const handlers = {};
  initStorage({ getPath: () => userData }, { handle: (ch, fn) => { handlers[ch] = fn; } });
  const r = await handlers['storage:load']();
  assert.equal(r.ok, false);
  assert.match(r.error, /データの保存先に接続できません/);
});

test('保存先の決め方: 選んだフォルダをそのまま保存先にする（ほかのファイルがあっても、中にフォルダを作らない）。データのあるフォルダは切り替える。同じ・中・設定のフォルダを含む・同じ名前の物があるフォルダは選べない', async (t) => {
  const userData = tmpDir(t);
  const current = path.join(userData, 'data');
  seedData(current);
  const chosen = path.join(userData, '共有', '共有データ');
  fs.mkdirSync(chosen, { recursive: true });
  write(path.join(chosen, 'メモ.txt'), 'x'); // ほかのファイルがあっても、選んだフォルダの直下に保存する（v2.2.3）
  assert.deepEqual(await checkTarget({ current, chosen, userData }), { target: chosen, hasData: false, hasOthers: true });
  assert.equal(fs.existsSync(path.join(chosen, 'モックイメージメーカー')), false, '中にフォルダを作らない');
  const other = path.join(userData, 'ほかの保存先');
  write(path.join(other, 'designs.json'), STATE);
  assert.deepEqual(await checkTarget({ current, chosen: other, userData }), { target: other, hasData: true });
  const code = async (args) => { try { await checkTarget({ current, userData, ...args }); return 'ok'; } catch (e) { assert.ok(e instanceof DataLocationError); return e.code; } };
  assert.equal(await code({ useDefault: true }), 'same');
  assert.equal(await code({ chosen: current }), 'same');
  assert.equal(await code({ chosen: path.join(current, 'files') }), 'nested');
  assert.equal(await code({ chosen: userData }), 'nested', '設定のフォルダ（既定の場所を含むフォルダ）は選べない');
  assert.equal(await code({ chosen: path.join(userData, 'ない') }), 'unreachable');
  write(path.join(chosen, 'files', 'メモ.txt'), 'x'); // アプリのフォルダと同じ名前の物がある時は、上書きせずに断る
  assert.equal(await code({ chosen }), 'same_names');
  assert.equal(fs.readFileSync(path.join(chosen, 'files', 'メモ.txt'), 'utf8'), 'x');
});

test('移す流れ: フォルダごとコピーして照らし合わせる。使っている印はコピーしない。資料は designs.json の名前のまま新しいフォルダで読める', async (t) => {
  const userData = tmpDir(t);
  const from = path.join(userData, 'data');
  seedData(from);
  const to = path.join(userData, '共有', '共有データ', 'モックイメージメーカー');
  const seen = [];
  const r = await moveData({ from, to, onProgress: (p) => seen.push(p) });
  assert.deepEqual(r, { files: 4, bytes: (await F.folderStats(from, (rel) => rel === 'in-use.json')).bytes, entries: null }); // 保存先がない時は、隣のコピーのフォルダと入れ替える（entries は null）
  assert.deepEqual(seen.at(-1).done, 4);
  assert.equal(seen.at(-1).total, 4);
  assert.equal(fs.existsSync(path.join(to, 'in-use.json')), false);
  const files = createMaterialFiles({ root: path.join(to, 'files') });
  const m = JSON.parse(fs.readFileSync(path.join(to, 'designs.json'), 'utf8')).systems[0].materials[0];
  assert.equal(fs.readFileSync(files.pathOf('y-1', m.file), 'utf8'), '%PDF-1.4 見本');
  assert.ok(fs.existsSync(path.join(from, 'designs.json')), '元のフォルダは、再起動の後まで残す');
});

test('移す流れ: 途中でコピーできなかったら、コピーの途中のフォルダを消して例外。元のデータはそのまま', async (t) => {
  const userData = tmpDir(t);
  const from = path.join(userData, 'data');
  seedData(from);
  const to = path.join(userData, '共有', 'モックイメージメーカー');
  const orig = fs.promises.copyFile;
  let n = 0;
  fs.promises.copyFile = async (...args) => { n += 1; if (n === 3) throw Object.assign(new Error('ネットワークが切れた'), { code: 'ENETUNREACH' }); return orig(...args); };
  t.after(() => { fs.promises.copyFile = orig; });
  await assert.rejects(moveData({ from, to }), (e) => e.code === 'copy_failed' && /エラー番号 ENETUNREACH/.test(e.message) && /変わっていません/.test(e.message));
  fs.promises.copyFile = orig;
  assert.equal(fs.existsSync(to), false, 'コピーの途中のフォルダを消す');
  assert.equal(fs.readFileSync(path.join(from, 'designs.json'), 'utf8'), STATE);
  assert.equal((await F.folderStats(from)).files, 5);
});

test('再起動の後: 今の保存先に designs.json があれば、移す前のフォルダを削除して指し先の cleanup を消す。なければ削除しない', async (t) => {
  const userData = tmpDir(t);
  const old = path.join(userData, 'data');
  seedData(old);
  const dir = path.join(userData, '共有', 'モックイメージメーカー');
  fs.mkdirSync(dir, { recursive: true });
  L.writeLocation(userData, { dir, cleanup: old });
  assert.equal(await finishCleanup({ userData, currentDir: dir }), null, '今の保存先に designs.json がない');
  assert.ok(fs.existsSync(old));
  await moveData({ from: old, to: dir });
  assert.deepEqual(await finishCleanup({ userData, currentDir: dir }), { removed: old });
  assert.equal(fs.existsSync(old), false);
  assert.deepEqual(L.readLocation(userData), { dir, cleanup: null });
  // 既定の場所でないフォルダは削除しない（検査の指摘 N2）
  const stray = path.join(userData, '関係ないフォルダ');
  write(path.join(stray, 'a.txt'), 'x');
  L.writeLocation(userData, { dir, cleanup: stray });
  assert.deepEqual(await finishCleanup({ userData, currentDir: dir }), { kept: stray, reason: 'notDefault' });
  assert.ok(fs.existsSync(path.join(stray, 'a.txt')));
  assert.deepEqual(L.readLocation(userData), { dir, cleanup: null });
});

test('長いパス（260 字より長い）と日本語の名前のフォルダも、コピーして削除できる', async (t) => {
  const root = tmpDir(t);
  let deep = path.join(root, '共有');
  while (deep.length < 300) deep = path.join(deep, '共有データ_モックイメージメーカー_資料');
  seedData(path.join(deep, 'data'));
  const to = path.join(deep, 'モックイメージメーカー');
  await moveData({ from: path.join(deep, 'data'), to });
  assert.ok(path.join(to, 'files', 'y-1', 'm-a.pdf').length > 260);
  assert.equal(fs.readFileSync(path.join(to, 'files', 'y-1', 'm-a.pdf'), 'utf8'), '%PDF-1.4 見本');
  await F.removeFolder(path.join(root, '共有'));
  assert.equal(fs.existsSync(path.join(root, '共有')), false);
});
