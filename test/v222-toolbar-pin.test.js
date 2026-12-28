'use strict';
// v2.2.2 K8: 編集の画面のツールバーで、［点検］から［操作確認］までの組を右端に固定する（狭い幅でも表示する）。
// 位置そのものは jsdom では確かめられないため、tools/shoot-app.js の --only=toolbar で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const PINNED = ['design-check', 'rev-menu', 'export', 'walkthrough'];

test('［点検］［改訂履歴］［出力］［操作確認］は、右端に固定する 1 つの組に入れる', async (t) => {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  api.openDesign(api.actions.createDesign('顧客管理', 'kintone'));
  const bar = app.document.querySelector('#toolbar');
  const pin = bar.lastElementChild;
  assert.deepEqual([...pin.querySelectorAll('button')].map((b) => b.dataset.action), PINNED);
  const css = app.window.getComputedStyle(pin);
  assert.equal(css.position, 'sticky');
  assert.notEqual(css.right, 'auto', '右端に付ける');

  assert.equal(bar.querySelectorAll('.ui-pin').length, 1);
});
