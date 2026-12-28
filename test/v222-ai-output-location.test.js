'use strict';
// AI の出力の保存先を、データの保存先と別に選ぶ（v2.2.2 のフォルダ作成ルールの見直し。質問 q219 の答え「案A」）の試験。
// v2.2.3 から、別のフォルダは選べない。v2.2.2 で選んだままの設定（aiDir）を既定に戻す処理と、残った設定で動く処理を確かめる。
// Electron を起動せず、app と ipcMain を差し替えて受け口を直接呼ぶ。一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const D = require('../data-ai-output');
const { initDataLocation } = require('../data-location-main');
const { finishCleanup } = require('../data-move');
const { createRenderFinisher } = require('../automation-render');
const Gate = require('../ai-output-gate');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const STATE = '{"schemaVersion":4}';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');

// userData・ドキュメント・データの保存先を作り、受け口を始める。dataDir を省くと既定の場所
function setup(t, { own = true } = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-ai-location-'));
  t.after(() => F.removeFolder(root));
  const userData = path.join(root, 'userData');
  const documentsDir = path.join(root, 'documents');
  const dataDir = own ? path.join(root, '共有', 'データ', 'モックイメージメーカー') : L.defaultDataDir(userData);
  write(path.join(dataDir, 'designs.json'), STATE);
  if (own) L.writeLocation(userData, { dir: dataDir });
  const app = { getPath: (n) => ({ userData, documents: documentsDir })[n], isPackaged: true };
  const start = () => {
    const handlers = {};
    const sent = [];
    const storage = { dataDir: () => L.dataDirOf(userData), freeze() {}, unfreeze() {}, whenIdle: async () => {}, hasUnsaved: () => false };
    initDataLocation({ app, ipcMain: { handle: (n, f) => { handlers[n] = f; } }, storage, holder: { stop: async () => {} }, headless: true, restart() {} });
    const ipc = (n, req) => handlers[n]({ sender: { isDestroyed: () => false, send: (_c, p) => sent.push(p) } }, req);
    return { ipc, sent };
  };
  const pick = (dir) => { process.env.MIM_DATA_FOLDER = dir; };
  t.after(() => { delete process.env.MIM_DATA_FOLDER; });
  const place = { userData, dataDir, documentsDir };
  return { root, app, start, pick, ...place, aiDir: () => D.aiOutputDirOf(place) };
}
const RENDER = { kind: 'files', place: { system: 'kintone', app: '商談アプリ' }, source: { kind: 'design', id: 'd1', output: 'html' }, files: [{ name: '商談.html', text: 'new' }] };
const output = (app) => createRenderFinisher({ app, renderer: {} }).finish({ ok: true, result: {}, render: RENDER });

test('v2.2.3: 別のフォルダを選ぶ依頼（useDefault のない依頼）は断り、設定を変えない。フォルダを選ぶウィンドウも表示しない', async (t) => {
  const s = setup(t);
  const parent = path.join(s.root, '共有');
  s.pick(parent);
  const m = s.start();
  for (const req of [{}, undefined, { useDefault: false }]) {
    const r = await m.ipc('dataLocation:chooseAi', req);
    assert.deepEqual([r.ok, r.error && r.error.code], [false, 'bad_folder'], JSON.stringify(req));
    assert.match(r.error.message, /AI の出力は、データの保存先の中に保存します。別のフォルダは選べません。/);
  }
  assert.equal((await m.ipc('dataLocation:applyAi')).error.code, 'no_target');
  assert.deepEqual(L.readLocation(s.userData), { dir: s.dataDir, cleanup: null });
  assert.equal(fs.existsSync(path.join(parent, 'AI の出力')), false);
  // 別に選んでいない時は、既定に戻すこともない（画面の［AI の出力の保存先を既定に戻す…］は、別に選んでいる時だけ表示する）。
  // 戻す先の「AI の出力」（受け入れのフォルダ）は、今の出力の置き場所（データの保存先）の中にあるため断る
  const back = await m.ipc('dataLocation:chooseAi', { useDefault: true });
  assert.deepEqual([back.ok, back.error.code], [false, 'nested']);
  assert.deepEqual(L.readLocation(s.userData), { dir: s.dataDir, cleanup: null });
  assert.equal(fs.existsSync(path.join(s.dataDir, 'AI の出力')), false, '「AI の出力」を作らない');
});

test('v2.2.2 で別に選んだままの時は、既定に戻すと、データの保存先の時の場所へ出力をコピーし、設定から aiDir を消す。別の場所の出力は残す', async (t) => {
  const s = setup(t, { own: false });
  const docs = D.documentsAiDir(s.documentsDir);
  const custom = path.join(s.root, '外', 'AI の出力');
  write(path.join(custom, 'a.pdf'), 'A');
  L.writeLocation(s.userData, { aiDir: custom });
  const m = s.start();
  const info = await m.ipc('dataLocation:info');
  assert.deepEqual([info.isDefault, info.ai.custom, info.ai.files, info.total.files], [true, true, 1, 1], '合計に、別の場所の出力を数えない');
  const back = await m.ipc('dataLocation:chooseAi', { useDefault: true });
  assert.deepEqual([back.target, back.isDefault, back.removesOld], [docs, true, false]);
  assert.equal((await m.ipc('dataLocation:applyAi')).ok, true);
  assert.deepEqual(L.readLocation(s.userData), { dir: null, cleanup: null });
  assert.equal(read(path.join(docs, 'a.pdf')), 'A');
  assert.equal(read(path.join(custom, 'a.pdf')), 'A', '別の場所は、ほかのパソコンも使う可能性があるため残す');
});

test('設定の aiDir は、データの保存先を書き直しても消えない（移す・切り替える・再起動の後の削除）。null を渡した時だけ消す', async (t) => {
  const s = setup(t, { own: false });
  const aiDir = path.join(s.root, '外', 'AI の出力');
  L.writeLocation(s.userData, { aiDir });
  const dir = path.join(s.root, '保存先');
  write(path.join(dir, 'designs.json'), STATE);
  L.writeLocation(s.userData, { dir, cleanup: L.defaultDataDir(s.userData), cleanupAi: null });
  assert.equal(L.readLocation(s.userData).aiDir, aiDir);
  await finishCleanup({ userData: s.userData, currentDir: dir });
  assert.deepEqual(L.readLocation(s.userData), { dir, cleanup: null, aiDir });
  L.writeLocation(s.userData, { dir: null, cleanup: null });
  assert.deepEqual(L.readLocation(s.userData), { dir: null, cleanup: null, aiDir });
  L.writeLocation(s.userData, { aiDir: null });
  assert.equal(fs.existsSync(L.locationFile(s.userData)), false);
});

test('別の場所に出力している時、データの保存先を移しても、出力と、データのフォルダに残った前の出力を、コピーも削除もしない', async (t) => {
  const s = setup(t);
  const aiDir = path.join(s.root, '共有', 'AI の出力');
  write(path.join(aiDir, 'a.pdf'), 'A');
  write(path.join(s.dataDir, 'AI の出力', '前.pdf'), 'B');
  L.writeLocation(s.userData, { dir: s.dataDir, aiDir });
  const m = s.start();
  assert.equal((await m.ipc('dataLocation:info')).total.files, 1);
  const next = path.join(s.root, '次の保存先');
  fs.mkdirSync(next);
  s.pick(next);
  const c = await m.ipc('dataLocation:choose', {});
  assert.equal((await m.ipc('dataLocation:apply')).ok, true);
  assert.deepEqual(fs.readdirSync(c.target), ['designs.json']);
  assert.equal(L.readLocation(s.userData).aiDir, aiDir);
  assert.equal(read(path.join(aiDir, 'a.pdf')), 'A');
  assert.equal(read(path.join(s.dataDir, 'AI の出力', '前.pdf')), 'B');
  s.pick(aiDir);
  assert.equal((await s.start().ipc('dataLocation:choose', {})).error.code, 'nested', 'AI の出力の中を、データの保存先にしない');
});

test('別の場所に接続できない時は、出力の時に日本語のエラーを返し、ほかの場所に書かない。設定のファイルを読めない時も同じ', async (t) => {
  const s = setup(t);
  L.writeLocation(s.userData, { dir: s.dataDir, aiDir: path.join(s.root, '切断', '共有', 'AI の出力') });
  const r = await output(s.app);
  assert.equal(r.ok, false);
  assert.match(r.error.message, /^AI の出力の保存先（.*）に接続できないため、ファイルを出力していません。/);
  assert.equal(fs.existsSync(path.join(s.root, '切断')), false);
  assert.equal(fs.existsSync(path.join(s.dataDir, 'AI の出力')), false);
  assert.equal(fs.existsSync(s.documentsDir), false);
  const m = s.start();
  const info = await m.ipc('dataLocation:info');
  assert.deepEqual([info.ok, info.ai.unreachable, info.ai.custom], [true, true, true]);
  const back = await m.ipc('dataLocation:chooseAi', { useDefault: true }); // 接続できない時は、コピーせずに設定だけを変える
  assert.deepEqual([back.ok, back.fromUnreachable, back.files], [true, true, 0]);
  assert.deepEqual([back.target, back.outputDir], [path.join(s.dataDir, 'AI の出力'), s.dataDir], '移す先は受け入れのフォルダ、これからの出力はデータの保存先の直下');
  assert.equal((await m.ipc('dataLocation:applyAi')).ok, true);
  assert.equal(fs.existsSync(path.join(s.dataDir, 'AI の出力')), false, '移す出力がない時は、空の「AI の出力」を残さない');
  assert.equal((await output(s.app)).result.folder, path.join(s.dataDir, 'kintone_商談アプリ'), '既定に戻した後は、データの保存先の直下のアプリごとのフォルダに出力する');
  fs.writeFileSync(L.locationFile(s.userData), '{壊れた');
  assert.match((await output(s.app)).error.message, /設定ファイル.*を読み込めないため、ファイルを出力していません/);
  assert.equal(fs.existsSync(s.documentsDir), false);
});

test('既定に戻すコピーに失敗した時は設定を変えず、前の場所もそのまま残す。変更している間の出力は断る', async (t) => {
  const s = setup(t);
  const custom = path.join(s.root, '外', 'AI の出力');
  write(path.join(custom, 'a.pdf'), 'A');
  L.writeLocation(s.userData, { dir: s.dataDir, aiDir: custom });
  const m = s.start();
  assert.equal((await m.ipc('dataLocation:chooseAi', { useDefault: true })).ok, true);
  const orig = fs.promises.copyFile;
  t.after(() => { fs.promises.copyFile = orig; });
  let during = null;
  fs.promises.copyFile = async () => { during = await output(s.app); throw new Error('接続が切れた'); };
  const r = await m.ipc('dataLocation:applyAi');
  fs.promises.copyFile = orig;
  assert.deepEqual([r.ok, r.error.code], [false, 'copy_failed']);
  assert.match(during.error.message, /AI の出力の保存先を変更しているため/);
  assert.equal(L.readLocation(s.userData).aiDir, custom);
  assert.deepEqual(fs.readdirSync(custom), ['a.pdf']);
  assert.equal(fs.existsSync(path.join(s.dataDir, 'AI の出力')), false, '作りかけのフォルダを残さない');
  assert.equal((await output(s.app)).ok, true, '失敗した後は、また出力できる');
});

test('出力の停止: 書いている途中の出力が終わるのを待ってから始める', async () => {
  const log = [];
  let end;
  const running = Gate.runOutput(async () => { await new Promise((r) => { end = r; }); log.push('出力'); });
  const paused = Gate.pauseOutputs('整理している', async () => { log.push('停止中'); });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(log, []);
  end();
  await Promise.all([running, paused]);
  assert.deepEqual(log, ['出力', '停止中']);
});
