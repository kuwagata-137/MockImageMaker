'use strict';
// v2.2.2 の K13: 改訂履歴の行を削除した後に、元に戻す手順の確認文。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const tick = () => new Promise((r) => setTimeout(r, 0));
async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  return { app, api, $ };
}

test('K13: 改訂履歴の行を削除した後は、改訂履歴のウィンドウを閉じてから Ctrl+Z で戻せる。確認文は、そのとおりに書く', async (t) => {
  const { app, api, $ } = await boot(t);
  const id = api.actions.createDesign('受注管理', 'kintone');
  api.openDesign(id);
  api.actions.addRevision(id, { note: '初版' });
  const count = () => api.currentDesign().revisions.length;
  const undo = () => app.document.body.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(count(), 1);
  api.runCommand('openRevisions');
  await tick();
  $('.modal [data-rv="delete"]').click();
  await tick();
  assert.ok($('.modal').textContent.includes('削除した後でも、改訂履歴のウィンドウを閉じてから、元に戻す（Ctrl+Z）で戻せます。'));
  $('.modal [data-dlg="ok"]').click();
  await tick();
  assert.equal(count(), 0);
  assert.ok($('.modal'), '改訂履歴のウィンドウに戻る');
  undo();
  assert.equal(count(), 0, 'ウィンドウを開いている間は戻らない');
  $('.modal [data-dlg="cancel"]').click();
  await tick();
  undo();
  assert.equal(count(), 1);
});
