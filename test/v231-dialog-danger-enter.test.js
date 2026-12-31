'use strict';
// v2.3.1 の A1: 肯定のボタンが赤（元に戻せない操作・データを置き換える操作）のウィンドウでは、ボタンの外で押した Enter で肯定を実行しない。
// フォーカスがボタンの外にある時の Enter は、何も実行せず、フォーカスを［キャンセル］に戻す。赤いボタンの上の Enter とクリックは、今までどおり実行する。
// 肯定のボタンが赤でないウィンドウの Enter は、今までどおり肯定にする。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const click = (el) => el.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const enter = (target, opts = {}) => {
    const e = new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...opts });
    target.dispatchEvent(e);
    return e;
  };
  const designs = () => Array.from(api.store.state.designs, (d) => d.name);
  // 画面設計をごみ箱へ移し、最初の画面のごみ箱で［この画面設計を完全に削除する］を押して、確認のウィンドウを開く
  const openDeleteForever = async () => {
    const id = api.actions.createDesign('削除の確認用', 'kintone');
    api.actions.trashDesign(id);
    api.goHome();
    click($('[data-action="toggle-trash"]'));
    click($('[data-action="delete-forever"]'));
    await waitFor(() => $('.modal'), { label: '完全に削除する確認のウィンドウ' });
    return id;
  };
  return { app, api, $, click, enter, designs, openDeleteForever };
}

test('完全に削除する確認: 開いた時のフォーカスは［キャンセル］。肯定のボタンは赤', async (t) => {
  const { app, $, openDeleteForever } = await boot(t);
  await openDeleteForever();
  assert.ok($('.modal [data-dlg="ok"]').classList.contains('danger'));
  assert.equal(app.document.activeElement, $('.modal [data-dlg="cancel"]'));
});

test('完全に削除する確認: ウィンドウの余白を押した後の Enter では、削除しない。フォーカスを［キャンセル］に戻す', async (t) => {
  const { app, $, enter, designs, openDeleteForever } = await boot(t);
  await openDeleteForever();
  // 余白を押すと、フォーカスがボタンから外れる（キーは、ページ全体に届く）
  app.document.activeElement.blur();
  assert.equal(app.document.activeElement, app.document.body);
  const e = enter(app.document.body);
  assert.ok($('.modal'), 'ウィンドウは閉じない');
  assert.deepEqual(designs(), ['削除の確認用'], '削除しない');
  assert.equal(e.defaultPrevented, true);
  assert.equal(app.document.activeElement, $('.modal [data-dlg="cancel"]'), 'フォーカスを［キャンセル］に戻す');
});

test('完全に削除する確認: 説明文の上で押した Enter でも、削除しない', async (t) => {
  const { app, $, enter, designs, openDeleteForever } = await boot(t);
  await openDeleteForever();
  app.document.activeElement.blur();
  enter($('.modal .modal-body'));
  assert.ok($('.modal'));
  assert.deepEqual(designs(), ['削除の確認用']);
});

test('完全に削除する確認: 赤いボタンのクリックでは、今までどおり削除する', async (t) => {
  const { $, click, designs, openDeleteForever } = await boot(t);
  await openDeleteForever();
  click($('.modal [data-dlg="ok"]'));
  await waitFor(() => !$('.modal'), { label: 'ウィンドウが閉じる' });
  assert.deepEqual(designs(), []);
});

test('完全に削除する確認: ボタンの上の Enter は、ブラウザの動作（そのボタンを押す）に任せる', async (t) => {
  const { app, $, enter, designs, openDeleteForever } = await boot(t);
  await openDeleteForever();
  for (const sel of ['[data-dlg="ok"]', '[data-dlg="cancel"]']) {
    const b = $(`.modal ${sel}`);
    b.focus();
    const e = enter(b);
    assert.equal(e.defaultPrevented, false, sel);
    assert.equal(app.document.activeElement, b, `${sel}: フォーカスを動かさない`);
  }
  assert.deepEqual(designs(), ['削除の確認用']);
});

test('画面を削除する確認（元に戻せる操作。肯定のボタンは赤）でも、余白を押した後の Enter では削除しない', async (t) => {
  const { app, api, $, enter } = await boot(t);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.actions.addScreen(id, 'blank', api.store.state.designs[0].screens[0].id);
  api.openDesign(id);
  api.runCommand('deleteScreen');
  await waitFor(() => $('.modal'), { label: '画面を削除する確認のウィンドウ' });
  assert.ok($('.modal [data-dlg="ok"]').classList.contains('danger'));
  app.document.activeElement.blur();
  enter(app.document.body);
  assert.ok($('.modal'));
  assert.equal(api.store.state.designs[0].screens.length, 2);
  assert.equal(app.document.activeElement, $('.modal [data-dlg="cancel"]'));
});

test('肯定のボタンが赤でないウィンドウ: ボタンの外の Enter は、今までどおり肯定にする', async (t) => {
  const { app, api, $, enter } = await boot(t);
  const done = api.newSystemWithDialog();
  const name = $('.modal [name=name]');
  name.value = '受注管理';
  name.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  enter(name);
  await done;
  assert.equal($('.modal'), null);
  assert.deepEqual(Array.from(api.store.state.systems, (y) => y.name), ['受注管理']);
});
