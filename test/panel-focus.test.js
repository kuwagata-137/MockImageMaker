'use strict';
// v2.2.0 段階 4 の再確認の指摘（中A）: 右のパネルの欄を操作して描き直した後も、フォーカスを同じ欄に残す。フォーカスがページ全体に移ると、
// 続けて押した矢印キー・Delete で、選んでいるアイテムが動く・削除されるため。
// 全部の欄を本物のキーで調べるのは tools/shoot-app.js --only=focus。ここでは、欄の種類ごとの代表と、欄がなくなった時の移り先を確かめる。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, systemState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

async function boot(t, state = sampleState()) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state) } });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (s) => app.document.querySelector(s);
  const active = () => app.document.activeElement;
  const focus = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.focus(); return el; };
  const change = (el, value) => { if (el.type === 'checkbox') el.checked = value; else el.value = value; el.dispatchEvent(new app.window.Event('change', { bubbles: true })); };
  const key = (k, el = active()) => el.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  return { app, T, $, active, focus, change, key };
}
function addButton(T, type = 'button') {
  T.openDesign('d1');
  T.actions.addPart('d1', T.ui.screenId, type, { x: 32, y: 320 });
  const { id } = T.currentScreen().parts.at(-1);
  T.selectPart(id);
  return id;
}

test('選択欄の値を変えて右のパネルを描き直しても、同じ欄にフォーカスが残り、続けて押した矢印キーと Delete でアイテムが動かない・消えない', async (t) => {
  const { T, active, focus, change, key } = await boot(t);
  const id = addButton(T);
  const el = focus('#side-settings [data-pf="props.to"]');
  change(el, 'screen');
  assert.equal(el.isConnected, false, '右のパネルを描き直した');
  assert.equal(active().dataset.pf, 'props.to');
  ['ArrowDown', 'ArrowRight', 'Delete', 'Backspace'].forEach((k) => key(k));
  // 右のパネルのボタン・見出しにフォーカスがある時も同じ
  focus('#side-settings summary');
  ['ArrowDown', 'Delete'].forEach((k) => key(k));
  const p = T.currentScreen().parts.find((x) => x.id === id);
  assert.deepEqual([p.x, p.y], [32, 320]);
  // フォーカスがパネルから外れると、矢印キーでアイテムが動く
  active().blur();
  key('ArrowRight');
  assert.equal(T.currentScreen().parts.find((x) => x.id === id).x, 40);
});

test('チェックボックス・ボタン・区分の見出しを操作しても、同じ欄にフォーカスが残る', async (t) => {
  const { T, $, active, focus, change } = await boot(t);
  T.openDesign('d1');
  T.selectPart('p1');
  const head = focus('#side-settings summary[data-action="settings-fold"]');
  const { foldKey } = head.closest('details').dataset;
  head.click();
  assert.equal(active().tagName, 'SUMMARY');
  assert.equal(active().closest('details').dataset.foldKey, foldKey);
  active().click();
  const box = [...$('#side-settings').querySelectorAll('input[type=checkbox]')].find((x) => !x.disabled);
  const mark = JSON.stringify({ ...box.dataset });
  box.focus();
  change(box, !box.checked);
  assert.equal(JSON.stringify({ ...active().dataset }), mark);
});

test('マウスで選択ボタン・選択欄・チェックボックス・ボタンを操作した後は、フォーカスが欄に残らず、矢印キー・Delete・Esc が選んだアイテムの操作になる', async (t) => {
  const { app, T, $, active, change, key } = await boot(t);
  const { body } = app.document;
  // ブラウザと同じ順（押す → フォーカスが移る → click → change）で起こす
  const mouse = (el, { value } = {}) => {
    const fire = (type) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true }));
    if (fire('mousedown')) el.focus();
    fire('mouseup');
    if (value === undefined) el.click(); else fire('click');
    if (value !== undefined) change(el, value);
  };
  const id = addButton(T);
  const at = () => { const p = T.currentScreen().parts.find((x) => x.id === id); return p && p.x; };
  mouse($('#side-settings [data-pf="props.to"]'), { value: 'screen' });
  assert.equal(active(), body, '描き直した選択欄');
  key('ArrowRight');
  assert.equal(at(), 40);
  assert.equal($('#side-settings [data-pf="props.to"]').value, 'screen', '選択欄の値は変わらない');
  // 描き直さない欄も同じ
  mouse($('#side-settings [data-pf="numbered"]'));
  assert.equal(active(), body);
  const radio = [...$('#side-settings').querySelectorAll('input[type=radio]')].find((x) => !x.checked);
  mouse(radio);
  assert.equal(active(), body);
  key('ArrowRight');
  assert.equal(at(), 48);
  // 値を変えなかった選択欄は、一覧を閉じないように、押しただけではフォーカスを外さない。続けてキーで変えた時は、欄にフォーカスを残す
  mouse($('#side-settings [data-pf="props.to"]'));
  assert.equal(active().dataset.pf, 'props.to');
  key('ArrowDown');
  change(active(), 'back');
  assert.equal(active().dataset.pf, 'props.to');
  // マウスで見出しを押すと、パネルの中のフォーカスが外れる
  mouse($('#side-settings summary'));
  assert.equal(active(), body);
  key('Escape');
  assert.equal(T.ui.sel.length, 0);
  T.selectPart(id);
  mouse($('#side-settings summary'));
  key('Delete');
  assert.equal(at(), undefined);
});

test('アプリの画面の工程の設定も、マウスで操作した後は、フォーカスが欄に残らない。文字の欄は残る', async (t) => {
  const { app, T, $, active, change } = await boot(t, systemState());
  T.openSystem('y1', { panel: 'swimlane' });
  T.selectStep(T.store.state.systems[0].swimlane.steps[0].id);
  const down = (el) => { el.dispatchEvent(new app.window.MouseEvent('mousedown', { bubbles: true, cancelable: true })); el.focus(); el.dispatchEvent(new app.window.MouseEvent('mouseup', { bubbles: true })); };
  for (const sel of ['[data-action="sys-step-align"][data-align="right"]', '[data-sw="look-dashed"]']) {
    const el = $(`#sys-side ${sel}`);
    down(el);
    el.click();
    assert.equal(active(), app.document.body, sel);
  }
  const size = $('#sys-side [data-sw="look-fs"]');
  down(size);
  change(size, '17');
  assert.equal(active().dataset.sw, 'look-fs');
});

test('設定一括変更の「複数の値」のチェックボックスをキーで変えても、同じ欄にフォーカスが残る', async (t) => {
  const { T, active, focus } = await boot(t);
  T.openDesign('d1');
  T.ui.sel = ['p1', 'p2'].map((id) => ({ k: 'p', id }));
  T.updateEditor();
  const box = focus('#side-settings [data-bulk="required"]');
  assert.equal(box.indeterminate, true);
  box.click();
  assert.equal(active().dataset.bulk, 'required');
});

test('文字の欄を Tab キーで離れて描き直した時は、次の欄へフォーカスが移る。画面設計を押して離れた時は、右のパネルへ戻さない', async (t) => {
  const { app, T, $, active, focus, change, key } = await boot(t, systemState());
  T.openSystem('y1', { panel: 'swimlane' });
  T.selectStep(T.store.state.systems[0].swimlane.steps[0].id);
  const size = focus('#sys-side [data-sw="look-fs"]');
  // ブラウザは、欄を離れる途中（フォーカスがどこにもない時）に change を起こす
  key('Tab');
  size.blur();
  change(size, '17');
  assert.equal(size.isConnected, false);
  assert.ok($('#sys-side').contains(active()), '次の欄へ移る');
  assert.notEqual(active().dataset.sw, 'look-fs');
  active().dispatchEvent(new app.window.KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
  const again = focus('#sys-side [data-sw="look-fs"]');
  $('#sys-view').dispatchEvent(new app.window.MouseEvent('mousedown', { bubbles: true, button: 2 }));
  again.blur();
  change(again, '18');
  assert.equal(active(), app.document.body);
});

test('操作した欄がなくなった時は、右のパネルの近い欄へフォーカスが移る。確認のウィンドウを閉じた時は、開いた欄へ戻る', async (t) => {
  const { T, $, active, focus } = await boot(t, systemState());
  T.openSystem('y1', { panel: 'swimlane' });
  T.selectStep(T.store.state.systems[0].swimlane.steps[0].id);
  focus('#sys-side [data-action="sys-edge-del"]').click();
  assert.ok($('#sys-side-panel').contains(active()));
  assert.notEqual(active().dataset.sw, 'link-to', '選ぶと矢印が追加される欄へは移さない');
  focus('#sys-side [data-action="sys-step-del"]').click();
  assert.ok($('#sys-side-panel').contains(active()));
  // 使っているステータスの削除は、確認のウィンドウを開く
  T.openDesign('d1');
  const st = T.currentDesign().items.find((i) => i.type === 'status');
  T.store.commit((s) => { s.designs[0].items.find((i) => i.id === st.id).props.actions = [{ id: 'a1', from: 't1', to: 't2', name: '申請する', who: '', cond: '' }]; });
  T.openItemsPanel();
  T.selectItem(st.id);
  const del = [...$('#side-settings').querySelectorAll('button')].find((b) => /del/.test(b.dataset.action || '') && b.closest('[data-fold-key]') && !b.disabled);
  assert.ok(del);
  const mark = JSON.stringify({ ...del.dataset });
  del.focus();
  del.click();
  await tick();
  const cancel = $('.modal [data-dlg="cancel"]');
  assert.ok(cancel, '確認のウィンドウが開く');
  cancel.click();
  assert.equal(JSON.stringify({ ...active().dataset }), mark);
});

test('AI が同じ画面設計を変更して描き直しても、操作中の選択欄にフォーカスが残る', async (t) => {
  const { T, active, focus } = await boot(t);
  addButton(T);
  focus('#side-settings [data-pf="props.to"]');
  const r = await T.aiDispatch('edit_items', { design: 'd1', ops: [{ op: 'add', name: '電話番号', type: 'text1' }] }, { session: 's', client: 'claude-code' });
  assert.equal(plain(r).ok, true);
  assert.equal(active().dataset.pf, 'props.to');
});
