'use strict';
// v2.3.1 の A8: どのメニューも、開いた時に最初の行へフォーカスを移し、↑・↓・Home・End で行を移動できる（キーの処理は共通の関数 menuStep）。
// 使用できない行（灰色の行）は、矢印キーで飛ばす。Tab での移動・Esc で閉じる動作・Enter で実行する動作は変えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const active = () => app.document.activeElement;
  const click = (el) => el.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const key = (k, opts = {}) => {
    const e = new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
    (active() || app.document.body).dispatchEvent(e);
    return e;
  };
  const id = api.actions.createDesign('顧客管理', 'kintone');
  const listId = api.actions.addScreen(id, 'list', api.store.state.designs[0].screens[0].id);
  // ひな形「一覧」の画面を開き、アイテムを 2 つ選ぶ（［編集］［配置］の行を使用できる状態にする）
  const openList = () => {
    api.openDesign(id);
    api.openScreen(listId);
    api.ui.sel = api.currentScreen().parts.slice(0, 2).map((p) => ({ k: 'p', id: p.id }));
    api.updateEditor();
  };
  return { app, api, id, openList, $, $$, active, click, key };
}
// 開いたメニューで、↓ を行の数だけ押すと、使用できる行を上から順に回って最初の行へ戻る。↑・Home・End も確認する
function walkRows(env, rows, label) {
  const { active, key } = env;
  const on = rows.filter((b) => !b.disabled);
  assert.ok(on.length >= 2, `${label}: 使用できる行が 2 つ以上ある`);
  assert.equal(active(), on[0], `${label}: 開いた時に、最初の行へフォーカスを移す`);
  on.slice(1).forEach((b, i) => {
    const e = key('ArrowDown');
    assert.equal(active(), b, `${label}: ↓ の ${i + 1} 回目`);
    assert.equal(e.defaultPrevented, true, `${label}: ページをスクロールしない`);
  });
  key('ArrowDown');
  assert.equal(active(), on[0], `${label}: 最後の行の ↓ は、最初の行`);
  key('ArrowUp');
  assert.equal(active(), on[on.length - 1], `${label}: 最初の行の ↑ は、最後の行`);
  key('Home');
  assert.equal(active(), on[0], `${label}: Home`);
  key('End');
  assert.equal(active(), on[on.length - 1], `${label}: End`);
  key('ArrowUp');
  assert.equal(active(), on[on.length - 2], `${label}: ↑`);
}

test('ツールバーの［改訂履歴］のメニュー: ↑・↓・Home・End で行を移動する', async (t) => {
  const env = await boot(t);
  env.api.openDesign(env.id);
  env.click(env.$('#tb-rev-arrow'));
  walkRows(env, env.$$('#rev-menu-root [role="menuitem"]'), '改訂履歴');
});

for (const [fold, label] of [['screen', '画面'], ['edit', '編集'], ['align', '配置'], ['items', '項目']]) {
  test(`ツールバーの［${label}］のメニュー: ↑・↓・Home・End で行を移動し、使用できない行は飛ばす`, async (t) => {
    const env = await boot(t);
    env.openList();
    env.click(env.$(`#toolbar .fold-btn[data-fold="${fold}"]`));
    const rows = env.$$(`#toolbar .rgroup[data-fold="${fold}"] .fold-pop button`);
    walkRows(env, rows, label);
    if (rows.some((b) => b.disabled)) assert.ok(!rows.filter((b) => b.disabled).includes(env.active()), '使用できない行には止まらない');
  });
}

test('最初の画面の［追加・取り込み］のメニュー: ↑・↓・Home・End で行を移動する', async (t) => {
  const env = await boot(t);
  env.click(env.$('[data-action="home-add-menu"]'));
  walkRows(env, env.$$('.home-add-pop [role="menuitem"]'), '追加・取り込み');
});

test('画面の「…」のメニュー: ↑・↓・Home・End で行を移動し、使用できない行（最初の画面の「前へ移動する」）は飛ばす', async (t) => {
  const env = await boot(t);
  env.api.openDesign(env.id);
  env.click(env.$('#screen-list .sl-more'));
  const rows = env.$$('#screen-menu-root [role="menuitem"]');
  assert.ok(rows.some((b) => b.disabled), '使用できない行がある');
  walkRows(env, rows, '画面の「…」');
});

test('最初の画面のカードの「…」のメニュー: 開いた時に最初の行へフォーカスを移し、↑・↓ で移動する。Esc で閉じて「…」へ戻る', async (t) => {
  const env = await boot(t);
  env.click(env.$('.card-more'));
  walkRows(env, env.$$('.card-menu [role="menuitem"]'), 'カードの「…」');
  env.key('Escape');
  assert.equal(env.$('.card-menu'), null, 'Esc で閉じる');
  assert.equal(env.active(), env.$('.card-more'), 'フォーカスを「…」へ戻す');
});

test('Enter・Tab・文字のキーは、今までどおり（メニューのキーの処理は受け取らない）', async (t) => {
  const env = await boot(t);
  env.api.openDesign(env.id);
  env.click(env.$('#tb-rev-arrow'));
  const first = env.active();
  for (const k of ['Enter', 'Tab', 'a']) {
    const e = env.key(k);
    assert.equal(e.defaultPrevented, false, k);
    assert.equal(env.active(), first, k);
  }
  // Ctrl・Alt を押しながらの矢印キーは、メニューの移動にしない
  env.key('ArrowDown', { ctrlKey: true });
  assert.equal(env.active(), first);
});

test('メニューの中の矢印キーでは、選んだアイテムを動かさない', async (t) => {
  const env = await boot(t);
  env.openList();
  const before = JSON.stringify(env.api.currentScreen().parts.map((p) => [p.x, p.y]));
  env.click(env.$('#tb-rev-arrow'));
  env.key('ArrowDown');
  env.key('ArrowUp');
  assert.equal(JSON.stringify(env.api.currentScreen().parts.map((p) => [p.x, p.y])), before);
});
