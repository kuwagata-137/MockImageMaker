'use strict';
// データを 1 段上へ移した後に、前のフォルダへ保存された変更を失わないこと（v2.2.2。検査の指摘。質問 q219 のボタン［1 段上のフォルダへ移す…］）の試験。
//  再現 1: v2.2.1 のパソコンは「移動済み」の印を見ないので、前のフォルダに保存する
//  再現 2: 起動したまま休止し、使用中の印が古くなったパソコンが、復帰した後に保存する
// 一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const U = require('../data-move-up');
const Moved = require('../data-moved-mark');
const { ownMark, holdMark } = require('../data-in-use');
const { prepareDataLocation, QUESTIONS } = require('../data-location-startup');
const { initStorage } = require('../storage');
const { copyLateOutputs } = require('../data-moved-outputs');
const { bootApp } = require('./harness');

const fsp = fs.promises;
const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const state = (n, count = 0) => JSON.stringify({ schemaVersion: 4, n, systems: [], designs: Array.from({ length: count }, (_, i) => ({ id: `d${i}`, name: `画面設計 ${i}`, trashedAt: null })) });
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
const me = ownMark('2.2.2');
// 更新日時も同じになるようにコピーする（Windows の copyFile と同じ）
const copyTimed = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); const s = fs.statSync(from); fs.utimesSync(to, s.atimeMs / 1000, s.mtimeMs / 1000); };

// 1 段上へ移した後の状態を作る。pc2 は、前のフォルダを使っている、ほかのパソコンの設定
async function movedUp(t, { beforeMove = async () => {}, aiDir = false, onProgress } = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-moved-'));
  t.after(() => F.removeFolder(root));
  const to = path.join(root, '共有', 'データ');
  const old = path.join(to, 'モックイメージメーカー');
  write(path.join(old, 'designs.json'), state(1));
  write(path.join(old, 'files', 'y-1', 'm-a.pdf'), 'pdf');
  write(path.join(old, 'ai-memory', 'rules', 'm0123456789ab.json'), '{"text":"決まり"}');
  write(path.join(old, 'AI の出力', 'a.pdf'), 'A');
  const [pc1, pc2] = ['pc1', 'pc2'].map((n) => path.join(root, n));
  for (const u of [pc1, pc2]) L.writeLocation(u, { dir: old });
  const s = { root, to, old, pc1, pc2 };
  s.aiDir = aiDir ? path.join(root, '別の出力') : null;
  if (aiDir) copyTimed(path.join(old, 'AI の出力', 'a.pdf'), path.join(s.aiDir, 'a.pdf')); // 保存先を変更した時に、コピー済み
  await beforeMove(s);
  await U.moveUp({ current: old, userData: pc1, me, aiDir: s.aiDir, onProgress });
  return s;
}
// ウィンドウを表示した後の、後から追加された AI の出力のコピー（main では、ページの依頼で data-location-main.js が呼ぶ）
const lateOutputs = (userData) => copyLateOutputs({ userData, dataDir: L.readLocation(userData).dir, documentsDir: path.join(userData, 'documents') });
// 起動する。answers は { 聞く種類: 答え か、答えの並び }
async function start(userData, answers = {}) {
  const asked = [];
  const ask = async (kind, ...args) => {
    const q = QUESTIONS[kind](...args);
    asked.push({ kind, text: `${q.message}\n${q.detail}`, buttons: q.buttons });
    const a = Array.isArray(answers[kind]) ? answers[kind].shift() : answers[kind];
    return a || q.answers[q.cancelId];
  };
  const place = await prepareDataLocation({ userData, ask, appVersion: '2.2.2' });
  const kinds = () => asked.map((a) => a.kind);
  if (place.quit) return { quit: true, asked, kinds };
  const handlers = {};
  const storage = initStorage({ getPath: () => userData }, { handle: (n, f) => { handlers[n] = f; } }, { dataDir: place.dir, startNotice: place.notice, ask });
  const loaded = await handlers['storage:load']();
  return {
    asked, kinds, dir: place.dir, storage, loaded, n: loaded.json === null ? null : JSON.parse(loaded.json).n,
    save: (json) => handlers['storage:save'](null, json),
    close: async () => { await storage.flushRescue(); await place.holder.stop(); },
  };
}
const notLoaded = (dir) => fs.readdirSync(dir).filter((n) => /^designs-not-loaded-.*\.json$/.test(n)) // 書きかけの .tmp は数えない
 .map((n) => JSON.parse(read(path.join(dir, n))).n).sort();

test('再現 1: v2.2.1 が前のフォルダに保存した変更を知らせ、［移した先のデータで開く］を選ぶと、変更を移した先に別の名前で残す', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.old, 'designs.json'), state(777, 2)); // v2.2.1 は印を見ずに保存する
  const a = await start(s.pc2, { movedChanged: 'target' });
  assert.deepEqual(a.kinds(), ['movedChanged']);
  assert.match(a.asked[0].text, /前のフォルダ.*に、移した後の変更があります/);
  assert.match(a.asked[0].text, /画面設計 2 件/);
  assert.deepEqual(a.asked[0].buttons, ['移した先のデータで開く', '前のフォルダのデータで開く', '終了する']);
  assert.deepEqual([a.dir, a.n, notLoaded(s.to)], [s.to, 1, [777]]);
  assert.match(a.loaded.notice, /designs-not-loaded-/);
  assert.equal(JSON.parse(read(path.join(s.old, 'designs.json'))).n, 777, '前のフォルダは変えない');
  await a.close();
  // 同じ変更は、もう聞かない（同じパソコンも、ほかのパソコンも）
  const again = await start(s.pc2);
  assert.deepEqual([again.kinds(), again.dir, again.loaded.notice], [[], s.to, null]);
  await again.close();
  const pc3 = path.join(s.root, 'pc3');
  L.writeLocation(pc3, { dir: s.old });
  const third = await start(pc3, { moved: 'switch' });
  assert.deepEqual([third.kinds(), notLoaded(s.to)], [['moved'], [777]]);
  await third.close();
  // その後に、また保存された変更は、もう一度知らせる
  write(path.join(s.old, 'designs.json'), state(778));
  L.writeLocation(pc3, { dir: s.old });
  const fourth = await start(pc3, { movedChanged: 'target' });
  assert.deepEqual([fourth.kinds(), notLoaded(s.to)], [['movedChanged'], [777, 778]]);
  await fourth.close();
});

test('［前のフォルダのデータで開く］: 移した先にも変更がある時は、移した先のデータを別の名前で残してから、前のフォルダのデータを移す', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.to, 'designs.json'), state(500, 1)); // 移した先で、ほかのパソコンが保存した
  write(path.join(s.old, 'designs.json'), state(777));
  const a = await start(s.pc2, { movedChanged: 'old' });
  assert.deepEqual([a.kinds(), a.dir, a.n, notLoaded(s.to)], [['movedChanged'], s.to, 777, [500]]);
  assert.equal(JSON.parse(read(path.join(s.to, 'designs.json.bak'))).n, 500);
  assert.deepEqual(await a.save(state(779)), { ok: true });
  await a.close();
  assert.equal(JSON.parse(read(path.join(s.to, 'designs.json'))).n, 779);
  assert.equal(L.readLocation(s.pc2).dir, s.to);
});

test('移した先をほかのパソコンが使っている時: 先に使用中を知らせる。開く時は、前のフォルダのデータも別の名前で残す（後の保存で消えないように）', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.old, 'designs.json'), state(777));
  const other = holdMark(s.to, { host: 'PC-OTHER-02', user: 'user-b', pid: 1, startedAt: new Date().toISOString() });
  await other.ready;
  const q = await start(s.pc2, { movedChanged: 'old', inUse: 'quit' });
  assert.deepEqual([q.quit, q.kinds(), notLoaded(s.to), L.readLocation(s.pc2).dir], [true, ['movedChanged', 'inUse'], [], s.old], '何も変えずに終わる');
  const a = await start(s.pc2, { movedChanged: 'old', inUse: 'open' });
  assert.deepEqual([a.kinds(), a.n, notLoaded(s.to)], [['movedChanged', 'inUse'], 777, [1, 777]]);
  await a.close();
  await other.stop();
});

test('前のフォルダに後から追加された資料・AI メモリ・AI の出力を、移した先へコピーする。移した後に削除された決まりは戻さない', async (t) => {
  const s = await movedUp(t);
  fs.unlinkSync(path.join(s.to, 'ai-memory', 'rules', 'm0123456789ab.json')); // 移した先で、利用者が削除した
  fs.unlinkSync(path.join(s.to, 'files', 'y-1', 'm-a.pdf')); // 移した先で、使わない資料として削除された
  write(path.join(s.to, 'AI の出力', 'b.pdf'), '移した先の出力');
  write(path.join(s.old, 'designs.json'), state(777));
  write(path.join(s.old, 'files', 'y-1', 'm-b.pdf'), '後から追加した資料');
  write(path.join(s.old, 'ai-memory', 'words', 'w0123456789ab.json'), '{"text":"後から"}');
  write(path.join(s.old, 'AI の出力', 'b.pdf'), '前のフォルダの出力');
  write(path.join(s.old, '利用者のメモ.txt'), 'x');
  const a = await start(s.pc2, { movedChanged: 'target' });
  await a.close();
  const at = (...p) => path.join(s.to, ...p);
  assert.equal(fs.existsSync(at('AI の出力', 'b (2).pdf')), false, 'AI の出力は、ウィンドウを表示する前にコピーしない');
  const notice = await lateOutputs(s.pc2);
  assert.match(notice, /後から追加された AI の出力 1 件/);
  assert.equal(await lateOutputs(s.pc2), null, '1 回だけコピーする');
  assert.deepEqual([read(at('files', 'y-1', 'm-b.pdf')), read(at('files', 'y-1', 'm-a.pdf'))], ['後から追加した資料', 'pdf'], '前のデータが使う資料は、全部そろえる');
  assert.equal(read(at('ai-memory', 'words', 'w0123456789ab.json')), '{"text":"後から"}');
  assert.equal(fs.existsSync(at('ai-memory', 'rules', 'm0123456789ab.json')), false);
  assert.deepEqual([read(at('AI の出力', 'b.pdf')), read(at('AI の出力', 'b (2).pdf'))], ['移した先の出力', '前のフォルダの出力']);
  assert.equal(fs.existsSync(at('利用者のメモ.txt')), false);
  assert.match(a.loaded.notice, /資料 2 件、AI メモリ 1 件/);
  assert.doesNotMatch(a.loaded.notice, /AI の出力/, 'コピーしていない物を書かない');
});

test('同じ名前で中身が違う資料と AI メモリは、上書きせず、前のフォルダに残っていることを知らせる', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.old, 'ai-memory', 'rules', 'm0123456789ab.json'), '{"text":"前のフォルダで変更した決まり"}');
  const a = await start(s.pc2, { moved: 'switch' });
  await a.close();
  assert.equal(read(path.join(s.to, 'ai-memory', 'rules', 'm0123456789ab.json')), '{"text":"決まり"}');
  assert.match(a.loaded.notice, /m0123456789ab\.json/);
  assert.match(a.loaded.notice, /前のフォルダ/);
});

test('コピーの途中で止まっても、前のフォルダのまま残り、次の起動でもう一度選べる。一時的な失敗の後は、［再試行］で続けられる', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.old, 'designs.json'), state(777));
  write(path.join(s.old, 'files', 'y-1', 'm-b.pdf'), '後から追加した資料');
  const orig = fsp.copyFile;
  t.after(() => { fsp.copyFile = orig; });
  let broken = true;
  fsp.copyFile = async (a, b, ...r) => {
    if (!broken || !String(a).endsWith('m-b.pdf')) return orig(a, b, ...r);
    await fsp.writeFile(b, '後か'); // 書きかけで止まる
    throw Object.assign(new Error('接続が切れた'), { code: 'EIO' });
  };
  const q = await start(s.pc2, { movedChanged: 'target', movedFailed: 'quit' });
  assert.deepEqual([q.quit, q.kinds(), L.readLocation(s.pc2).dir], [true, ['movedChanged', 'movedFailed'], s.old]);
  assert.match(q.asked[1].text, /ファイルを読み書きできません。エラー番号 EIO/);
  assert.equal(fs.existsSync(path.join(s.to, 'files', 'y-1', 'm-b.pdf')), false, '書きかけのファイルを、資料の名前で残さない');
  const origAsk = { movedChanged: ['old', 'old'], get movedFailed() { broken = false; return 'retry'; } };
  const a = await start(s.pc2, origAsk);
  assert.deepEqual([a.kinds(), a.n, a.dir], [['movedChanged', 'movedFailed'], 777, s.to]);
  assert.equal(read(path.join(s.to, 'files', 'y-1', 'm-b.pdf')), '後から追加した資料');
  assert.deepEqual(notLoaded(s.to), [1], '止まった後のやり直しで、同じデータを重ねて残さない');
  await a.close();
});

test('前のフォルダのデータを一時的に読めない時は読み直す。壊れている時は「変更がない」とみなさず、知らせる', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.old, 'designs.json'), state(777));
  const orig = fsp.readFile;
  t.after(() => { fsp.readFile = orig; });
  const left = new Map([[path.join(s.old, 'designs.json'), 2], [path.join(s.old, Moved.MOVED_FILE), 2]]);
  fsp.readFile = async (f, ...r) => {
    if (left.get(String(f)) > 0) { left.set(String(f), left.get(String(f)) - 1); throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); }
    return orig(f, ...r);
  };
  const q = await start(s.pc2, { movedChanged: 'quit' });
  assert.deepEqual([q.quit, q.kinds()], [true, ['movedChanged']]);
  fsp.readFile = orig;
  write(path.join(s.old, 'designs.json'), '{"schemaVersion":4,"desi');
  const b = await start(s.pc2, { movedUnreadable: 'target' });
  assert.deepEqual([b.kinds(), b.n, b.dir], [['movedUnreadable'], 1, s.to]);
  assert.match(b.loaded.notice, /前のフォルダ.*削除しない/);
  await b.close();
});

test('移した先の保存の途中（designs.json がなく、.bak と .tmp がある間）を、「移した先にデータがない」と判定しない', async (t) => {
  const s = await movedUp(t);
  fs.renameSync(path.join(s.to, 'designs.json'), path.join(s.to, 'designs.json.bak'));
  const a = await start(s.pc2, { moved: 'quit' });
  assert.deepEqual(a.kinds(), ['moved']);
});

test('移した先にデータがなく、前のデータで開いた時は、「移動済み」の印を外し、保存できる', async (t) => {
  const s = await movedUp(t);
  fs.unlinkSync(path.join(s.to, 'designs.json'));
  const a = await start(s.pc2, { movedMissing: 'open' });
  assert.deepEqual([a.kinds(), a.dir], [['movedMissing'], s.old]);
  assert.deepEqual(await a.save(state(2)), { ok: true });
  await a.close();
  assert.equal(JSON.parse(read(path.join(s.old, 'designs.json'))).n, 2);
});

test('再現 2: 起動したままのパソコンは、移動済みの前のフォルダに保存しない。変更のコピーをすぐに残し、次の起動で移した先に読み込む', async (t) => {
  let sleeping = null;
  const s = await movedUp(t, {
    beforeMove: async ({ old, pc2 }) => {
      sleeping = await start(pc2);
      await sleeping.storage.whenIdle();
      for (const n of fs.readdirSync(old).filter((x) => /^in-use/.test(x))) { // 休止の間に、印が 30 分より古くなった
        const m = JSON.parse(read(path.join(old, n)));
        write(path.join(old, n), JSON.stringify({ ...m, host: 'PC-SLEEP', updatedAt: new Date(Date.now() - 31 * 60000).toISOString() }));
      }
    },
  });
  const r = await sleeping.save(state(888));
  assert.deepEqual([r.ok, r.moved], [false, true]);
  assert.ok(r.error.includes(s.to) && /再起動/.test(r.error), r.error);
  assert.equal(JSON.parse(read(path.join(s.old, 'designs.json'))).n, 1, '前のフォルダに書かない');
  const copies = () => fs.readdirSync(path.join(s.pc2, 'unsaved-changes')).filter((n) => !n.endsWith('.info.json'));
  assert.equal(copies().length, 1, '終了を待たずに、コピーを残す');
  await sleeping.save(state(889));
  await sleeping.save(state(890));
  assert.equal(copies().length, 1, '保存のたびに、コピーを増やさない');
  assert.equal(JSON.parse(read(path.join(s.pc2, 'unsaved-changes', copies()[0]))).n, 890);
  await sleeping.close();
  const a = await start(s.pc2, { moved: 'switch' });
  assert.deepEqual([a.kinds(), a.dir, a.n], [['moved'], s.to, 890], '移した先が移した時のままなら、自動で読み込む');
  await a.storage.whenIdle();
  await a.close();
  assert.equal(JSON.parse(read(path.join(s.to, 'designs.json'))).n, 890);
});

test('保存の前の確認は、共有フォルダの読み取り 1 回だけ。既定の場所では確認しない', async (t) => {
  const s = await movedUp(t);
  const a = await start(s.pc1);
  const orig = fsp.readFile;
  t.after(() => { fsp.readFile = orig; });
  const reads = [];
  fsp.readFile = async (f, ...r) => { if (path.basename(String(f)) === Moved.MOVED_FILE) reads.push(String(f)); return orig(f, ...r); };
  assert.equal((await a.save(state(3))).ok, true);
  assert.deepEqual(reads, [path.join(s.to, Moved.MOVED_FILE)]);
  await a.close();
  reads.length = 0;
  const local = await start(path.join(s.root, 'pc-local'));
  reads.length = 0;
  assert.equal((await local.save(state(1))).ok, true);
  assert.deepEqual(reads, []);
  await local.close();
});

test('画面: 移動済みで保存できない時の帯は、再起動を案内する（ディスクの空きの確認を案内しない）', async () => {
  const error = 'データの保存先のデータは移動済みのため、保存していません。モックイメージメーカーを再起動してください。';
  const storage = { ipc: async (ch) => (ch === 'storage:load' ? { ok: true, json: null, notice: null } : { ok: false, moved: true, error }), whenIdle: async () => {} };
  const app = bootApp({ storage });
  const T = await app.api();
  T.store.adapter.save(T.store.state);
  await T.store.adapter.pending;
  await new Promise((r) => setTimeout(r, 30));
  const banner = app.document.querySelector('#banner').textContent;
  assert.ok(banner.includes(error), banner);
  assert.doesNotMatch(banner, /ディスクの空き/);
  app.errors.length = 0; // 保存の失敗は console.error にも出る
  app.close();
});

test('AI の出力を別のフォルダに保存しているパソコンが移した時: 移した時からある出力はコピーせず、後から追加された出力だけを、今の AI の出力の保存先へコピーする', async (t) => {
  const s = await movedUp(t, { aiDir: true });
  assert.equal(fs.existsSync(path.join(s.to, 'AI の出力')), false);
  const pc3 = path.join(s.root, 'pc3');
  const aiDir = path.join(s.root, '別の出力');
  L.writeLocation(pc3, { dir: s.old, aiDir });
  const a = await start(s.pc2, { moved: 'switch' });
  await a.close();
  assert.deepEqual([a.loaded.notice, await lateOutputs(s.pc2)], [null, null], 'コピーした物がない時は、帯を表示しない');
  assert.equal(fs.existsSync(path.join(s.to, 'AI の出力')), false);
  write(path.join(aiDir, '販売管理_顧客管理', '旧版', '整理した名前.pdf'), '前からある出力');
  write(path.join(s.old, 'AI の出力', 'b.pdf'), '後から追加した出力');
  write(path.join(s.old, 'AI の出力', 'c.pdf'), '前からある出力'); // 別の名前とフォルダに、同じ中身がある
  const b = await start(pc3, { moved: 'switch' });
  await b.close();
  assert.match(await lateOutputs(pc3), /AI の出力 1 件/);
  assert.deepEqual(fs.readdirSync(aiDir).sort(), ['a.pdf', 'b.pdf', '販売管理_顧客管理']);
  assert.equal(L.readLocation(pc3).aiDir, aiDir);
});

test('AI の出力の保存先を変更した後、1 段上へ移す前に、ほかのパソコンが前の場所へ書いた出力も、切り替えの後にコピーする', async (t) => {
  const s = await movedUp(t, { aiDir: true, beforeMove: async ({ old, aiDir }) => {
    const out = (...p) => path.join(old, 'AI の出力', ...p);
    write(out('整理した.pdf'), '整理で名前を変えた出力');
    write(path.join(aiDir, '販売管理_顧客管理', '旧版', '別の名前.pdf'), '整理で名前を変えた出力');
    write(out('b.pdf'), '保存先の変更の後に書いた出力');
    write(out('a2.pdf'), 'B'); // a.pdf と大きさも更新日時も同じで、中身が違う
    const at = fs.statSync(out('a.pdf')).mtimeMs / 1000;
    fs.utimesSync(out('a2.pdf'), at, at);
    write(out('c.pdf'), '前の版');
    write(path.join(aiDir, 'c.pdf'), '後の版'); // 同じ名前と大きさで、中身が違う
    fs.utimesSync(out('c.pdf'), at - 60, at - 60); // 同じ瞬間に書いた物とみなさないように、更新日時を離す
  } });
  const files = Object.keys((await Moved.readMoved(s.old)).files).filter((k) => k.startsWith('AI の出力/')).sort();
  assert.deepEqual(files, ['AI の出力/a.pdf', 'AI の出力/整理した.pdf']);
  await (await start(s.pc2, { moved: 'switch' })).close();
  assert.match(await lateOutputs(s.pc2), /AI の出力 3 件/);
  const at = (n) => path.join(s.to, 'AI の出力', n);
  assert.deepEqual(fs.readdirSync(path.join(s.to, 'AI の出力')).filter((n) => n.endsWith('.pdf')).sort(), ['a2.pdf', 'b.pdf', 'c.pdf']);
  assert.deepEqual(['a2.pdf', 'b.pdf', 'c.pdf'].map((n) => read(at(n))), ['B', '保存先の変更の後に書いた出力', '前の版']);
});

test('1 段上へ移す時の、AI の出力の確認: 大きさと更新日時が同じ出力は中身を読まない。今の保存先を読めない時は、全部を後からコピーする出力にする', async (t) => {
  const orig = { open: fsp.open, readdir: fsp.readdir };
  t.after(() => Object.assign(fsp, orig));
  let opened = 0;
  fsp.open = async (f, ...r) => { if (/出力\d+\.pdf$/.test(String(f))) opened += 1; return orig.open(f, ...r); };
  const fill = async ({ old, aiDir }) => {
    for (let i = 0; i < 100; i += 1) {
      write(path.join(old, 'AI の出力', `出力${i}.pdf`), `出力 ${i}`);
      write(path.join(aiDir, `出力${i}.pdf`), `出力 ${i}`);
      const at = Date.UTC(2026, 11, 1) / 1000 + i * 10;
      fs.utimesSync(path.join(old, 'AI の出力', `出力${i}.pdf`), at, at + 0.0007);
      fs.utimesSync(path.join(aiDir, `出力${i}.pdf`), at, at); // コピーの方法と共有フォルダにより、1 ミリ秒未満の端数がなくなる
    }
  };
  const count = async (s) => Object.keys((await Moved.readMoved(s.old)).files).filter((k) => k.startsWith('AI の出力/')).length;
  const s = await movedUp(t, { aiDir: true, beforeMove: fill });
  assert.deepEqual([await count(s), opened], [101, 0]);
  fsp.readdir = async (d, ...r) => { if (path.basename(String(d)) === '別の出力') throw Object.assign(new Error('切断'), { code: 'EIO' }); return orig.readdir(d, ...r); };
  assert.equal(await count(await movedUp(t, { aiDir: true, beforeMove: fill })), 0);
});

test('後から追加された AI の出力のコピーが止まった時は、理由を知らせ、次の起動で残りをコピーする。前のフォルダを削除しないように案内する', async (t) => {
  const s = await movedUp(t);
  for (const n of ['b', 'c', 'd']) write(path.join(s.old, 'AI の出力', `${n}.pdf`), `後から ${n}`);
  await (await start(s.pc2, { moved: 'switch' })).close();
  const orig = fsp.copyFile;
  t.after(() => { fsp.copyFile = orig; });
  fsp.copyFile = async (a, b, ...r) => { if (String(a).endsWith('c.pdf')) throw Object.assign(new Error('切断'), { code: 'EIO' }); return orig(a, b, ...r); };
  const first = await lateOutputs(s.pc2);
  assert.match(first, /AI の出力 1 件を.*コピーしました.*コピーできませんでした.*次に起動した時.*削除しないでください/);
  fsp.copyFile = orig;
  assert.match(await lateOutputs(s.pc2), /AI の出力 2 件/);
  assert.deepEqual(['b', 'c', 'd'].map((n) => read(path.join(s.to, 'AI の出力', `${n}.pdf`))), ['後から b', '後から c', '後から d']);
  assert.equal(L.readLocation(s.pc2).lateAi, undefined);
});

test('別に選んだ AI の出力の保存先が見つからない時は、前の場所に作り直さず、次の起動に回す。見つかった後に、残りをコピーする', async (t) => {
  const s = await movedUp(t, { aiDir: true });
  L.writeLocation(s.pc2, { dir: s.old, aiDir: s.aiDir });
  await (await start(s.pc2, { moved: 'switch' })).close();
  const away = path.join(s.root, '移動した出力');
  fs.renameSync(s.aiDir, away);
  write(path.join(s.old, 'AI の出力', 'b.pdf'), '後から b');
  write(path.join(s.old, 'AI の出力', 'c.pdf'), '後から c');
  const notice = await lateOutputs(s.pc2);
  assert.equal(fs.existsSync(s.aiDir), false, '前の場所に作り直さない');
  assert.match(notice, /AI の出力の保存先.*見つかりません.*次に起動した時.*削除しないでください/);
  assert.equal(L.readLocation(s.pc2).lateAi, s.old);
  fs.renameSync(away, s.aiDir);
  assert.match(await lateOutputs(s.pc2), /AI の出力 2 件/);
  assert.deepEqual(['b', 'c'].map((n) => read(path.join(s.aiDir, `${n}.pdf`))), ['後から b', '後から c']);
  assert.equal(L.readLocation(s.pc2).lateAi, undefined);
});

test('移した時からある出力が多くても、起動時に、出力を 1 件ずつ調べない。後の確認でも、中身を読まない', async (t) => {
  const s = await movedUp(t, { aiDir: true, beforeMove: async ({ old, aiDir }) => {
    for (let i = 0; i < 200; i += 1) {
      write(path.join(old, 'AI の出力', `出力${i}.pdf`), `出力 ${i}`);
      copyTimed(path.join(old, 'AI の出力', `出力${i}.pdf`), path.join(aiDir, `出力${i}.pdf`));
    }
  } });
  const orig = { stat: fsp.stat, open: fsp.open };
  t.after(() => Object.assign(fsp, orig));
  const seen = { stat: 0, open: 0 };
  for (const n of ['stat', 'open']) fsp[n] = async (f, ...r) => { if (/出力\d+\.pdf$/.test(String(f))) seen[n] += 1; return orig[n](f, ...r); };
  await (await start(s.pc2, { moved: 'switch' })).close();
  assert.deepEqual(seen, { stat: 0, open: 0 });
  assert.equal(await lateOutputs(s.pc2), null);
  assert.equal(seen.open, 0);
});

test('1 段上へ移した後の案内: AI の出力を移していない時は、出力ファイルを確認してから前のフォルダを削除するように書く', async (t) => {
  const s = await movedUp(t, { aiDir: true });
  L.writeLocation(s.pc1, { ...L.readLocation(s.pc1), aiDir: path.join(s.root, '別の出力') });
  const a = await start(s.pc1);
  await a.close();
  assert.match(a.loaded.notice, /「AI の出力」は、移していません。.*確認/);
  const other = await movedUp(t);
  const b = await start(other.pc1);
  await b.close();
  assert.doesNotMatch(b.loaded.notice, /移していません/);
});

test('切り替えのどの書き込みで止まっても、次の起動の後に、両方のデータと資料が、移した先に残る', async (t) => {
  const names = ['writeFile', 'rename', 'copyFile'];
  const orig = Object.fromEntries(names.map((n) => [n, fsp[n]]));
  const restore = () => Object.assign(fsp, orig);
  t.after(restore);
  const allStates = (dir) => fs.readdirSync(dir).filter((n) => /^designs.*\.json$/.test(n)).map((n) => JSON.parse(read(path.join(dir, n))).n);
  let stops = 0;
  for (const choice of ['old', 'target']) {
    for (let at = 1; at < 40; at += 1) {
      const s = await movedUp(t);
      write(path.join(s.to, 'designs.json'), state(500));
      write(path.join(s.old, 'designs.json'), state(777));
      write(path.join(s.old, 'files', 'y-1', 'm-b.pdf'), '後から追加した資料');
      let count = 0;
      for (const n of names) fsp[n] = async (...args) => { count += 1; if (count >= at) throw Object.assign(new Error('停止'), { code: 'EIO' }); return orig[n](...args); };
      const first = await start(s.pc2, { movedChanged: choice, moved: 'switch', movedFailed: 'quit' });
      restore();
      if (!first.quit) { await first.close(); if (count < at) break; }
      else stops += 1;
      const a = await start(s.pc2, { movedChanged: choice, moved: 'switch' });
      await a.close();
      assert.equal(a.dir, s.to, `${choice} ${at}`);
      assert.deepEqual([...new Set([a.n, ...allStates(s.to)])].sort(), [500, 777], `${choice} ${at}`);
      assert.equal(read(path.join(s.to, 'files', 'y-1', 'm-b.pdf')), '後から追加した資料');
      assert.deepEqual(notLoaded(s.to).length, 1, `${choice} ${at}: 重ねて残さない`);
    }
  }
  assert.ok(stops >= 8, `止めた回数 ${stops}`);
});

test('移した先の designs.json が壊れていて、1 つ前の保存を読める時に［前のフォルダのデータで開く］を選んでも、1 つ前の保存を残す', async (t) => {
  const s = await movedUp(t);
  const broken = '{"schemaV';
  write(path.join(s.to, 'designs.json'), broken);
  write(path.join(s.to, 'designs.json.bak'), state(50, 3));
  write(path.join(s.to, 'designs.json.tmp'), state(51, 3)); // 書き終わった後に、置き換える前に止まった保存
  write(path.join(s.old, 'designs.json'), state(777));
  const a = await start(s.pc2, { movedChanged: 'old' });
  assert.deepEqual([a.kinds(), a.n, notLoaded(s.to)], [['movedChanged'], 777, [50, 51]]);
  const kept = () => fs.readdirSync(s.to).filter((n) => /^designs\.json\.unreadable-/.test(n)).map((n) => read(path.join(s.to, n)));
  assert.deepEqual(kept(), [broken]);
  assert.match(a.loaded.notice, /designs-not-loaded-.*designs\.json\.unreadable-|designs\.json\.unreadable-.*designs-not-loaded-/);
  await a.close();
});

test('移した先の designs.json と 1 つ前の保存が両方とも壊れている時は、両方をそのまま残す。やり直しても重ねて残さない', async (t) => {
  const s = await movedUp(t);
  write(path.join(s.to, 'designs.json'), '{"schemaV');
  write(path.join(s.to, 'designs.json.bak'), '{"designs":[{"id"');
  write(path.join(s.old, 'designs.json'), state(777));
  const orig = fsp.rename;
  t.after(() => { fsp.rename = orig; });
  let stop = true;
  fsp.rename = async (a, b) => { if (stop && String(b) === path.join(s.to, 'designs.json.bak')) throw Object.assign(new Error('停止'), { code: 'EIO' }); return orig(a, b); };
  assert.equal((await start(s.pc2, { movedChanged: 'old', movedFailed: 'quit' })).quit, true);
  stop = false;
  const a = await start(s.pc2, { movedChanged: 'old' });
  await a.close();
  const kept = fs.readdirSync(s.to).filter((n) => /^designs\.json\.unreadable-/.test(n)).map((n) => read(path.join(s.to, n))).sort();
  assert.deepEqual([a.n, kept], [777, ['{"designs":[{"id"', '{"schemaV']]);
});
