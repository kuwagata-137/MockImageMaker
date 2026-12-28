'use strict';
// v2.2.3: 今のデータの保存先を含むフォルダ（上のフォルダ）を選んでデータを移す時の試験（点検の指摘 中 4）と、
// 既定の場所から ドキュメント\モックイメージメーカー を選ぶ時の判定（点検の指摘 重要 2）・コピー途中のフォルダの判定（点検の補足）。
// Electron を起動せず、app と ipcMain を差し替えて受け口を直接呼ぶ。一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const U = require('../data-in-use');
const Moved = require('../data-moved-mark');
const { initDataLocation } = require('../data-location-main');
const { finishCleanup, keptNotice } = require('../data-move');
const { isAppRel } = require('../data-app-files');
const { prepareAncestorMove } = require('../data-move-ancestor');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const STATE = '{"schemaVersion":4}';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
const pc = (host) => ({ host, user: `user-${host}`, pid: 4321, appVersion: '2.2.2', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });

// dataDir を省くと既定の場所
function setup(t, dataDirOf = null) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v223-ancestor-'));
  t.after(() => F.removeFolder(root));
  t.after(() => { delete process.env.MIM_DATA_FOLDER; });
  const userData = path.join(root, 'userData');
  const documentsDir = path.join(root, 'documents');
  const dataDir = dataDirOf ? dataDirOf(root) : L.defaultDataDir(userData);
  write(path.join(dataDir, 'designs.json'), STATE);
  write(path.join(dataDir, 'files', 'y1', '資料.txt'), '資料');
  if (dataDirOf) L.writeLocation(userData, { dir: dataDir });
  const app = { getPath: (n) => ({ userData, documents: documentsDir })[n], isPackaged: true };
  const handlers = {};
  let restarted = 0;
  const storage = { dataDir: () => L.dataDirOf(userData), freeze() {}, unfreeze() {}, whenIdle: async () => {}, hasUnsaved: () => false };
  initDataLocation({ app, ipcMain: { handle: (n, f) => { handlers[n] = f; } }, storage, holder: { stop: async () => {} }, headless: true, restart: () => { restarted += 1; } });
  const ipc = (n, req) => handlers[n]({ sender: { isDestroyed: () => false, send() {} } }, req);
  const pick = (dir) => { process.env.MIM_DATA_FOLDER = dir; };
  return { root, userData, documentsDir, dataDir, ipc, pick, restarted: () => restarted };
}
const deep = (root) => path.join(root, 'server', 'share', '共有データ', '業務', 'モックイメージメーカー');

test('上のフォルダへ移す: 2 段上のフォルダの直下へ移し、前のフォルダに「移動済み」の印（移した先への相対の場所）を書く。再起動の後は前のフォルダを残して知らせる', async (t) => {
  const s = setup(t, deep);
  const target = path.join(s.root, 'server', 'share', '共有データ');
  write(path.join(target, '別の業務.txt'), 'x');
  s.pick(target);
  const c = await s.ipc('dataLocation:choose', {});
  assert.deepEqual([c.ok, c.target, c.hasData, c.hasOthers], [true, target, false, true]);
  const r = await s.ipc('dataLocation:apply');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(read(path.join(target, 'designs.json')), STATE);
  assert.equal(read(path.join(target, 'files', 'y1', '資料.txt')), '資料');
  assert.equal(read(path.join(target, '別の業務.txt')), 'x');
  const mark = JSON.parse(read(path.join(s.dataDir, Moved.MOVED_FILE)));
  assert.equal(mark.to, '../..');
  assert.equal((await Moved.readMoved(s.dataDir)).target, path.resolve(target));
  const loc = L.readLocation(s.userData);
  assert.deepEqual([loc.dir, loc.cleanup], [target, s.dataDir]);
  const done = await finishCleanup({ userData: s.userData, currentDir: target, me: U.ownMark('2.2.3') });
  assert.equal(done, null, '前のフォルダは新しい保存先の中にあるので、削除しない');
  assert.equal(read(path.join(s.dataDir, 'designs.json')), STATE, '前のフォルダのデータは残す');
  assert.match(keptNotice(s.dataDir, { reason: 'movedUp', target: path.resolve(target) }), /前のデータの保存先を含むフォルダ.*v2\.2\.3 に更新/);
  assert.match(keptNotice(s.dataDir, { reason: 'movedUp', target: path.dirname(s.dataDir) }), /1 段上のフォルダへ移しました/, '1 段上の時は今までの文');
});

test('上のフォルダへ移す: ほかのパソコンが前のフォルダを使っている時は断り、何も移さない', async (t) => {
  const s = setup(t, deep);
  const target = path.join(s.root, 'server', 'share', '共有データ');
  await U.writeMark(s.dataDir, pc('PC-B'));
  s.pick(target);
  assert.equal((await s.ipc('dataLocation:choose', {})).ok, true);
  const r = await s.ipc('dataLocation:apply');
  assert.deepEqual([r.ok, r.error.code], [false, 'in_use']);
  assert.match(r.error.message, /PC-B/);
  assert.equal(fs.existsSync(path.join(target, 'designs.json')), false);
  assert.equal(fs.existsSync(path.join(s.dataDir, Moved.MOVED_FILE)), false);
  assert.equal(L.readLocation(s.userData).dir, s.dataDir);
});

test('上のフォルダへ移す: 1 段上の時の印は、v2.2.2 と同じ「..」', async (t) => {
  const s = setup(t, deep);
  const target = path.dirname(s.dataDir);
  s.pick(target);
  assert.equal((await s.ipc('dataLocation:choose', {})).ok, true);
  assert.equal((await s.ipc('dataLocation:apply')).ok, true);
  assert.equal(JSON.parse(read(path.join(s.dataDir, Moved.MOVED_FILE))).to, '..');
});

test('既定の場所から ドキュメント\\モックイメージメーカー（ドキュメントの「AI の出力」を含む）を選んでも、同じ名前の物として断らない', async (t) => {
  const s = setup(t);
  const target = path.join(s.documentsDir, 'モックイメージメーカー');
  write(path.join(target, 'AI の出力', 'kintone_営業アプリ', '商談.pdf'), 'p');
  s.pick(target);
  const c = await s.ipc('dataLocation:choose', {});
  assert.deepEqual([c.ok, c.target, c.hasData], [true, target, false], JSON.stringify(c));
  assert.equal((await s.ipc('dataLocation:apply')).ok, true);
  assert.equal(read(path.join(target, 'designs.json')), STATE);
  assert.equal(read(path.join(target, 'AI の出力', 'kintone_営業アプリ', '商談.pdf')), 'p', 'ドキュメントの AI の出力はそのまま（起動の後の整理で直下へ移す）');
});

test('アプリのファイルの判定: 「AI の出力（コピー中）」（AI の出力を移す途中のコピー）は、アプリのフォルダとみなす', () => {
  assert.equal(isAppRel(path.join('AI の出力（コピー中）', 'a.pdf')), true);
});

// 点検の指摘（中 4 の修正への指摘）: コピーの間にほかのパソコンが使い始めた時・別に選んだ AI の出力の保存先の注意・移す前の一覧
test('上のフォルダへ移す: コピーの間にほかのパソコンが前のフォルダを使い始めた時は、コピーを捨てて断り、印を書かない', async (t) => {
  const s = setup(t, deep);
  const target = path.join(s.root, 'server', 'share', '共有データ');
  write(path.join(target, '別の業務.txt'), 'x');
  s.pick(target);
  assert.equal((await s.ipc('dataLocation:choose', {})).ok, true);
  const orig = fs.promises.copyFile;
  let joined = false;
  fs.promises.copyFile = async (...a) => {
    if (!joined) { joined = true; fs.writeFileSync(path.join(s.dataDir, U.IN_USE_FILE), JSON.stringify(pc('PC-C'))); }
    return orig(...a);
  };
  t.after(() => { fs.promises.copyFile = orig; });
  const r = await s.ipc('dataLocation:apply');
  fs.promises.copyFile = orig;
  assert.deepEqual([r.ok, r.error && r.error.code], [false, 'in_use'], JSON.stringify(r));
  assert.match(r.error.message, /PC-C/);
  assert.deepEqual(fs.readdirSync(target).sort(), ['別の業務.txt', '業務'].sort(), 'コピーを捨て、ほかのファイルと前のフォルダだけが残る');
  assert.equal(fs.existsSync(path.join(target, 'designs.json')), false);
  assert.equal(fs.existsSync(path.join(target, 'files')), false);
  assert.equal(fs.existsSync(path.join(s.dataDir, Moved.MOVED_FILE)), false, '印を書かない');
  assert.equal(L.readLocation(s.userData).dir, s.dataDir);
});

test('上のフォルダへ移した時の知らせ: v2.2.2 で別に選んだ AI の出力の保存先がある時は、どちらの文にも注意を付ける', () => {
  const old = path.join('X:', '共有', '業務', 'モックイメージメーカー');
  const aiDir = path.join('X:', '出力', 'AI の出力');
  const note = /前のフォルダの「AI の出力」は、移していません。.*X:.*出力/;
  assert.match(keptNotice(old, { reason: 'movedUp', target: path.join('X:', '共有'), aiDir }), note);
  assert.match(keptNotice(old, { reason: 'movedUp', target: path.dirname(old), aiDir }), note);
});

test('上のフォルダへ移す前の一覧: 別に選んだ AI の出力の保存先がある時は、そこに同じ中身がない前のフォルダの出力を一覧から外す（1 段上へ移す時と同じ）', async (t) => {
  const s = setup(t, deep);
  const aiDir = path.join(s.root, '出力', 'AI の出力');
  write(path.join(s.dataDir, 'AI の出力', 'kintone_営業アプリ', 'ある.pdf'), 'same');
  write(path.join(s.dataDir, 'AI の出力', 'kintone_営業アプリ', 'ない.pdf'), 'only-here');
  write(path.join(aiDir, 'kintone_営業アプリ', 'ある.pdf'), 'same');
  const me = U.ownMark('2.2.3');
  const all = await prepareAncestorMove(s.dataDir, me);
  const dropped = await prepareAncestorMove(s.dataDir, me, aiDir);
  const keys = (o) => Object.keys(o).filter((k) => k.startsWith('AI の出力')).sort();
  assert.deepEqual(keys(all), ['AI の出力/kintone_営業アプリ/ある.pdf', 'AI の出力/kintone_営業アプリ/ない.pdf']);
  assert.deepEqual(keys(dropped), ['AI の出力/kintone_営業アプリ/ある.pdf']);
});
