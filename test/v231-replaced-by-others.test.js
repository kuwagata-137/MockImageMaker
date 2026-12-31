'use strict';
// v2.3.1 段階 1（D2。質問 q224 の案B）: 開いたまま（休止を含む）のパソコンが保存した時に、ほかのパソコンが後から保存した内容を、通知なしに置き換えない。
//  - 保存は止めない。置き換える前の designs.json を、designs.json.other-<日時> の名前で残し、保存の返事（replaced）で知らせる
//  - 帯の通知と、ウィンドウ「ほかのパソコンが保存した内容」（2 つの内容を比べ、どちらを使用するかを選ぶ）
//  - 残したファイルが参照する履歴ファイルを、起動の後の片付けで削除しない。切り替えた後も、履歴の行を読める
//  - 残したファイルは、新しい 3 件を残し、30 日を過ぎたものを削除する
//  - 版 5 に移行した後に、保存データが版 4 までの形に戻っている時は、起動した時に通知する
// 一時フォルダ（.devdata/test-tmp）と架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const { initStorage } = require('../storage');
const Replaced = require('../storage-replaced');
const { sweepHistory, KEEP_MS: SWEEP_MS } = require('../storage-history-sweep');
const { keptStateFiles } = require('../storage-rescue');
const { compressData } = require('../storage-history');
const { isPayload } = require('../storage-history-payload');
const { isAppRel } = require('../data-app-files');
const { bootApp } = require('./harness');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v231-rep-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const design = (id, name, more = {}) => ({ id, name, target: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, items: [], screens: [{ id: `s-${id}`, name: '一覧', parts: [], callouts: [] }], revisions: [], ...more });
const seed = (version = 5) => ({ schemaVersion: version, settings: { customTargets: [], mapPos: {} }, systems: [], bizFlows: [], designs: [design('d1', '顧客管理'), design('d2', '備品の貸出')] });
const MARK = 'ab'.repeat(16);

// 同じ共有フォルダ share を使う、パソコン 1 台分の main の保存の処理
function launch(root, pc, share, options = {}) {
  const userData = path.join(root, pc);
  fs.mkdirSync(userData, { recursive: true });
  const h = {};
  const storage = initStorage({ getPath: () => userData }, { handle: (ch, fn) => { h[ch] = fn; } }, { dataDir: share, ...options });
  return { dir: userData, dataDir: share, ipc: (ch, ...a) => h[ch](null, ...a), whenIdle: storage.whenIdle, storage, cleanup() {} };
}
function place(t, state = seed()) {
  const root = tmpDir(t);
  const share = path.join(root, 'share');
  fs.mkdirSync(share);
  const file = path.join(share, 'designs.json');
  if (state) fs.writeFileSync(file, JSON.stringify(state));
  const names = () => fs.readdirSync(share).sort();
  const kept = (kind = 'other') => names().filter((n) => Replaced.isKeptName(n, kind));
  return { root, share, file, names, kept, read: (n = 'designs.json') => JSON.parse(fs.readFileSync(path.join(share, n), 'utf8')) };
}
const save = async (pc, state) => { const r = await pc.ipc('storage:save', JSON.stringify(state)); await pc.whenIdle(); return r; };
const changed = (state, id, more) => ({ ...state, designs: state.designs.map((d) => (d.id === id ? { ...d, ...more } : d)) });
// A が開いたままの間に B が保存し、その後に A が保存する。戻り値は A の保存の返事
async function staleSave(p, t) {
  const A = launch(p.root, 'pcA', p.share);
  const stateA = JSON.parse((await A.ipc('storage:load')).json);
  const B = launch(p.root, 'pcB', p.share);
  const stateB = JSON.parse((await B.ipc('storage:load')).json);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await save(B, { ...changed(stateB, 'd2', { name: 'B が変更した名前', updatedAt: '2026-12-31T05:20:00.000Z' }), designs: [...changed(stateB, 'd2', { name: 'B が変更した名前', updatedAt: '2026-12-31T05:20:00.000Z' }).designs, design('d3', '問い合わせ管理')] }), { ok: true });
  const mineA = changed(stateA, 'd1', { description: 'A が変更した説明', updatedAt: '2026-12-31T05:31:00.000Z' });
  const res = await save(A, mineA);
  if (t) t.diagnostic(JSON.stringify(res));
  return { A, B, res, mineA };
}

test('保存は止めない。ほかのパソコンが保存した内容を、別の名前で残して、返事で知らせる', async (t) => {
  const p = place(t);
  const { A, res, mineA } = await staleSave(p, t);
  assert.equal(res.ok, true, '保存は成功する');
  assert.deepEqual(p.kept(), [res.replaced.file]);
  assert.match(res.replaced.file, /^designs\.json\.other-\d{8}T\d{6}$/);
  assert.ok(!Number.isNaN(Date.parse(res.replaced.savedAt)));
  assert.equal(p.read().designs[0].description, 'A が変更した説明', 'designs.json は、このパソコンの内容');
  assert.equal(p.read(res.replaced.file).designs[1].name, 'B が変更した名前', '残したファイルは、ほかのパソコンの内容');
  assert.equal(p.read(res.replaced.file).designs.length, 3);
  // 2 回目からの保存では、残さず、知らせない。残したファイルは、そのまま残る（今までは、2 回目の保存で .bak からも消えた）
  assert.deepEqual(await save(A, changed(mineA, 'd1', { description: 'A の 2 回目' })), { ok: true });
  assert.deepEqual(await save(A, changed(mineA, 'd1', { description: 'A の 3 回目' })), { ok: true });
  assert.deepEqual(p.kept(), [res.replaced.file]);
  assert.equal(p.read(res.replaced.file).designs[1].name, 'B が変更した名前');
  assert.ok(isAppRel(res.replaced.file), 'データの保存先を移す時に、一緒に移す');
});

test('1 台だけで使用している時は、何も残さず、何も知らせない（保存のたびに designs.json を読まない）', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const state = JSON.parse((await A.ipc('storage:load')).json);
  assert.deepEqual(await save(A, changed(state, 'd1', { description: '最初の変更' })), { ok: true }); // 最初の保存は、版 5 への移行が要るかを確認するために読む
  const realRead = fs.promises.readFile;
  let reads = 0;
  fs.promises.readFile = (f, ...rest) => { if (path.resolve(String(f)) === path.resolve(p.file)) reads += 1; return realRead(f, ...rest); };
  t.after(() => { fs.promises.readFile = realRead; });
  for (let i = 0; i < 3; i += 1) assert.deepEqual(await save(A, changed(state, 'd1', { description: `変更 ${i}` })), { ok: true });
  fs.promises.readFile = realRead;
  assert.equal(reads, 0);
  assert.deepEqual(p.names(), ['designs.json', 'designs.json.bak']);
});

test('データのない保存先で 2 台が始めた時も、先に保存された内容を残す', async (t) => {
  const p = place(t, null);
  const A = launch(p.root, 'pcA', p.share);
  assert.equal((await A.ipc('storage:load')).json, null);
  const B = launch(p.root, 'pcB', p.share);
  assert.equal((await B.ipc('storage:load')).json, null);
  assert.deepEqual(await save(B, seed()), { ok: true });
  const res = await save(A, { ...seed(), designs: [] });
  assert.equal(res.ok, true);
  assert.equal(p.read(res.replaced.file).designs.length, 2);
});

test('自分が書いた内容（結果を確認できなかった書き込み）は、ほかのパソコンの内容として残さない', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const state = JSON.parse((await A.ipc('storage:load')).json);
  const next = changed(state, 'd1', { description: '書けていた変更' });
  // 置き換えの後の確認だけが失敗した時と同じ状態にする: 保存先には、これから書く内容と同じ内容が、別の更新日時で入っている
  fs.writeFileSync(p.file, JSON.stringify(next));
  fs.utimesSync(p.file, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(await save(A, next), { ok: true });
  assert.deepEqual(p.kept(), []);
});

test('2 つの内容を比べる。切り替えると、このパソコンの内容を残してから、残したファイルの内容を保存データにする', async (t) => {
  const p = place(t);
  let restarted = 0;
  const A = launch(p.root, 'pcA', p.share, { restart: () => { restarted += 1; } });
  const stateA = JSON.parse((await A.ipc('storage:load')).json);
  const B = launch(p.root, 'pcB', p.share);
  const stateB = JSON.parse((await B.ipc('storage:load')).json);
  const theirs = { ...changed(stateB, 'd2', { name: 'B が変更した名前', updatedAt: '2026-12-31T05:20:00.000Z' }) };
  theirs.designs.push(design('d3', '問い合わせ管理', { updatedAt: '2026-12-31T05:18:00.000Z' }), design('d4', 'ごみ箱の画面設計', { trashedAt: '2026-12-31T05:00:00.000Z' }));
  await save(B, theirs);
  const mine = changed(stateA, 'd1', { description: 'A が変更した説明', updatedAt: '2026-12-31T05:31:00.000Z' });
  const { replaced } = await save(A, mine);
  const info = await A.ipc('storage:replacedInfo', replaced.file);
  assert.equal(info.ok, true);
  assert.deepEqual([info.own.designs, info.other.designs], [2, 3], 'ごみ箱の中を除く');
  assert.deepEqual(info.own.different, [{ name: '顧客管理', updatedAt: '2026-12-31T05:31:00.000Z', only: false }, { name: '備品の貸出', updatedAt: '2026-12-01T00:00:00.000Z', only: false }]);
  assert.deepEqual(info.other.different.map((d) => [d.name, d.only]), [['顧客管理', false], ['B が変更した名前', false], ['問い合わせ管理', true], ['ごみ箱の画面設計', true]]);
  assert.deepEqual([info.canSwitch, info.reason, info.same, info.sameDesigns], [true, null, false, false]);
  assert.ok(Math.abs(Date.parse(info.other.savedAt) - Date.parse(replaced.savedAt)) < 1000, '残したファイルの更新日時は、ほかのパソコンが保存した時刻');
  // 名前を検査する（ほかのファイルを、保存データにしない）
  for (const bad of ['designs.json', '..\\x', 'designs.json.bak', 'designs.json.own-20261231T000000']) {
    assert.equal((await A.ipc('storage:replacedSwitch', bad)).ok, false, bad);
    assert.equal((await A.ipc('storage:replacedInfo', bad)).ok, false, bad);
  }
  const r = await A.ipc('storage:replacedSwitch', replaced.file);
  assert.equal(r.ok, true);
  assert.match(r.kept, /^designs\.json\.own-\d{8}T\d{6}$/);
  assert.deepEqual(p.read(), theirs, '保存データは、ほかのパソコンの内容');
  assert.deepEqual(p.read(r.kept), mine, 'このパソコンの内容を残す');
  assert.deepEqual(p.kept('other'), [], '保存データにした後は、残したファイルを削除する');
  assert.equal((await A.ipc('storage:save', JSON.stringify(mine))).ok, false, '再起動するまで、保存しない');
  assert.deepEqual(p.read(), theirs);
  await new Promise((res) => setTimeout(res, 400));
  assert.equal(restarted, 1);
  // 再起動の後は、切り替えた内容を読み、通知はない
  const again = launch(p.root, 'pcA', p.share);
  const loaded = await again.ipc('storage:load');
  assert.deepEqual(JSON.parse(loaded.json), theirs);
  assert.equal(loaded.notice, null);
  assert.deepEqual(await save(again, changed(theirs, 'd1', { description: '切り替えた後の変更' })), { ok: true });
});

test('新しい版のモックイメージメーカーで保存した内容には、切り替えない', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const stateA = JSON.parse((await A.ipc('storage:load')).json);
  fs.writeFileSync(p.file, JSON.stringify({ ...seed(6), futureField: 1 }));
  const { replaced } = await save(A, changed(stateA, 'd1', { description: 'A' }));
  const info = await A.ipc('storage:replacedInfo', replaced.file);
  assert.equal(info.canSwitch, false);
  assert.match(info.reason, /新しい版のモックイメージメーカーで保存した内容のため、この版では切り替えられません/);
  assert.equal((await A.ipc('storage:replacedSwitch', replaced.file)).ok, false);
  assert.equal(p.read().schemaVersion, 5);
  assert.equal(p.read(replaced.file).schemaVersion, 6, '新しい版の内容は、残したファイルにある');
});

// ── 履歴ファイルとの関係 ──
const SNAPSHOT = JSON.stringify({ id: 'd2', name: '備品の貸出（B の第 1 版）' });
// B が、d2 に履歴の行（写し SNAPSHOT）を追加して保存する依頼
function withHistory(state) {
  const next = changed(state, 'd2', { name: 'B が変更した名前', revisions: [{ id: 'r-1', kind: 'revision', no: 1, date: '2026-12-31T00:00:00.000Z', note: '', snapshot: { $mimSnapshot: `${MARK}-1` } }] });
  return { json: JSON.stringify(next), mark: MARK, owners: [{ name: 'design-d2', nos: [1] }], snapshots: [[1, SNAPSHOT]] };
}
test('残したファイルが参照する履歴ファイルを、起動の後の片付けで削除しない。切り替えた後も、履歴の行を読める', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const stateA = JSON.parse((await A.ipc('storage:load')).json);
  const B = launch(p.root, 'pcB', p.share);
  const stateB = JSON.parse((await B.ipc('storage:load')).json);
  const payload = withHistory(stateB);
  assert.equal(isPayload(payload), true);
  assert.deepEqual(await B.ipc('storage:save', payload), { ok: true });
  await B.whenIdle();
  const history = () => fs.readdirSync(path.join(p.share, 'history'));
  assert.equal(history().length, 1);
  const { replaced } = await save(A, changed(stateA, 'd1', { description: 'A が変更した説明' }));
  await save(A, changed(stateA, 'd1', { description: 'A の 2 回目' })); // .bak からも、B の内容がなくなる
  assert.ok(!fs.readFileSync(p.file + '.bak', 'utf8').includes('$mimHistory'));
  assert.ok(fs.readFileSync(path.join(p.share, replaced.file), 'utf8').includes(history()[0]), '残したファイルは、履歴ファイルへの参照を持つ');
  // 履歴ファイルの保存期限（7 日）を過ぎた後の片付け
  const kept = await keptStateFiles(A.dir, p.share);
  assert.ok(kept.includes(path.join(p.share, replaced.file)));
  assert.equal(await sweepHistory({ dir: p.share, listKept: () => keptStateFiles(A.dir, p.share), now: Date.now() + SWEEP_MS + 60000 }), 0);
  assert.equal(history().length, 1);
  assert.equal(await sweepHistory({ dir: p.share, now: Date.now() + SWEEP_MS + 60000 }), 1, '残したファイルを数えない時は、削除される（確認の前提）');
  // 履歴ファイルが削除されていても、切り替えは壊れない（履歴の行を読めない通知だけ）
  assert.equal((await A.ipc('storage:replacedSwitch', replaced.file)).ok, true);
  const lost = await launch(p.root, 'pcA', p.share).ipc('storage:load');
  assert.equal(lost.ok, true);
  assert.match(lost.notice, /履歴ファイル 1 件を読み込めませんでした（見つからない: 1 件）/);
  assert.equal(JSON.parse(lost.json).designs[1].name, 'B が変更した名前');
});
test('切り替えた後の保存データは、履歴の行の写しを読める', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const stateA = JSON.parse((await A.ipc('storage:load')).json);
  const B = launch(p.root, 'pcB', p.share);
  assert.deepEqual(await B.ipc('storage:save', withHistory(JSON.parse((await B.ipc('storage:load')).json))), { ok: true });
  await B.whenIdle();
  const { replaced } = await save(A, changed(stateA, 'd1', { description: 'A が変更した説明' }));
  assert.equal((await A.ipc('storage:replacedSwitch', replaced.file)).ok, true);
  const loaded = await launch(p.root, 'pcA', p.share).ipc('storage:load');
  assert.equal(loaded.notice, null);
  assert.deepEqual(JSON.parse(loaded.json).designs[1].revisions[0].snapshot, JSON.parse(SNAPSHOT));
});

// ── 残したファイルの保存期限 ──
test('残したファイルは、新しい 3 件を残し、残してから 30 日を過ぎたものを削除する', async (t) => {
  assert.deepEqual([Replaced.KEEP_COUNT, Replaced.KEEP_MS], [3, 30 * 86400000]);
  const dir = tmpDir(t);
  const now = Date.UTC(2026, 11, 31, 12);
  const stamp = (days) => new Date(now - days * 86400000).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  const names = [['other', 1], ['own', 10], ['other', 29], ['other', 31], ['own', 40], ['other', 90]].map(([kind, days]) => `designs.json.${kind}-${stamp(days)}`);
  for (const n of [...names, 'designs.json', 'designs.json.bak', 'designs.json.unreadable-20200101T000000', 'designs.json.other-メモ.txt']) fs.writeFileSync(path.join(dir, n), '{}');
  assert.equal(await Replaced.removeOldKept(dir, now), 3);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => Replaced.isKeptName(n)).sort(), names.slice(0, 3).sort());
  assert.equal(fs.readdirSync(dir).length, 7, 'ほかのファイルは削除しない');
  // 30 日以内の物は、4 件目からも残す
  const dir2 = tmpDir(t);
  for (let d = 1; d <= 5; d += 1) fs.writeFileSync(path.join(dir2, `designs.json.other-${stamp(d)}`), '{}');
  assert.equal(await Replaced.removeOldKept(dir2, now), 0);
  // 期限を過ぎていても、新しい 3 件は残す
  const dir3 = tmpDir(t);
  for (let d = 100; d <= 102; d += 1) fs.writeFileSync(path.join(dir3, `designs.json.other-${stamp(d)}`), '{}');
  assert.equal(await Replaced.removeOldKept(dir3, now), 0);
});

// ── 版 4 までの形に戻った時の通知 ──
test('版 5 に移行した後に、保存データが版 4 までの形に戻っている時は、起動した時に通知する', async (t) => {
  const v4 = (description) => changed(seed(4), 'd1', { description });
  const prepare = async (current, backup) => {
    const p = place(t, current);
    fs.writeFileSync(path.join(p.share, 'designs.json.v4.br'), await compressData(Buffer.from(JSON.stringify(backup))));
    fs.mkdirSync(path.join(p.share, 'history'));
    fs.writeFileSync(path.join(p.share, 'history', 'design-d1-0123456789abcdef.json.br'), 'x');
    return (await launch(p.root, 'pcA', p.share).ipc('storage:load')).notice;
  };
  assert.match(await prepare(v4('更新していないパソコンの変更'), v4('移行の前')), /保存データが、前の形（履歴ファイルを使用しない形）に戻っています。更新していないパソコン（v2\.2\.3 以前）/);
  assert.equal(await prepare(v4('移行の前'), v4('移行の前')), null, '移行の途中で停止した時（控えと同じ内容）は、通知しない');
  const p = place(t, v4('初めての移行の前'));
  assert.equal((await launch(p.root, 'pcA', p.share).ipc('storage:load')).notice, null, '控えがない時は、通知しない');
});

// ── 画面 ──
const tick = () => new Promise((r) => setTimeout(r, 40));
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
async function openStale(t, { switched = { ok: true, kept: 'designs.json.own-20261231T053200' } } = {}) {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const app = bootApp({ storage: A });
  const api = await app.api();
  t.after(async () => { await api.store.whenSaved().catch(() => {}); await tick(); app.close(); });
  const calls = [];
  app.window.storageAPI.replacedInfo = (n) => A.ipc('storage:replacedInfo', n);
  app.window.storageAPI.keepReplaced = (n) => A.ipc('storage:replacedKeep', n);
  app.window.storageAPI.switchReplaced = async (n) => { calls.push(n); return switched; };
  const B = launch(p.root, 'pcB', p.share);
  const stateB = JSON.parse((await B.ipc('storage:load')).json);
  await save(B, { ...changed(stateB, 'd2', { name: 'B が変更した名前' }), designs: [...changed(stateB, 'd2', { name: 'B が変更した名前' }).designs, design('d3', '問い合わせ管理')] });
  api.actions.renameDesign('d1', '顧客管理（A が変更）');
  await api.store.whenSaved();
  await A.whenIdle();
  await tick();
  const $ = (s) => app.document.querySelector(s);
  return { p, app, api, $, calls, A, press: async (s) => { $(s).click(); await tick(); await tick(); } };
}

test('画面: 帯に通知と［内容を確認する…］を表示し、保存状態は「保存済み」のまま。ウィンドウで 2 つの内容を比べる', async (t) => {
  const a = await openStale(t);
  const banner = a.$('#banner');
  assert.equal(banner.hidden, false);
  assert.equal(banner.textContent, 'ほかのパソコンが保存した内容を、このパソコンの保存で置き換えました。置き換える前の内容は残しています。');
  const button = a.$('#banner .banner-btn');
  assert.equal(button.getAttribute('aria-label'), '内容を確認する…');
  assert.equal(button.dataset.label, '内容を確認する…');
  assert.match(a.$('#save-state').className, /saved/);
  assert.equal(a.api.store.blockReason, null, '保存を止めない');
  await a.press('#banner .banner-btn');
  const modal = a.$('#dialog-root .modal');
  assert.equal(text(modal.querySelector('h2')), 'ほかのパソコンが保存した内容');
  const rows = [...modal.querySelectorAll('.rep-cmp tr')].map((tr) => [...tr.children].map(text));
  assert.deepEqual(rows[0], ['', 'このパソコンの内容（今、保存されている）', 'ほかのパソコンが保存した内容（残したファイル）']);
  assert.equal(rows[1][0], '最後に保存した時刻');
  assert.match(rows[1][1], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual(rows[2], ['画面設計の数', '2 個', '3 個']);
  assert.equal(rows[3][0], '内容が違う画面設計');
  assert.match(rows[3][1], /顧客管理（A が変更）（.* に変更）備品の貸出/);
  assert.match(rows[3][2], /B が変更した名前.*問い合わせ管理（こちらだけにある）/);
  assert.match(text(modal), /残したファイル: designs\.json\.other-\d{8}T\d{6}（データの保存先）/);
  const [ok, cancel] = [a.$('[data-dlg="ok"]'), a.$('[data-dlg="cancel"]')];
  assert.deepEqual([text(ok), text(cancel)], ['ほかのパソコンの内容に切り替える', 'このパソコンの内容のままにする'], '肯定が左、取りやめが右');
  assert.equal(ok.compareDocumentPosition(cancel) & a.app.window.Node.DOCUMENT_POSITION_FOLLOWING, a.app.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(a.app.document.activeElement, cancel, '最初のフォーカスは、内容を変えない方のボタン');
});

test('画面: ［このパソコンの内容のままにする］で帯の通知を消す。Esc で閉じた時は、帯の通知を残す', async (t) => {
  const a = await openStale(t);
  await a.press('#banner .banner-btn');
  a.app.document.dispatchEvent(new a.app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await tick();
  assert.equal(a.$('#dialog-root .modal'), null);
  assert.equal(a.$('#banner').hidden, false, 'Esc では、通知を残す');
  assert.ok(a.$('#banner .banner-btn'));
  await a.press('#banner .banner-btn');
  await a.press('[data-dlg="cancel"]');
  assert.equal(a.$('#dialog-root .modal'), null);
  assert.equal(a.$('#banner').hidden, true);
  assert.match(a.$('#toast').textContent, /このパソコンの内容のままにしました。ほかのパソコンが保存した内容は、データの保存先の designs\.json\.other-\d{8}T\d{6}\.checked に残しています。/);
  assert.deepEqual(a.calls, []);
  assert.equal(a.p.kept().length, 1, '残したファイルは削除しない（選んだ記録として、名前の末尾を .checked に変える）');
  // その後の変更は、今までどおり保存する
  a.api.actions.renameDesign('d2', '備品の貸出 2');
  await a.api.store.whenSaved();
  await a.A.whenIdle();
  assert.equal(a.p.read().designs[1].name, '備品の貸出 2');
  assert.equal(a.$('#banner').hidden, true);
});

test('画面: ［ほかのパソコンの内容に切り替える］で、main に切り替えを依頼し、再起動まで保存を止める。失敗した時は、元に戻して理由を表示する', async (t) => {
  const a = await openStale(t);
  await a.press('#banner .banner-btn');
  await a.press('[data-dlg="ok"]');
  assert.deepEqual(a.calls.length, 1);
  assert.match(a.calls[0], /^designs\.json\.other-/);
  assert.match(text(a.$('#dl-progress')), /このパソコンの内容を designs\.json\.own-20261231T053200 として残しました。モックイメージメーカーを再起動します…/);
  assert.match(a.api.store.blockReason, /切り替えています/);
  assert.equal(a.$('[data-dlg="ok"]').disabled, true);

  const b = await openStale(t, { switched: { ok: false, error: '保存できていない変更があるため、切り替えられません。' } });
  await b.press('#banner .banner-btn');
  await b.press('[data-dlg="ok"]');
  assert.match(text(b.$('#dialog-root .modal-error')), /切り替えられませんでした（保存できていない変更があるため、切り替えられません。）/);
  assert.equal(b.api.store.blockReason, null);
  assert.equal(b.$('[data-dlg="ok"]').disabled, false);
});

test('画面: ほかの帯の通知（ほかのパソコンの使用の開始）と一緒に表示し、選んだ後は、ほかの通知だけを残す', async (t) => {
  const a = await openStale(t);
  a.api.onOtherUserJoined('PC-OTHER-02 が、同じデータの保存先を使い始めました。');
  assert.match(a.$('#banner').textContent, /置き換える前の内容は残しています。 PC-OTHER-02 が/);
  assert.ok(a.$('#banner .banner-btn'), 'ほかの通知を追加しても、ボタンを残す');
  await a.press('#banner .banner-btn');
  await a.press('[data-dlg="cancel"]');
  assert.equal(a.$('#banner').hidden, false);
  assert.equal(a.$('#banner').textContent, 'PC-OTHER-02 が、同じデータの保存先を使い始めました。');
  assert.equal(a.$('#banner .banner-btn'), null);
});

test('画面: 保存できなかった変更を書き直した時に、ほかのパソコンが保存した内容を置き換えた場合も、帯で通知する', async (t) => {
  const a = await openStale(t);
  await a.press('#banner .banner-btn');
  await a.press('[data-dlg="cancel"]');
  assert.equal(a.$('#banner').hidden, true);
  a.api.onSaveRecovered({ file: a.p.kept()[0], savedAt: '2026-12-31T05:20:00.000Z' });
  assert.match(a.$('#banner').textContent, /^ほかのパソコンが保存した内容を、このパソコンの保存で置き換えました。/);
  assert.ok(a.$('#banner .banner-btn'));
  a.api.onSaveRecovered(null);
  assert.ok(a.$('#banner .banner-btn'), '書き直しだけの通知では、消さない');
});

test('storage-replaced.js を、インストーラに入れる', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('storage-replaced.js'));
});
