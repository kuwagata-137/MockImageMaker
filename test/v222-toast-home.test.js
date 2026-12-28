'use strict';
// v2.2.2 K26: 最初の画面の通知は、上の帯の下に表示する。実際の位置は、非表示の Chrome で撮影して確かめた
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  return { app, api, $ };
}

test('K26: 最初の画面だけ、通知を上の帯の下に表示する。ほかの画面の位置は変えない', async (t) => {
  const { app, api, $ } = await boot(t);
  const at = () => { const s = app.window.getComputedStyle($('#toast')); return [s.top, s.bottom]; };
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.goHome();
  assert.deepEqual(at(), ['44px', 'auto']);
  api.openDesign(id);
  assert.equal(at()[1], '84px', '編集の画面');
  assert.notEqual(at()[0], '44px');
  const y = api.actions.createSystem({ name: '営業支援', target: 'kintone' });
  api.openSystem(y);
  assert.equal(at()[1], '84px', 'アプリの画面');
});
