'use strict';
// v2.3.1 段階 1 の段階監査の指摘の改修（D2）。試験の番号は、指摘の番号。
//  1 残したファイルの名前が重なった時に、先にあったファイル（ほかのパソコンが残したファイル）を削除しない
//  2 残したファイルは、30 日以内でも新しい 10 件まで。残した直後にも片付ける。帯の通知は、表示している間は文を出し直さない
//  3 置き換えの途中で 1 回失敗して書き直した時も、通知を渡す
//  4 どちらも選んでいない残したファイルを、起動した時に通知する。選んだ記録は、ファイルの名前（.checked）。保存が直った時に帯を出し直す。
//    ウィンドウ「データの保存先」から開ける。切り替える前の内容（own）にも戻せる
//  5 保存の後に大きさと更新日時を取れなかった時は、中身で比べる
//  6 比べるウィンドウの時刻は、現地の時刻
// 一時フォルダ（.devdata/test-tmp）と架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const { initStorage } = require('../storage');
const Replaced = require('../storage-replaced');
const { keptStateFiles } = require('../storage-rescue');
const { isAppRel } = require('../data-app-files');
const { bootApp } = require('./harness');

const fsp = fs.promises;
const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v231-aud-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const design = (id, name, more = {}) => ({ id, name, target: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, items: [], screens: [{ id: `s-${id}`, name: '一覧', parts: [], callouts: [] }], revisions: [], ...more });
const seed = () => ({ schemaVersion: 5, settings: { customTargets: [], mapPos: {} }, systems: [], bizFlows: [], designs: [design('d1', '顧客管理'), design('d2', '備品の貸出')] });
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
  const kept = (kind) => fs.readdirSync(share).filter((n) => Replaced.isKeptName(n, kind)).sort();
  return { root, share, file, kept, read: (n = 'designs.json') => JSON.parse(fs.readFileSync(path.join(share, n), 'utf8')) };
}
const save = async (pc, state) => { const r = await pc.ipc('storage:save', JSON.stringify(state)); await pc.whenIdle(); return r; };
const changed = (state, id, more) => ({ ...state, designs: state.designs.map((d) => (d.id === id ? { ...d, ...more } : d)) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const otherPcWrites = async (p, name = 'ほかのパソコンが変更した名前') => { await sleep(20); fs.writeFileSync(p.file, JSON.stringify(changed(seed(), 'd2', { name }))); };
// A が読み込んだ後に、ほかのパソコンが保存し、A が保存する。戻り値は { A, mine, replaced }
async function replacedOnce(t, options) {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share, options);
  const state = JSON.parse((await A.ipc('storage:load')).json);
  await otherPcWrites(p);
  const mine = changed(state, 'd1', { description: 'A が変更した説明' });
  const { replaced } = await save(A, mine);
  return { p, A, mine, replaced };
}

// ── 1 ──
test('1: 残したファイルの名前が重なった時は、先にあったファイルを削除せず、番号を上げた名前で残す', async (t) => {
  const p = place(t);
  const now = Date.UTC(2026, 11, 31, 1, 2, 3);
  const name = 'designs.json.other-20261231T010203';
  fs.writeFileSync(path.join(p.share, name), '{"note":"ほかのパソコンが、同じ秒に残したファイル"}');
  // フォルダの一覧を読んだ後に、ほかのパソコンが同じ名前で残した時と同じ状態にする
  const real = fsp.readdir;
  fsp.readdir = async (d, ...r) => (await real(d, ...r)).filter((n) => n !== name);
  t.after(() => { fsp.readdir = real; });
  const made = await Replaced.keepCopy(p.file, 'other', now);
  fsp.readdir = real;
  assert.equal(made, `${name}-2`);
  assert.equal(fs.readFileSync(path.join(p.share, name), 'utf8'), '{"note":"ほかのパソコンが、同じ秒に残したファイル"}', '先にあったファイルを変更しない');
  assert.deepEqual(p.read(made), seed());
});
test('1: コピーの途中で失敗した時は、自分が作った作りかけだけを削除する', async (t) => {
  const p = place(t);
  const real = fsp.copyFile;
  fsp.copyFile = async () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
  t.after(() => { fsp.copyFile = real; });
  await assert.rejects(() => Replaced.keepCopy(p.file, 'other', Date.UTC(2026, 11, 31)), /ENOSPC/);
  fsp.copyFile = real;
  assert.deepEqual(p.kept(), [], '作りかけを残さない');
});

// ── 2 ──
test('2: 残したファイルは、30 日以内でも新しい 10 件まで。30 日を過ぎたものは、新しい 3 件を除いて削除する', async (t) => {
  assert.deepEqual([Replaced.MAX_COUNT, Replaced.KEEP_COUNT, Replaced.KEEP_MS], [10, 3, 30 * 86400000]);
  const now = Date.UTC(2026, 11, 31, 12);
  const stamp = (days) => new Date(now - days * 86400000).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  const put = (dir, kind, days, tail = '') => { const n = `designs.json.${kind}-${stamp(days)}${tail}`; fs.writeFileSync(path.join(dir, n), '{}'); return n; };
  const left = (dir) => fs.readdirSync(dir).filter((n) => Replaced.isKeptName(n)).sort();
  // 30 日以内に 14 件（other・own・選んだ後のファイルを合わせて数える）
  const dir = tmpDir(t);
  const names = [];
  for (let d = 1; d <= 14; d += 1) names.push(put(dir, d % 3 ? 'other' : 'own', d, d % 4 ? '' : '.checked'));
  assert.equal(await Replaced.removeOldKept(dir, now), 4);
  assert.deepEqual(left(dir), names.slice(0, 10).sort());
  // 30 日を過ぎたものは、新しい 3 件に入らなければ削除する
  const dir2 = tmpDir(t);
  const old = [1, 20, 31, 40, 90].map((d) => put(dir2, 'other', d));
  assert.equal(await Replaced.removeOldKept(dir2, now), 2);
  assert.deepEqual(left(dir2), old.slice(0, 3).sort());
});
test('2: 2 台を同時に開いて交互に保存しても、残したファイルは 10 件まで（残した直後に片付ける）', async (t) => {
  const p = place(t);
  const [A, B] = [launch(p.root, 'pcA', p.share), launch(p.root, 'pcB', p.share)];
  const sa = JSON.parse((await A.ipc('storage:load')).json);
  const sb = JSON.parse((await B.ipc('storage:load')).json);
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await save(A, changed(sa, 'd1', { description: `A ${i}` }))).ok, true);
    assert.equal((await save(B, changed(sb, 'd2', { description: `B ${i}` }))).ok, true);
  }
  assert.equal(p.kept().length, 10);
  assert.equal(p.read().designs[1].description, 'B 7', '保存は止めない');
});

// ── 3 ──
test('3: 置き換えの途中で 1 回失敗して、書き直した時も、通知を渡す', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const state = JSON.parse((await A.ipc('storage:load')).json);
  await otherPcWrites(p);
  const real = fsp.rename;
  let failed = 0;
  fsp.rename = async (a, b) => {
    if (!failed && String(a).endsWith('designs.json.tmp') && String(b).endsWith('designs.json')) { failed += 1; throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); }
    return real(a, b);
  };
  t.after(() => { fsp.rename = real; });
  const mine = changed(state, 'd1', { description: 'A が変更した説明' });
  const r1 = await save(A, mine);
  fsp.rename = real;
  assert.equal(failed, 1);
  assert.equal(r1.ok, false, '1 回目は保存の失敗');
  assert.equal(p.kept('other').length, 1, 'コピーは残っている');
  const r2 = await save(A, mine);
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.replaced && r2.replaced.file, p.kept('other')[0], '書き直しが成功した時に、通知を渡す');
  assert.deepEqual(await save(A, changed(mine, 'd1', { description: '次の変更' })), { ok: true }, '通知は 1 回だけ');
  assert.equal(p.kept('other').length, 1);
});

// ── 4（main）──
test('4: どちらも選んでいない残したファイルを、起動した時に知らせる。選んだ後は、名前を変えて、どのパソコンでも知らせない', async (t) => {
  const { p, A, replaced } = await replacedOnce(t);
  // 通知を見ないまま終了し、起動し直した時。ほかのパソコンで起動した時も同じ
  for (const pc of ['pcA', 'pcB']) {
    const loaded = await launch(p.root, pc, p.share).ipc('storage:load');
    assert.equal(loaded.replaced && loaded.replaced.file, replaced.file, pc);
    assert.ok(!Number.isNaN(Date.parse(loaded.replaced.savedAt)));
  }
  assert.deepEqual(await A.ipc('storage:replacedList'), { ok: true, count: 1, newest: replaced.file });
  // ［…のままにする］を選んだ記録は、ファイルの名前に残す
  const kept = await A.ipc('storage:replacedKeep', replaced.file);
  assert.deepEqual(kept, { ok: true, file: `${replaced.file}.checked` });
  assert.deepEqual(p.kept(), [`${replaced.file}.checked`]);
  for (const pc of ['pcA', 'pcB']) assert.equal((await launch(p.root, pc, p.share).ipc('storage:load')).replaced, undefined, pc);
  // 選んだ後のファイルも、保存先を移す時に移し、履歴ファイルと資料の削除で参照元として数え、後から比べられる
  assert.ok(isAppRel(kept.file));
  assert.ok((await keptStateFiles(A.dir, p.share)).includes(path.join(p.share, kept.file)));
  assert.deepEqual(await A.ipc('storage:replacedList'), { ok: true, count: 1, newest: kept.file });
  const info = await A.ipc('storage:replacedInfo', kept.file);
  assert.deepEqual([info.ok, info.kind, info.checked, info.canSwitch], [true, 'other', true, true]);
  for (const bad of ['designs.json', 'designs.json.bak', '..\\designs.json.other-20261231T000000', 'designs.json.other-20261231T000000.checked.x']) {
    assert.equal((await A.ipc('storage:replacedKeep', bad)).ok, false, bad);
  }
});
test('4: 切り替えた後に、切り替える前の内容（own）へ戻せる', async (t) => {
  const { p, A, mine, replaced } = await replacedOnce(t);
  const theirs = p.read(replaced.file);
  const sw = await A.ipc('storage:replacedSwitch', replaced.file);
  assert.equal(sw.ok, true);
  assert.deepEqual(p.read(), theirs);
  // 再起動の後
  const A2 = launch(p.root, 'pcA', p.share);
  const loaded = await A2.ipc('storage:load');
  assert.equal(loaded.replaced, undefined, '選んだ後なので、起動した時に知らせない');
  assert.deepEqual(await A2.ipc('storage:replacedList'), { ok: true, count: 1, newest: sw.kept });
  const info = await A2.ipc('storage:replacedInfo', sw.kept);
  assert.deepEqual([info.ok, info.kind, info.canSwitch], [true, 'own', true]);
  assert.deepEqual(info.other.different.map((d) => d.name), ['顧客管理', '備品の貸出'], 'other は、残したファイルの側');
  const back = await A2.ipc('storage:replacedSwitch', sw.kept);
  assert.equal(back.ok, true);
  assert.match(back.kept, /^designs\.json\.other-\d{8}T\d{6}(-\d+)?\.checked$/, '戻す前の内容（ほかのパソコンの内容）も残す。選んだ後の名前にする');
  assert.deepEqual(p.read(), mine);
  assert.deepEqual(p.read(back.kept), theirs);
  assert.deepEqual(p.kept(), [back.kept]);
  assert.equal((await launch(p.root, 'pcA', p.share).ipc('storage:load')).replaced, undefined);
});

// ── 5 ──
test('5: 保存の後に、大きさと更新日時を取れなかった時は、次の保存で中身を比べる', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const state = JSON.parse((await A.ipc('storage:load')).json);
  // 大きさと更新日時の確認（storage.js が Replaced.statOf で行う）だけを失敗させる
  const real = Replaced.statOf;
  let fail = false;
  Replaced.statOf = async (f) => { if (fail) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); return real(f); };
  t.after(() => { Replaced.statOf = real; });
  fail = true;
  const first = changed(state, 'd1', { description: '1 回目' });
  assert.deepEqual(await save(A, first), { ok: true });
  fail = false;
  // 中身が同じ時は残さない
  assert.deepEqual(await save(A, changed(first, 'd1', { description: '2 回目' })), { ok: true });
  assert.deepEqual(p.kept(), []);
  fail = true;
  assert.deepEqual(await save(A, changed(first, 'd1', { description: '3 回目' })), { ok: true });
  fail = false;
  await otherPcWrites(p);
  const r = await save(A, changed(first, 'd1', { description: '4 回目' }));
  assert.equal(r.ok, true);
  assert.equal(p.kept('other').length, 1, 'ほかのパソコンの内容を残す');
  assert.equal(p.read(r.replaced.file).designs[1].name, 'ほかのパソコンが変更した名前');
});

// ── 画面 ──
const tick = () => new Promise((r) => setTimeout(r, 40));
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const NOTICE = 'ほかのパソコンが保存した内容を、このパソコンの保存で置き換えました。置き換える前の内容は残しています。';
const START_NOTICE = '保存データを置き換えた時に残した内容があります。どちらの内容を使用するかを、まだ選んでいません。';
const DL_INFO = { ok: true, dir: 'x:\\共有\\データ', isDefault: false, defaultDir: 'y', designsBytes: 1, materials: { files: 0, bytes: 0 }, total: { files: 1, bytes: 1 }, up: { show: false } };
// pc（main）につないだページを開く
async function openPage(t, pc, more = {}) {
  const calls = [];
  const app = bootApp({ storage: pc, dataLocationAPI: { info: async () => DL_INFO, onProgress() {} } });
  Object.assign(app.window.storageAPI, {
    replacedInfo: (n) => pc.ipc('storage:replacedInfo', n),
    replacedList: () => pc.ipc('storage:replacedList'),
    keepReplaced: (n) => { calls.push(['keep', n]); return pc.ipc('storage:replacedKeep', n); },
    switchReplaced: async (n) => { calls.push(['switch', n]); return more.switched || pc.ipc('storage:replacedSwitch', n); },
  });
  const api = await app.api();
  t.after(async () => { await api.store.whenSaved().catch(() => {}); await tick(); app.close(); });
  const $ = (s) => app.document.querySelector(s);
  const press = async (s) => { $(s).click(); await tick(); await tick(); };
  return { app, api, $, press, calls, banner: $('#banner') };
}
const head = (a) => [...a.$('#dialog-root .rep-cmp thead tr').children].map(text);
const buttons = (a) => [text(a.$('[data-dlg="ok"]')), text(a.$('[data-dlg="cancel"]'))];

test('4: 起動した時に、選んでいない残したファイルを帯で知らせる。［今の保存データのままにする］で、名前を変えて、次から知らせない', async (t) => {
  const { p, replaced } = await replacedOnce(t);
  const B = launch(p.root, 'pcB', p.share); // 置き換えられた側のパソコンでも、同じ通知
  const a = await openPage(t, B);
  assert.equal(a.banner.hidden, false);
  assert.equal(a.banner.textContent, START_NOTICE);
  assert.equal(a.$('#banner .banner-btn').getAttribute('aria-label'), '内容を確認する…');
  await a.press('#banner .banner-btn');
  assert.equal(text(a.$('#dialog-root .modal h2')), '置き換える前の内容');
  assert.deepEqual(head(a), ['', '今の保存データ', '置き換える前の内容（残したファイル）']);
  assert.deepEqual(buttons(a), ['置き換える前の内容に切り替える', '今の保存データのままにする'], '肯定が左、取りやめが右');
  assert.equal(a.app.document.activeElement, a.$('[data-dlg="cancel"]'));
  await a.press('[data-dlg="cancel"]');
  await tick();
  assert.deepEqual(a.calls, [['keep', replaced.file]]);
  assert.equal(a.banner.hidden, true);
  assert.deepEqual(p.kept(), [`${replaced.file}.checked`]);
  assert.equal(a.$('#toast').textContent, `今の保存データのままにしました。置き換える前の内容は、データの保存先の ${replaced.file}.checked に残しています。`);
  const again = await openPage(t, launch(p.root, 'pcA', p.share));
  assert.equal(again.banner.hidden, true, '選んだ後は、どのパソコンでも知らせない');
});

test('4: 保存の失敗の帯が通知を置き換えた後、保存が直った時に、選んでいない通知を出し直す', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const a = await openPage(t, A);
  await otherPcWrites(p);
  a.api.actions.renameDesign('d1', '顧客管理（A が変更）');
  await a.api.store.whenSaved(); await A.whenIdle(); await tick();
  assert.equal(a.banner.textContent, NOTICE);
  // 保存の失敗（帯の文を置き換える）
  const real = a.app.window.storageAPI.save;
  a.app.window.storageAPI.save = async () => ({ ok: false, error: 'EIO: i/o error' });
  a.api.actions.renameDesign('d1', '顧客管理（失敗する保存）');
  await a.api.store.whenSaved().catch(() => {}); await tick();
  assert.match(a.banner.textContent, /^ファイルへの保存に失敗しました/);
  assert.equal(a.$('#banner .banner-btn'), null);
  a.app.errors.length = 0;
  // 次の保存が成功した時
  a.app.window.storageAPI.save = real;
  a.api.actions.renameDesign('d1', '顧客管理（直った保存）');
  await a.api.store.whenSaved(); await A.whenIdle(); await tick();
  assert.equal(a.banner.hidden, false, '通知を出し直す');
  assert.equal(a.banner.textContent, NOTICE);
  assert.ok(a.$('#banner .banner-btn'));
  // main が書き直した時（storage:recovered）も同じ
  a.app.window.storageAPI.save = async () => ({ ok: false, error: 'EIO: i/o error' });
  a.api.actions.renameDesign('d1', '顧客管理（失敗する保存 2）');
  await a.api.store.whenSaved().catch(() => {}); await tick();
  a.app.errors.length = 0;
  a.app.window.storageAPI.save = real;
  a.api.onSaveRecovered(null);
  assert.equal(a.banner.textContent, NOTICE);
  assert.ok(a.$('#banner .banner-btn'));
});

test('2: 帯の通知を表示している間に、もう一度置き換えた時は、文を出し直さず、新しい残したファイルを指す', async (t) => {
  const p = place(t);
  const A = launch(p.root, 'pcA', p.share);
  const a = await openPage(t, A);
  await otherPcWrites(p, '1 回目');
  a.api.actions.renameDesign('d1', '顧客管理 1');
  await a.api.store.whenSaved(); await A.whenIdle(); await tick();
  await sleep(1100); // 残したファイルの名前は秒単位
  await otherPcWrites(p, '2 回目');
  a.api.actions.renameDesign('d1', '顧客管理 2');
  await a.api.store.whenSaved(); await A.whenIdle(); await tick();
  assert.equal(p.kept('other').length, 2);
  assert.equal(a.banner.textContent, NOTICE, '文は 1 回だけ');
  assert.equal(a.app.document.querySelectorAll('#banner .banner-btn').length, 1);
  await a.press('#banner .banner-btn');
  assert.match(text(a.$('#dialog-root .modal')), new RegExp(`残したファイル: ${p.kept('other')[1].replace(/[.]/g, '\\.')}（`), '新しい方を比べる');
  assert.match(text(a.$('#dialog-root .modal')), /2 回目/);
});

test('4: ウィンドウ「データの保存先」に、残したファイルがある時だけ、件数とボタンを表示し、比べるウィンドウを開く。切り替える前の内容に戻せる', async (t) => {
  // 残したファイルがない時
  const none = place(t);
  const n = await openPage(t, launch(none.root, 'pcA', none.share));
  n.api.runCommand('dataLocation');
  await tick(); await tick();
  assert.equal(text(n.$('#dialog-root .modal h2')), 'データの保存先');
  assert.equal(n.$('[data-dl-kept]'), null);
  assert.ok(!text(n.$('#dialog-root .modal')).includes('置き換える前の内容'));

  // 切り替えた後（残っているのは、切り替える前の内容）
  const { p, A, mine, replaced } = await replacedOnce(t);
  const sw = await A.ipc('storage:replacedSwitch', replaced.file);
  const a = await openPage(t, launch(p.root, 'pcA', p.share), { switched: { ok: true, kept: 'designs.json.other-20261231T053200.checked' } });
  assert.equal(a.banner.hidden, true);
  a.api.runCommand('dataLocation');
  await tick(); await tick();
  const row = [...a.app.document.querySelectorAll('#dialog-root .dl-table tr')].map((tr) => [...tr.children].map(text)).find((r) => r[0] === '置き換える前の内容');
  assert.match(row[1], /^1 件/);
  assert.match(row[1], /新しい 10 件まで残し、30 日を過ぎたファイルは、新しい 3 件を除いて、自動で削除します。/);
  assert.equal(text(a.$('[data-dl-kept]')), 'ほかのパソコンが保存した内容を確認する…');
  await a.press('[data-dl-kept]');
  await tick();
  assert.equal(text(a.$('#dialog-root .modal h2')), '切り替える前の内容');
  assert.deepEqual(head(a), ['', '今の保存データ', '切り替える前の内容（残したファイル）']);
  assert.deepEqual(buttons(a), ['切り替える前の内容に戻す', '今の保存データのままにする']);
  assert.match(text(a.$('#dialog-root .modal')), new RegExp(`残したファイル: ${sw.kept.replace(/[.]/g, '\\.')}（`));
  // 6: 時刻は現地の時刻（残したファイルの更新日時）
  const local = (ms) => { const d = new Date(ms); const f = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${f(d.getMonth() + 1)}-${f(d.getDate())} ${f(d.getHours())}:${f(d.getMinutes())}`; };
  const times = [...a.$('#dialog-root .rep-cmp tbody tr').children].map(text);
  assert.deepEqual(times, ['最後に保存した時刻', local(fs.statSync(p.file).mtimeMs), local(fs.statSync(path.join(p.share, sw.kept)).mtimeMs)]);
  await a.press('[data-dlg="ok"]');
  assert.deepEqual(a.calls, [['switch', sw.kept]]);
  assert.match(text(a.$('#dl-progress')), /今の保存データを designs\.json\.other-20261231T053200\.checked として残しました。モックイメージメーカーを再起動します…/);
  assert.equal(mine.designs[0].description, 'A が変更した説明');

  // 残したファイル（選んだ後）を、ウィンドウ「データの保存先」から比べ直す。取りやめても、名前を変えない
  const c = await replacedOnce(t);
  const checked = (await c.A.ipc('storage:replacedKeep', c.replaced.file)).file;
  const b = await openPage(t, launch(c.p.root, 'pcA', c.p.share));
  b.api.runCommand('dataLocation');
  await tick(); await tick();
  await b.press('[data-dl-kept]');
  await tick();
  assert.deepEqual(head(b), ['', '今の保存データ', '置き換える前の内容（残したファイル）']);
  await b.press('[data-dlg="cancel"]');
  assert.deepEqual(b.calls, []);
  assert.deepEqual(c.p.kept(), [checked]);
});
