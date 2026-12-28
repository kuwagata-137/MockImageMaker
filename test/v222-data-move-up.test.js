'use strict';
// データを 1 段上のフォルダへ移す（v2.2.2 のフォルダ作成ルールの見直し。質問 q219）の試験。
// 照らし合わせ・同じ名前があれば断る・designs.json を最後に移す・途中で止まった後のやり直し・「移動済み」の印・起動時の案内。
// 一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const U = require('../data-move-up');
const Moved = require('../data-moved-mark');
const { isAppRel } = require('../data-app-files');
const { checkTarget, moveData, finishCleanup } = require('../data-move');
const { prepareDataLocation } = require('../data-location-startup');
const { ownMark, writeMark, readMark, holdMark } = require('../data-in-use');
const { hashOf, writeRescue, readCopiesFor } = require('../storage-rescue');
const { chooseRescue } = require('../storage-rescue-choice');
const { initDataLocation } = require('../data-location-main');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const STATE = '{"schemaVersion":4,"n":1,"systems":[],"designs":[]}';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
const names = (dir) => fs.readdirSync(dir).sort();
const me = ownMark('2.2.2');

function setup(t, { files = true } = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-move-up-'));
  t.after(() => F.removeFolder(root));
  const parent = path.join(root, '共有', 'データ');
  const current = path.join(parent, 'モックイメージメーカー');
  write(path.join(current, 'designs.json'), STATE);
  if (files) {
    write(path.join(current, 'designs.json.bak'), 'bak');
    write(path.join(current, 'files', 'y-1', 'm-a.pdf'), 'pdf');
    write(path.join(current, 'ai-memory', 'r-1.json'), '{}');
    write(path.join(current, 'AI の出力', 'a.pdf'), 'A');
    write(path.join(current, '利用者のメモ.txt'), 'memo');
    write(path.join(current, 'in-use.json'), JSON.stringify(me));
  }
  const userData = path.join(root, 'userData');
  L.writeLocation(userData, { dir: current });
  return { root, parent, current, userData, args: { current, userData, me, aiDir: null } };
}

test('アプリのファイルの判定: 保存データ・資料・AI メモリ・追加ルール・印・AI の出力・出力フォルダの一覧と、渡した出力フォルダだけ', () => {
  const yes = ['designs.json', 'designs.json.bak', 'designs.json.tmp', 'designs.json.unreadable-20261228', 'designs-not-loaded-20261228.json', 'files', path.join('files', 'y-1', 'なんでも.txt'),
    'ai-memory', 'writing-rules.json', 'in-use.json', 'in-use-0123456789ab.json', 'data-moved.json', 'AI の出力', 'output-folders.json'];
  const no = ['メモ.txt', 'モックイメージメーカー', 'files2', 'my-designs.json', 'designsの控え.json', 'designs-最終.json', 'in-use-メモ.json', '別のアプリ', '顧客管理_一覧'];
  assert.deepEqual([yes.filter((n) => !isAppRel(n)), no.filter((n) => isAppRel(n))], [[], []]);
  // 出力フォルダ（直下の「システム名_アプリ名」。v2.2.3）は、名前を渡した時だけアプリの物とみなす（大文字と小文字は区別しない）
  const outputs = new Set(['顧客管理_一覧', 'kintone_sample']);
  assert.deepEqual(['顧客管理_一覧', path.join('顧客管理_一覧', '画面.png'), 'KINTONE_Sample'].filter((n) => !isAppRel(n, outputs)), []);
  assert.equal(isAppRel('別のアプリ', outputs), false);
});

test('1 段上へ移す: 照らし合わせて移し、前のフォルダを残して「移動済み」の印を置く。利用者が置いたファイルはコピーしない', async (t) => {
  const s = setup(t);
  assert.deepEqual(await U.moveUpInfo(s.args), { show: true, ok: true, reason: '', target: s.parent });
  const renames = [];
  const orig = fs.promises.rename;
  fs.promises.rename = async (a, b) => { if (path.dirname(b) === s.parent) renames.push(path.basename(b)); return orig(a, b); };
  t.after(() => { fs.promises.rename = orig; });
  const progress = [];
  const r = await U.moveUp({ ...s.args, onProgress: (p) => progress.push(p) });
  fs.promises.rename = orig;
  assert.equal(r.target, s.parent);
  assert.equal(renames.at(-1), 'designs.json', 'designs.json を最後に移す');
  assert.deepEqual(names(s.parent), ['AI の出力', 'ai-memory', 'designs.json', 'designs.json.bak', 'files', 'モックイメージメーカー'].sort());
  assert.deepEqual([read(path.join(s.parent, 'designs.json')), read(path.join(s.parent, 'files', 'y-1', 'm-a.pdf'))], [STATE, 'pdf']);
  assert.deepEqual([read(path.join(s.current, 'designs.json')), read(path.join(s.current, 'files', 'y-1', 'm-a.pdf'))], [STATE, 'pdf'], '前のフォルダは残す');
  assert.equal((await Moved.readMoved(s.current)).target, s.parent);
  assert.equal(L.readLocation(s.userData).dir, s.parent);
  assert.equal(progress.at(-1).done, progress.at(-1).total);
  assert.deepEqual(await finishCleanup({ userData: s.userData, currentDir: s.parent, me }), null);
  assert.equal(fs.existsSync(path.join(s.current, 'designs.json')), true, '再起動の後も削除しない');
});

test('1 段上へ移せない時は理由を返す: 物が混ざる・同じ名前がある・ほかのパソコンが使っている。フォルダ名が違う時は表示しない', async (t) => {
  const s = setup(t);
  const reasonWith = async (name, args = s.args) => {
    write(path.join(s.parent, name), 'x');
    const r = await U.moveUpInfo(args);
    fs.unlinkSync(path.join(s.parent, name));
    return r.ok ? null : r.reason;
  };
  assert.match(await reasonWith('ほかのデータ.xlsx'), /モックイメージメーカーの物でない.*ほかのデータ\.xlsx/);
  assert.match(await reasonWith('designs.json'), /すでに.*データがあります/);
  assert.match(await reasonWith('writing-rules.json'), /同じ名前.*writing-rules\.json/);
  assert.equal(await reasonWith('desktop.ini'), null, 'Windows が作るファイルは数えない');
  await writeMark(s.current, { host: 'PC-OTHER-02', user: 'user-b', pid: 1, updatedAt: new Date().toISOString() });
  assert.match((await U.moveUpInfo(s.args)).reason, /PC-OTHER-02（user-b）/);
  await assert.rejects(U.moveUp(s.args), /PC-OTHER-02/);
  assert.deepEqual(names(s.parent), ['モックイメージメーカー']);
  const other = path.join(s.root, '業務データ');
  write(path.join(other, 'designs.json'), STATE);
  assert.equal((await U.moveUpInfo({ ...s.args, current: other })).show, false);
  assert.equal((await U.moveUpInfo({ ...s.args, userData: path.join(s.root, 'u2'), current: L.defaultDataDir(path.join(s.root, 'u2')) })).show, false);
});

test('AI の出力を別に選んでいる時は、出力を移さない。1 段上の「AI の出力」が今の出力先なら、混ざる物に数えない', async (t) => {
  const s = setup(t);
  const aiDir = path.join(s.parent, 'AI の出力');
  write(path.join(aiDir, 'b.pdf'), 'B');
  L.writeLocation(s.userData, { dir: s.current, aiDir });
  await U.moveUp({ ...s.args, aiDir });
  assert.deepEqual(names(aiDir), ['b.pdf']);
  assert.equal(read(path.join(s.current, 'AI の出力', 'a.pdf')), 'A');
  assert.equal(L.readLocation(s.userData).aiDir, aiDir);
});

test('途中で失敗したら、移した物を戻して片付け、設定も印も変えない。もう一度実行できる', async (t) => {
  const s = setup(t);
  const orig = fs.promises.rename;
  t.after(() => { fs.promises.rename = orig; });
  fs.promises.rename = async (a, b) => { if (path.basename(b) === 'designs.json' && path.dirname(b) === s.parent) throw new Error('接続が切れた'); return orig(a, b); };
  await assert.rejects(U.moveUp(s.args), /データを移せませんでした（接続が切れた）/);
  fs.promises.rename = orig;
  assert.deepEqual(names(s.parent), ['モックイメージメーカー']);
  assert.equal(await Moved.readMoved(s.current), null);
  assert.equal(L.readLocation(s.userData).dir, s.current);
  const write0 = L.writeLocation;
  t.after(() => { L.writeLocation = write0; });
  L.writeLocation = () => { throw new Error('設定を書けない'); };
  await assert.rejects(U.moveUp(s.args), /設定を書けない/);
  L.writeLocation = write0;
  assert.deepEqual([names(s.parent), await Moved.readMoved(s.current)], [['モックイメージメーカー'], null]);
  await U.moveUp(s.args);
  assert.equal(read(path.join(s.parent, 'designs.json')), STATE);
});

test('強制終了で途中の物が残っても、もう一度実行できる。残った間は、1 段上をデータのある保存先と判定しない', async (t) => {
  const s = setup(t);
  const orig = fs.promises.rename;
  t.after(() => { fs.promises.rename = orig; });
  let stopped = false; // 強制終了の代わり: designs.json を移す前から、すべての変更を失敗させる
  const unlink0 = fs.promises.unlink;
  t.after(() => { fs.promises.unlink = unlink0; });
  fs.promises.rename = async (a, b) => { if (stopped || path.basename(b) === 'designs.json') { stopped = true; throw new Error('終了'); } return orig(a, b); };
  fs.promises.unlink = async (p) => { if (stopped) throw new Error('終了'); return unlink0(p); };
  await assert.rejects(U.moveUp(s.args));
  fs.promises.rename = orig;
  fs.promises.unlink = unlink0;
  assert.ok(names(s.parent).includes('files'), '途中の物が残っている');
  assert.equal(fs.existsSync(path.join(s.parent, 'designs.json')), false);
  write(path.join(s.current, 'files', 'y-1', 'm-b.pdf'), '後から追加');
  assert.equal((await U.moveUpInfo(s.args)).ok, true);
  await U.moveUp(s.args);
  assert.equal(read(path.join(s.parent, 'files', 'y-1', 'm-b.pdf')), '後から追加');
  assert.deepEqual(names(s.parent), ['AI の出力', 'ai-memory', 'designs.json', 'designs.json.bak', 'files', 'モックイメージメーカー'].sort());
});

test('移した後の保存先に、利用者がファイルを置いても、次の移動でコピーも削除もしない', async (t) => {
  const s = setup(t);
  await U.moveUp(s.args);
  write(path.join(s.parent, '別の業務', '資料.xlsx'), 'x');
  const to = path.join(s.root, '次');
  await moveData({ from: s.parent, to });
  assert.deepEqual(names(to), ['AI の出力', 'ai-memory', 'designs.json', 'designs.json.bak', 'files'].sort());
  // 既定の場所から移した後の削除も、アプリのファイルだけ
  const userData = path.join(s.root, 'userData2');
  const old = L.defaultDataDir(userData);
  write(path.join(old, 'designs.json'), STATE);
  write(path.join(old, '利用者.txt'), 'x');
  L.writeLocation(userData, { dir: to, cleanup: old });
  await finishCleanup({ userData, currentDir: to, me });
  assert.deepEqual(names(old), ['利用者.txt']);
});

test('起動: 「移動済み」の印があるフォルダでは、新しい保存先への切り替えを案内する。前のデータで黙って開かない', async (t) => {
  const s = setup(t);
  await U.moveUp(s.args);
  const pc2 = path.join(s.root, 'userData-pc2'); // 前のフォルダを使っている、ほかのパソコンの設定
  const aiDir = path.join(s.root, '外', 'AI の出力');
  L.writeLocation(pc2, { dir: s.current, aiDir });
  const asked = [];
  const ask = (answer) => async (kind, ...args) => { asked.push([kind, ...args]); return answer; };
  assert.deepEqual(await prepareDataLocation({ userData: pc2, ask: ask('quit') }), { quit: true });
  assert.deepEqual([asked[0][0], asked[0][1].target], ['moved', s.parent]);
  assert.equal(L.readLocation(pc2).dir, s.current);
  const p = await prepareDataLocation({ userData: pc2, ask: ask('switch') });
  assert.equal(p.dir, s.parent);
  const { lateAi, ...loc } = L.readLocation(pc2);
  assert.deepEqual([loc, lateAi], [{ dir: s.parent, cleanup: null, aiDir }, s.current], 'lateAi は、後から追加された AI の出力を調べるフォルダ');
  assert.equal((await readMark(s.parent)).pid, process.pid);
  await p.holder.stop();
  // 新しい保存先にデータがない時は、前のデータで開くかを聞く
  L.writeLocation(pc2, { dir: s.current });
  fs.unlinkSync(path.join(s.parent, 'designs.json'));
  fs.unlinkSync(path.join(s.parent, 'designs.json.bak')); // 1 つ前の保存が残っている時は、そのデータで開く
  asked.length = 0;
  const q = await prepareDataLocation({ userData: pc2, ask: ask('open') });
  assert.deepEqual([asked.map((a) => a[0]), q.dir], [['movedMissing'], s.current]);
  await q.holder.stop();
});

test('パソコンごとの使用中の印（K2）: 移す先へコピーしない。ほかのパソコンの印があれば断り、コピーの間に使い始めた時も移さない', async (t) => {
  const s = setup(t);
  const holder = holdMark(s.current, me);
  await holder.ready;
  t.after(() => holder.stop());
  assert.ok(names(s.current).some((n) => /^in-use-[0-9a-f]{12}\.json$/.test(n)));
  const pc2 = { host: 'PC-OTHER-02', user: 'user-b', pid: 1, startedAt: new Date().toISOString() };
  let joined = null;
  const onProgress = () => { joined = joined || holdMark(s.current, pc2); };
  await assert.rejects(U.moveUp({ ...s.args, onProgress: async (p) => onProgress(p) }).finally(() => joined.ready), /PC-OTHER-02/);
  assert.deepEqual([names(s.parent), L.readLocation(s.userData).dir], [['モックイメージメーカー'], s.current]);
  assert.match((await U.moveUpInfo(s.args)).reason, /PC-OTHER-02（user-b）/);
  await joined.stop();
  await U.moveUp(s.args);
  assert.deepEqual(names(s.parent).filter((n) => n.startsWith('in-use')), []);
  // 移した先では、2 台の印が別々に残り、後から開いたパソコンに確認のウィンドウを表示する
  const first = holdMark(s.parent, pc2);
  await first.ready;
  const asked = [];
  const p = await prepareDataLocation({ userData: s.userData, ask: async (kind, marks) => { asked.push([kind, marks.map((m) => m.host)]); return 'open'; } });
  assert.deepEqual([asked, p.dir], [[['inUse', ['PC-OTHER-02']]], s.parent]);
  assert.equal(names(s.parent).filter((n) => /^in-use-/.test(n)).length, 2);
  await p.holder.stop();
  await first.stop();
});

test('保存できなかった変更のコピー（K1）: 1 段上へ移した後と、案内で切り替えた後も、同じ保存先のコピーとして読み込める', async (t) => {
  const s = setup(t);
  const unsaved = '{"schemaVersion":4,"n":2,"systems":[],"designs":[]}';
  const pc2 = path.join(s.root, 'userData-pc2');
  L.writeLocation(pc2, { dir: s.current });
  for (const userData of [s.userData, pc2]) await writeRescue(userData, { dir: s.current, json: unsaved, dataHashes: [hashOf(STATE)] });
  await U.moveUp(s.args);
  const own = await chooseRescue({ userData: s.userData, dir: s.parent, ask: async () => assert.fail('聞かない') });
  assert.deepEqual([own.use && own.use.text, own.notices.length], [unsaved, 1], '今のデータが記録と同じなので、自動で読み込む');
  const p = await prepareDataLocation({ userData: pc2, ask: async () => 'switch' });
  await p.holder.stop();
  // ほかのパソコンが先に保存した後は、記録と違うので、どちらで開くかを聞く。「別の保存先のコピー」とは判定しない
  write(path.join(s.parent, 'designs.json'), '{"schemaVersion":4,"n":3,"systems":[],"designs":[]}');
  const asked = [];
  const other = await chooseRescue({ userData: pc2, dir: s.parent, ask: async (kind) => { asked.push(kind); return 'current'; } });
  assert.deepEqual([asked, other.use], [['rescue'], null]);
  assert.doesNotMatch(other.notices.join(''), /別のデータの保存先/);
  assert.deepEqual(await readCopiesFor(pc2, s.current), []);
  // 選ばなかったコピーは、移した先に残る。次に保存先を移す時も、一緒にコピーする
  assert.equal(names(s.parent).filter((n) => /^designs-not-loaded-/.test(n)).length, 1);
  const to = path.join(s.root, '次');
  await moveData({ from: s.parent, to });
  assert.equal(names(to).filter((n) => /^designs-not-loaded-/.test(n)).length, 1);
});

test('「移動済み」の印があるフォルダを、データの保存先に選ぶと断る。壊れた印は、印がないものとして扱う', async (t) => {
  const s = setup(t);
  await U.moveUp(s.args);
  await assert.rejects(checkTarget({ current: path.join(s.root, 'ほか'), chosen: s.current, userData: s.userData }), (err) => err.code === 'moved' && err.message.includes(s.parent));
  write(path.join(s.current, Moved.MOVED_FILE), '{');
  assert.equal(await Moved.readMoved(s.current), null);
  write(path.join(s.current, Moved.MOVED_FILE), JSON.stringify({ version: 1, to: '../ほか' }));
  assert.equal(await Moved.readMoved(s.current), null, '上のフォルダでない場所は受け付けない');
  write(path.join(s.current, Moved.MOVED_FILE), JSON.stringify({ version: 1, to: '../..' }));
  assert.equal((await Moved.readMoved(s.current)).target, path.resolve(s.current, '..', '..'), 'v2.2.3 から、2 段以上上のフォルダも受け付ける（今の保存先を含むフォルダへ移した時）');
});

test('main の受け口: info に移せるかどうかを返し、moveUp で移して再起動する。失敗した時は保存を再開する', async (t) => {
  const s = setup(t);
  const handlers = {};
  const log = [];
  let restarted = 0;
  const storage = { dataDir: () => s.current, freeze: () => log.push('freeze'), unfreeze: () => log.push('unfreeze'), whenIdle: async () => {}, hasUnsaved: () => false };
  const app = { getPath: (n) => path.join(s.root, n) };
  initDataLocation({ app, ipcMain: { handle: (n, f) => { handlers[n] = f; } }, storage, holder: { stop: async () => log.push('stop') }, headless: true, restart: () => { restarted += 1; } });
  const info = await handlers['dataLocation:info']({});
  assert.deepEqual(info.up, { show: true, ok: true, reason: '', target: s.parent });
  assert.equal(info.total.files, 5, '利用者のメモと印を数えない');
  // 別に選んだ AI の出力の保存先: フォルダだけがない時は missing、上のフォルダもない時は接続できないとみなす
  for (const [aiDir, missing] of [[path.join(s.root, 'ない出力'), true], [path.join(s.root, 'ない共有', 'AI の出力'), false]]) {
    L.writeLocation(s.userData, { dir: s.current, aiDir });
    const { ai } = await handlers['dataLocation:info']({});
    assert.deepEqual([ai.unreachable, ai.missing], [true, missing]);
  }
  L.writeLocation(s.userData, { dir: s.current });
  write(path.join(s.parent, 'ほか.txt'), 'x');
  const ng = await handlers['dataLocation:moveUp']({});
  assert.deepEqual([ng.ok, ng.error.code, log], [false, 'cannot_move_up', ['freeze', 'unfreeze']]);
  fs.unlinkSync(path.join(s.parent, 'ほか.txt'));
  assert.deepEqual(await handlers['dataLocation:moveUp']({}), { ok: true, moved: true });
  assert.deepEqual(log.slice(2), ['freeze', 'stop']);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(restarted, 1);
});

// designs.json を 1 段上へ移した直後に、強制終了した状態を作る（以後のファイルの操作は、片付けも含めて全部失敗させる）
async function crashAfterState(s) {
  const fsp = fs.promises;
  const list = ['rename', 'unlink', 'rmdir', 'writeFile', 'mkdir'];
  const orig = Object.fromEntries(list.map((n) => [n, fsp[n]]));
  let dead = false;
  const failure = () => Object.assign(new Error('強制終了のまね'), { code: 'EIO' });
  list.forEach((n) => { fsp[n] = async (...a) => { if (dead) throw failure(); return orig[n](...a); }; });
  fsp.rename = async (a, b) => {
    if (dead) throw failure();
    await orig.rename(a, b);
    if (path.resolve(b) === path.resolve(path.join(s.parent, 'designs.json'))) dead = true;
  };
  try {
    await assert.rejects(U.moveUp(s.args));
  } finally {
    Object.assign(fsp, orig);
  }
  assert.ok(dead && fs.existsSync(path.join(s.parent, 'designs.json')));
  assert.equal(L.readLocation(s.userData).dir, s.current);
}

test('designs.json を移した直後に止まった後も、もう一度押すと続きから移せる。その間に保存した変更も移る', async (t) => {
  const s = setup(t);
  await crashAfterState(s);
  const p = await prepareDataLocation({ userData: s.userData, ask: async () => 'quit' });
  assert.equal(p.dir, s.current, '次の起動は、前のフォルダのデータで開く');
  await p.holder.stop();
  const next = STATE.replace('"n":1', '"n":2');
  write(path.join(s.current, 'designs.json'), next);
  assert.deepEqual(await U.moveUpInfo(s.args), { show: true, ok: true, reason: '', target: s.parent });
  await U.moveUp(s.args);
  assert.equal(read(path.join(s.parent, 'designs.json')), next);
  assert.ok(fs.existsSync(path.join(s.parent, 'files', 'y-1', 'm-a.pdf')));
  assert.equal(names(s.parent).some((n) => n.endsWith('（コピー中）') || n === 'move-up-plan.json'), false);
  assert.equal(L.readLocation(s.userData).dir, s.parent);
});

test('途中で止まった後、1 段上のデータが、その移動で移した物と違う時と、ほかのパソコンが使っている時は断り、どちらのデータも変えない', async (t) => {
  const s = setup(t);
  await crashAfterState(s);
  const now = new Date().toISOString();
  await writeMark(s.parent, { host: 'PC-OTHER-02', user: 'user-b', pid: 1, startedAt: now, updatedAt: now });
  assert.match((await U.moveUpInfo(s.args)).reason, /PC-OTHER-02/);
  fs.unlinkSync(path.join(s.parent, 'in-use.json'));
  const other = STATE.replace('"n":1', '"n":100');
  write(path.join(s.parent, 'designs.json'), other);
  assert.match((await U.moveUpInfo(s.args)).reason, /すでに画面設計のデータがあります/);
  await assert.rejects(U.moveUp(s.args), /すでに画面設計のデータがあります/);
  assert.deepEqual([read(path.join(s.parent, 'designs.json')), read(path.join(s.current, 'designs.json'))], [other, STATE]);
});

test('1 段上に別のデータがある時の案内のとおり、［保存先を変更する…］で 1 段上のフォルダに切り替えられる。さらに上のフォルダと、名前の違うフォルダの上のフォルダも選べる（v2.2.3）', async (t) => {
  const s = setup(t);
  write(path.join(s.parent, 'designs.json'), STATE);
  assert.match((await U.moveUpInfo(s.args)).reason, /［保存先を変更する…］でそのフォルダを選んでください/);
  assert.deepEqual(await checkTarget({ current: s.current, chosen: s.parent, userData: s.userData }), { target: s.parent, hasData: true });
  // v2.2.3 から、今のデータの保存先を含むフォルダ（祖先）も選べる。データがあれば切り替える
  const upper = path.join(s.root, '共有');
  write(path.join(upper, 'designs.json'), STATE);
  assert.deepEqual(await checkTarget({ current: s.current, chosen: upper, userData: s.userData }), { target: upper, hasData: true });
  const other = path.join(s.parent, '別の名前');
  write(path.join(other, 'designs.json'), STATE);
  assert.deepEqual(await checkTarget({ current: other, chosen: s.parent, userData: s.userData }), { target: s.parent, hasData: true });
  // データのない祖先は、直下へ移す（ほかのファイル〔今の保存先のフォルダ〕は残す）
  const empty = path.join(s.root, '空の上');
  const inside = path.join(empty, 'モックイメージメーカー');
  write(path.join(inside, 'designs.json'), STATE);
  assert.deepEqual(await checkTarget({ current: inside, chosen: empty, userData: s.userData }), { target: empty, hasData: false, hasOthers: true });
});

// ほかのパソコンが、途中で止まった 1 段上のフォルダを開き、画面設計を変えずに、出力と決まりだけを追加した状態
const allTexts = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => read(path.join(e.parentPath, e.name)));

test('途中で止まった後、1 段上に追加・変更されたファイルがある時は断り、消さない（画面設計のデータは同じ）', async (t) => {
  const s = setup(t);
  write(path.join(s.current, 'AI の出力', 'output-records.json'), '{"records":[]}');
  await crashAfterState(s);
  const added = [[path.join('AI の出力', '新しい出力.html'), 'NEW'], [path.join('AI の出力', 'output-records.json'), '{"records":["新しい出力"]}'], [path.join('ai-memory', 'r-new.json'), '{"new":1}']];
  for (const [rel, text] of added) write(path.join(s.parent, rel), text);
  const info = await U.moveUpInfo(s.args);
  assert.equal(info.ok, false);
  assert.match(info.reason, /途中で止まった後.*新しい出力\.html.*［保存先を変更する…］/);
  await assert.rejects(U.moveUp(s.args), /途中で止まった後/);
  assert.deepEqual(added.map(([rel]) => read(path.join(s.parent, rel))), added.map(([, text]) => text));
  assert.equal(L.readLocation(s.userData).dir, s.current);
  assert.equal((await checkTarget({ current: s.current, chosen: s.parent, userData: s.userData })).hasData, true, '案内のとおり、1 段上のフォルダに切り替えられる');
});

test('途中で止まった後に、前のフォルダだけでファイルを変更・削除した時は、続きから移せる。1 段上にあった前の中身は、前のフォルダの中に残す', async (t) => {
  const s = setup(t);
  await crashAfterState(s);
  write(path.join(s.current, 'ai-memory', 'r-1.json'), '{"text":"変更した決まり"}');
  fs.unlinkSync(path.join(s.current, 'files', 'y-1', 'm-a.pdf'));
  const next = STATE.replace('"n":1', '"n":2');
  write(path.join(s.current, 'designs.json'), next);
  await U.moveUp(s.args);
  assert.deepEqual([read(path.join(s.parent, 'designs.json')), read(path.join(s.parent, 'ai-memory', 'r-1.json'))], [next, '{"text":"変更した決まり"}']);
  assert.equal(fs.existsSync(path.join(s.parent, 'files')), false, '削除した資料を戻さない');
  const all = allTexts(s.current);
  for (const text of [STATE, '{}', 'pdf']) assert.ok(all.includes(text), text);
  assert.deepEqual(names(s.parent).filter((n) => /コピー中/.test(n)), []);
});

test('確認の後に 1 段上へ追加されたファイルがある時も断り、1 段上を元の状態に戻す', async (t) => {
  const s = setup(t);
  await crashAfterState(s);
  const orig = fs.promises.rename;
  t.after(() => { fs.promises.rename = orig; });
  fs.promises.rename = async (a, b) => { // 確認が済み、移した物を戻し始めた時に、ほかのパソコンが書く
    fs.promises.rename = orig;
    write(path.join(s.parent, 'AI の出力', '後から.html'), 'LATE');
    return orig(a, b);
  };
  await assert.rejects(U.moveUp(s.args), /途中で止まった後.*後から\.html/);
  assert.equal(read(path.join(s.parent, 'AI の出力', '後から.html')), 'LATE');
  assert.equal(read(path.join(s.parent, 'designs.json')), STATE);
  assert.match((await U.moveUpInfo(s.args)).reason, /途中で止まった後.*後から\.html/, 'もう一度開いても、同じ理由で断る');
});

test('前に移した物の一覧を読めない時は、移さずに断る。何も消さない', async (t) => {
  const s = setup(t);
  await crashAfterState(s);
  const before = allTexts(s.parent).sort();
  const orig = fs.promises.readFile;
  t.after(() => { fs.promises.readFile = orig; });
  fs.promises.readFile = async (f, ...r) => { if (String(f).endsWith('move-up-plan.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return orig(f, ...r); };
  assert.match((await U.moveUpInfo(s.args)).reason, /前に途中で止まった移動の記録を読めない/);
  await assert.rejects(U.moveUp(s.args), /記録を読めない/);
  fs.promises.readFile = orig;
  assert.deepEqual(allTexts(s.parent).sort(), before);
});

test('途中で止まった後に、1 段上の「AI の出力」を出力先に選んだ時は、そのフォルダを動かさない', async (t) => {
  const s = setup(t);
  await crashAfterState(s);
  const aiDir = path.join(s.parent, 'AI の出力');
  write(path.join(aiDir, 'b.pdf'), 'B');
  await U.moveUp({ ...s.args, aiDir });
  assert.deepEqual([names(aiDir), read(path.join(aiDir, 'b.pdf'))], [['a.pdf', 'b.pdf'], 'B']);
  assert.equal(read(path.join(s.parent, 'designs.json')), STATE);
});
