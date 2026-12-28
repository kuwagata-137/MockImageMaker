'use strict';
// v2.2.2 の K32: ウィンドウの入力に誤りがある時は、注意文を表示し、誤りのある欄に赤い枠（aria-invalid）を付けて、入力できる状態にする。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const ok = () => $('.modal [data-dlg="ok"]').click();
  const type = (el, value) => { el.value = value; ['input', 'change'].forEach((k) => el.dispatchEvent(new app.window.Event(k, { bubbles: true }))); };
  const marked = () => [...app.document.querySelectorAll('.modal [aria-invalid="true"]')];
  // 誤りのある欄 el だけに赤い枠を付け、その欄に入力位置を移す
  const wrong = (el, text) => {
    assert.match($('.modal .modal-error').textContent, text);
    assert.deepEqual(marked(), [el]);
    assert.equal(app.document.activeElement, el);
  };
  return { app, api, $, ok, type, marked, wrong };
}

test('新しいアプリ: 名前が空の時は、名前の欄に赤い枠を付けて入力位置を移し、入力を始めると枠を外す', async (t) => {
  const { api, $, ok, type, marked, wrong } = await boot(t);
  const done = api.newSystemWithDialog();
  $('.modal [name=description]').focus();
  ok();
  wrong($('.modal [name=name]'), /名前を書いてください/);
  type($('.modal [name=name]'), '受注管理');
  assert.deepEqual(marked(), []);
  // 名前を入力した後の誤りは、システムの名前の欄に移る
  const sel = $('.modal .target-select');
  type(sel, '__other__');
  $('.modal [name=name]').focus();
  ok();
  wrong($('.modal .target-other'), /システムの名前を書いてください/);
  type($('.modal .target-other'), '社内ポータル');
  ok();
  await done;
  assert.equal(api.store.state.systems[0].target, '社内ポータル');
});

test('新しい画面設計・新しいシステム・名前の変更でも、誤りのある欄に入力位置を移す', async (t) => {
  const { api, $, ok, type, wrong } = await boot(t);
  const cancel = () => $('.modal [data-dlg="cancel"]').click();
  api.runCommand('newDesign');
  $('.modal .target-select').focus();
  ok();
  wrong($('.modal [name=name]'), /名前を書いてください/);
  cancel();
  await new Promise((r) => setTimeout(r, 0));
  api.runCommand('newTarget');
  if (!$('.modal')) $('[data-action="new-target"]').click();
  type($('.modal [name=name]'), 'kintone');
  $('.modal [data-dlg="ok"]').focus();
  ok();
  wrong($('.modal [name=name]'), /もうあります/);
  cancel();
});
