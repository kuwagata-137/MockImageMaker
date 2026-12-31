'use strict';
// v2.3.1 の A11: 操作確認モードで画面一覧を開いている時の Esc は、画面一覧だけを閉じる（操作確認モードは終了しない。確認済みの数も残る）。
// 画面一覧を閉じている時の Esc は、今までどおり操作確認モードを終了する。システム全体の操作確認モードと、操作確認用 HTML も同じ動作にする。
// 画面設計の名前は架空の業務（顧客管理）だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const flat = (s) => s.replace(/\s+/g, ' ').trim();

function tools(app) {
  const $ = (sel) => app.document.querySelector(sel);
  const click = (el) => el.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const esc = (target = null) => {
    const e = new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    (target || app.document.activeElement || app.document.body).dispatchEvent(e);
    return e;
  };
  const listBtn = () => $('#wk-band [data-walk="list"]');
  return { $, click, esc, listBtn };
}
async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const id = api.actions.createDesign('顧客管理', 'kintone');
  const first = api.store.state.designs[0].screens[0].id;
  api.actions.addScreen(id, 'list', first);
  api.actions.addScreen(id, 'detail', first);
  return { app, api, id, ...tools(app) };
}

test('画面設計の操作確認モード: 画面一覧を開いている時の Esc は、画面一覧だけを閉じる。次の Esc で終了する', async (t) => {
  const { app, api, id, $, click, esc, listBtn } = await boot(t);
  api.openDesign(id);
  api.runCommand('startWalkthrough');
  assert.ok(api.walkState(), '操作確認モードを開始した');
  const count = flat(listBtn().textContent);
  click(listBtn());
  assert.equal($('#wk-list').hidden, false);
  const e = esc();
  assert.equal(e.defaultPrevented, true);
  assert.ok(api.walkState(), '操作確認モードは終了しない');
  assert.equal($('#wk-list').hidden, true, '画面一覧を閉じる');
  assert.equal(listBtn().getAttribute('aria-pressed'), 'false');
  assert.equal(flat(listBtn().textContent), count, '確認済みの数は残る');
  assert.equal(app.document.activeElement, listBtn(), 'フォーカスを［画面一覧］に戻す');
  esc();
  assert.equal(api.walkState(), null, '画面一覧を閉じている時の Esc は、今までどおり終了する');
});

test('画面一覧の中にフォーカスがある時の Esc でも、画面一覧だけを閉じる', async (t) => {
  const { api, id, $, click, esc, listBtn } = await boot(t);
  api.openDesign(id);
  api.runCommand('startWalkthrough');
  click(listBtn());
  const row = $('#wk-list [data-wl-design]');
  assert.ok(row, '画面一覧に画面の行がある');
  esc(row);
  assert.ok(api.walkState());
  assert.equal($('#wk-list').hidden, true);
});

test('システム全体の操作確認モード: 画面一覧を開いている時の Esc は、画面一覧だけを閉じる', async (t) => {
  const { api, $, click, esc, listBtn } = await boot(t);
  api.startSystemWalk('kintone');
  click(listBtn());
  esc();
  assert.ok(api.walkState());
  assert.equal($('#wk-list').hidden, true);
  esc();
  assert.equal(api.walkState(), null);
});

test('操作確認用 HTML: 画面一覧を開いている時の Esc は、画面一覧を閉じる（操作確認は終了しない）', async (t) => {
  const { api } = await boot(t);
  const v = bootApp({ html: api.buildWalkHtml(api.store.state, 'kintone'), url: 'https://localhost/vendor/kintone_操作確認.html' });
  t.after(() => v.close());
  const vapi = await v.api();
  const { $, click, esc, listBtn } = tools(v);
  assert.ok(vapi.walkState());
  click(listBtn());
  assert.equal($('#wk-list').hidden, false);
  esc();
  assert.equal($('#wk-list').hidden, true, '画面一覧を閉じる');
  assert.ok(vapi.walkState(), '操作確認用 HTML は、Esc で終了しない');
  esc();
  assert.ok(vapi.walkState());
});

test('開いているメニューがある時は、メニューを先に閉じ、画面一覧は開いたままにする', async (t) => {
  const { api, $, click, esc, listBtn } = await boot(t);
  api.startSystemWalk('kintone');
  click(listBtn());
  api.walkState().ktMenu = true; // kintone のサイドメニューを開いた状態
  esc();
  assert.equal(api.walkState().ktMenu, false, 'メニューを閉じる');
  assert.equal($('#wk-list').hidden, false, '画面一覧は開いたまま');
});
