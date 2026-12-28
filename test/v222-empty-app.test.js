'use strict';
// v2.2.2 K39: 空のアプリに、アプリ未登録の画面設計の件数と［今ある画面設計を追加する］を表示する
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const click = (sel) => $(sel).dispatchEvent(new app.window.MouseEvent('click', { bubbles: true }));
  return { app, api, $, click };
}

test('K39: アプリ未登録の画面設計がある時だけ、空のアプリに件数とボタンを表示する。ボタンは、画面設計を選ぶウィンドウを開く', async (t) => {
  const { api, $, click } = await boot(t);
  const y = api.actions.createSystem({ name: '営業支援', target: 'kintone' });
  api.goHome();
  const block = () => $('.sys-block').textContent;
  assert.match(block(), /まだ画面設計が入っていません。「＋ 画面設計を追加する」から追加します。/);
  assert.doesNotMatch(block(), /アプリ未登録の画面設計が/);
  assert.equal($('.sys-block .lone-guide'), null);
  const ids = ['顧客管理', '商品', '見積'].map((n) => api.actions.createDesign(n, 'kintone'));
  api.goHome();
  assert.match(block(), /アプリ未登録の画面設計が 3 件あります/);
  assert.equal($('.sys-block .lone-guide button').textContent, '今ある画面設計を追加する');
  // アプリの画面の下の横並びにも表示する
  api.openSystem(y);
  assert.match($('#sys-list').textContent, /アプリ未登録の画面設計が 3 件あります/);
  api.goHome();
  click('.sys-block .lone-guide button');
  await new Promise((r) => setTimeout(r, 0));
  assert.match($('.modal').textContent, /顧客管理[\s\S]*営業支援|営業支援[\s\S]*顧客管理/);
  click('.modal [data-dlg="cancel"]');
  api.actions.addDesignToSystem(y, ids[0]);
  api.goHome();
  assert.equal($('.sys-block .lone-guide'), null, '画面設計が 1 つでも入っているアプリには表示しない');
});
