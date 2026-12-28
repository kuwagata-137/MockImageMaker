'use strict';
// v2.2.2 K21: ステータスの流れの画面に、スイムレーン図の案内と［アプリを開く］を表示する
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

const GUIDE = '業務の流れ（スイムレーン図）は、アプリの画面で描きます';
async function boot(t, opts = {}) {
  const app = bootApp(opts);
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const click = (sel) => $(sel).dispatchEvent(new app.window.MouseEvent('click', { bubbles: true }));
  return { app, api, $, click };
}
const BUTTON = '#db-view [data-action="open-app-swimlane"]';

test('K21: ステータスの流れの画面だけに案内と［アプリを開く］を表示し、押すと、そのアプリのスイムレーン図を開く', async (t) => {
  const { api, $, click } = await boot(t);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  const app = api.actions.createSystem({ name: '営業支援', target: 'kintone' });
  api.actions.addDesignToSystem(app, id);
  api.openDesign(id);
  api.runCommand('openProcess');
  assert.match($('#db-view').textContent, new RegExp(GUIDE));
  assert.equal($(BUTTON).textContent.trim(), 'アプリを開く');
  api.runCommand('openFlow');
  assert.equal($(BUTTON), null, '画面遷移図には表示しない');
  api.runCommand('openProcess');
  click(BUTTON);
  assert.deepEqual([api.ui.view, api.ui.systemId, api.ui.sysPanel], ['system', app, 'swimlane']);
});

test('K21: 2 つ以上のアプリで使っている画面設計では、開くアプリを選ぶ。アプリの画面から開いた時は、そのアプリを開く', async (t) => {
  const { app, api, $, click } = await boot(t);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  const [a, b] = ['営業支援', '問い合わせ管理'].map((name) => {
    const y = api.actions.createSystem({ name, target: 'kintone' });
    api.actions.addDesignToSystem(y, id);
    return y;
  });
  api.openDesign(id);
  api.runCommand('openProcess');
  click(BUTTON);
  await waitFor(() => $('.modal select'));
  assert.deepEqual([...app.document.querySelectorAll('.modal option')].map((o) => o.textContent), ['営業支援', '問い合わせ管理']);
  $('.modal select').value = b;
  click('.modal [data-dlg="ok"]');
  await waitFor(() => api.ui.view === 'system');
  assert.equal(api.ui.systemId, b);
  api.openSystem(a);
  api.openDesign(id);
  api.runCommand('openProcess');
  click(BUTTON);
  assert.equal(api.ui.systemId, a);
});

test('K21: アプリに追加していない画面設計では、画面を移動せず、追加する場所を通知する', async (t) => {
  const { api, $, click } = await boot(t);
  api.openDesign(api.actions.createDesign('顧客管理', 'kintone'));
  api.runCommand('openProcess');
  click(BUTTON);
  assert.equal(api.ui.view, 'editor');
  assert.equal($('#toast').textContent, 'この画面設計は、まだアプリに追加していません。一覧の画面設計の「…」から、アプリに追加してください。');
});

test('K21: 出力した HTML では、案内とボタンを表示しない', async (t) => {
  const first = await boot(t);
  const id = first.api.actions.createDesign('顧客管理', 'kintone');
  const html = first.api.buildStandaloneHtml(first.api.store.state.designs.find((d) => d.id === id), first.api.store.state);
  const { api, $ } = await boot(t, { html });
  api.runCommand('openProcess');
  assert.ok($('#db-view .map-note'));
  assert.doesNotMatch($('#db-view').textContent, /スイムレーン図/);
  assert.equal($(BUTTON), null);
});
