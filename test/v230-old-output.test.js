'use strict';
// v2.3.0 段階 5: 「旧版」フォルダの保存期限（自動の削除）と、［旧版を削除する…］。一時フォルダ（.devdata/test-tmp）と架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const L = require('../data-location');
const R = require('../ai-output-record');
const { writeOutputFile } = require('../ai-output-files');
const { KEEP_COUNT, KEEP_MS, listOld, removeOld } = require('../ai-output-old');
const { addFolders } = require('../ai-output-folders');
const { initDataLocation } = require('../data-location-main');
const { bootApp, createMainStorage } = require('./harness');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v230-old-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const oldDir = (dir) => path.join(dir, '旧版');
const olds = (dir) => (fs.existsSync(oldDir(dir)) ? fs.readdirSync(oldDir(dir)).sort() : []);
const texts = (dir) => olds(dir).map((n) => fs.readFileSync(path.join(oldDir(dir), n), 'utf8')).sort();
const out = (dir, text, opt = {}) => writeOutputFile(dir, opt.name || '商談.html', text, { source: 'design:d1:html', ...opt });
// 記録の「旧版」へ移した日時を、期限の前後にずらす（days は今から何日前か。index は記録の並び）
async function setMoved(dir, daysOf) {
  await R.updateRecord(dir, (r) => r.old.forEach((e, i) => { e.movedAt = new Date(Date.now() - daysOf(i) * 86400000).toISOString(); }));
}
async function makeOlds(dir, count, opt) {
  for (let i = 0; i <= count; i += 1) await out(dir, `版${i}`, opt); // 最後が最新版。「旧版」は count 件
}

test('自動の削除: 新しい 3 件と、30 日以内の物を残し、期限を過ぎた 4 件目からを、次の出力の時に削除する', async (t) => {
  assert.deepEqual([KEEP_COUNT, KEEP_MS], [3, 30 * 86400000]);
  const dir = tmpDir(t);
  await makeOlds(dir, 6);
  assert.equal((await R.readRecord(dir)).old.length, 6);
  await setMoved(dir, (i) => 29 - i); // 全部 30 日以内
  await out(dir, '版7');
  assert.equal(olds(dir).length, 7);
  await setMoved(dir, (i) => (i < 2 ? 31 : 29)); // 期限を過ぎたのは、版0 と版1
  await out(dir, '版8');
  assert.deepEqual(texts(dir), ['版2', '版3', '版4', '版5', '版6', '版7']);
  await setMoved(dir, (i) => 100 - i); // 全部期限を過ぎた。新しく移す版8 を含めて 3 件を残す
  await out(dir, '版9');
  assert.deepEqual(texts(dir), ['版6', '版7', '版8']);
  assert.deepEqual((await R.readRecord(dir)).old.map((e) => e.name).sort(), olds(dir));
  assert.equal(fs.readFileSync(path.join(dir, '商談.html'), 'utf8'), '版9');
});

test('自動の削除: 出力元（画面設計・形式・画面）ごとに 3 件を残す', async (t) => {
  const dir = tmpDir(t);
  await makeOlds(dir, 3);
  await makeOlds(dir, 3, { name: '別.html', source: 'design:d2:html' });
  await makeOlds(dir, 3, { name: '画面.png', source: 'design:d1:png', part: 's1' });
  await setMoved(dir, () => 90);
  await out(dir, '新');
  assert.equal(olds(dir).filter((n) => n.startsWith('商談_')).length, 3);
  assert.equal(olds(dir).length, 9);
});

test('自動の削除: 記録のないファイル・書き換えたファイル・日時を読めない記録のファイルは、削除しない', async (t) => {
  const dir = tmpDir(t);
  await makeOlds(dir, 7);
  fs.writeFileSync(path.join(oldDir(dir), '商談_20200101-000000.html'), '今までの旧版');
  fs.writeFileSync(path.join(oldDir(dir), '提出.docx'), '利用者');
  const { old } = await R.readRecord(dir);
  fs.writeFileSync(path.join(oldDir(dir), old[0].name), '書き換えた');
  await setMoved(dir, (i) => 90 - i);
  await R.updateRecord(dir, (r) => { r.old[1].movedAt = 'x'; });
  await out(dir, '新');
  const left = texts(dir);
  for (const x of ['今までの旧版', '利用者', '書き換えた', '版1', '版7']) assert.ok(left.includes(x), `${x}: ${left}`);
  assert.ok(!left.includes('版2') && !left.includes('版3'));
  assert.equal((await R.readRecord(dir)).old.some((e) => e.name === old[0].name), false);
});

test('自動の削除: 削除できない時も出力を続け、記録を残して、次の出力の時に削除する', async (t) => {
  const dir = tmpDir(t);
  await makeOlds(dir, 5);
  await setMoved(dir, (i) => 90 - i);
  const target = path.join(oldDir(dir), (await R.readRecord(dir)).old[0].name);
  const real = fs.promises.unlink;
  const warn = console.warn;
  t.after(() => { fs.promises.unlink = real; console.warn = warn; });
  console.warn = () => {};
  fs.promises.unlink = async (p) => { if (p === target) throw Object.assign(new Error('使用中'), { code: 'EACCES' }); return real(p); };
  await out(dir, '新');
  assert.equal(fs.readFileSync(path.join(dir, '商談.html'), 'utf8'), '新');
  assert.ok(fs.existsSync(target));
  assert.ok((await R.readRecord(dir)).old.some((e) => e.name === path.basename(target)));
  fs.promises.unlink = real;
  await out(dir, '新 2');
  assert.equal(fs.existsSync(target), false);
  assert.equal(olds(dir).length, 3);
});

test('リンクの「旧版」フォルダの中は、一覧にも入れず、削除もしない', async (t) => {
  const root = tmpDir(t);
  const [dir, outside] = [path.join(root, 'kintone_営業'), path.join(root, '外')];
  await makeOlds(dir, 5);
  await setMoved(dir, () => 90);
  const listed = await listOld(root);
  assert.equal(listed[0].files.length, 5);
  fs.renameSync(oldDir(dir), outside);
  fs.symlinkSync(outside, oldDir(dir), 'junction');
  const warn = console.warn;
  t.after(() => { console.warn = warn; });
  console.warn = () => {};
  await out(dir, '新');
  assert.deepEqual(await listOld(root), []);
  assert.equal((await removeOld(root, listed)).files, 0);
  assert.equal(fs.readdirSync(outside).length, 5);
});

// データの保存先と、受け口を用意する
async function setup(t) {
  const root = tmpDir(t);
  const [userData, dataDir] = [path.join(root, 'userData'), path.join(root, '共有')];
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'designs.json'), '{"schemaVersion":5}');
  L.writeLocation(userData, { dir: dataDir });
  const dir = path.join(dataDir, 'kintone_営業');
  await makeOlds(dir, 4);
  await makeOlds(path.join(dataDir, 'kintone_経理'), 2);
  await addFolders(dataDir, ['kintone_営業']);
  fs.writeFileSync(path.join(oldDir(dir), '提出.docx'), '利用者');
  fs.mkdirSync(path.join(dataDir, '利用者のフォルダ', '旧版'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, '利用者のフォルダ', '旧版', 'a_20260101-000000.pdf'), '利用者');
  const h = {};
  const app = { getPath: (n) => ({ userData, documents: path.join(root, 'documents') })[n], isPackaged: true };
  const storage = { dataDir: () => dataDir, freeze() {}, unfreeze() {}, whenIdle: async () => {}, hasUnsaved: () => false };
  initDataLocation({ app, ipcMain: { handle: (n, f) => { h[n] = f; } }, storage, holder: { stop: async () => {} }, headless: true, restart() {} });
  return { dataDir, dir, ipc: (n, req) => h[`dataLocation:${n}`]({ sender: { isDestroyed: () => false, send() {} } }, req) };
}

test('手動の削除: 選んだフォルダの、日時付きの名前のファイルだけを削除する。一覧は 1 回だけ使える', async (t) => {
  const { dataDir, dir, ipc } = await setup(t);
  assert.equal((await ipc('info')).ai.old.files, 6);
  assert.equal((await ipc('removeOld', { folders: ['kintone_営業'] })).error.code, 'no_target');
  const plan = await ipc('oldPlan');
  assert.deepEqual(plan.folders.map((f) => [f.folder, f.files.length, f.others]), [['kintone_営業', 4, 1], ['kintone_経理', 2, 0]]);
  const changed = plan.folders[0].files[0].name;
  fs.writeFileSync(path.join(oldDir(dir), changed), '一覧の後に書き換えた');
  const r = await ipc('removeOld', { folders: ['kintone_営業', '利用者のフォルダ', '..'] });
  assert.deepEqual([r.ok, r.files, r.failed.length], [true, 3, 1]);
  assert.match(r.failed[0].reason, /一覧を表示した後に、ファイルが変わったため/);
  assert.deepEqual(olds(dir), [changed, '提出.docx'].sort());
  assert.deepEqual((await R.readRecord(dir)).old.map((e) => e.name), [changed]);
  assert.equal(fs.readFileSync(path.join(dir, '商談.html'), 'utf8'), '版4', '最新版は残す');
  assert.equal(olds(path.join(dataDir, 'kintone_経理')).length, 2);
  assert.equal(olds(path.join(dataDir, '利用者のフォルダ')).length, 1);
  assert.equal((await ipc('removeOld', { folders: ['kintone_経理'] })).error.code, 'no_target');
  await ipc('oldPlan');
  assert.equal((await ipc('removeOld', { folders: ['kintone_経理'] })).files, 2);
  assert.equal(fs.existsSync(oldDir(path.join(dataDir, 'kintone_経理'))), false, '空になった「旧版」を削除する');
});

// ── 画面 ──
const tick = () => new Promise((r) => setTimeout(r, 40));
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const file = (name, size) => ({ name, size, mtimeMs: Date.UTC(2026, 11, 1) });
const PLAN = { ok: true, root: 'x', folders: [
  { folder: 'kintone_<営業>', files: [file('商談_20261201-100000.html', 2048), file('商談_20261130-100000.html', 1024)], others: 1 },
  { folder: 'kintone_経理', files: [file('請求_20261201-100000.pdf', 1024)], others: 0 },
  { folder: 'kintone_総務', files: [], others: 2 }] };
async function openOld(t, { plan = PLAN, removed = { ok: true, files: 2, bytes: 3072, failed: [] }, old = { files: 3, bytes: 4096 } } = {}) {
  const calls = [];
  const info = { ok: true, dir: 'x', isDefault: false, defaultDir: 'y', designsBytes: 1, materials: { files: 0, bytes: 0 }, total: { files: 1, bytes: 1 }, ai: { dir: 'x', files: 5, bytes: 9000, loose: 0, inbox: 'z', old } };
  const app = bootApp({ storage: createMainStorage(), dataLocationAPI: { info: async () => info, onProgress() {}, oldPlan: async () => plan, removeOld: async (f) => { calls.push(JSON.parse(JSON.stringify(f))); return removed; } } });
  t.after(() => app.close());
  const T = await app.api();
  const $ = (s) => app.document.querySelector(s);
  T.runCommand('dataLocation');
  await tick();
  return { app, $, calls, modal: () => text($('#dialog-root .modal')), press: async (s) => { $(s).click(); await tick(); await tick(); } };
}

test('画面: 件数と容量を表示し、フォルダを選ぶまで削除できない。最初のフォーカスは［キャンセル］で、チェックボックスの Enter では削除しない', async (t) => {
  const a = await openOld(t);
  assert.match(a.modal(), /旧版 ?3 件・4\.0 KB/);
  await a.press('[data-dl-old]');
  assert.match(a.modal(), /旧版を削除する.*削除したファイルは、元に戻せません。.*ほかのファイル 3 件は/);
  assert.equal(a.app.document.activeElement, a.$('[data-dlg="cancel"]'));
  const boxes = [...a.app.document.querySelectorAll('[data-old-folder]')];
  assert.deepEqual(boxes.map((b) => [b.dataset.oldFolder, b.checked]), [['kintone_<営業>', false], ['kintone_経理', false]]);
  assert.equal(a.$('[data-dlg="ok"]').disabled, true);
  boxes[0].click();
  assert.match(text(a.$('#dl-old-count')), /2 件・3\.0 KB/);
  assert.equal(a.$('[data-old-all]').indeterminate, true);
  boxes[0].focus();
  boxes[0].dispatchEvent(new a.app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await tick();
  assert.deepEqual(a.calls, []);
  await a.press('[data-dlg="ok"]');
  assert.deepEqual(a.calls, [['kintone_<営業>']]);
  assert.equal(a.$('#dialog-root .modal'), null);
});

test('画面: すべて選ぶ・削除できなかった時の結果・ファイルがない時', async (t) => {
  const a = await openOld(t, { removed: { ok: true, files: 2, bytes: 3072, failed: [{ name: 'kintone_経理\\旧版\\請求.pdf', reason: '使用中' }] } });
  await a.press('[data-dl-old]');
  await a.press('[data-old-all]');
  await a.press('[data-dlg="ok"]');
  assert.deepEqual(a.calls, [['kintone_<営業>', 'kintone_経理']]);
  assert.match(a.modal(), /削除の結果.*2 件（3\.0 KB）を削除しました。次の 1 件.*請求\.pdf ?使用中/);
  const b = await openOld(t, { old: { files: 0, bytes: 0 } });
  assert.equal(b.$('[data-dl-old]').disabled, true);
});
