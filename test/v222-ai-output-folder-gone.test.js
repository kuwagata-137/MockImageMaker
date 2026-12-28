'use strict';
// AI の出力の保存先が移動か削除された時に、前の場所にフォルダを作り直さないこと、設定と記録を読めない時に失わないことの試験（v2.2.2）。
// Electron を起動せず、app と ipcMain を差し替えて受け口を直接呼ぶ。一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const D = require('../data-ai-output');
const A = require('../data-ai-location');
const R = require('../ai-output-record');
const { initAiLocation } = require('../data-ai-location-main');
const { createRenderFinisher } = require('../automation-render');
const { readFolderList } = require('../ai-output-folders');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
const RENDER = { kind: 'files', place: { system: 'kintone', app: '商談アプリ' }, source: { kind: 'design', id: 'd1', output: 'html' }, files: [{ name: '商談.html', text: 'new' }] };

function setup(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-ai-gone-'));
  t.after(() => F.removeFolder(root));
  const place = { userData: path.join(root, 'userData'), dataDir: path.join(root, '共有', 'データ'), documentsDir: path.join(root, 'documents') };
  fs.mkdirSync(place.dataDir, { recursive: true });
  // データの保存先には、画面設計のデータ（designs.json）がある（v2.2.3 の点検の指摘 重要 1 から、ない保存先には出力しない）
  fs.writeFileSync(path.join(place.dataDir, 'designs.json'), '{"schemaVersion":4}');
  L.writeLocation(place.userData, { dir: place.dataDir });
  const app = { getPath: (n) => ({ userData: place.userData, documents: place.documentsDir })[n], isPackaged: true };
  const output = () => createRenderFinisher({ app, renderer: {} }).finish({ ok: true, result: {}, render: RENDER });
  const handlers = {};
  initAiLocation({
    ipcMain: { handle: (n, f) => { handlers[n] = f; } },
    userData: place.userData,
    placeOf: () => place,
    docsAi: () => D.documentsAiDir(place.documentsDir),
    askFolder: async () => null,
    exclusive: (_what, task) => task(),
    progressTo: () => () => {},
    guarded: (task) => task().catch((err) => ({ ok: false, error: { code: err.code, message: err.message } })),
  });
  // v2.2.2 で別に選んだ状態を作る（v2.2.2 は、選んだ時に「AI の出力」のフォルダを作っていた。
  // v2.2.3 の changeAiDir は、出力がない時に、確かめのために作った空のフォルダを残さないため、試験の側で作る）
  const choose = async (chosen) => {
    const plan = await A.checkAiTarget(place, { chosen });
    const r = await A.changeAiDir(place, plan);
    fs.mkdirSync(plan.target, { recursive: true });
    return r;
  };
  return { root, place, output, choose, ipc: (n, req) => handlers[n]({}, req) };
}

test('別に選んだ AI の出力の保存先を移動した後は、前の場所にフォルダを作り直さずに断る。移動した場所を選び直すと、続きから出力できる', async (t) => {
  const s = setup(t);
  const parent = path.join(s.root, '外');
  fs.mkdirSync(parent);
  await s.choose(parent);
  const dir = path.join(parent, 'AI の出力');
  assert.equal((await s.output()).ok, true, '選んだ後の初めての出力は書ける');
  const moved = path.join(s.root, '移動先', 'AI の出力');
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(dir, moved);

  const r = await s.output();
  assert.equal(r.ok, false);
  assert.match(r.error.message, /^AI の出力の保存先（.*）が見つからないため、ファイルを出力していません。/);
  assert.match(r.error.message, /移動したか削除した/);
  assert.match((await s.ipc('dataLocation:organizePlan', { catalog: [] })).error.message, /が見つかりません/);
  write(path.join(D.documentsAiDir(s.place.documentsDir), 'a.pdf'), 'A');
  assert.match((await s.ipc('dataLocation:moveAi')).error.message, /が見つかりません/);
  assert.equal(read(path.join(D.documentsAiDir(s.place.documentsDir), 'a.pdf')), 'A');
  assert.deepEqual(fs.readdirSync(parent), [], '前の場所に作り直さない');

  await s.choose(moved);
  const again = await s.output();
  assert.equal(again.result.folder, path.join(moved, 'kintone_商談アプリ'));
  assert.deepEqual(fs.readdirSync(parent), []);
});

test('別に選んでいない保存先では、初めての出力で「AI の出力」を作らず、データの保存先の直下にアプリごとのフォルダを作る', async (t) => {
  const s = setup(t);
  const r = await s.output();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.result.folder, path.join(s.place.dataDir, 'kintone_商談アプリ'));
  assert.equal(read(path.join(r.result.folder, '商談.html')), 'new');
  assert.equal(fs.existsSync(path.join(s.place.dataDir, 'AI の出力')), false, '「AI の出力」を作らない');
  assert.deepEqual(await readFolderList(s.place.dataDir), ['kintone_商談アプリ'], 'データの保存先の直下の一覧ファイルに、作ったフォルダを書く');
});

test('保存先を変更する時に設定ファイルを読めない場合は、設定を書き換えず、データの保存先の設定を失わない', async (t) => {
  const s = setup(t);
  const parent = path.join(s.root, '外');
  fs.mkdirSync(parent);
  const plan = await A.checkAiTarget(s.place, { chosen: parent });
  const file = L.locationFile(s.place.userData);
  fs.writeFileSync(file, '{壊れた');
  await assert.rejects(A.changeAiDir(s.place, plan), (err) => err.code === 'unreadable' && /設定ファイルを読み込めない/.test(err.message));
  assert.equal(read(file), '{壊れた');
  assert.deepEqual(fs.readdirSync(parent), [], 'フォルダを作らない');
});

test('コピーしている間に設定ファイルを読めなくなった場合も、設定を書き換えず、前の出力を残す', async (t) => {
  const s = setup(t);
  const old = path.join(s.place.dataDir, 'AI の出力', 'a.pdf');
  write(old, 'A');
  const parent = path.join(s.root, '外');
  fs.mkdirSync(parent);
  const plan = await A.checkAiTarget(s.place, { chosen: parent });
  const file = L.locationFile(s.place.userData);
  await assert.rejects(A.changeAiDir(s.place, plan, () => fs.writeFileSync(file, '{壊れた')), (err) => err.code === 'unreadable');
  assert.equal(read(file), '{壊れた');
  assert.equal(read(old), 'A');
});

test('AI の出力を移す時、読めない記録（新しい版の記録）を削除せず、移した先に残す', async (t) => {
  const s = setup(t);
  const record = JSON.stringify({ version: 99, files: [] });
  const from = path.join(s.root, '元');
  const to = path.join(s.root, '先');
  for (const app of ['記録なし', '記録あり']) {
    write(path.join(from, app, 'a.pdf'), 'A');
    write(path.join(from, app, R.RECORD_FILE), record);
  }
  const own = JSON.stringify({ version: 1, files: [] });
  write(path.join(to, '記録あり', R.RECORD_FILE), own);
  assert.equal((await D.moveAiOutput({ from, to })).removed, true);
  assert.equal(read(path.join(to, '記録なし', R.RECORD_FILE)), record);
  assert.equal(read(path.join(to, '記録あり', R.RECORD_FILE)), own, '移した先の記録を上書きしない');
  assert.equal(read(path.join(to, '記録あり', 'output-records (2).json')), record);
});
