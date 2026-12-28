'use strict';
// データの保存先（2026-12-21・v2.1.0 の計画外の追加）の試験の 3: 検査の指摘の直し（データを失う道をふさいだこと）。
//  A1 途中で止まったコピーを、次に同じフォルダを選んだ時に「データのあるフォルダ」と判定しない（「（コピー中）」のフォルダ）
//  A2 移す前のフォルダが、ネットワークの共有フォルダか、ほかのパソコンが使っているフォルダの時は削除しない（質問 q210 の答え）
//  B1 指し先のファイルがあって読めない時は、既定の場所で黙って始めずに聞く
//  B3 終了の時に書き込みが終わらない時は、書いている途中と並んでいる最新の中身をコピーに残す
// 一時フォルダ（.devdata/test-tmp）だけを使う。UNC のパスは、ファイルに触らない判定だけを確かめる。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const { checkTarget, moveData, finishCleanup, stagingOf } = require('../data-move');
const INNER_STAGING = 'モックイメージメーカーのデータ（コピー中）'; // ほかのファイルがある保存先の中のコピーのフォルダ（data-move.js）
const { prepareDataLocation } = require('../data-location-startup');
const { initDataLocation } = require('../data-location-main');
const { ownMark, readMark } = require('../data-in-use');
const { createSaveQueue } = require('../storage-queue');
const { initStorage } = require('../storage');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'data-location-safety-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const STATE = JSON.stringify({ schemaVersion: 4, systems: [] });
function seed(dir) {
  write(path.join(dir, 'designs.json'), STATE);
  write(path.join(dir, 'designs.json.bak'), STATE);
  for (let i = 0; i < 5; i += 1) write(path.join(dir, 'files', 'y-1', `m-${i}.pdf`), 'x'.repeat(100));
  write(path.join(dir, 'writing-rules.json'), '{}');
}
const SHARE_OLD = '\\\\server\\share\\共有データ\\モックイメージメーカー';
const fakeAsk = (answers) => { const asked = []; return { asked, ask: async (kind) => { asked.push(kind); return answers.shift(); } }; };

test('A1: ほかのファイルがあるフォルダへのコピーの途中で接続が切れて片付けもできない時、次に同じフォルダを選んでも「データのあるフォルダ」にならず、次に移す時に作り直す', async (t) => {
  const userData = tmpDir(t);
  const from = path.join(userData, 'data');
  seed(from);
  const chosen = path.join(userData, 'share');
  fs.mkdirSync(chosen);
  write(path.join(chosen, 'メモ.txt'), 'x'); // ほかのファイルがあるフォルダは、中のコピーのフォルダから直下へ 1 つずつ移す（空のフォルダは v222-data-folder-choice.test.js。v2.2.3）
  const first = await checkTarget({ current: from, chosen, userData });
  assert.deepEqual(first, { target: chosen, hasData: false, hasOthers: true });
  const inner = path.join(chosen, INNER_STAGING);
  const orig = { copyFile: fs.promises.copyFile, unlink: fs.promises.unlink, rmdir: fs.promises.rmdir };
  const cut = () => { throw Object.assign(new Error('ネットワークが切れた'), { code: 'ENETUNREACH' }); };
  let n = 0;
  fs.promises.copyFile = async (a, b) => { n += 1; if (n === 4) cut(); return orig.copyFile(a, b); };
  fs.promises.unlink = async () => cut();
  fs.promises.rmdir = async () => cut();
  try {
    await assert.rejects(moveData({ from, to: first.target }), (e) => e.code === 'copy_failed');
  } finally {
    Object.assign(fs.promises, orig);
  }
  assert.ok(fs.existsSync(path.join(inner, 'designs.json')), '片付けられなかったコピーは、中の「（コピー中）」の名前のフォルダに残る');
  assert.equal(fs.existsSync(path.join(chosen, 'designs.json')), false);
  const second = await checkTarget({ current: from, chosen, userData });
  assert.deepEqual(second, { target: chosen, hasData: false, hasOthers: true }, '次に選んでも「データを移す」になる');
  await moveData({ from, to: second.target });
  assert.equal((await F.folderStats(second.target)).files, 8 + 1, 'データの 8 件と、ほかのファイル 1 件');
  assert.equal(fs.readFileSync(path.join(chosen, 'メモ.txt'), 'utf8'), 'x');
  assert.equal(fs.existsSync(inner), false, '残っていたコピーを作り直して、直下へ移した');
  assert.equal(fs.existsSync(stagingOf(chosen)), false);
  await assert.rejects(checkTarget({ current: from, chosen: inner, userData }), (e) => e.code === 'bad_folder');
});

test('A1: コピーの後に指し先を書けなかった時も、直下へ移した物を片付け、ほかのファイルを残す（次に選んだ時に「切り替える」にならない）', async (t) => {
  const userData = tmpDir(t);
  const handlers = {};
  const app = { getPath: () => userData };
  const storage = initStorage(app, { handle: (ch, fn) => { handlers[ch] = fn; } });
  await handlers['storage:save'](null, STATE);
  initDataLocation({ app, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, storage, holder: { stop: async () => {} }, headless: true, restart: () => {} });
  const parent = path.join(userData, '共有');
  fs.mkdirSync(parent);
  write(path.join(parent, 'メモ.txt'), 'x'); // ほかのファイルがあるフォルダも、中にフォルダを作らず、直下へ移す（空のフォルダは v222-data-folder-choice.test.js。v2.2.3）
  process.env.MIM_DATA_FOLDER = parent;
  t.after(() => { delete process.env.MIM_DATA_FOLDER; });
  const c = await handlers['dataLocation:choose']({}, { useDefault: false });
  assert.deepEqual([c.target, c.hasOthers], [parent, true]);
  fs.mkdirSync(path.join(userData, `${L.LOCATION_FILE}.tmp`)); // 指し先の一時ファイルの場所にフォルダがあるので、指し先を書けない
  const r = await handlers['dataLocation:apply']({});
  assert.equal(r.ok, false);
  assert.deepEqual(fs.readdirSync(parent), ['メモ.txt'], '直下へ移した物を片付け、ほかのファイルを残す');
  assert.equal(fs.existsSync(stagingOf(parent)), false);
  assert.equal(fs.existsSync(path.join(userData, L.LOCATION_FILE)), false, '指し先は既定の場所のまま');
  assert.equal((await checkTarget({ current: storage.dataDir(), chosen: parent, userData })).hasData, false);
});

test('A2: 移す前のフォルダがネットワークの共有フォルダの時は削除せず、指し先の cleanup だけを消し、起動の時に通知文を返す', async (t) => {
  const userData = tmpDir(t);
  const dir = L.defaultDataDir(userData);
  seed(dir);
  L.writeLocation(userData, { dir, cleanup: SHARE_OLD });
  const p = await prepareDataLocation({ userData, ask: async () => 'quit', appVersion: 'test' });
  assert.match(p.notice, /移す前のデータの保存先（\\\\server\\share\\共有データ\\モックイメージメーカー）のデータは、ほかのパソコンでも使う可能性があるため、削除せずに残しました。/);
  assert.deepEqual(await p.cleanup(), { kept: SHARE_OLD, reason: 'network' });
  assert.deepEqual(L.readLocation(userData), { dir: null, cleanup: null });
  await p.holder.stop();
});

test('A2: 既定の場所に、ほかのパソコンの新しい使っている印がある時は削除しない（検査役の再現 2）。印がなければ削除する', async (t) => {
  const userData = tmpDir(t);
  const old = L.defaultDataDir(userData);
  seed(old);
  const now = new Date().toISOString();
  write(path.join(old, 'in-use.json'), JSON.stringify({ host: 'OTHER-PC', user: 'other', pid: 1, startedAt: now, updatedAt: now }));
  const dir = path.join(userData, 'share', 'モックイメージメーカー');
  await moveData({ from: old, to: dir });
  L.writeLocation(userData, { dir, cleanup: old });
  const me = ownMark('test');
  assert.deepEqual(await finishCleanup({ userData, currentDir: dir, me }), { kept: old, reason: 'inUse' });
  assert.ok(fs.existsSync(path.join(old, 'designs.json')), 'ほかのパソコンが使っているデータは残す');
  fs.unlinkSync(path.join(old, 'in-use.json'));
  L.writeLocation(userData, { dir, cleanup: old });
  assert.deepEqual(await finishCleanup({ userData, currentDir: dir, me }), { removed: old });
  assert.equal(fs.existsSync(old), false);
});

test('N2: 移す前のフォルダが既定の場所でない時（ドライブ文字で開いた共有フォルダ・別のドライブ）は削除せず、起動の時に通知文を返す', async (t) => {
  const userData = tmpDir(t);
  const old = path.join(userData, 'S-drive', '共有データ', 'モックイメージメーカー');
  seed(old);
  const dir = L.defaultDataDir(userData);
  await moveData({ from: old, to: dir });
  L.writeLocation(userData, { dir, cleanup: old });
  const p = await prepareDataLocation({ userData, ask: async () => 'quit', appVersion: 'test' });
  assert.match(p.notice, /のデータは、削除せずに残しました（削除するのは、既定の場所から移した時だけです）。/);
  assert.deepEqual(await p.cleanup(), { kept: old, reason: 'notDefault' });
  assert.ok(fs.existsSync(path.join(old, 'designs.json')));
  assert.deepEqual(L.readLocation(userData), { dir: null, cleanup: null });
  await p.holder.stop();
});

test('N1: 読めない設定ファイルの名前を変えられない時は、例外で終わらずに聞く（再試行・終了する）', async (t) => {
  const userData = tmpDir(t);
  write(L.locationFile(userData), '{ 壊れた JSON');
  const orig = fs.renameSync;
  let fails = 99;
  fs.renameSync = (...args) => { if (fails > 0) { fails -= 1; throw Object.assign(new Error('ほかのアプリが開いている'), { code: 'EBUSY' }); } return orig(...args); };
  t.after(() => { fs.renameSync = orig; });
  const q1 = fakeAsk(['default', 'default', 'quit']);
  assert.deepEqual(await prepareDataLocation({ userData, ask: q1.ask, appVersion: 'test' }), { quit: true }, '検査役の再現 3: 例外で終わらない');
  assert.deepEqual(q1.asked, ['unreadable', 'useDefault', 'setAsideFailed']);
  fails = 1;
  const q2 = fakeAsk(['default', 'default', 'retry']);
  const p = await prepareDataLocation({ userData, ask: q2.ask, appVersion: 'test' });
  fs.renameSync = orig;
  assert.deepEqual(q2.asked, ['unreadable', 'useDefault', 'setAsideFailed']);
  assert.equal(p.dir, L.defaultDataDir(userData), '再試行で名前を変えられたら、既定の場所で開く');
  assert.equal(fs.existsSync(L.locationFile(userData)), false);
  await p.holder.stop();
});

test('B1: 指し先のファイルがあって読めない時は聞く。終了・再試行・既定の場所に戻す（設定ファイルは別の名前で残す）', async (t) => {
  const userData = tmpDir(t);
  const file = path.join(userData, L.LOCATION_FILE);
  write(file, '{壊れた');
  assert.equal(L.readLocation(userData).unreadable, true);
  assert.equal(L.dataDirOf(userData), L.defaultDataDir(userData));
  const q1 = fakeAsk(['quit']);
  assert.deepEqual(await prepareDataLocation({ userData, ask: q1.ask }), { quit: true });
  assert.deepEqual(q1.asked, ['unreadable']);
  const dir = path.join(userData, '保存先');
  fs.mkdirSync(dir);
  const q2 = fakeAsk(['retry']);
  const fixOnAsk = async (kind) => { const a = await q2.ask(kind); write(file, JSON.stringify({ version: 1, dir })); return a; }; // 再試行の前に読めるようになった
  const p2 = await prepareDataLocation({ userData, ask: fixOnAsk });
  assert.equal(p2.dir, dir);
  await p2.holder.stop();
  write(file, JSON.stringify({ dir: '相対のパス' }));
  const q3 = fakeAsk(['default', 'default']);
  const p3 = await prepareDataLocation({ userData, ask: q3.ask });
  assert.deepEqual(q3.asked, ['unreadable', 'useDefault']);
  assert.equal(p3.dir, L.defaultDataDir(userData));
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readdirSync(userData).filter((n) => n.startsWith('data-location-unreadable-')).length, 1, '読めなかった設定ファイルは残す');
  await p3.holder.stop();
  assert.equal(await readMark(p3.dir), null);
});

test('B3: 終了の時に書き込みが上限の時間で終わらない時は、書いている途中と並んでいる最新の中身をコピーに残す', async (t) => {
  const q = createSaveQueue({ write: () => new Promise(() => {}), retryMs: 60000 });
  q.enqueue('a').catch(() => {});
  q.enqueue('b').catch(() => {});
  assert.equal(await q.whenIdle(30), false);
  assert.equal(q.newest(), 'b', '並んでいる最新の中身');
  q.stop();
  const userData = tmpDir(t);
  const h = {};
  const storage = initStorage({ getPath: () => userData }, { handle: (ch, fn) => { h[ch] = fn; } });
  const orig = fs.promises.writeFile;
  let release;
  fs.promises.writeFile = (file, ...rest) => (String(file).endsWith('designs.json.tmp') ? new Promise((_r, reject) => { release = () => reject(new Error('接続が切れた')); }) : orig(file, ...rest));
  t.after(() => { fs.promises.writeFile = orig; if (release) release(); });
  const saving = h['storage:save'](null, STATE);
  const rescue = await storage.flushRescue(50);
  fs.promises.writeFile = orig;
  assert.equal(fs.readFileSync(rescue, 'utf8'), STATE, '書いている途中の中身をコピーに残す');
  release();
  assert.equal((await saving).ok, false);
});

test('N3: 名前の変更が EBUSY で失敗しても、上限の時間まで待ちを延ばしながらやり直す。上限を過ぎたら失敗を返す', async () => {
  const { retryBusy, timing } = require('../data-move');
  let n = 0;
  const busy = () => { n += 1; if (n < 4) throw Object.assign(new Error('つかまれている'), { code: 'EBUSY' }); return 'ok'; };
  assert.equal(await retryBusy(busy), 'ok');
  assert.equal(n, 4);
  const saved = timing.BUSY_LIMIT_MS;
  timing.BUSY_LIMIT_MS = 300;
  try {
    await assert.rejects(retryBusy(() => { throw Object.assign(new Error('つかまれている'), { code: 'EPERM' }); }), (e) => e.code === 'EPERM');
    let m = 0;
    await assert.rejects(retryBusy(() => { m += 1; throw Object.assign(new Error('ない'), { code: 'ENOENT' }); }), (e) => e.code === 'ENOENT');
    assert.equal(m, 1, 'つかまれている以外の失敗は、やり直さない');
  } finally {
    timing.BUSY_LIMIT_MS = saved;
  }
});

test('N3: 使っている印の削除は、上限の時間を過ぎたら待たずに戻る', async (t) => {
  const { holdMark } = require('../data-in-use');
  const dir = tmpDir(t);
  const holder = holdMark(dir, ownMark('test'));
  await holder.ready;
  const orig = fs.promises.readFile;
  fs.promises.readFile = () => new Promise(() => {}); // 接続が切れて答えない
  t.after(() => { fs.promises.readFile = orig; });
  const t0 = Date.now();
  await holder.stop(100);
  fs.promises.readFile = orig;
  assert.ok(Date.now() - t0 < 1000, '上限で戻る');
});

// ── AI の出力のフォルダ（2026-12-21。ユーザーが C ドライブから移したかったのは、ドキュメントの AI の出力だった）──
const AI = require('../data-ai-output');
const seedAi = (dir, n) => { for (let i = 0; i < n; i += 1) write(path.join(dir, `画面-${i}.png`), 'p'.repeat(50)); };

test('AI の出力: 既定の場所の時はドキュメント、既定の場所でない時はデータの保存先の直下に書く。ほかの場所から移してくる出力は <データの保存先>\\AI の出力 に入れる', (t) => {
  const userData = tmpDir(t);
  const docs = path.join(userData, 'Documents');
  const atDefault = { userData, dataDir: L.defaultDataDir(userData), documentsDir: docs };
  assert.equal(AI.aiOutputDirOf(atDefault), path.join(docs, 'モックイメージメーカー', 'AI の出力'));
  assert.equal(AI.inboxDirOf(atDefault), path.join(docs, 'モックイメージメーカー', 'AI の出力'), '既定の場所の時は、受け入れのフォルダもドキュメントの AI の出力');
  const shared = path.join(userData, 'share', '共有データ');
  const atShare = { userData, dataDir: shared, documentsDir: docs };
  assert.equal(AI.aiOutputDirOf(atShare), shared, '直下に「システム名_アプリ名」のフォルダを作る');
  assert.equal(AI.inboxDirOf(atShare), path.join(shared, 'AI の出力'));
  L.writeLocation(userData, { dir: shared, aiDir: path.join(shared, 'AI の出力') });
  assert.equal(AI.customAiDirOf(atShare), null, '受け入れのフォルダと同じ場所は、別に選んだ場所に数えない');
});

test('AI の出力: 既定の場所から移す時は、ドキュメントの AI の出力も一緒にコピーして照らし合わせ、再起動の後に両方の元を削除する', async (t) => {
  const userData = tmpDir(t);
  const from = L.defaultDataDir(userData);
  seed(from);
  const docsAi = AI.documentsAiDir(path.join(userData, 'Documents'));
  seedAi(docsAi, 3);
  const to = path.join(userData, 'share', 'モックイメージメーカー');
  const seen = [];
  const r = await moveData({ from, to, aiFrom: docsAi, onProgress: (p) => seen.push(p) });
  assert.equal(r.files, 8 + 3);
  assert.deepEqual([seen.at(-1).done, seen.at(-1).total], [11, 11], '進み具合に AI の出力を含める');
  assert.equal(fs.readdirSync(path.join(to, 'AI の出力')).length, 3);
  assert.ok(fs.existsSync(docsAi), '再起動の前は、元を残す');
  L.writeLocation(userData, { dir: to, cleanup: from, cleanupAi: docsAi });
  assert.equal(L.readLocation(userData).cleanupAi, docsAi);
  assert.deepEqual(await finishCleanup({ userData, currentDir: to }), { removed: from, aiRemoved: docsAi });
  assert.equal(fs.existsSync(docsAi), false);
  assert.deepEqual(L.readLocation(userData), { dir: to, cleanup: null });
});

test('AI の出力: 既定の場所へ戻す時は、保存先の中の AI の出力をコピーしない（元のフォルダに残る）', async (t) => {
  const userData = tmpDir(t);
  const from = path.join(userData, 'share', 'モックイメージメーカー');
  seed(from);
  seedAi(path.join(from, 'AI の出力'), 2);
  const to = L.defaultDataDir(userData);
  const r = await moveData({ from, to, skipAi: true });
  assert.equal(r.files, 8);
  assert.equal(fs.existsSync(path.join(to, 'AI の出力')), false);
});

test('AI の出力: 先にデータだけ移した後、ドキュメントに残った AI の出力を保存先の「AI の出力」（受け入れのフォルダ）へ移す（同じ名前は名前を変える・元を削除する）', async (t) => {
  const userData = tmpDir(t);
  const docs = path.join(userData, 'Documents');
  const docsAi = AI.documentsAiDir(docs);
  seedAi(docsAi, 3);
  const current = path.join(userData, 'share', 'モックイメージメーカー');
  seed(current);
  write(path.join(current, 'AI の出力', '画面-0.png'), 'すでにある');
  L.writeLocation(userData, { dir: current });
  const handlers = {};
  const app = { getPath: (n) => (n === 'documents' ? docs : userData) };
  const storage = initStorage(app, { handle: (ch, fn) => { handlers[ch] = fn; } }, { dataDir: current });
  initDataLocation({ app, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, storage, holder: { stop: async () => {} }, headless: true, restart: () => {} });
  const info = await handlers['dataLocation:info']({});
  assert.deepEqual([info.aiLeft.files, info.ai.files, info.ai.dir, info.ai.inbox], [3, 1, current, path.join(current, 'AI の出力')]);
  const sent = [];
  const r = await handlers['dataLocation:moveAi']({ sender: { isDestroyed: () => false, send: (ch, p) => sent.push(p) } });
  assert.deepEqual([r.ok, r.files, r.removed], [true, 3, true]);
  assert.deepEqual(fs.readdirSync(path.join(current, 'AI の出力')).sort(), ['画面-0 (2).png', '画面-0.png', '画面-1.png', '画面-2.png']);
  assert.equal(fs.readFileSync(path.join(current, 'AI の出力', '画面-0.png'), 'utf8'), 'すでにある', '同じ名前のファイルを上書きしない');
  assert.equal(fs.existsSync(docsAi), false);
  assert.equal(sent.at(-1).done, 3);
  assert.equal((await handlers['dataLocation:info']({})).aiLeft, null);
});
