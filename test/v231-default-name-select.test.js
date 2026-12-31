'use strict';
// v2.3.1 の A4・B1: 右のパネルの名前の欄（項目名・ボタンの文字・見出しの文字など）が、置いた時にアプリが付けた文字（既定の文字）のままの時は、
// 欄を押した時（フォーカスが入った時）に全部の文字を選択する。名前を付けた後の欄は、今までどおり、押した位置にカーソルが入る。
// アイテムを置いた直後は、フォーカスを欄へ移さない（Delete と矢印キーを、置いたアイテムに使うため。v2.2.0 の決定）。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('備品の貸出', 'kintone');
  api.openDesign(id);
  const sid = api.currentScreen().id;
  const field = () => $('#side-settings [data-pf="label"]');
  const range = (el) => [el.selectionStart, el.selectionEnd];
  const place = (type, at = { x: 40, y: 80 }) => { const pid = api.actions.addPart(id, sid, type, at); api.selectPart(pid); return pid; };
  const fire = (el, type) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true }));
  // 欄をマウスで 1 回押す（ブラウザは、押した位置にカーソルを入れてから click を起こす）
  const press = (el, caret = [1, 1]) => { fire(el, 'mousedown'); el.focus(); el.setSelectionRange(...caret); fire(el, 'mouseup'); fire(el, 'click'); };
  const rename = (el, value) => { el.focus(); el.value = value; el.dispatchEvent(new app.window.Event('input', { bubbles: true })); el.dispatchEvent(new app.window.Event('change', { bubbles: true })); };
  return { app, api, $, id, sid, field, range, place, press, rename };
}

test('既定の文字のままのボタンの文字: 欄を 1 回押すと、全部の文字を選択する。名前を付けた後は、押した位置にカーソルが入る', async (t) => {
  const { app, field, range, place, press, rename } = await boot(t);
  place('button');
  assert.equal(field().value, 'ボタン');
  press(field());
  assert.deepEqual(range(field()), [0, 3], '既定の文字「ボタン」を全部選択する');
  press(field(), [2, 2]);
  assert.deepEqual(range(field()), [2, 2], 'フォーカスがある欄をもう 1 回押した時は、押した位置にカーソルが入る');
  rename(field(), '登録する');
  app.document.activeElement.blur();
  press(field(), [1, 1]);
  assert.deepEqual(range(field()), [1, 1], '名前を付けた後は選択しない');
});

test('既定の文字のままの欄を、ドラッグして一部を選んだ時は、選んだ範囲を変えない。キーで移った時も全部を選択する', async (t) => {
  const { app, field, range, place, press } = await boot(t);
  place('heading');
  press(field(), [0, 2]);
  assert.deepEqual(range(field()), [0, 2]);
  app.document.activeElement.blur();
  field().setSelectionRange(1, 1);
  field().focus();
  assert.deepEqual(range(field()), [0, field().value.length], 'Tab などでフォーカスが入った時');
});

test('項目名: 既定の「項目名」「項目名 2」は選択し、付けた名前は選択しない。項目一覧の項目名の欄も同じ', async (t) => {
  const { app, api, id, field, range, place, press, rename } = await boot(t);
  place('text1');
  assert.equal(field().value, '項目名');
  press(field());
  assert.deepEqual(range(field()), [0, 3]);
  rename(field(), '項目名 2');
  app.document.activeElement.blur();
  press(field());
  assert.deepEqual(range(field()), [0, 5], '点検の「最初の値のまま」と同じ判定');
  rename(field(), '件名');
  app.document.activeElement.blur();
  press(field());
  assert.deepEqual(range(field()), [1, 1]);
  // 項目一覧（データベースの項目）で選んだ項目
  const item = api.actions.addItem(id, 'number');
  api.selectItem(item);
  press(field());
  assert.deepEqual([field().value, range(field())], ['項目名', [0, 3]]);
  rename(field(), '数量');
  app.document.activeElement.blur();
  press(field());
  assert.deepEqual(range(field()), [1, 1]);
});

test('説明文・表・グループ枠: 種類ごとの既定の文字と比べる。ほかの種類の既定の文字と同じ名前は選択しない', async (t) => {
  const { app, field, range, place, press, rename } = await boot(t);
  place('desc');
  press(field());
  assert.deepEqual(range(field()), [0, '説明の文を書きます。'.length]);
  place('frame', { x: 40, y: 300 });
  press(field());
  assert.deepEqual([field().value, range(field())], ['グループ名', [0, 5]]);
  place('button', { x: 600, y: 80 });
  rename(field(), '見出し');
  app.document.activeElement.blur();
  press(field());
  assert.deepEqual(range(field()), [1, 1], 'ボタンに付けた「見出し」は、ボタンの既定の文字ではない');
});

test('アイテムを置いた直後は、フォーカスを名前の欄へ移さない', async (t) => {
  const { app, $, field } = await boot(t);
  $('[data-action="toggle-item-list"]').click();
  $('.pal-btn[data-type="button"]').click();
  assert.ok(field(), '右のパネルに設定を表示する');
  assert.notEqual(app.document.activeElement, field());
  assert.ok(!app.document.activeElement.matches('input, textarea'), 'どの欄にもフォーカスがない');
});

// 段階監査の指摘: 押した瞬間に全部を選択すると、ブラウザが「選択した文字のドラッグ」を始め、ドラッグで一部を選べなかった。
// マウスで押してフォーカスが入る時は、押し終わった時（click）にだけ選択する。本物のマウスの動作は、非表示の Chrome で確認する
test('マウスで押してフォーカスが入った時は、押した時には選択しない。Tab で入った後に → キーを押し、欄の途中を押すと、カーソルが入る', async (t) => {
  const { app, field, range, place } = await boot(t);
  const fire = (el, type) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true }));
  place('button');
  let el = field();
  fire(el, 'mousedown');
  el.setSelectionRange(1, 1); // ブラウザが、押した位置にカーソルを入れる
  el.focus();
  assert.deepEqual(range(el), [1, 1], '押した直後は、全部を選択しない（ドラッグで一部を選べる）');
  el.setSelectionRange(1, 2); // ドラッグで 2 文字目を選ぶ
  fire(el, 'mouseup');
  fire(el, 'click');
  assert.deepEqual(range(el), [1, 2], 'ドラッグで選んだ範囲を変えない');
  // Tab で入る → → キー → 欄の途中を押す
  app.document.activeElement.blur();
  el = field();
  el.focus();
  assert.deepEqual(range(el), [0, 3], 'キーで入った時は、入った時に全部を選択する');
  el.setSelectionRange(3, 3); // → キー
  fire(el, 'mousedown');
  el.setSelectionRange(1, 1);
  fire(el, 'mouseup');
  fire(el, 'click');
  assert.deepEqual(range(el), [1, 1], 'フォーカスがある欄を押した時は、押した位置にカーソルが入る');
});
