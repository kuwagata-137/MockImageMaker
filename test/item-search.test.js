'use strict';
// v2.2.0 段階 3: アイテム検索（アイテム一覧の上の欄で、項目とアイテムを名前で絞り込む）のテスト。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, tick } = require('./ai-fixtures');

async function boot(t, opts = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) }, ...opts });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const click = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.click(); };
  const input = () => $('#pal-search');
  const type = (text, { composing = false } = {}) => {
    input().value = text;
    input().dispatchEvent(new app.window.InputEvent('input', { bubbles: true, isComposing: composing }));
  };
  const key = (k, target = input()) => target.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const items = () => $$('#side-box .pal-item span').map((e) => e.textContent);
  const kinds = () => $$('#side-box .pal-btn').map((e) => e.dataset.type);
  if (!opts.html) T.openDesign('d1');
  await tick();
  return { app, T, $, $$, click, input, type, key, items, kinds };
}

test('アイテムの一覧を開くと検索欄にフォーカスし、入力した文字を名前に含む項目とアイテムだけを表示する', async (t) => {
  const { app, $, $$, click, input, type, items, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  assert.equal(app.document.activeElement, input());
  const [allItems, allKinds] = [items().length, kinds().length];
  type('顧客');
  assert.deepEqual(items().sort(), ['顧客コード', '顧客名']);
  assert.deepEqual(kinds(), []);
  assert.deepEqual($$('#side-box .pal-head .n').map((e) => e.textContent), ['2'], '一致しない組は表示せず、組の件数は一致した数にする');
  type('日');
  assert.deepEqual(items(), []);
  assert.ok(kinds().includes('date') && kinds().includes('datetime'), '「日付」と「日時」');
  type('');
  assert.deepEqual([items().length, kinds().length], [allItems, allKinds], '空にすると全部を表示する');
  assert.equal($('#side-box .pal-none'), null);
});

test('全角・半角、大文字・小文字、ひらがな・カタカナの違いがあっても一致する。一致がない時は、ないことを表示する', async (t) => {
  const { $, click, type, items, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  type('ぼたん');
  assert.ok(kinds().includes('button'));
  type('テキスト (1行)');
  assert.ok(kinds().includes('text1'), 'かっこの全角・半角と空白の違い');
  type('<b>ない名前');
  assert.deepEqual([items(), kinds()], [[], []]);
  assert.equal($('#side-box .pal-none').textContent, '「<b>ない名前」を名前に含む項目とアイテムはありません。');
  assert.equal($('#side-box .pal-none b'), null, '入力した文字を HTML として解釈しない');
});

test('閉じた組の中のアイテムも、検索している間は表示する。検索を終えると、閉じた組は閉じたまま', async (t) => {
  const { T, $, $$, click, type, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  const heads = () => $$('#side-box .pal-head[data-action]');
  const n = heads().length;
  for (let i = 0; i < n; i++) heads()[i].click();
  assert.equal(kinds().length, 0);
  const before = JSON.stringify(T.ui.paletteClosed);
  type('ボタン');
  assert.ok(kinds().includes('button'));
  type('');
  assert.equal(kinds().length, 0);
  assert.equal(JSON.stringify(T.ui.paletteClosed), before);
  assert.ok($('#side-box .pal-head'));
});

test('日本語の変換中は一覧を変えず、変換を確定した時に絞り込む', async (t) => {
  const { app, click, input, type, items, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  const all = kinds().length;
  const compose = (kind) => input().dispatchEvent(new app.window.CompositionEvent(kind, { bubbles: true }));
  compose('compositionstart');
  type('こｋ', { composing: true });
  assert.deepEqual([kinds().length, items().length], [all, 3], '変換中は変えない');
  type('顧客', { composing: true });
  compose('compositionend');
  assert.deepEqual(items().sort(), ['顧客コード', '顧客名']);
});

test('Esc: 1 回目で欄を空にし、2 回目で一覧を閉じる。変換中の Esc では何もしない。閉じて開き直すと、欄は空', async (t) => {
  const { app, $, click, input, type, key, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  const all = kinds().length;
  type('ボタン');
  input().dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }));
  assert.equal(input().value, 'ボタン');
  key('Escape');
  assert.deepEqual([input().value, $('#pal-panel').hidden, kinds().length], ['', false, all]);
  key('Escape');
  assert.equal($('#pal-panel').hidden, true);
  click('[data-action="toggle-item-list"]');
  type('ボタン');
  click('[data-action="toggle-item-list"]');
  click('[data-action="toggle-item-list"]');
  assert.deepEqual([input().value, kinds().length], ['', all]);
});

test('絞り込んだまま置ける。置いた後は検索欄を離れ、Delete は置いたアイテムに効く。絞り込みは残る', async (t) => {
  const { app, T, click, input, type, key, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  type('ボタン');
  const n = T.currentScreen().parts.length;
  click('.pal-btn[data-type="button"]');
  assert.equal(T.currentScreen().parts.length, n + 1);
  assert.notEqual(app.document.activeElement, input());
  assert.equal(input().value, 'ボタン');
  assert.ok(kinds().every((k) => ['button', 'radio'].includes(k)));
  key('Delete', app.document.body);
  assert.equal(T.currentScreen().parts.length, n);
});

test('絞り込みは、保存データと履歴を変えない。ほかの画面設計を開くと、欄は空になる', async (t) => {
  const { T, click, input, type } = await boot(t);
  const before = JSON.stringify(T.store.state);
  click('[data-action="toggle-item-list"]');
  type('顧客');
  assert.equal(JSON.stringify(T.store.state), before);
  assert.equal(T.store.canUndo(), false);
  T.goHome();
  T.openDesign('d2');
  assert.equal(input().value, '');
});

test('名前と違う言葉でも見つかる。どの言葉で一致したかを表示する', async (t) => {
  const { $, click, type, kinds } = await boot(t);
  click('[data-action="toggle-item-list"]');
  const by = (kind) => { const e = $(`#side-box .pal-btn[data-type="${kind}"] .pal-by`); return e && e.textContent; };
  for (const [word, kind, text] of [['レコード', 'table', 'レコード一覧'], ['一覧', 'table', 'レコード一覧'], ['プルダウン', 'dropdown', 'プルダウン'], ['担当者', 'user', '担当者'], ['ふぃるた', 'filter', 'フィルター']]) {
    type(word);
    assert.ok(kinds().includes(kind), `「${word}」で ${kind}`);
    assert.equal(by(kind), text);
  }
  type('ボタン');
  assert.deepEqual([kinds().includes('button'), by('button')], [true, null], '名前で一致した時は、付けない');
  type('');
  assert.equal($('#side-box .pal-by'), null);
});
