'use strict';
// v2.2.3 の点検の指摘（重要 1・重要 3・中 5・低 7）の直しの試験。
//  - 重要 1: データの保存先が消えた時に、出力の書き込みがデータの保存先のフォルダを作り直さない
//  - 重要 3: データの保存先の直下に、同じ名前の利用者のフォルダがある時は、そこへ書かずに「名前 (2)」にする
//  - 中 5: ほかのパソコンがデータの保存先を使っている時は、手動の整理も断る。書き込み途中の一時ファイルは整理しない
//  - 低 7: 自動の整理で、移した物がなく、前回と同じ物だけが残った時は、起動のたびに知らせない
// Electron を起動せず、app と ipcMain を差し替えて受け口を直接呼ぶ。一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const D = require('../data-ai-output');
const U = require('../data-in-use');
const { applyInbox } = require('../ai-output-inbox');
const { planOrganize } = require('../ai-output-organize');
const { readFolderList, addFolders } = require('../ai-output-folders');
const { createOutputWriter } = require('../ai-output-files');
const { initDataLocation } = require('../data-location-main');
const { createRenderFinisher } = require('../automation-render');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const PLACE = 'kintone_営業アプリ';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
const exists = (p) => fs.existsSync(p);
const entry = (id, name, app, output) => ({ name: `${name}.${output}`, place: { system: 'kintone', app }, source: { kind: 'design', id, output } });
const CATALOG = [entry('d1', '商談', '営業アプリ', 'pdf'), entry('d2', '顧客', '営業アプリ', 'html')];
const RENDER = { kind: 'files', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'design', id: 'd1', output: 'html' }, files: [{ name: '商談.html', text: 'new' }] };
const pc = (host) => ({ host, user: `user-${host}`, pid: 4321, appVersion: '2.2.2', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });

// データの保存先（既定の場所でない）を作る
function setup(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v223-review-'));
  t.after(() => F.removeFolder(root));
  const userData = path.join(root, 'userData');
  const documentsDir = path.join(root, 'documents');
  const dataDir = path.join(root, 'server', 'share', '共有データ');
  write(path.join(dataDir, 'designs.json'), '{"schemaVersion":4}');
  L.writeLocation(userData, { dir: dataDir });
  const place = { userData, dataDir, documentsDir };
  const app = { getPath: (n) => ({ userData, documents: documentsDir })[n], isPackaged: true };
  const start = () => {
    const handlers = {};
    const storage = { dataDir: () => L.dataDirOf(userData), freeze() {}, unfreeze() {}, whenIdle: async () => {}, hasUnsaved: () => false };
    initDataLocation({ app, ipcMain: { handle: (n, f) => { handlers[n] = f; } }, storage, holder: { stop: async () => {} }, headless: true, restart() {} });
    return (n, req) => handlers[n]({ sender: { isDestroyed: () => false, send() {} } }, req);
  };
  const output = () => createRenderFinisher({ app, renderer: {} }).finish({ ok: true, result: {}, render: RENDER });
  return { root, place, start, output, userData, dataDir, inbox: D.inboxDirOf(place) };
}

test('重要 1: データの保存先を移動か削除した後は、上のフォルダがあっても、データの保存先を作り直さずに出力を断る', async (t) => {
  const s = setup(t);
  assert.equal(await D.isOutputReachable(s.place, s.dataDir), true);
  assert.equal((await s.output()).ok, true);
  fs.renameSync(s.dataDir, path.join(path.dirname(s.dataDir), '移動した'));
  assert.equal(await D.isOutputReachable(s.place, s.dataDir), false, '上のフォルダで代用しない');
  const r = await s.output();
  assert.equal(r.ok, false);
  assert.match(r.error.message, /^データの保存先（.*）が見つからないため、ファイルを出力していません。/);
  assert.equal(exists(s.dataDir), false, 'データの保存先を作り直さない');
  const text = await D.unreachableText(s.dataDir, s.place);
  assert.match(text.state, /^データの保存先（.*）が見つかりません$/);
});

test('重要 1: フォルダがあっても designs.json がない時は書かない。保存の途中（本体を .bak へ回した間）は書ける', async (t) => {
  const s = setup(t);
  fs.renameSync(path.join(s.dataDir, 'designs.json'), path.join(s.dataDir, 'designs.json.bak'));
  assert.equal(await D.isOutputReachable(s.place, s.dataDir), true, '.bak がある時は、保存の途中とみなす');
  fs.unlinkSync(path.join(s.dataDir, 'designs.json.bak'));
  assert.equal(await D.isOutputReachable(s.place, s.dataDir), false);
  assert.equal((await s.output()).ok, false);
});

test('重要 3: 同じ名前の利用者のフォルダがある時は、AI の出力を「名前 (2)」に書き、利用者のフォルダを一覧に載せない', async (t) => {
  const s = setup(t);
  write(path.join(s.dataDir, PLACE, '利用者の資料.txt'), 'mine');
  const r = await s.output();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.result.folder, path.join(s.dataDir, `${PLACE} (2)`));
  assert.equal(read(path.join(s.dataDir, `${PLACE} (2)`, '商談.html')), 'new');
  assert.deepEqual(fs.readdirSync(path.join(s.dataDir, PLACE)), ['利用者の資料.txt'], '利用者のフォルダに書かない');
  assert.deepEqual(await readFolderList(s.dataDir), [`${PLACE} (2)`]);
  // 2 回目の出力も同じ「(2)」に書き、前のファイルを「旧版」へ移す
  const again = await s.output();
  assert.equal(again.result.folder, path.join(s.dataDir, `${PLACE} (2)`));
  assert.equal(fs.readdirSync(path.join(s.dataDir, `${PLACE} (2)`, '旧版')).length, 1);
});

test('重要 3: 一覧に載っているフォルダと、記録ファイルのあるフォルダは、アプリの出力フォルダとして使う', async (t) => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.dataDir, PLACE));
  await addFolders(s.dataDir, [PLACE]);
  assert.equal((await s.output()).result.folder, path.join(s.dataDir, PLACE));
  const other = 'kintone_顧客アプリ';
  await createOutputWriter(s.dataDir, entry('d3', '顧客', '顧客アプリ', 'pdf')).write('顧客.pdf', Buffer.from('p'), 'x'); // 記録ファイルだけがあるフォルダ
  assert.equal(await D.appFolderName(s.dataDir, other), other);
});

test('重要 3: 整理でも、同じ名前の利用者のフォルダには移さず、「名前 (2)」へ移す', async (t) => {
  const s = setup(t);
  write(path.join(s.dataDir, PLACE, '利用者の資料.txt'), 'mine');
  write(path.join(s.inbox, PLACE, '見積.pdf'), '前の出力');
  write(path.join(s.inbox, '顧客.html'), 'html');
  const r = await applyInbox({ root: s.dataDir, inbox: s.inbox, catalog: CATALOG });
  assert.deepEqual([r.merged, r.latest, r.failed.length, r.left.length, r.removed], [1, 1, 0, 0, true]);
  assert.deepEqual(fs.readdirSync(path.join(s.dataDir, PLACE)), ['利用者の資料.txt'], '利用者のフォルダに書かない');
  assert.equal(read(path.join(s.dataDir, `${PLACE} (2)`, '見積.pdf')), '前の出力');
  assert.equal(read(path.join(s.dataDir, `${PLACE} (2)`, '顧客.html')), 'html');
  assert.deepEqual(await readFolderList(s.dataDir), [`${PLACE} (2)`]);
});

test('中 5: ほかのパソコンがデータの保存先を使っている時は、［出力ファイルを整理する…］も断り、何も動かさない', async (t) => {
  const s = setup(t);
  write(path.join(s.inbox, '顧客.html'), 'html');
  const ipc = s.start();
  const ok = await ipc('dataLocation:organizePlan', { catalog: CATALOG });
  assert.equal(ok.ok, true, '使っていない時は一覧を作る');
  await U.writeMark(s.dataDir, pc('PC-B'));
  const r = await ipc('dataLocation:organize');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'in_use');
  assert.match(r.error.message, /ほかのパソコン（PC-B）がデータの保存先を使っているため/);
  const plan = await ipc('dataLocation:organizePlan', { catalog: CATALOG });
  assert.equal(plan.ok, false);
  assert.equal(plan.error.code, 'in_use');
  assert.equal(read(path.join(s.inbox, '顧客.html')), 'html', '何も動かさない');
});

test('中 5: 書き込み途中の一時ファイル（.mim-output-*.tmp）は、整理の一覧に入れない', async (t) => {
  const s = setup(t);
  write(path.join(s.inbox, '.mim-output-1234-abcd.tmp'), '書き込み途中');
  write(path.join(s.inbox, '顧客.html'), 'html');
  const plan = await planOrganize({ root: s.dataDir, looseRoot: s.inbox, catalog: CATALOG });
  const names = [...plan.folders.flatMap((f) => f.files.map((x) => x.name)), ...plan.left.map((x) => x.name)];
  assert.deepEqual(names, ['顧客.html']);
});

test('低 7: 自動の整理で、移した物がなく、前回と同じ物だけが残った時は知らせない。残った物が変わった時は、また知らせる', async (t) => {
  const s = setup(t);
  write(path.join(s.inbox, 'メモ.txt'), '判別できない');
  const ipc = s.start();
  const first = await ipc('dataLocation:organizeAuto', { catalog: CATALOG });
  assert.match(first.notice, /移せなかったファイル 1 件は/);
  assert.equal((await ipc('dataLocation:organizeAuto', { catalog: CATALOG })).notice, null, '2 回目の起動では知らせない');
  write(path.join(s.inbox, '別のメモ.txt'), '判別できない');
  assert.match((await ipc('dataLocation:organizeAuto', { catalog: CATALOG })).notice, /移せなかったファイル 2 件は/);
  write(path.join(s.inbox, '顧客.html'), 'html');
  const moved = await ipc('dataLocation:organizeAuto', { catalog: CATALOG });
  assert.match(moved.notice, /出力ファイル 1 件を/, '移した物がある時は知らせる');
});
