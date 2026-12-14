'use strict';
// v2.0.0 #v2-5: 業務フロー図の元にした MPD を、資料の置き場（material-files.js・materials-main.js）に置くテスト。
// 業務フロー図の id（bf-）のフォルダに写す・読む・完全に削除したときに消す・起動時の掃除で、今の一覧と 1 つ前の保存（designs.json.bak）の元にした MPD を残す。
// Electron は起動せず、ipcMain・app・storage・dialog を身代わりにして、受け口を直接呼ぶ。ファイルは .devdata/test-tmp/business-flow-materials/ に作る
// （片付けは unlinkSync と rmdirSync だけで行う。fs.rmSync は、Windows の Node v24.12.0 で日本語の名前のファイルを渡すと Node ごと落ちるため）。
// 名前は架空の業務（出張申請）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { initMaterials } = require('../materials-main');
const { checkSystemId } = require('../material-files');

const BASE = path.join(__dirname, '..', '.devdata', 'test-tmp', 'business-flow-materials');
const FLOW = 'bf-3f2a9c1e-7b4d-4e8a-9d10-5a6b7c8d9e0f';
const OLD_FLOW = 'bf-aaaa1111-2222-3333-4444-555566667777';

function removeTree(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) removeTree(child);
    else fs.unlinkSync(child);
  }
  fs.rmdirSync(dir);
}

function setup(t) {
  fs.mkdirSync(BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(BASE, 'w-'));
  t.after(() => removeTree(dir));
  const dataDir = path.join(dir, 'userData', 'data');
  const handlers = {};
  const write = (relative, content = 'x') => {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  const app = { isPackaged: true, getPath: (name) => path.join(dir, name) };
  const storage = { whenIdle: async () => {}, dataDir: () => dataDir };
  const ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
  const bdm = { planFromHtml: (html) => ({ read: html.length }), exportHtml: () => ({ html: '', warnings: [], counts: {} }) };
  initMaterials({ app, ipcMain, storage, dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) }, bdm });
  return { dir, dataDir, write, ipc: (name, req) => handlers[name](null, req), stored: (id, file) => path.join(dataDir, 'files', id, file) };
}

test('業務フロー図の id（bf-）を、システムの id と同じく受け付ける。ほかの頭の id は断る', () => {
  assert.doesNotThrow(() => checkSystemId(FLOW));
  assert.doesNotThrow(() => checkSystemId('y-abc'));
  for (const bad of ['bf-', 'bf-a/b', 'bfx-abc', 'b-abc', 'bf-..', 'bf-あ', 'bf-' + 'a'.repeat(81)]) assert.throws(() => checkSystemId(bad), undefined, bad);
});

test('materials:addPaths・materials:bdmPlan・materials:removeSystem — 業務フロー図のフォルダに MPD を写し、読み、完全に削除したときにフォルダごと消す', async (t) => {
  const env = setup(t);
  const src = env.write('src/出張申請の流れ.html', '<!DOCTYPE html><html><body>__SWIMLANE_STATE__</body></html>');
  const r = await env.ipc('materials:addPaths', { systemId: FLOW, paths: [src] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.added.map((a) => [a.name, a.kind]), [['出張申請の流れ.html', 'bdm']]);
  const file = r.added[0].file;
  assert.equal(fs.existsSync(env.stored(FLOW, file)), true);
  const plan = await env.ipc('materials:bdmPlan', { systemId: FLOW, file });
  assert.deepEqual(plan, { ok: true, plan: { read: fs.readFileSync(src, 'utf8').length } });
  assert.deepEqual(await env.ipc('materials:removeSystem', { systemId: FLOW }), { ok: true, removed: 1 });
  assert.equal(fs.existsSync(path.join(env.dataDir, 'files', FLOW)), false);
});

test('materials:sweep — 業務フロー図の元にした MPD は、今の一覧（keep）と 1 つ前の保存（.bak の bizFlows）にあれば残し、どちらにもない業務フロー図のフォルダは消す', async (t) => {
  const env = setup(t);
  env.write(`userData/data/files/${FLOW}/m-now.html`, 'a');
  env.write(`userData/data/files/${FLOW}/m-before.html`, 'b');
  env.write(`userData/data/files/${FLOW}/m-unused.html`, 'c');
  env.write(`userData/data/files/${OLD_FLOW}/m-gone.html`, 'd');
  env.write('userData/data/designs.json.bak', JSON.stringify({ schemaVersion: 4, systems: [], designs: [], bizFlows: [{ id: FLOW, source: { file: 'm-before.html' } }, { id: 'not-a-flow', source: { file: 'x' } }] }));
  const r = await env.ipc('materials:sweep', { keep: { [FLOW]: ['m-now.html'] } });
  assert.deepEqual(r, { ok: true, removedFiles: 2, removedDirs: 1 });
  assert.equal(fs.existsSync(env.stored(FLOW, 'm-now.html')), true);
  assert.equal(fs.existsSync(env.stored(FLOW, 'm-before.html')), true, '1 つ前の保存の元にした MPD は残す');
  assert.equal(fs.existsSync(env.stored(FLOW, 'm-unused.html')), false, '取り込み直して使わなくなった MPD は消す');
  assert.equal(fs.existsSync(path.join(env.dataDir, 'files', OLD_FLOW)), false, 'どの一覧にもない業務フロー図のフォルダは消す');
});
