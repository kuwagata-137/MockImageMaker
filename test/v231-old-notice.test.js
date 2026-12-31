'use strict';
// v2.3.1 段階 1（D4）: 「旧版」のファイルを自動で削除した時だけ、削除した件数を、AI のツールの返事と、アプリの画面の通知に入れる。
// ウィンドウ「データの保存先」の「旧版」の行に、残す件数と期限を表示する。保存期限（新しい 3 件、30 日）と、削除の前の確認がないことは変えない。
// 一時フォルダ（.devdata/test-tmp）と架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const R = require('../ai-output-record');
const { writeOutputFile } = require('../ai-output-files');
const { KEEP_COUNT, KEEP_MS } = require('../ai-output-old');
const { createRenderFinisher } = require('../automation-render');
const { bootApp, createMainStorage } = require('./harness');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v231-old-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const setMoved = (dir, days) => R.updateRecord(dir, (r) => r.old.forEach((e) => { e.movedAt = new Date(Date.now() - days * 86400000).toISOString(); }));

test('writeOutputFile: 自動で削除した件数を onExpired に渡す。削除しなかった時は呼ばない', async (t) => {
  const dir = tmpDir(t);
  const counts = [];
  const out = (text) => writeOutputFile(dir, '商談.html', text, { source: 'design:d1:html', onExpired: (n) => counts.push(n) });
  for (let i = 0; i < 7; i += 1) await out(`版${i}`); // 「旧版」に 6 件
  assert.deepEqual(counts, []);
  await setMoved(dir, 40);
  await out('版7'); // 「旧版」は 7 件。新しい 3 件を残し、4 件を削除する
  assert.deepEqual(counts, [4]);
  assert.equal(fs.readdirSync(path.join(dir, '旧版')).length, 3);
  await setMoved(dir, 1);
  await out('版8'); // 「旧版」は 4 件。どれも 30 日以内
  assert.deepEqual(counts, [4], '期限を過ぎたファイルがない時は、呼ばない');
  assert.equal(fs.readdirSync(path.join(dir, '旧版')).length, 4);
});

function startFinisher(t, root, notices) {
  const saved = process.env.MIM_AI_EXPORT_DIR;
  process.env.MIM_AI_EXPORT_DIR = root;
  t.after(() => { if (saved === undefined) delete process.env.MIM_AI_EXPORT_DIR; else process.env.MIM_AI_EXPORT_DIR = saved; });
  const renderer = { renderPng: async ({ html }) => Buffer.from(html) };
  return createRenderFinisher({ app: { isPackaged: false, getPath: () => root }, renderer, headless: true, notify: (text) => notices.push(text) }).finish;
}
const designHtml = (text) => ({ ok: true, result: { format: 'html' }, render: { kind: 'files', place: { system: 'kintone', app: '顧客管理' }, source: { kind: 'design', id: 'd1', output: 'html' }, files: [{ name: '商談.html', text }] } });

test('AI の出力: 自動で削除した時だけ、返事に removedOld を追加し、画面に通知する', async (t) => {
  const root = tmpDir(t);
  const notices = [];
  const finish = startFinisher(t, root, notices);
  let r;
  for (let i = 0; i < 6; i += 1) r = await finish(designHtml(`版${i}`)); // 「旧版」に 5 件
  assert.equal(r.ok, true);
  assert.equal('removedOld' in r.result, false, '削除していない時は、欄を追加しない');
  assert.deepEqual(notices, []);
  await setMoved(r.result.folder, 40);
  r = await finish(designHtml('版6')); // 「旧版」は 6 件。3 件を削除する
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.result).sort(), ['files', 'folder', 'format', 'removedOld']);
  assert.equal(r.result.removedOld.files, 3);
  assert.match(r.result.removedOld.note, /「旧版」フォルダにある、30 日を過ぎたファイル 3 件を削除しました/);
  assert.deepEqual(notices, ['AI がファイルを出力しました。「旧版」フォルダにある、30 日を過ぎたファイル 3 件を削除しました。']);
  assert.equal(fs.readdirSync(path.join(r.result.folder, '旧版')).length, 3);
});

test('通知を表示できなくても、出力は成功する', async (t) => {
  const root = tmpDir(t);
  const saved = process.env.MIM_AI_EXPORT_DIR;
  process.env.MIM_AI_EXPORT_DIR = root;
  t.after(() => { if (saved === undefined) delete process.env.MIM_AI_EXPORT_DIR; else process.env.MIM_AI_EXPORT_DIR = saved; });
  const { finish } = createRenderFinisher({ app: { isPackaged: false, getPath: () => root }, renderer: {}, headless: true, notify: () => { throw new Error('ウィンドウがない'); } });
  let r;
  for (let i = 0; i < 6; i += 1) r = await finish(designHtml(`版${i}`));
  await setMoved(r.result.folder, 40);
  r = await finish(designHtml('版6'));
  assert.equal(r.ok, true);
  assert.equal(r.result.removedOld.files, 3);
});

// ── 画面 ──
const tick = () => new Promise((r) => setTimeout(r, 40));
test('画面: AI の出力の通知を表示する。「旧版」の行に、残す件数と期限を表示する', async (t) => {
  assert.deepEqual([KEEP_COUNT, KEEP_MS], [3, 30 * 86400000], '説明文の数値と同じ');
  let onNotice = null;
  const info = { ok: true, dir: 'x', isDefault: false, defaultDir: 'y', designsBytes: 1, materials: { files: 0, bytes: 0 }, total: { files: 1, bytes: 1 }, ai: { dir: 'x', files: 5, bytes: 9000, loose: 0, inbox: 'z', old: { files: 3, bytes: 4096 } } };
  const app = bootApp({ storage: createMainStorage(), dataLocationAPI: { info: async () => info, onProgress() {} }, aiAPI: { onRequest() {}, ready() {}, onNotice: (cb) => { onNotice = cb; } } });
  t.after(() => app.close());
  const T = await app.api();
  assert.equal(typeof onNotice, 'function');
  onNotice('AI がファイルを出力しました。「旧版」フォルダにある、30 日を過ぎたファイル 3 件を削除しました。');
  const toast = app.document.querySelector('#toast');
  assert.equal(toast.hidden, false);
  assert.match(toast.textContent, /30 日を過ぎたファイル 3 件を削除しました/);
  T.runCommand('dataLocation');
  await tick();
  const text = app.document.querySelector('#dialog-root .modal').textContent.replace(/\s+/g, ' ');
  assert.match(text, /旧版 ?3 件・4\.0 KB ?AI の出力のうち、「旧版」フォルダにある前のファイルです。出力元ごとに新しい 3 件を残し、30 日を過ぎたファイルは、次に AI が出力する時に自動で削除します。/);
});
