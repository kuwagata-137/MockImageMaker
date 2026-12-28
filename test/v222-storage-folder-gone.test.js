'use strict';
// 一度使ったデータの保存先のフォルダがなくなった時に、フォルダを作り直して保存しないこと（v2.2.2。検査の指摘 不具合 2）の試験。
// 再現: データを 1 段上のフォルダへ移し、前のフォルダを削除した後に、休止していたパソコンが復帰して保存する。
// 「共有フォルダ」は、一時フォルダ（.devdata/test-tmp）の中のフォルダで代える。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const L = require('../data-location');
const { initStorage } = require('../storage');

const { detachableFolder } = require('./detachable-folder');

const fsp = fs.promises;
const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const S = (id) => JSON.stringify({ schemaVersion: 4, settings: {}, systems: [], designs: [{ id, name: id }] });
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const mainOf = (dir) => read(path.join(dir, 'designs.json'));
const GONE = /が見つからないため、保存していません。フォルダが移動か削除された可能性があります。変更は、このパソコンにコピーを残しました。/;

function place(t, { detachable = false } = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-gone-'));
  t.after(() => F.removeFolder(root));
  const upper = path.join(root, 'share', '共有データ');
  const dir = path.join(upper, L.DATA_FOLDER_NAME);
  fs.mkdirSync(upper, { recursive: true });
  const folder = detachable ? detachableFolder(dir, path.join(root, 'real')) : fs.mkdirSync(dir);
  const userData = path.join(root, 'userData');
  const unsaved = path.join(userData, 'unsaved-changes');
  return { root, upper, dir, folder, userData, unsaved, copies: () => (fs.existsSync(unsaved) ? fs.readdirSync(unsaved).filter((n) => /^designs-[0-9a-f]{12}\.json$/.test(n)) : []) };
}
function start(p, dir, answers = []) {
  const h = {};
  const asked = [];
  const ask = async (kind) => { asked.push(kind); assert.ok(answers.length, `聞かれるはずがない: ${kind}`); return answers.shift(); };
  const storage = initStorage({ getPath: () => p.userData }, { handle: (ch, fn) => { h[ch] = fn; } }, { dataDir: dir, ask });
  return { storage, asked, load: () => h['storage:load'](), save: (json) => h['storage:save'](null, json) };
}

test('前のフォルダを削除した後に、休止していたパソコンが保存しても、フォルダを作り直さず、コピーを残して知らせる', async (t) => {
  const p = place(t);
  fs.writeFileSync(path.join(p.dir, 'designs.json'), S('base'));
  const a = start(p, p.dir);
  assert.equal((await a.load()).json, S('base'));
  fs.renameSync(path.join(p.dir, 'designs.json'), path.join(p.upper, 'designs.json')); // 1 段上へ移した
  await F.removeFolder(p.dir);
  const r = await a.save(S('late'));
  assert.equal(r.ok, false);
  assert.match(r.error, GONE);
  assert.match(r.error, /フォルダを元の場所に戻すと、自動で保存します。.*［データの保存先…］で移した先のフォルダを選んでください。/);
  assert.equal(r.moved, true, 'ページは、ディスクの空きなどの案内を続けずに、この文だけを表示する');
  assert.equal(fs.existsSync(p.dir), false, 'フォルダを作り直さない');
  assert.equal(p.copies().length, 1, '強制終了でも失われないように、すぐにコピーを残す');
  assert.equal(mainOf(p.upper), S('base'));
  // 続けて保存しても、最新の内容のコピーを 1 つだけ残す
  assert.equal((await a.save(S('later'))).ok, false);
  await a.storage.flushRescue();
  assert.deepEqual(p.copies().map((n) => read(path.join(p.unsaved, n))), [S('later')]);
  // 1 段上のフォルダを開くと、記録のデータと同じなので、コピーを自動で読み込む
  const b = start(p, p.upper);
  assert.equal((await b.load()).json, S('later'));
  await b.storage.whenIdle();
  assert.deepEqual([mainOf(p.upper), p.copies()], [S('later'), []]);
});

test('1 段上のフォルダのデータが後から変わっていれば、どちらのデータで開くかを選ぶ。前のフォルダが残っている時は、別の保存先のコピーとして読み込まない', async (t) => {
  for (const removed of [true, false]) {
    const p = place(t);
    fs.writeFileSync(path.join(p.dir, 'designs.json'), S('base'));
    const a = start(p, p.dir);
    await a.load();
    await F.removeFolder(p.dir);
    assert.equal((await a.save(S('late'))).ok, false);
    if (!removed) fs.mkdirSync(p.dir);
    fs.writeFileSync(path.join(p.upper, 'designs.json'), S('newer'));
    const b = start(p, p.upper, ['current']);
    const r = await b.load();
    assert.deepEqual([r.json, b.asked], [S('newer'), removed ? ['rescue'] : []]);
    assert.equal(p.copies().length, removed ? 0 : 1);
  }
});

test('フォルダが元の場所に戻ると、次の保存から保存でき、コピーを削除する', async (t) => {
  const p = place(t, { detachable: true });
  fs.writeFileSync(path.join(p.dir, 'designs.json'), S('base'));
  const a = start(p, p.dir);
  await a.load();
  p.folder.detach();
  assert.match((await a.save(S('late'))).error, GONE);
  assert.equal(fs.existsSync(p.dir), false);
  p.folder.attach();
  assert.deepEqual(await a.save(S('late')), { ok: true });
  assert.deepEqual([mainOf(p.dir), read(path.join(p.dir, 'designs.json.bak')), p.copies()], [S('late'), S('base'), []]);
});

test('上のフォルダごと削除された時も作り直さない。ほかの処理がフォルダだけを作り直した時（データが 1 つも残っていない時）も保存しない', async (t) => {
  const p = place(t);
  fs.writeFileSync(path.join(p.dir, 'designs.json'), S('base'));
  const a = start(p, p.dir);
  await a.load();
  await F.removeFolder(p.upper);
  assert.match((await a.save(S('late'))).error, GONE);
  assert.equal(fs.existsSync(p.upper), false);
  fs.mkdirSync(path.join(p.dir, 'ai-memory'), { recursive: true });
  assert.match((await a.save(S('late'))).error, GONE);
  assert.deepEqual(fs.readdirSync(p.dir), ['ai-memory']);
});

test('既定の場所: 初めての保存ではフォルダを作る。一度保存した後になくなった時は作り直さず、再起動を案内する', async (t) => {
  const p = place(t);
  const home = L.defaultDataDir(p.userData);
  const a = start(p, home);
  assert.equal((await a.load()).json, null);
  assert.deepEqual(await a.save(S('first')), { ok: true });
  assert.equal(mainOf(home), S('first'));
  await F.removeFolder(home);
  const r = await a.save(S('second'));
  assert.match(r.error, GONE);
  assert.match(r.error, /再起動すると、コピーから読み込めます。$/);
  assert.equal(fs.existsSync(home), false);
  // 次の起動（data-location-startup.js が既定の場所のフォルダを作る）で、コピーを選べる
  fs.mkdirSync(home);
  const b = start(p, home, ['copy']);
  assert.equal((await b.load()).json, S('second'));
  await b.storage.whenIdle();
  assert.equal(mainOf(home), S('second'));
});

test('選んだばかりの、データのない保存先: 最初の保存ができる。保存の前にフォルダがなくなった時は作り直さない', async (t) => {
  const p = place(t);
  const a = start(p, p.dir);
  assert.equal((await a.load()).json, null);
  await F.removeFolder(p.dir);
  assert.match((await a.save(S('first'))).error, GONE);
  assert.equal(fs.existsSync(p.dir), false);
  fs.mkdirSync(p.dir);
  assert.deepEqual(await a.save(S('first')), { ok: true });
  assert.equal(mainOf(p.dir), S('first'));
});

test('共有フォルダに一時的に接続できない時は、今までどおり、理由を返して保存の失敗にし、つながれば保存できる（移動か削除とは案内しない）', async (t) => {
  const p = place(t);
  fs.writeFileSync(path.join(p.dir, 'designs.json'), S('base'));
  const a = start(p, p.dir);
  await a.load();
  const { stat, mkdir } = fsp;
  t.after(() => { Object.assign(fsp, { stat, mkdir }); });
  for (const code of ['ENOENT', 'ENETUNREACH', 'UNKNOWN', 'ETIMEDOUT']) {
    const fail = async () => { throw Object.assign(new Error(`${code}: 接続できない`), { code }); };
    Object.assign(fsp, { stat: fail, mkdir: fail }); // サーバーに接続できない時は、上のフォルダも、共有の一番上も見つからない
    const r = await a.save(S(`late-${code}`));
    Object.assign(fsp, { stat, mkdir });
    assert.equal(r.ok, false);
    assert.match(r.error, new RegExp(code));
    assert.equal(r.moved, undefined);
    assert.deepEqual(await a.save(S(`late-${code}`)), { ok: true });
  }
});
