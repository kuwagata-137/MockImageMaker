'use strict';
// v2.2.3: AI の出力をデータの保存先の直下のアプリごとのフォルダに置き、データの保存先の中の「AI の出力」（v2.2.2 までの置き場所）を整理する試験。
// ユーザー指示 2026-12-28「直下に各アプリのフォルダを作ってほしい。」「フォルダ整理もしてしまってください。時間のかからない方法を選んでください。」
// Electron を起動せず、app と ipcMain を差し替えて受け口を直接呼ぶ。一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const D = require('../data-ai-output');
const U = require('../data-in-use');
const R = require('../ai-output-record');
const { applyInbox, inboxCount } = require('../ai-output-inbox');
const { appFilesOf } = require('../data-app-files');
const { readFolderList, addFolders, FOLDERS_FILE } = require('../ai-output-folders');
const { createOutputWriter } = require('../ai-output-files');
const { initDataLocation } = require('../data-location-main');
const { moveData } = require('../data-move');
const { createRenderFinisher } = require('../automation-render');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const STATE = '{"schemaVersion":4}';
const PLACE = 'kintone_営業アプリ';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
const exists = (p) => fs.existsSync(p);
const entry = (id, name, app, output) => ({ name: `${name}.${output}`, place: { system: 'kintone', app }, source: { kind: 'design', id, output } });
const pc = (host) => ({ host, user: `user-${host}`, pid: 4321, appVersion: '2.2.2', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });

// データの保存先（既定の場所でない）と、v2.2.2 の「AI の出力」を作る
function setup(t, { own = true } = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v223-inbox-'));
  t.after(() => F.removeFolder(root));
  const userData = path.join(root, 'userData');
  const documentsDir = path.join(root, 'documents');
  const dataDir = own ? path.join(root, 'server', 'share', '共有データ') : L.defaultDataDir(userData);
  write(path.join(dataDir, 'designs.json'), STATE);
  if (own) L.writeLocation(userData, { dir: dataDir });
  const place = { userData, dataDir, documentsDir };
  const app = { getPath: (n) => ({ userData, documents: documentsDir })[n], isPackaged: true };
  const start = () => {
    const handlers = {};
    const storage = { dataDir: () => L.dataDirOf(userData), freeze() {}, unfreeze() {}, whenIdle: async () => {}, hasUnsaved: () => false };
    initDataLocation({ app, ipcMain: { handle: (n, f) => { handlers[n] = f; } }, storage, holder: { stop: async () => {} }, headless: true, restart() {} });
    return (n, req) => handlers[n]({ sender: { isDestroyed: () => false, send() {} } }, req);
  };
  return { root, place, app, start, userData, dataDir, inbox: D.inboxDirOf(place) };
}

// v2.2.2 の出力: 「AI の出力\kintone_営業アプリ」（最新版・「旧版」・記録）と、直下の整理していないファイル
async function makeOldOutputs(inbox) {
  await createOutputWriter(inbox, entry('d1', '商談', '営業アプリ', 'pdf')).write('商談.pdf', Buffer.from('pdf-1'), 'x');
  await createOutputWriter(inbox, entry('d1', '商談', '営業アプリ', 'pdf')).write('商談.pdf', Buffer.from('pdf-2'), 'x');
  write(path.join(inbox, '顧客.html'), 'html'); // 名前で判別できる直下のファイル
  write(path.join(inbox, 'メモ.txt'), '判別できない');
}
const CATALOG = [entry('d1', '商談', '営業アプリ', 'pdf'), entry('d2', '顧客', '営業アプリ', 'html')];

test('置き場所: 既定の場所でない時はデータの保存先の直下に「システム名_アプリ名」を作り、「AI の出力」を作らない。フォルダの一覧に名前を書く', async (t) => {
  const s = setup(t);
  assert.equal(D.aiOutputDirOf(s.place), path.resolve(s.dataDir));
  assert.equal(s.inbox, path.join(s.dataDir, 'AI の出力'));
  const r = await createRenderFinisher({ app: s.app, renderer: {} }).finish({ ok: true, result: {}, render: { kind: 'files', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'design', id: 'd1', output: 'html' }, files: [{ name: '商談.html', text: 'new' }] } });
  assert.equal(r.ok, true);
  assert.equal(r.result.folder, path.join(s.dataDir, PLACE));
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.html')), 'new');
  assert.equal(exists(s.inbox), false, '「AI の出力」を作らない');
  assert.deepEqual(await readFolderList(s.dataDir), [PLACE]);
  const app = await appFilesOf(s.dataDir);
  assert.equal(app.isAppRel(path.join(PLACE, '商談.html')), true, '一覧に載ったフォルダはアプリのファイル');
  assert.equal(app.isAppRel(FOLDERS_FILE), true);
});

test('アプリのファイルの見分け方: 一覧に載ったフォルダと記録ファイルのあるフォルダだけを出力フォルダとし、名前の形だけでは見分けない', async (t) => {
  const s = setup(t);
  write(path.join(s.dataDir, 'kintone_ほか', 'a.pdf'), '利用者のフォルダ（名前は出力フォルダと同じ形）');
  write(path.join(s.dataDir, 'kintone_記録あり', R.RECORD_FILE), JSON.stringify({ version: 1, files: [] }));
  await createOutputWriter(s.dataDir, entry('d1', '商談', '営業アプリ', 'pdf'), { listFolder: true }).write('商談.pdf', Buffer.from('p'), 'x');
  const app = await appFilesOf(s.dataDir);
  assert.deepEqual(app.outputs.sort(), ['kintone_記録あり', PLACE].sort());
  assert.equal(app.isAppRel(path.join('kintone_ほか', 'a.pdf')), false);
});

test('データを移す: 出力フォルダと一覧はコピーし、利用者のフォルダはコピーしない', async (t) => {
  const s = setup(t);
  await createOutputWriter(s.dataDir, entry('d1', '商談', '営業アプリ', 'pdf'), { listFolder: true }).write('商談.pdf', Buffer.from('p'), 'x');
  write(path.join(s.dataDir, '利用者の資料', 'a.txt'), 'x');
  const to = path.join(s.root, 'server', 'share', '新しい保存先');
  await moveData({ from: s.dataDir, to });
  assert.equal(read(path.join(to, PLACE, '商談.pdf')), 'p');
  assert.equal(exists(path.join(to, FOLDERS_FILE)), true);
  assert.equal(exists(path.join(to, '利用者の資料')), false);
});

test('整理: 「AI の出力」の中のアプリごとのフォルダ（「旧版」を含む）と、判別できる直下のファイルを、直下のアプリごとのフォルダへ移す。判別できないファイルは残す', async (t) => {
  const s = setup(t);
  await makeOldOutputs(s.inbox);
  write(path.join(s.dataDir, PLACE, '見積.pdf'), '直下にすでにある出力');
  await addFolders(s.dataDir, [PLACE]); // 前の出力で作った、アプリの出力フォルダ（一覧に載っていないフォルダは、利用者のフォルダとみなす）
  const r = await applyInbox({ root: s.dataDir, inbox: s.inbox, catalog: CATALOG });
  assert.equal(r.failed.length, 0);
  assert.equal(r.merged, 2, '最新版と「旧版」（記録ファイルは数えない）');
  assert.equal(r.latest, 1, '顧客.html');
  assert.deepEqual(r.left.map((x) => x.name), ['メモ.txt']);
  assert.equal(r.removed, false, '判別できないファイルがあるので「AI の出力」は残す');
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.pdf')), 'pdf-2');
  assert.equal(fs.readdirSync(path.join(s.dataDir, PLACE, '旧版')).length, 1);
  assert.equal(read(path.join(s.dataDir, PLACE, '顧客.html')), 'html');
  assert.equal(read(path.join(s.dataDir, PLACE, '見積.pdf')), '直下にすでにある出力');
  assert.deepEqual(fs.readdirSync(s.inbox), ['メモ.txt']);
  assert.ok((await readFolderList(s.dataDir)).includes(PLACE));
  // 整理した後の出力は、記録で前の出力を見分けて「旧版」へ移す（番号を付けない）
  await createOutputWriter(s.dataDir, entry('d1', '商談', '営業アプリ', 'pdf'), { listFolder: true }).write('商談.pdf', Buffer.from('pdf-3'), 'x');
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.pdf')), 'pdf-3');
  assert.equal(exists(path.join(s.dataDir, PLACE, '商談 (2).pdf')), false);
});

test('整理: 全部移せた時は、空になった「AI の出力」を削除する。同じ名前で中身が違うファイルは上書きせずに「名前 (2)」にする', async (t) => {
  const s = setup(t);
  write(path.join(s.inbox, PLACE, '見積.pdf'), '前の出力');
  write(path.join(s.dataDir, PLACE, '見積.pdf'), '今の出力');
  await addFolders(s.dataDir, [PLACE]);
  const r = await applyInbox({ root: s.dataDir, inbox: s.inbox, catalog: CATALOG });
  assert.deepEqual([r.merged, r.failed.length, r.left.length, r.removed], [1, 0, 0, true]);
  assert.equal(exists(s.inbox), false);
  assert.equal(read(path.join(s.dataDir, PLACE, '見積.pdf')), '今の出力');
  assert.equal(read(path.join(s.dataDir, PLACE, '見積 (2).pdf')), '前の出力');
});

test('自動の整理: 起動の後に、ほかのパソコンの印がなければ整理し、移した件数を帯の文で知らせる。保存先の情報の整理する物の数は 0 になる', async (t) => {
  const s = setup(t);
  await makeOldOutputs(s.inbox);
  const ipc = s.start();
  assert.ok((await ipc('dataLocation:info')).ai.loose > 0);
  const r = await ipc('dataLocation:lateOutputs', { catalog: CATALOG });
  assert.equal(r.ok, true);
  assert.match(r.notice, /「AI の出力」フォルダの出力ファイル 3 件を、データの保存先の直下のアプリごとのフォルダへ移しました。/);
  assert.match(r.notice, /移せなかったファイル 1 件は、「AI の出力」フォルダ/);
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.pdf')), 'pdf-2');
  const info = await ipc('dataLocation:info');
  assert.equal(info.ai.dir, path.resolve(s.dataDir));
  assert.equal(info.ai.inbox, s.inbox);
  assert.equal(info.ai.loose, 1, '判別できないファイルだけが残る（［出力ファイルを整理する…］を押せる）');
});

test('自動の整理: ほかのパソコンがデータの保存先を使っている時は整理せず、理由と［出力ファイルを整理する…］を帯の文で知らせる', async (t) => {
  const s = setup(t);
  await makeOldOutputs(s.inbox);
  await U.writeMark(s.dataDir, pc('PC-B'));
  const before = await inboxCount(s.inbox);
  const r = await s.start()('dataLocation:organizeAuto', { catalog: CATALOG });
  assert.equal(r.ok, true);
  assert.match(r.notice, /ほかのパソコン（PC-B）がデータの保存先を使っているため/);
  assert.match(r.notice, /［出力ファイルを整理する…］で整理できます/);
  assert.equal(await inboxCount(s.inbox), before, '何も動かさない');
  assert.equal(exists(path.join(s.dataDir, PLACE)), false);
});

test('自動の整理: 既定の場所の時と、整理する物がない時は、何もせず知らせない', async (t) => {
  const s = setup(t, { own: false });
  write(path.join(s.inbox, '商談.pdf'), 'ドキュメントの出力');
  assert.equal((await s.start()('dataLocation:organizeAuto', { catalog: CATALOG })).notice, null);
  assert.equal(read(path.join(s.inbox, '商談.pdf')), 'ドキュメントの出力');
  const own = setup(t);
  assert.equal((await own.start()('dataLocation:organizeAuto', { catalog: CATALOG })).notice, null);
});

test('［出力ファイルを整理する…］: 一覧にアプリごとのフォルダ（merges）と直下のファイルを表示し、整理すると直下へ移す', async (t) => {
  const s = setup(t);
  await makeOldOutputs(s.inbox);
  const ipc = s.start();
  const plan = await ipc('dataLocation:organizePlan', { catalog: CATALOG });
  assert.equal(plan.ok, true);
  assert.equal(plan.inbox, s.inbox);
  assert.deepEqual(plan.merges.map((m) => [m.folder, m.files]), [[PLACE, 2]]);
  assert.deepEqual(plan.folders.flatMap((f) => f.files.map((x) => [x.from, x.to])), [[path.win32.join('AI の出力', '顧客.html'), path.win32.join(PLACE, '顧客.html')]]);
  const r = await ipc('dataLocation:organize');
  assert.deepEqual([r.ok, r.merged, r.latest, r.left.length], [true, 2, 1, 1]);
});

// v2.2.3 のセキュリティ点検の指摘: 移す先がリンク（ジャンクション）の時に、リンクをたどって保存先の外へ書かない
test('整理: 移す先の同じ名前のフォルダと、その中の「旧版」がリンクの時は、リンクの先へ書かない', async (t) => {
  const s = setup(t);
  const outside = path.join(s.root, '保存先の外');
  fs.mkdirSync(outside, { recursive: true });
  fs.symlinkSync(outside, path.join(s.dataDir, PLACE), 'junction');
  write(path.join(s.inbox, PLACE, '商談.pdf'), 'p');
  const r = await applyInbox({ root: s.dataDir, inbox: s.inbox, catalog: CATALOG });
  assert.deepEqual(r.failed.map((x) => x.reason), ['移す先の同じ名前のフォルダが、ほかの場所を指すリンクのため、移していません']);
  assert.deepEqual(fs.readdirSync(outside), [], 'リンクの先に書かない');
  assert.equal(read(path.join(s.inbox, PLACE, '商談.pdf')), 'p', '元のファイルは残す');
  fs.unlinkSync(path.join(s.dataDir, PLACE));
  // 入れ子の「旧版」がリンクの時は、番号を付けた別のフォルダへ入れる
  fs.mkdirSync(path.join(s.dataDir, PLACE));
  await addFolders(s.dataDir, [PLACE]);
  fs.symlinkSync(outside, path.join(s.dataDir, PLACE, '旧版'), 'junction');
  write(path.join(s.inbox, PLACE, '旧版', '商談_20261201-100000.pdf'), 'old');
  const r2 = await applyInbox({ root: s.dataDir, inbox: s.inbox, catalog: CATALOG });
  assert.equal(r2.failed.length, 0);
  assert.deepEqual(fs.readdirSync(outside), [], 'リンクの先に書かない');
  assert.equal(read(path.join(s.dataDir, PLACE, '旧版 (2)', '商談_20261201-100000.pdf')), 'old');
  fs.unlinkSync(path.join(s.dataDir, PLACE, '旧版'));
});

// v2.2.3 のセキュリティ点検の指摘: 全部を置いた後に、空のコピーのフォルダを削除できなくても、置いた物を残して成功にする
test('データを移す: ほかのファイルがある保存先へ置き終えた後に、空のコピーのフォルダを削除できなくても、移した物を残して成功にする', async (t) => {
  const s = setup(t);
  const to = path.join(s.root, 'server', 'share', 'ほかのファイルがある保存先');
  write(path.join(to, 'メモ.txt'), 'x');
  const orig = fs.promises.rmdir;
  fs.promises.rmdir = async (p, ...a) => { if (String(p).endsWith('（コピー中）')) throw Object.assign(new Error('EBUSY: のまね'), { code: 'EBUSY' }); return orig(p, ...a); };
  t.after(() => { fs.promises.rmdir = orig; });
  const F2 = require('../data-folder');
  const saved = { ...F2.timing };
  F2.timing.BUSY_LIMIT_MS = 50;
  t.after(() => Object.assign(F2.timing, saved));
  const r = await moveData({ from: s.dataDir, to });
  fs.promises.rmdir = orig;
  assert.deepEqual(r.entries, ['designs.json']);
  assert.equal(read(path.join(to, 'designs.json')), STATE);
  assert.equal(read(path.join(to, 'メモ.txt')), 'x');
});
