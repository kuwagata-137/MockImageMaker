'use strict';
// v2.3.1 段階 1（D3）: 新しい版のモックイメージメーカーで保存したデータ（保存を停止している）の時は、データを別のフォルダへ「移す」操作だけを中止し、理由を表示する。
// データのあるフォルダへの切り替えは、今までどおり行える。main の側でも同じ条件で断る。
// 一時フォルダ（.devdata/test-tmp）と架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const { initDataLocation } = require('../data-location-main');
const { KNOWN_SCHEMA_VERSION } = require('../storage-read');
const { bootApp, createMainStorage } = require('./harness');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v231-newer-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const STATE = (version) => JSON.stringify({ schemaVersion: version, designs: [], futureField: { a: 1 } });
const NEWER = KNOWN_SCHEMA_VERSION + 1;
const REASON = /新しい版のモックイメージメーカーで保存したデータのため、この版では、データを別のフォルダへ移せません/;

// main の受け口。current は今のデータの保存先、MIM_DATA_FOLDER は選ぶフォルダ
function start(t, { userData, current }) {
  const handlers = {};
  let restarted = 0;
  const frozen = { n: 0 };
  const storage = { dataDir: () => current, freeze: () => { frozen.n += 1; }, unfreeze: () => { frozen.n -= 1; }, whenIdle: async () => true, hasUnsaved: () => false };
  const saved = process.env.MIM_DATA_FOLDER;
  t.after(() => { if (saved === undefined) delete process.env.MIM_DATA_FOLDER; else process.env.MIM_DATA_FOLDER = saved; });
  initDataLocation({ app: { getPath: (n) => (n === 'documents' ? path.join(userData, 'Documents') : userData) }, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    storage, holder: { stop: async () => {} }, headless: true, restart: () => { restarted += 1; } });
  const call = (ch, req) => handlers[ch]({ sender: null }, req);
  return { call, choose: (dir) => { process.env.MIM_DATA_FOLDER = dir; return call('dataLocation:choose', {}); }, restarted: () => restarted, frozen };
}

test('main: 新しい版のデータの時は、データのないフォルダへの「移す」を断り、何もコピーしない。保存は再開する', async (t) => {
  const userData = tmpDir(t);
  const current = path.join(userData, '共有', '今');
  write(path.join(current, 'designs.json'), STATE(NEWER));
  write(path.join(current, 'history', 'design-d1-0123456789abcdef.json.br'), 'x');
  L.writeLocation(userData, { dir: current });
  const m = start(t, { userData, current });
  const info = await m.call('dataLocation:info');
  assert.equal(info.ok, true);
  assert.equal(info.newer, true);
  const target = path.join(userData, '共有', '空のフォルダ');
  fs.mkdirSync(target, { recursive: true });
  const chosen = await m.choose(target);
  assert.equal(chosen.ok, true);
  assert.equal(chosen.hasData, false);
  const r = await m.call('dataLocation:apply');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'newer_data');
  assert.match(r.error.message, REASON);
  assert.deepEqual(fs.readdirSync(target), [], '何もコピーしない');
  assert.equal(L.readLocation(userData).dir, current, '保存先を変えない');
  assert.equal(m.frozen.n, 0, '保存を再開する');
  await new Promise((res) => setTimeout(res, 400));
  assert.equal(m.restarted(), 0);
});

test('main: 新しい版のデータの時も、データのあるフォルダへの切り替えは行える', async (t) => {
  const userData = tmpDir(t);
  const current = path.join(userData, '共有', '今');
  const other = path.join(userData, '共有', '別のデータ');
  write(path.join(current, 'designs.json'), STATE(NEWER));
  write(path.join(other, 'designs.json'), STATE(KNOWN_SCHEMA_VERSION));
  L.writeLocation(userData, { dir: current });
  const m = start(t, { userData, current });
  const chosen = await m.choose(other);
  assert.equal(chosen.hasData, true);
  const r = await m.call('dataLocation:apply');
  assert.deepEqual(r, { ok: true, moved: false });
  assert.equal(L.readLocation(userData).dir, other);
  await new Promise((res) => setTimeout(res, 400));
  assert.equal(m.restarted(), 1);
});

test('main: 新しい版のデータの時は、1 段上のフォルダへの移動も断る', async (t) => {
  const userData = tmpDir(t);
  const current = path.join(userData, '共有', 'モックイメージメーカー');
  write(path.join(current, 'designs.json'), STATE(NEWER));
  L.writeLocation(userData, { dir: current });
  const m = start(t, { userData, current });
  const info = await m.call('dataLocation:info');
  assert.equal(info.up.show, true);
  assert.equal(info.up.ok, false, 'ボタンを押せない');
  assert.match(info.up.reason, REASON);
  const r = await m.call('dataLocation:moveUp');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'newer_data');
  assert.equal(fs.existsSync(path.join(userData, '共有', 'designs.json')), false);
  assert.equal(m.frozen.n, 0);
});

test('main: この版のデータの時は、今までどおり移せる（newer は false）', async (t) => {
  const userData = tmpDir(t);
  const current = path.join(userData, '共有', '今');
  write(path.join(current, 'designs.json'), STATE(KNOWN_SCHEMA_VERSION));
  L.writeLocation(userData, { dir: current });
  const m = start(t, { userData, current });
  assert.equal((await m.call('dataLocation:info')).newer, false);
  const target = path.join(userData, '共有', '移す先');
  fs.mkdirSync(target, { recursive: true });
  await m.choose(target);
  assert.deepEqual(await m.call('dataLocation:apply'), { ok: true, moved: true });
  assert.equal(fs.readFileSync(path.join(target, 'designs.json'), 'utf8'), STATE(KNOWN_SCHEMA_VERSION));
});

// ── 画面 ──
const tick = () => new Promise((r) => setTimeout(r, 40));
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();
async function openDialog(t, { newer, hasData }) {
  const calls = [];
  const info = { ok: true, dir: 'x:\\共有\\モックイメージメーカー', isDefault: false, defaultDir: 'y', designsBytes: 1, materials: { files: 0, bytes: 0 }, total: { files: 1, bytes: 1 }, newer,
    up: newer ? { show: true, ok: false, reason: '新しい版のモックイメージメーカーで保存したデータのため、この版では、データを別のフォルダへ移せません。', target: 'x:\\共有' } : { show: true, ok: true, reason: '', target: 'x:\\共有' } };
  const api = { info: async () => info, onProgress() {}, choose: async () => { calls.push('choose'); return { ok: true, target: 'x:\\別', hasData, network: false, hasOthers: false }; }, apply: async () => { calls.push('apply'); return { ok: false, error: { code: 'x', message: '失敗' } }; } };
  const app = bootApp({ storage: createMainStorage(), dataLocationAPI: api });
  t.after(() => app.close());
  const T = await app.api();
  const $ = (s) => app.document.querySelector(s);
  T.runCommand('dataLocation');
  await tick();
  return { $, calls, press: async (s) => { $(s).click(); await tick(); await tick(); } };
}

test('画面: 新しい版のデータの時は、［1 段上のフォルダへ移す…］を押せず、理由を表示する。データのないフォルダを選んだ時は、確認のウィンドウを開かずに理由を表示する', async (t) => {
  const a = await openDialog(t, { newer: true, hasData: false });
  assert.equal(a.$('[data-dl-up]').disabled, true);
  assert.match(text(a.$('#dialog-root .modal')), REASON);
  assert.equal(a.$('[data-dl="choose"]').disabled, false, '切り替えのために、押せるままにする');
  await a.press('[data-dl="choose"]');
  assert.match(text(a.$('#dialog-root .modal h2')), /^データの保存先$/, '確認のウィンドウを開かない');
  const err = a.$('#dialog-root .modal-error');
  assert.equal(err.hidden, false);
  assert.match(text(err), REASON);
  assert.match(text(err), /データのあるフォルダへの切り替えは、この版でも行えます/);
  assert.deepEqual(a.calls, ['choose']);
});

test('画面: 新しい版のデータの時も、データのあるフォルダを選んだ時は、切り替えの確認のウィンドウを開く', async (t) => {
  const a = await openDialog(t, { newer: true, hasData: true });
  await a.press('[data-dl="choose"]');
  assert.doesNotMatch(text(a.$('#dialog-root .modal h2')), /^データの保存先$/);
  assert.match(text(a.$('#dialog-root .modal')), /切り替え/);
});

test('画面: この版のデータの時は、データのないフォルダを選ぶと、今までどおり、移す確認のウィンドウを開く', async (t) => {
  const a = await openDialog(t, { newer: false, hasData: false });
  assert.equal(a.$('[data-dl-up]').disabled, false);
  await a.press('[data-dl="choose"]');
  assert.doesNotMatch(text(a.$('#dialog-root .modal h2')), /^データの保存先$/);
});
