'use strict';
// 保存できなかった変更のコピー（v2.2.2 の K1）。コピーに、保存先と、最後に読み書きしたデータのハッシュを記録し、起動時に比べる。
//  - 保存先もデータも記録と同じ: 自動で読み込む ／ 保存先は同じで、データが記録と違う・記録のない旧版のコピー: ［今のデータで開く］［コピーで開く］を選ぶ
//  - 保存先が違う: 読み込まずに残して通知する
// 「共有フォルダ」は、一時フォルダ（.devdata/test-tmp）の中のフォルダで代える。接続が切れた状態は、off で作る。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const { initStorage } = require('../storage');
const { initMaterials } = require('../materials-main');
const { detachableFolder } = require('./detachable-folder');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function place(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-rescue-'));
  t.after(() => F.removeFolder(root));
  const userData = path.join(root, 'userData');
  const share = path.join(root, 'share', 'モックイメージメーカー');
  fs.mkdirSync(path.dirname(share));
  fs.mkdirSync(userData);
  const home = path.join(userData, 'data');
  const folders = { [share]: detachableFolder(share, path.join(root, 'real')) };
  const makeHome = () => { folders[home] = detachableFolder(home, path.join(root, 'real-home')); };
  return { userData, share, home, folders, makeHome, unsaved: path.join(userData, 'unsaved-changes') };
}
const S = (id, extra = {}) => JSON.stringify({ schemaVersion: 4, settings: {}, systems: [], designs: [{ id, name: id }], ...extra });
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const mainOf = (dir) => read(path.join(dir, 'designs.json'));
const namesIn = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)) : []);
const notLoaded = (dir) => namesIn(dir, /^designs-not-loaded-.*\.json$/);
const pendingCopies = (p) => namesIn(p.unsaved, /^designs(-[0-9a-f]{12})?\.json$/);
const fail = (code) => Object.assign(new Error(code), { code });

// 1 回の起動。answers は、選ぶウィンドウの答えの並び（渡さなければ、聞かれたら失敗）
function start(p, dir, answers = []) {
  const h = {};
  const asked = [];
  const ask = async (kind, info) => {
    asked.push({ kind, info });
    assert.ok(answers.length, `聞かれるはずがない: ${kind}`);
    return answers.shift();
  };
  const storage = initStorage({ getPath: () => p.userData }, { handle: (ch, fn) => { h[ch] = fn; } }, { dataDir: dir, ask });
  return {
    storage, asked, handlers: h,
    async load() { await storage.resolveRescue(); return h['storage:load'](); },
    save: (json) => h['storage:save'](null, json),
  };
}
// 接続が切れた状態。フォルダの場所にファイルを置き、移動や削除（フォルダがない状態）とは判定されないようにする
const off = (p, dir = p.share) => { p.folders[dir].detach(); fs.writeFileSync(dir, ''); };
const on = (p, dir = p.share) => { fs.unlinkSync(dir); p.folders[dir].attach(); };

// dir のデータ base を開き、接続が切れて copy を保存できないまま終了した状態を作る
async function leaveCopy(p, dir, base, copy) {
  if (base !== null) fs.writeFileSync(path.join(dir, 'designs.json'), base);
  const a = start(p, dir);
  assert.equal((await a.load()).json, base);
  off(p, dir);
  assert.equal((await a.save(copy)).ok, false);
  const file = await a.storage.flushRescue();
  on(p, dir);
  assert.equal(read(file), copy);
  return file;
}

test('K1: 保存先もデータも記録と同じ時は、聞かずにコピーを読み込み、データの保存先に保存してからコピーを削除する', async (t) => {
  const p = place(t);
  await leaveCopy(p, p.share, S('base'), S('copy'));
  const b = start(p, p.share);
  const r = await b.load();
  assert.deepEqual([r.ok, r.json], [true, S('copy')]);
  assert.match(r.notice, /保存できなかった変更を、このパソコンに残したコピーから読み込みました/);
  await b.storage.whenIdle();
  assert.deepEqual([mainOf(p.share), read(path.join(p.share, 'designs.json.bak'))], [S('copy'), S('base')], '変更しないまま保存先を変えても抜けないように、読み込んだ時に保存する');
  assert.deepEqual(pendingCopies(p), []);
  assert.equal((await start(p, p.share).load()).notice, null);
});

test('K1: 既定の場所に戻した時は、共有フォルダのコピーで既定の場所のデータを上書きせず、残して 1 回だけ通知する。共有フォルダに戻すと読み込む', async (t) => {
  const p = place(t);
  fs.mkdirSync(p.home);
  fs.writeFileSync(path.join(p.home, 'designs.json'), S('home'));
  const file = await leaveCopy(p, p.share, S('base'), S('copy'));
  const b = start(p, p.home);
  const r = await b.load();
  assert.equal(r.json, S('home'));
  assert.ok(r.notice.includes(p.share) && r.notice.includes(file), r.notice);
  assert.match(r.notice, /読み込みませんでした/);
  assert.equal((await b.save(S('home2'))).ok, true);
  assert.equal(mainOf(p.home), S('home2'));
  assert.equal(read(file), S('copy'), 'コピーを残す');
  assert.equal((await start(p, p.home).load()).notice, null, '同じ通知を、起動のたびには表示しない');
  const c = start(p, p.share);
  assert.equal((await c.load()).json, S('copy'));
  await c.storage.whenIdle();
});

test('K1: 保存先ごとに別のコピーを残す（後の保存先のコピーが、前の保存先のコピーを消さない）', async (t) => {
  const p = place(t);
  p.makeHome();
  await leaveCopy(p, p.share, S('base'), S('copy-share'));
  await leaveCopy(p, p.home, S('home'), S('copy-home'));
  assert.equal(pendingCopies(p).length, 2);
  for (const [dir, json] of [[p.home, S('copy-home')], [p.share, S('copy-share')]]) {
    const b = start(p, dir);
    assert.equal((await b.load()).json, json);
    await b.storage.whenIdle();
    assert.equal(mainOf(dir), json);
  }
});

test('K1: 同じ保存先で、ほかのパソコンが後から保存した時は選ぶ。［今のデータで開く］は、コピーを別の名前で残す', async (t) => {
  const p = place(t);
  await leaveCopy(p, p.share, S('base'), S('copy'));
  fs.writeFileSync(path.join(p.share, 'designs.json'), S('other'));
  const b = start(p, p.share, ['current']);
  const r = await b.load();
  assert.deepEqual(b.asked.map((a) => a.kind), ['rescue']);
  assert.equal(r.json, S('other'));
  const kept = notLoaded(p.share);
  assert.equal(kept.length, 1);
  assert.equal(read(path.join(p.share, kept[0])), S('copy'));
  assert.ok(r.notice.includes(kept[0]), r.notice);
  assert.deepEqual(pendingCopies(p), []);
  assert.equal(mainOf(p.share), S('other'));
  assert.equal((await start(p, p.share).load()).notice, null, '次の起動では聞かない');
});

test('K1: ［コピーで開く］は、今のデータを別の名前で残してから、コピーを読み込んで保存する', async (t) => {
  const p = place(t);
  await leaveCopy(p, p.share, S('base'), S('copy'));
  fs.writeFileSync(path.join(p.share, 'designs.json'), S('other'));
  const b = start(p, p.share, ['copy']);
  const r = await b.load();
  assert.equal(r.json, S('copy'));
  const kept = notLoaded(p.share);
  assert.equal(read(path.join(p.share, kept[0])), S('other'));
  assert.ok(r.notice.includes(kept[0]), r.notice);
  await b.storage.whenIdle();
  assert.equal(mainOf(p.share), S('copy'));
  assert.deepEqual(pendingCopies(p), []);
});

test('K1: ［コピーで開く］で、今のデータを別の名前で残せない時は、コピーを読み込まず、今のデータで開いて、コピーを残す', async (t) => {
  const p = place(t);
  const file = await leaveCopy(p, p.share, S('base'), S('copy'));
  fs.writeFileSync(path.join(p.share, 'designs.json'), S('other'));
  const orig = fs.promises.writeFile;
  fs.promises.writeFile = async (f, ...rest) => { if (String(f).includes('not-loaded')) throw fail('EIO'); return orig(f, ...rest); };
  t.after(() => { fs.promises.writeFile = orig; });
  const b = start(p, p.share, ['copy']);
  const r = await b.load();
  fs.promises.writeFile = orig;
  assert.equal(r.json, S('other'));
  assert.ok(r.notice.includes(file), r.notice);
  assert.equal(read(file), S('copy'));
  // その起動でもう一度保存できないまま終了しても、残っているコピーを上書きしない
  off(p);
  assert.equal((await b.save(S('second'))).ok, false);
  await b.storage.flushRescue();
  on(p);
  const texts = fs.readdirSync(p.unsaved).map((n) => read(path.join(p.unsaved, n)));
  assert.ok(texts.includes(S('copy')) && texts.includes(S('second')));
});

test('K1: 記録のない旧版のコピーは、更新日時が新しくても、起動時に選ぶ', async (t) => {
  for (const answer of ['current', 'copy']) {
    const p = place(t);
    fs.mkdirSync(p.home);
    fs.writeFileSync(path.join(p.home, 'designs.json'), S('home'));
    fs.mkdirSync(p.unsaved);
    fs.writeFileSync(path.join(p.unsaved, 'designs.json'), S('legacy'));
    const b = start(p, p.home, [answer]);
    const r = await b.load();
    assert.equal(b.asked[0].info.recorded, false);
    assert.equal(r.json, answer === 'copy' ? S('legacy') : S('home'));
    await b.storage.whenIdle();
    assert.equal(read(path.join(p.home, notLoaded(p.home)[0])), answer === 'copy' ? S('home') : S('legacy'));
    assert.deepEqual(pendingCopies(p), []);
  }
});

test('K1: 結果を確認できなかった書き込みが、実際には書けていた時も、自動で読み込む。中身がコピーと同じなら、何も聞かずにコピーを削除する', async (t) => {
  for (const last of ['w3', 'w2']) {
    const p = place(t);
    fs.writeFileSync(path.join(p.share, 'designs.json'), S('base'));
    const a = start(p, p.share);
    await a.load();
    // 本体への置き換えは終わったが、返事が届かずに失敗した
    const orig = fs.promises.rename;
    fs.promises.rename = async (from, to) => { await orig(from, to); if (String(from) === path.join(p.share, 'designs.json.tmp')) throw fail('ECONNRESET'); };
    t.after(() => { fs.promises.rename = orig; });
    assert.equal((await a.save(S('w2'))).ok, false);
    fs.promises.rename = orig;
    if (last === 'w3') { off(p); await a.save(S('w3')); }
    await a.storage.flushRescue();
    if (last === 'w3') on(p);
    assert.equal(mainOf(p.share), S('w2'));
    const b = start(p, p.share);
    const r = await b.load();
    assert.equal(r.json, S(last));
    if (last === 'w2') assert.equal(r.notice, null);
    await b.storage.whenIdle();
    assert.deepEqual(pendingCopies(p), []);
  }
});

test('K1: 終了の時に書き込みが上限の時間で終わらない時も、途中の書き込みを記録し、次の起動で自動で読み込む', async (t) => {
  const p = place(t);
  fs.writeFileSync(path.join(p.share, 'designs.json'), S('base'));
  const a = start(p, p.share);
  await a.load();
  const orig = fs.promises.rename;
  fs.promises.rename = async (from, to) => (String(from) === path.join(p.share, 'designs.json.tmp') ? new Promise(() => {}) : orig(from, to));
  t.after(() => { fs.promises.rename = orig; });
  a.save(S('w1')).catch(() => {});
  await new Promise((r) => setTimeout(r, 200));
  a.save(S('w2')).catch(() => {});
  const file = await a.storage.flushRescue(50);
  assert.equal(read(file), S('w2'));
  assert.deepEqual([mainOf(p.share), read(path.join(p.share, 'designs.json.tmp'))], [null, S('w1')], '本体が .bak に回り、.tmp に w1 がある状態で停止した');
  fs.promises.rename = orig;
  const b = start(p, p.share);
  assert.equal((await b.load()).json, S('w2'));
  await b.storage.whenIdle();
  assert.deepEqual([mainOf(p.share), read(path.join(p.share, 'designs.json.bak'))], [S('w2'), S('w1')]);
});

test('K1: コピーを書いている途中に停止して、記録とコピーが合わない時は、自動で読み込まずに選ぶ', async (t) => {
  const p = place(t);
  const file = await leaveCopy(p, p.share, S('base'), S('copy'));
  fs.writeFileSync(file, S('another'));
  const b = start(p, p.share, ['current']);
  assert.equal((await b.load()).json, S('base'));
  assert.equal(b.asked.length, 1);
});

test('K1: 今のデータを読めない時は、聞かずに保存を止め、コピーの場所を示す。コピーが壊れている時は、読み込まずに別の名前で残して通知する', async (t) => {
  const p = place(t);
  const file = await leaveCopy(p, p.share, S('base'), S('copy'));
  fs.writeFileSync(path.join(p.share, 'designs.json'), '{broken');
  fs.writeFileSync(path.join(p.share, 'designs.json.bak'), '{broken');
  const r = await start(p, p.share).load();
  assert.equal(r.ok, false);
  assert.ok(r.error.includes(file), r.error);
  assert.equal(read(file), S('copy'));
  fs.writeFileSync(path.join(p.share, 'designs.json'), S('base'));
  fs.writeFileSync(file, '{"schemaVersion":4,');
  const r2 = await start(p, p.share).load();
  assert.equal(r2.json, S('base'));
  assert.match(r2.notice, /壊れているため/);
  assert.equal(notLoaded(p.unsaved).length, 1);
});

test('K1: 本体が壊れて .bak から開く時は、データが記録と同じでも選ぶ（壊れた本体は、ほかのパソコンの保存の可能性がある）', async (t) => {
  const p = place(t);
  await leaveCopy(p, p.share, S('base'), S('copy'));
  fs.renameSync(path.join(p.share, 'designs.json'), path.join(p.share, 'designs.json.bak'));
  fs.writeFileSync(path.join(p.share, 'designs.json'), '{broken');
  const b = start(p, p.share, ['copy']);
  assert.equal((await b.load()).json, S('copy'));
  await b.storage.whenIdle();
  assert.equal(namesIn(p.share, /unreadable/).length, 1);
  assert.equal(mainOf(p.share), S('copy'));
});

test('K1: 初めての保存ができなかった時（保存先にデータがない）も、次の起動で自動で読み込む', async (t) => {
  const p = place(t);
  await leaveCopy(p, p.share, null, S('copy'));
  const b = start(p, p.share);
  assert.equal((await b.load()).json, S('copy'));
  await b.storage.whenIdle();
});

test('K1: 新しい版のコピーは、読み込んでも保存先に書かない（ページが保存を止める）', async (t) => {
  const p = place(t);
  const newer = S('copy', { schemaVersion: 99 });
  const file = await leaveCopy(p, p.share, S('base'), newer);
  const b = start(p, p.share);
  assert.equal((await b.load()).json, newer);
  await b.storage.whenIdle();
  assert.equal(mainOf(p.share), S('base'));
  assert.equal(read(file), newer);
});

test('K1: 別の名前で残したデータとコピーが使用する資料は、起動時に削除しない', async (t) => {
  const p = place(t);
  const sys = (file) => ({ systems: [{ id: 'y-1', materials: [{ id: 'm', file }] }] });
  const files = path.join(p.share, 'files', 'y-1');
  fs.mkdirSync(files, { recursive: true });
  for (const n of ['m-now', 'm-copy', 'm-pending', 'm-broken', 'm-stray']) fs.writeFileSync(path.join(files, `${n}.pdf`), 'x');
  await leaveCopy(p, p.share, S('base'), S('copy', sys('m-copy.pdf')));
  fs.writeFileSync(path.join(p.share, 'designs.json'), S('other', sys('m-now.pdf')));
  fs.writeFileSync(path.join(p.share, 'designs.json.unreadable-20261228T000000'), JSON.stringify({ schemaVersion: 4, designs: null, ...sys('m-broken.pdf') }));
  const b = start(p, p.share, ['current']);
  await b.load();
  fs.writeFileSync(path.join(p.unsaved, 'designs-0123456789ab.json'), S('another', sys('m-pending.pdf')));
  initMaterials({ app: { isPackaged: true, getPath: () => p.userData }, ipcMain: { handle: (ch, fn) => { b.handlers[ch] = fn; } }, storage: b.storage });
  const sweep = () => b.handlers['materials:sweep'](null, { keep: { 'y-1': ['m-now.pdf'] } });
  assert.equal((await sweep()).ok, true);
  assert.deepEqual(fs.readdirSync(files).sort(), ['m-broken.pdf', 'm-copy.pdf', 'm-now.pdf', 'm-pending.pdf']);
  // 残したファイルを読めない時は、使用中の資料が分からないので、何も削除しない
  fs.writeFileSync(path.join(files, 'm-stray.pdf'), 'x');
  const orig = fs.promises.readFile;
  fs.promises.readFile = async (f, ...rest) => { if (String(f).includes('not-loaded')) throw fail('EIO'); return orig(f, ...rest); };
  t.after(() => { fs.promises.readFile = orig; });
  assert.equal((await sweep()).ok, false);
  fs.promises.readFile = orig;
  assert.ok(fs.existsSync(path.join(files, 'm-stray.pdf')));
});

test('K1: 起動時に選ぶウィンドウの文言とボタン（Esc は、今のデータを変えない側）', () => {
  const { QUESTIONS } = require('../data-location-startup');
  const sides = { current: { at: '2026-12-28T01:00:00Z', designs: 12 }, copy: { at: '2026-12-27T01:00:00Z', designs: 11 } };
  const q = QUESTIONS.rescue({ dir: TMP_ROOT, recorded: true, ...sides });
  assert.deepEqual(q.buttons, ['今のデータで開く', 'コピーで開く']);
  assert.deepEqual(q.answers, ['current', 'copy']);
  assert.deepEqual([q.defaultId, q.cancelId], [0, 0]);
  assert.match(q.detail, /画面設計 12 件/);
  assert.match(q.detail, /別の名前で残します/);
  assert.notEqual(QUESTIONS.rescue({ dir: TMP_ROOT, recorded: false, ...sides }).detail, q.detail);
});
