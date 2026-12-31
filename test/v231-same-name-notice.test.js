'use strict';
// v2.3.1 の C7: 画面設計を作成した時と、名前を変更した時に、同じ名前の画面設計がほかにある場合は、通知だけを表示する。
// 作成と名前の変更は止めない。確認のウィンドウは追加しない。ごみ箱の中の画面設計は数えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

const NOTICE = '同じ名前の画面設計「顧客管理」が、ほかにもあります。名前を変更すると、区別できます。';

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const click = (el) => el.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const toast = () => { const el = $('#toast'); return el.hidden ? '' : el.textContent; };
  const names = () => Array.from(api.store.state.designs, (d) => d.name).sort();
  // ウィンドウの名前の欄に入力して、肯定のボタンを押す
  const fill = async (name) => {
    await waitFor(() => $('.modal [name=name]'), { label: '名前の欄のあるウィンドウ' });
    const input = $('.modal [name=name]');
    input.value = name;
    input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    click($('.modal [data-dlg="ok"]'));
    await waitFor(() => !$('.modal'), { label: 'ウィンドウが閉じる' });
  };
  // 最初の画面の［新しい画面設計］から作成する
  const create = async (name) => {
    api.goHome();
    click($('[data-action="new"]'));
    await fill(name);
  };
  return { app, api, $, click, toast, names, fill, create };
}

test('作成: 同じ名前の画面設計がほかにある時は、作成した後に通知する（作成は止めない。確認のウィンドウは開かない）', async (t) => {
  const { api, $, toast, names, create } = await boot(t);
  await create('顧客管理');
  assert.equal(toast(), '', '1 つ目は通知しない');
  await create('顧客管理');
  assert.deepEqual(names(), ['顧客管理', '顧客管理'], '作成する');
  assert.equal(toast(), NOTICE);
  assert.equal($('.modal'), null);
  assert.equal(api.ui.view, 'editor', '作成した画面設計を開く');
});

test('作成: 名前が違う時と、同じ名前の画面設計がごみ箱の中だけにある時は、通知しない', async (t) => {
  const { api, toast, create } = await boot(t);
  api.actions.trashDesign(api.actions.createDesign('顧客管理', 'kintone'));
  await create('顧客管理');
  assert.equal(toast(), '');
  await create('備品の貸出');
  assert.equal(toast(), '');
});

test('名前の変更（カードの「…」のウィンドウ）: 同じ名前になった時に通知する。名前は変更する', async (t) => {
  const { api, $, click, toast, names, fill } = await boot(t);
  api.actions.createDesign('顧客管理', 'kintone');
  const id = api.actions.createDesign('備品の貸出', 'kintone');
  api.goHome();
  click($(`.card-more[data-id="${id}"]`));
  click($('.card-menu [data-action="rename"]'));
  await fill('顧客管理');
  assert.deepEqual(names(), ['顧客管理', '顧客管理']);
  assert.equal(toast(), NOTICE);
});

test('名前の変更（右のパネルの欄）: 同じ名前になった時に通知する。入力中の文字の保存では通知しない', async (t) => {
  const { app, api, $, toast, names } = await boot(t);
  api.actions.createDesign('顧客管理', 'kintone');
  const id = api.actions.createDesign('備品の貸出', 'kintone');
  api.openDesign(id);
  const input = $('#side-settings [data-field="design-name"]');
  input.focus();
  input.value = '顧客管理';
  input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  assert.equal(toast(), '', '入力の途中では通知しない');
  input.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  assert.deepEqual(names(), ['顧客管理', '顧客管理']);
  assert.equal(toast(), NOTICE);
});

test('名前の変更: ほかに同じ名前がない時は通知しない', async (t) => {
  const { api, $, click, toast, fill } = await boot(t);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.goHome();
  click($(`.card-more[data-id="${id}"]`));
  click($('.card-menu [data-action="rename"]'));
  await fill('顧客台帳');
  assert.equal(api.store.state.designs[0].name, '顧客台帳');
  assert.equal(toast(), '');
});
