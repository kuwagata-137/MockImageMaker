'use strict';
// AI の出力の保存先を、データの保存先と別に選ぶ（v2.2.2 のフォルダ作成ルールの見直し。質問 q219 の答え「案A」）の試験。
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

test('選んだフォルダの中に「AI の出力」を作り、今ある出力をコピーして統合する。共有フォルダなどの前の場所は残す。次の出力から新しい場所に書く', async (t) => {
  const s = setup(t);
  const old = path.join(s.dataDir, 'AI の出力');
  write(path.join(old, '商談.pdf'), 'pdf-1');
  write(path.join(old, 'kintone_商談アプリ', '商談.html'), 'html-1');
  const parent = path.join(s.root, '共有');
  write(path.join(parent, 'AI の出力', '商談.pdf'), 'ほかのファイル');
  s.pick(parent);
  const m = s.start();
  const c = await m.ipc('dataLocation:chooseAi', {});
  assert.equal(c.ok, true, JSON.stringify(c.error));
  assert.deepEqual([c.target, c.from, c.files, c.removesOld, c.isDefault], [path.join(parent, 'AI の出力'), old, 2, false, false]);
  assert.deepEqual(L.readLocation(s.userData), { dir: s.dataDir, cleanup: null }, '選んだだけでは変えない');
  const r = await m.ipc('dataLocation:applyAi');
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(L.readLocation(s.userData).aiDir, c.target);
  assert.equal(s.aiDir(), c.target);
  assert.deepEqual([read(path.join(c.target, '商談.pdf')), read(path.join(c.target, '商談 (2).pdf')), read(path.join(c.target, 'kintone_商談アプリ', '商談.html'))],
    ['ほかのファイル', 'pdf-1', 'html-1']);
  assert.equal(read(path.join(old, '商談.pdf')), 'pdf-1', '前の場所は残す');
  assert.equal(m.sent.at(-1).done, 2);
  const out = await output(s.app);
  assert.equal(path.dirname(out.result.files[0]), path.join(c.target, 'kintone_商談アプリ'));
});

test('名前が「AI の出力」のフォルダを選んだ時は、そのフォルダを使う。同じ場所・データのフォルダの中・データを含むフォルダは断る', async (t) => {
  const s = setup(t);
  const m = s.start();
  const own = path.join(s.root, '別', 'AI の出力');
  fs.mkdirSync(own, { recursive: true });
  s.pick(own);
  assert.equal((await m.ipc('dataLocation:chooseAi', {})).target, own);
  const refused = async (dir, code) => {
    fs.mkdirSync(dir, { recursive: true });
    s.pick(dir);
    const r = await m.ipc('dataLocation:chooseAi', {});
    assert.deepEqual([r.ok, r.error && r.error.code], [false, code], dir);
  };
  await refused(s.dataDir, 'same');
  await refused(path.join(s.dataDir, 'files'), 'nested');
  await refused(path.join(s.dataDir, 'AI の出力', 'kintone_商談アプリ'), 'nested');
  s.pick(path.join(s.root, 'ない'));
  assert.equal((await m.ipc('dataLocation:chooseAi', {})).error.code, 'unreachable');
  assert.equal((await m.ipc('dataLocation:applyAi')).error.code, 'no_target', '断った後は、前に選んだ場所を使わない');
});

test('ドキュメントの AI の出力から変えた時は、照らし合わせたファイルだけを元から削除する。既定に戻すと、データの保存先の時の場所へ戻る', async (t) => {
  const s = setup(t, { own: false });
  const docs = D.documentsAiDir(s.documentsDir);
  write(path.join(docs, 'a.pdf'), 'A');
  const parent = path.join(s.root, '外');
  fs.mkdirSync(parent);
  s.pick(parent);
  const m = s.start();
  assert.equal((await m.ipc('dataLocation:chooseAi', {})).removesOld, true);
  assert.equal((await m.ipc('dataLocation:applyAi')).ok, true);
  assert.equal(fs.existsSync(docs), false);
  assert.equal(read(path.join(parent, 'AI の出力', 'a.pdf')), 'A');
  assert.deepEqual(L.readLocation(s.userData), { dir: null, cleanup: null, aiDir: path.join(parent, 'AI の出力') }, 'データの保存先が既定の場所でも、設定を残す');
  const info = await m.ipc('dataLocation:info');
  assert.deepEqual([info.isDefault, info.ai.custom, info.ai.files, info.total.files], [true, true, 1, 1], '合計に、別の場所の出力を数えない');
  const back = await m.ipc('dataLocation:chooseAi', { useDefault: true });
  assert.deepEqual([back.target, back.isDefault, back.removesOld], [docs, true, false]);
  assert.equal((await m.ipc('dataLocation:applyAi')).ok, true);
  assert.deepEqual(L.readLocation(s.userData), { dir: null, cleanup: null });
  assert.equal(read(path.join(docs, 'a.pdf')), 'A');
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
  assert.equal((await m.ipc('dataLocation:applyAi')).ok, true);
  assert.equal((await output(s.app)).result.folder, path.join(s.dataDir, 'AI の出力', 'kintone_商談アプリ'));
  fs.writeFileSync(L.locationFile(s.userData), '{壊れた');
  assert.match((await output(s.app)).error.message, /設定ファイル.*を読み込めないため、ファイルを出力していません/);
  assert.equal(fs.existsSync(s.documentsDir), false);
});

test('コピーに失敗した時は設定を変えず、前の場所もそのまま残す。変更している間の出力は断る', async (t) => {
  const s = setup(t);
  write(path.join(s.dataDir, 'AI の出力', 'a.pdf'), 'A');
  const parent = path.join(s.root, '外');
  fs.mkdirSync(parent);
  s.pick(parent);
  const m = s.start();
  await m.ipc('dataLocation:chooseAi', {});
  const orig = fs.promises.copyFile;
  t.after(() => { fs.promises.copyFile = orig; });
  let during = null;
  fs.promises.copyFile = async () => { during = await output(s.app); throw new Error('接続が切れた'); };
  const r = await m.ipc('dataLocation:applyAi');
  fs.promises.copyFile = orig;
  assert.deepEqual([r.ok, r.error.code], [false, 'copy_failed']);
  assert.match(during.error.message, /AI の出力の保存先を変更しているため/);
  assert.equal(L.readLocation(s.userData).aiDir, undefined);
  assert.deepEqual(fs.readdirSync(path.join(s.dataDir, 'AI の出力')), ['a.pdf']);
  assert.deepEqual(fs.readdirSync(parent), [], '作りかけのフォルダを残さない');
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
