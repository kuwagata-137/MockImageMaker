'use strict';
// v2.2.2 の K15: 出力先に書き込めない時は、英語のエラー文でなく、確認することを日本語で通知する。原因は断定しない。
// main の側（export.js）は、身代わりの electron を読ませて確かめる（ウィンドウは出さない）。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { bootApp } = require('./harness');

const BUSY = 'ファイルに書き込めませんでした。ほかのアプリで開いている時は、閉じてから、もう一度出力してください。';
const DENIED = 'ファイルに書き込めませんでした。書き込みの権限がない時は、別のフォルダを選んでください。ほかのアプリで開いている時は、閉じてから、もう一度出力してください。';
const FULL = 'ファイルに書き込めませんでした。空き容量が足りない時は、不要なファイルを削除するか、別のフォルダを選んで、もう一度出力してください。';
const GONE = 'ファイルに書き込めませんでした。保存先のフォルダがあることを確認してから、もう一度出力してください。';
const fsError = (code) => Object.assign(new Error(`${code}: resource busy or locked, open '顧客管理.pdf'`), { code, syscall: 'open' });

// export.js の IPC を、身代わりの electron で始める。fail は、書き込みで起こすエラーの code（null なら書ける）
function startExport(t, { fail = null, dir = os.tmpdir(), renderer } = {}) {
  const electronPath = require.resolve('electron');
  const exportPath = require.resolve('../export');
  const saved = [electronPath, exportPath].map((k) => [k, require.cache[k]]);
  const dialog = {
    showSaveDialog: async () => ({ canceled: false, filePath: path.join(dir, '顧客管理.pdf') }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [dir] }),
    showMessageBox: async () => ({ response: 0 }),
  };
  require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { BrowserWindow: { fromWebContents: () => null }, dialog, shell: { openPath: async () => '' } } };
  delete require.cache[exportPath];
  t.mock.method(console, 'warn', () => {}); // 元のエラー文は、アプリの記録に残す
  const real = fs.promises.writeFile;
  const written = [];
  fs.promises.writeFile = async (file) => { if (fail) throw fsError(fail); written.push(file); };
  t.after(() => {
    fs.promises.writeFile = real;
    saved.forEach(([k, m]) => { if (m) require.cache[k] = m; else delete require.cache[k]; });
  });
  const handlers = {};
  const { initExport } = require('../export');
  initExport({ getPath: () => dir }, { handle: (name, fn) => { handlers[name] = fn; } }, { renderer: renderer || { renderPdf: async () => Buffer.from('pdf'), renderPng: async () => Buffer.from('png') } });
  return { call: (name, arg) => handlers[name]({ sender: null }, arg), written };
}
const REQUESTS = [
  ['export:saveHtml', { name: '顧客管理.html', html: '<p>顧客管理</p>' }],
  ['export:pdf', { name: '顧客管理.pdf', html: '<p></p>', pageSize: { width: 11, height: 8 }, open: false }],
  ['export:png', { files: [{ name: '01.png', html: '', width: 1, height: 1 }] }],
];

for (const [code, text] of [['EBUSY', BUSY], ['EPERM', DENIED], ['EACCES', DENIED], ['EROFS', DENIED], ['ENOSPC', FULL], ['ENOENT', GONE], ['EIO', GONE]]) {
  test(`HTML・PDF・PNG: 書き込めない時（${code}）は、確認することを日本語で返す`, async (t) => {
    const { call } = startExport(t, { fail: code });
    for (const [name, arg] of REQUESTS) assert.deepEqual(await call(name, arg), { ok: false, error: text, writeFailed: true }, name);
  });
}

test('書き込める時の結果は変わらない', async (t) => {
  const { call, written } = startExport(t);
  for (const [name, arg] of REQUESTS) assert.equal((await call(name, arg)).ok, true, name);
  assert.equal(written.length, 3);
});

test('PDF を組めない時の結果は変わらない', async (t) => {
  const { call } = startExport(t, { renderer: { renderPdf: async () => { throw new Error('PDF を組めませんでした'); } } });
  assert.deepEqual(await call('export:pdf', REQUESTS[1][1]), { ok: false, error: 'PDF を組めませんでした' });
});

test('取り込む HTML を読めない時も、確認することを日本語で返す', async (t) => {
  const { call } = startExport(t, { dir: path.join(os.tmpdir(), 'mim-no-such-folder', 'sample.html') });
  assert.deepEqual(await call('export:openHtml'), { ok: false, error: 'ファイルがあることと、ほかのアプリで開いていないことを確認してから、もう一度取り込んでください' });
});

test('画面の通知: 書き込めない時は、日本語の通知文だけを表示する。ほかの失敗は、今までどおり形式の名前と理由を表示する', async (t) => {
  let res = { ok: false, error: BUSY, writeFailed: true };
  const answer = async () => res;
  const app = bootApp({ exportAPI: { saveHtml: answer, savePdf: answer, savePng: answer, openHtml: answer } });
  t.after(() => app.close());
  const api = await app.api();
  const id = api.actions.createDesign('顧客管理', 'kintone');
  const toast = () => app.document.querySelector('#toast').textContent;
  await api.runExport(id, { kind: 'html', diffRevId: null, moveTargets: true });
  assert.equal(toast(), BUSY);
  res = { ok: false, error: '組めませんでした' };
  await api.runExport(id, { kind: 'html', diffRevId: null, moveTargets: true });
  assert.equal(toast(), 'HTML を出力できませんでした（組めませんでした）。');
});

test('アプリ設計書（PDF）の通知: 書き込めない時は、日本語の通知文だけを表示する', async (t) => {
  const answer = async () => ({ ok: false, error: BUSY, writeFailed: true });
  const app = bootApp({ exportAPI: { saveHtml: answer, savePdf: answer, savePng: answer, openHtml: answer } });
  t.after(() => app.close());
  const api = await app.api();
  const id = api.actions.createDesign('顧客管理', 'kintone');
  const y = api.actions.createSystem({ name: '営業支援' });
  api.actions.addDesignToSystem(y, id);
  api.openSystem(y);
  const $ = (sel) => app.document.querySelector(sel);
  api.runCommand('exportDialog');
  $('.sys-pop [data-action="sys-export-doc"]').click();
  await new Promise((r) => setTimeout(r, 0));
  $('.modal [data-dlg="ok"]').click();
  for (let i = 0; i < 200 && $('#toast').textContent !== BUSY; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal($('#toast').textContent, BUSY);
});
