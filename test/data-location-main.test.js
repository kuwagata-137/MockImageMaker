'use strict';
// データの保存先（2026-12-21・v2.1.0 の計画外の追加）の試験の 2: 起動した時の確認（接続できない・ほかのパソコンが使っている）・
// 使っている印・main の受け口（移す・切り替える・途中の失敗）・保存の列（最新の中身だけを書く・書き直し）・保存できなかった変更のコピー。
// Electron を起動せず、app と ipcMain を差し替えて受け口を直接呼ぶ。一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const { prepareDataLocation } = require('../data-location-startup');
const { initDataLocation } = require('../data-location-main');
const { ownMark, writeMark, readMark, otherUserOf, ACTIVE_MS } = require('../data-in-use');
const { createSaveQueue } = require('../storage-queue');
const { initStorage } = require('../storage');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'data-location-main-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const STATE = (n) => JSON.stringify({ schemaVersion: 4, designs: [], n });
// 聞いた中身を控え、答えを順に返す
function fakeAsk(answers) {
  const asked = [];
  const ask = async (kind) => { asked.push(kind); return answers.shift(); };
  return { ask, asked };
}

test('起動: 選んだ保存先に接続できない時は聞く。再試行で接続できれば、そのフォルダで始める。終了を選ぶと終わる', async (t) => {
  const userData = tmpDir(t);
  const dir = path.join(userData, '共有', 'モックイメージメーカー');
  L.writeLocation(userData, { dir });
  const q = fakeAsk(['quit']);
  assert.deepEqual(await prepareDataLocation({ userData, ask: q.ask }), { quit: true });
  assert.deepEqual(q.asked, ['unreachable']);
  const q2 = fakeAsk(['retry']);
  const ask = async (kind) => { const a = await q2.ask(kind); fs.mkdirSync(dir, { recursive: true }); return a; }; // 再試行の前に接続が戻った
  const p = await prepareDataLocation({ userData, ask });
  assert.equal(p.dir, dir);
  assert.equal((await readMark(dir)).pid, process.pid, '自分の印を書く');
  await p.holder.stop();
  assert.equal(await readMark(dir), null, '終了する時に自分の印を削除する');
});

test('起動: 既定の場所に戻すのは、確認のウィンドウで選んだ時だけ（黙って戻らない）。キャンセルなら、もう一度聞く', async (t) => {
  const userData = tmpDir(t);
  L.writeLocation(userData, { dir: path.join(userData, 'つながらない') });
  const q = fakeAsk(['default', 'back', 'default', 'default']);
  const p = await prepareDataLocation({ userData, ask: q.ask });
  assert.deepEqual(q.asked, ['unreachable', 'useDefault', 'unreachable', 'useDefault']);
  assert.equal(p.dir, path.join(userData, 'data'));
  assert.equal(fs.existsSync(path.join(userData, L.LOCATION_FILE)), false);
  await p.holder.stop();
});

test('起動: ほかのパソコンの新しい印があれば聞く（開く・終了する）。古い印と、終わったプロセスの自分の印は聞かない', async (t) => {
  const userData = tmpDir(t);
  const dir = path.join(userData, '共有');
  fs.mkdirSync(dir, { recursive: true });
  L.writeLocation(userData, { dir });
  const now = new Date().toISOString();
  await writeMark(dir, { host: 'PC-OTHER-02', user: 'user-b', pid: 4321, startedAt: now, updatedAt: now });
  const q = fakeAsk(['quit']);
  assert.deepEqual(await prepareDataLocation({ userData, ask: q.ask }), { quit: true });
  assert.deepEqual(q.asked, ['inUse']);
  const q2 = fakeAsk(['open']);
  const p = await prepareDataLocation({ userData, ask: q2.ask });
  // v2.2.2 の K2 で、ほかのパソコンの新しい印を上書きせず、自分の印を別のファイルに書くようにした
  assert.equal((await readMark(dir)).host, 'PC-OTHER-02', '開いても、ほかのパソコンの印は残る');
  const ownMarks = () => fs.readdirSync(dir).filter((n) => /^in-use-[0-9a-f]{12}\.json$/.test(n)).map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')).pid);
  assert.deepEqual(ownMarks(), [process.pid], '自分の印を別のファイルに書く');
  await p.holder.stop();
  assert.deepEqual(ownMarks(), []);
  assert.equal((await readMark(dir)).host, 'PC-OTHER-02');
  const me = ownMark();
  const old = new Date(Date.now() - ACTIVE_MS - 1000).toISOString();
  assert.equal(otherUserOf({ host: 'PC-OTHER-02', user: 'user-b', pid: 1, updatedAt: old }, me), null, '30 分より前の印は古い');
  assert.equal(otherUserOf({ ...me, pid: 999999 }, me, { alive: () => false }), null, '同じパソコンの終わったプロセス');
  assert.ok(otherUserOf({ ...me, pid: 999999 }, me, { alive: () => true }), '同じパソコンの動いているプロセス');
});

// main の受け口を、偽の app・ipcMain と本物の storage で動かす
function startMain(t, userData, extra = {}) {
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const app = { getPath: (n) => (n === 'userData' ? userData : userData) };
  const storage = initStorage(app, ipcMain);
  const sent = [];
  const sender = { isDestroyed: () => false, send: (ch, p) => sent.push(p) };
  let restarted = 0;
  let markStopped = 0;
  initDataLocation({ app, ipcMain, storage, holder: { stop: async () => { markStopped += 1; } }, headless: true, restart: () => { restarted += 1; }, ...extra });
  const ipc = (ch, ...args) => handlers[ch]({ sender }, ...args);
  return { ipc, storage, sent, restarted: () => restarted, markStopped: () => markStopped };
}

test('main の受け口: 大きさを返し、選んだフォルダの直下へ移して指し先と cleanup を書き、再起動する（ほかのファイルは残す。コピーしている間は進み具合を送る）', async (t) => {
  const userData = tmpDir(t);
  const m = startMain(t, userData);
  assert.equal((await m.ipc('storage:save', STATE(1))).ok, true);
  write(path.join(userData, 'data', 'files', 'y-1', 'm-a.pdf'), 'pdf');
  const info = await m.ipc('dataLocation:info');
  assert.equal(info.ok, true);
  assert.equal(info.isDefault, true);
  assert.deepEqual([info.designsBytes, info.materials.files, info.materials.bytes], [STATE(1).length, 1, 3]);
  const parent = path.join(userData, '共有', '共有データ');
  fs.mkdirSync(parent, { recursive: true });
  write(path.join(parent, 'メモ.txt'), 'x'); // ほかのファイルがあるフォルダも、中にフォルダを作らず、直下へ移す（空のフォルダは v222-data-folder-choice.test.js。v2.2.3）
  process.env.MIM_DATA_FOLDER = parent;
  t.after(() => { delete process.env.MIM_DATA_FOLDER; });
  const c = await m.ipc('dataLocation:choose', { useDefault: false });
  assert.deepEqual([c.ok, c.target, c.hasData, c.network, c.hasOthers], [true, parent, false, false, true]);
  assert.equal('makesFolder' in c, false);
  const r = await m.ipc('dataLocation:apply');
  assert.deepEqual(r, { ok: true, moved: true });
  assert.equal(fs.readFileSync(path.join(parent, 'designs.json'), 'utf8'), STATE(1));
  assert.equal(fs.readFileSync(path.join(parent, 'files', 'y-1', 'm-a.pdf'), 'utf8'), 'pdf');
  assert.equal(fs.readFileSync(path.join(parent, 'メモ.txt'), 'utf8'), 'x', 'ほかのファイルは動かさない');
  assert.equal(fs.existsSync(path.join(parent, 'モックイメージメーカー')), false, '中にフォルダを作らない');
  assert.deepEqual(L.readLocation(userData), { dir: parent, cleanup: path.join(userData, 'data') });
  assert.equal(m.sent.at(-1).done, m.sent.at(-1).total);
  assert.equal(m.markStopped(), 1, '元のフォルダの使っている印を削除する');
  assert.equal((await m.ipc('storage:save', STATE(2))).ok, false, '再起動するまで保存しない');
  await new Promise((res) => setTimeout(res, 400));
  assert.equal(m.restarted(), 1);
});

test('main の受け口: データのあるフォルダへは切り替えるだけ（今のデータは残す）。途中で失敗したら指し先を書かず、保存を再開する', async (t) => {
  const userData = tmpDir(t);
  const m = startMain(t, userData);
  await m.ipc('storage:save', STATE(1));
  const other = path.join(userData, 'ほかの保存先');
  write(path.join(other, 'designs.json'), STATE(9));
  process.env.MIM_DATA_FOLDER = other;
  t.after(() => { delete process.env.MIM_DATA_FOLDER; });
  assert.equal((await m.ipc('dataLocation:choose', { useDefault: false })).hasData, true);
  assert.equal((await m.ipc('dataLocation:apply')).ok, true);
  assert.deepEqual(L.readLocation(userData), { dir: other, cleanup: null });
  assert.equal(fs.readFileSync(path.join(userData, 'data', 'designs.json'), 'utf8'), STATE(1));
  // 途中の失敗（2 つ目の受け口。指し先を消してから）
  L.writeLocation(userData, {});
  const m2 = startMain(t, userData);
  const parent = path.join(userData, '共有');
  fs.mkdirSync(parent, { recursive: true });
  process.env.MIM_DATA_FOLDER = parent;
  await m2.ipc('dataLocation:choose', { useDefault: false });
  const orig = fs.promises.copyFile;
  fs.promises.copyFile = async () => { throw new Error('接続が切れた'); };
  t.after(() => { fs.promises.copyFile = orig; });
  const r = await m2.ipc('dataLocation:apply');
  fs.promises.copyFile = orig;
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'copy_failed');
  assert.deepEqual(L.readLocation(userData), { dir: null, cleanup: null });
  assert.equal(fs.existsSync(path.join(parent, 'モックイメージメーカー')), false);
  assert.equal((await m2.ipc('storage:save', STATE(3))).ok, true, '保存を再開する');
  assert.equal(m2.restarted(), 0);
});

test('保存の列: 書いている間に届いた保存は最新の中身だけを書き、全部の依頼に答える。失敗した中身は書き直し、書けたら知らせる', async () => {
  const written = [];
  let fail = false;
  let release;
  const gate = new Promise((r) => { release = r; });
  let recovered = 0;
  const q = createSaveQueue({
    write: async (json) => { if (json === 'a') await gate; if (fail) throw new Error('つながらない'); written.push(json); },
    retryMs: 30,
    onRecovered: () => { recovered += 1; },
  });
  const all = Promise.all(['a', 'b', 'c', 'd'].map((j) => q.enqueue(j)));
  release();
  await all;
  assert.deepEqual(written, ['a', 'd']);
  fail = true;
  await assert.rejects(q.enqueue('e'));
  assert.equal(q.unsaved(), 'e');
  fail = false;
  for (let i = 0; i < 50 && recovered === 0; i++) await new Promise((r) => setTimeout(r, 20));
  q.stop();
  assert.equal(recovered, 1);
  assert.deepEqual(written, ['a', 'd', 'e']);
  assert.equal(q.unsaved(), null);
});

test('保存できなかった変更のコピー: 失敗したまま終了するとコピーを残し、次の起動で、同じ保存先のデータが変わっていなければ読み込み、書けたら削除する', async (t) => {
  const userData = tmpDir(t);
  const data = path.join(userData, 'data');
  const h1 = {};
  const s1 = initStorage({ getPath: () => userData }, { handle: (ch, fn) => { h1[ch] = fn; } });
  await h1['storage:load']();
  write(data, 'x'); // フォルダの代わりにファイルがあるので、書けない
  assert.equal((await h1['storage:save'](null, STATE(5))).ok, false);
  const rescue = await s1.flushRescue();
  assert.equal(fs.readFileSync(rescue, 'utf8'), STATE(5));
  fs.unlinkSync(data);
  const h2 = {};
  initStorage({ getPath: () => userData }, { handle: (ch, fn) => { h2[ch] = fn; } });
  const r = await h2['storage:load']();
  assert.equal(r.json, STATE(5));
  assert.match(r.notice, /保存できなかった変更を、このパソコンに残したコピーから読み込みました/);
  assert.equal((await h2['storage:save'](null, r.json)).ok, true);
  assert.equal(fs.existsSync(rescue), false, '書けたらコピーを削除する');
  // データが記録と違う時・保存先が違う時・記録のない旧版のコピーは、test/v222-storage-rescue.test.js（v2.2.2 の K1 で、更新日時の比較をやめた）
});
