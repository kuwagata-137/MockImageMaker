'use strict';
// v2.2.2 の K36: 入力欄のあるウィンドウで Esc を押しても、入力した内容を確認なしで消さない。
// 漢字変換中の Esc は、変換だけを取り消す（ウィンドウは閉じない）。入力を変えていない時は、1 回の Esc で閉じる。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const NOTICE = '入力した内容があります。もう一度 Esc を押すと、保存せずに閉じます。';

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const esc = (opts = {}) => {
    const e = new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...opts });
    (app.document.activeElement || app.document.body).dispatchEvent(e);
    return e;
  };
  const type = (el, value) => { el.focus(); el.value = value; el.dispatchEvent(new app.window.Event('input', { bubbles: true })); };
  const notice = () => { const el = $('.modal .modal-notice'); return el && !el.hidden ? el.textContent : ''; };
  const openNew = () => { const done = api.newSystemWithDialog(); return { done, name: $('.modal [name=name]'), desc: $('.modal [name=description]') }; };
  return { app, api, $, esc, type, notice, openNew };
}

test('入力を変えていない時の Esc は、今までどおり 1 回で閉じる', async (t) => {
  const { $, esc, openNew } = await boot(t);
  openNew();
  esc();
  assert.equal($('.modal'), null);
});

test('入力を変えた時の 1 回目の Esc は、同じウィンドウの中に注意を表示し、2 回目で閉じる', async (t) => {
  const { api, $, esc, type, notice, openNew } = await boot(t);
  const w = openNew();
  type(w.desc, '受注を登録する');
  const e = esc();
  assert.ok($('.modal'), '1 回目では閉じない');
  assert.equal(e.defaultPrevented, true);
  assert.equal(notice(), NOTICE);
  assert.equal(w.desc.value, '受注を登録する', '入力は残る');
  esc();
  assert.equal($('.modal'), null, '2 回目で閉じる');
  await w.done;
  assert.equal(api.store.state.systems.length, 0, '保存しない');
});

test('注意の後に入力を続けると、注意を消し、次の Esc でもう一度注意を表示する。Esc を押し続けても閉じない', async (t) => {
  const { $, esc, type, notice, openNew } = await boot(t);
  const w = openNew();
  type(w.name, '受注管理');
  esc();
  esc({ repeat: true });
  assert.ok($('.modal'), '押し続けた時の繰り返しは、2 回目に数えない');
  type(w.name, '受注管理アプリ');
  assert.equal(notice(), '', '入力を続けると、注意を消す');
  esc();
  assert.equal(notice(), NOTICE);
  assert.ok($('.modal'));
});

test('入力を元に戻した時は、1 回で閉じる', async (t) => {
  const { $, esc, type, openNew } = await boot(t);
  const w = openNew();
  type(w.name, '受注管理');
  type(w.name, '');
  esc();
  assert.equal($('.modal'), null);
});

test('漢字変換中の Esc（isComposing か keyCode 229）では、ウィンドウを閉じず、注意も表示しない', async (t) => {
  const { app, $, esc, type, notice, openNew } = await boot(t);
  const w = openNew();
  for (const opts of [{ isComposing: true }, { keyCode: 229 }]) {
    const e = esc(opts);
    assert.ok($('.modal'), JSON.stringify(opts));
    assert.equal(e.defaultPrevented, false, '変換を取り消す動作を止めない');
  }
  type(w.name, '受注');
  esc({ isComposing: true });
  esc({ keyCode: 229 });
  assert.ok($('.modal'));
  assert.equal(notice(), '');
  assert.equal(app.document.activeElement, w.name);
});

test('チェックと選択欄を変えた時も注意を表示する。チェックを元に戻した時は、1 回で閉じる', async (t) => {
  const { app, api, $, esc, notice } = await boot(t);
  const id = api.actions.createDesign('受注管理', 'kintone');
  api.goHome();
  const toggle = () => { const c = $('.modal [data-xbox="html"] [data-xmove]'); c.checked = !c.checked; c.dispatchEvent(new app.window.Event('change', { bubbles: true })); };
  api.openExportDialog(id);
  toggle();
  esc();
  assert.equal(notice(), NOTICE);
  esc();
  assert.equal($('.modal'), null);
  api.openExportDialog(id);
  toggle();
  toggle();
  esc();
  assert.equal($('.modal'), null);
  api.newSystemWithDialog();
  const sel = $('.modal .target-select');
  sel.value = 'b:salesforce';
  sel.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  esc();
  assert.equal(notice(), NOTICE);
});

test('名前で検索する欄と、アプリで絞り込む欄は、保存する入力に数えない', async (t) => {
  const { app, api, $, esc, type } = await boot(t);
  api.actions.createDesign('受注管理', 'kintone');
  const sys = api.actions.createSystem({ name: '営業管理' });
  api.goHome();
  api.openSystem(sys);
  $('#sys-list .sys-add').click();
  $('#sys-menu-root [data-action="sys-add-same"]').click();
  await new Promise((r) => setTimeout(r, 0));
  type($('.modal .pick-search'), '受注');
  const f = $('.modal .pick-sys');
  f.value = 'y:' + sys;
  f.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  esc();
  assert.equal($('.modal'), null);
});

test('保存する内容のないウィンドウ（見るだけのウィンドウ）は、検索する文字を入力していても 1 回で閉じる', async (t) => {
  const { $, esc, type, api } = await boot(t);
  api.runCommand('globalSearch');
  const input = $('#gs-input');
  assert.ok(input, '全体検索のウィンドウ');
  type(input, '顧客');
  esc();
  assert.equal($('.modal'), null);
});

test('キャンセルのボタンは、入力を変えた時も 1 回で閉じる', async (t) => {
  const { $, type, openNew } = await boot(t);
  const w = openNew();
  type(w.name, '受注管理');
  $('.modal [data-dlg="cancel"]').click();
  assert.equal($('.modal'), null);
});
