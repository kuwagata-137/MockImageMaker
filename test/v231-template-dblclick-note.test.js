'use strict';
// v2.3.1 の B10: ひな形をダブルクリックで追加・適用できることを、ウィンドウ「画面を追加する」「ひな形を選ぶ」の説明文に表示する。
// ダブルクリックの動作そのもの（選択と確定を 1 回で行う）は、前からある。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  const dbl = (el) => el.dispatchEvent(new app.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  const design = () => api.store.state.designs[0];
  return { app, api, $, id, dbl, design };
}

test('ウィンドウ「ひな形を選ぶ」: 説明文に「ひな形をダブルクリックしても、適用できます。」と表示する', async (t) => {
  const { api, $, dbl, design } = await boot(t);
  api.runCommand('chooseTemplate');
  await waitFor(() => $('.modal'), { label: 'ひな形を選ぶ' });
  assert.equal($('.modal .modal-body > p').textContent, 'ひな形を選んでください。開いている白紙の画面に、ひな形のアイテムを配置します。ひな形をダブルクリックしても、適用できます。');
  dbl($('.modal .tpl[data-tpl="list"]'));
  await waitFor(() => !$('.modal'), { label: 'ダブルクリックで適用して閉じる' });
  assert.equal(design().screens.length, 1);
  assert.ok(design().screens[0].parts.length > 0, 'ひな形のアイテムを配置した');
});

test('ウィンドウ「画面を追加する」: 説明文に「ひな形をダブルクリックしても、追加できます。」と表示する', async (t) => {
  const { api, $, dbl, design } = await boot(t);
  api.runCommand('addScreen');
  await waitFor(() => $('.modal'), { label: '画面を追加する' });
  const name = design().screens[0].name;
  assert.equal($('.modal .modal-body > p').textContent, `ひな形を選んでください。今開いている「${name}」の画面のすぐ後ろに追加します。ひな形をダブルクリックしても、追加できます。`);
  dbl($('.modal .tpl[data-tpl="list"]'));
  await waitFor(() => !$('.modal'), { label: 'ダブルクリックで追加して閉じる' });
  assert.equal(design().screens.length, 2);
});
