'use strict';
// v2.2.0 段階 3: 設定の折りたたみ（右のパネルの区分の見出しを押して開閉する）のテスト。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const PREFS = 'mockimagemaker.panels.v1';
async function boot(t, { prefs = null, state = sampleState(), open = 'd1', ...opts } = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state), ...(prefs ? { [PREFS]: JSON.stringify(prefs) } : {}) }, ...opts });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const fold = (key) => $(`#side-settings [data-fold-key="${key}"]`);
  const ctx = {
    app, T, $, $$, fold,
    isOpen: (key) => fold(key).open,
    now: (key) => { const e = fold(key).querySelector(':scope > summary > .fv'); return e ? [e.textContent, e.classList.contains('set')] : null; },
    // jsdom の click() は、disabled の fieldset の中の summary では何も起こさない（ブラウザは起こす）ので、イベントを直接送る
    toggle: (key) => fold(key).querySelector('summary').dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true })),
    saved: () => JSON.parse(app.window.localStorage.getItem(PREFS)),
    setValue: (el, v) => { el.value = v; el.dispatchEvent(new app.window.Event('change', { bubbles: true })); },
  };
  if (open) T.openDesign(open);
  await tick();
  return ctx;
}

test('項目の設定: 毎回使う区分は開き、値移動先・kintone のフィールド・表示対象は閉じておく。閉じた見出しに今の値を表示する', async (t) => {
  const { T, $, isOpen, now, fold } = await boot(t);
  T.selectPart('p1');
  assert.deepEqual(['item', 'type', 'here', 'valueMove', 'kintone', 'viewers'].map(isOpen), [true, true, true, false, false, false]);
  assert.deepEqual(now('valueMove'), ['なし', false]);
  assert.deepEqual(now('viewers'), ['全員', false]);
  assert.equal(now('kintone')[1], false);
  assert.ok(now('kintone')[0].length > 0, 'kintone の種類の名前');
  assert.ok(fold('kintone').querySelector('[data-pf="kintone.code"]'), '閉じた区分の欄も、作っておく');
  assert.ok($('#side-settings [data-pf="label"]'));
});

test('閉じた区分に値が入っている時は、見出しの右に値を表示し、印を付ける', async (t) => {
  const { T, now } = await boot(t);
  T.actions.updateItem('d1', 'i1', { props: { to: 'screen', screenId: 's2', designId: '', notice: '一覧を開きます。' }, kintone: { type: '', code: 'customer_code', formula: '' } });
  T.actions.updatePart('d1', 's1', 'p1', { viewers: ['申請者', '上長'] });
  T.selectPart('p1');
  assert.deepEqual(now('valueMove'), ['一覧の画面・通知文「一覧を開きます。」', true]);
  assert.match(now('kintone')[0], /customer_code/);
  assert.equal(now('kintone')[1], true);
  assert.deepEqual(now('viewers'), ['申請者・上長', true]);
});

test('見出しを押すと開閉し、別のアイテムと次の起動でも同じ状態にする。保存データと履歴は変えない', async (t) => {
  const { T, isOpen, toggle, saved } = await boot(t);
  const before = JSON.stringify(T.store.state);
  T.selectPart('p1');
  toggle('valueMove');
  toggle('type');
  assert.deepEqual([isOpen('valueMove'), isOpen('type')], [true, false]);
  T.selectPart('p3');
  assert.deepEqual([isOpen('valueMove'), isOpen('type')], [true, false]);
  assert.deepEqual(saved().folds, { valueMove: true, type: false });
  assert.deepEqual([JSON.stringify(T.store.state), T.store.canUndo()], [before, false]);
  const next = await boot(t, { prefs: saved() });
  next.T.selectPart('p1');
  assert.deepEqual([next.isOpen('valueMove'), next.isOpen('type'), next.isOpen('here')], [true, false, true]);
});

test('壊れた保存値は使わない。区分の開閉を保存しても、アイテム一覧の固定と右のパネルの幅は残る', async (t) => {
  const { T, isOpen, toggle, saved } = await boot(t, { prefs: { sideW: 360, palPinned: true, folds: { valueMove: 'はい', type: false, constructor: 1 } } });
  T.selectPart('p1');
  assert.deepEqual([isOpen('valueMove'), isOpen('type')], [false, false]);
  toggle('kintone');
  assert.deepEqual([saved().sideW, saved().palPinned, saved().folds], [360, true, { type: false, kintone: true }]);
});

test('入力中の文字は、見出しを押して開閉しても保存される', async (t) => {
  const { app, T, $, toggle, now } = await boot(t);
  T.selectPart('p1');
  toggle('valueMove');
  const el = $('#side-settings [data-pf="props.notice"]');
  el.focus();
  el.value = '印刷します。';
  const head = $('#side-settings [data-fold-key="valueMove"] > summary');
  const down = new app.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
  head.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true, '押した時点では、入力欄を離れない');
  head.click();
  assert.equal(T.currentDesign().items[0].props.notice, '印刷します。');
  assert.deepEqual(now('valueMove'), ['通知文「印刷します。」', true]);
});

test('取り込んだ項目（変更できない区分）と、前の版を見ている間も、見出しで開閉できる。中の欄は変更できない', async (t) => {
  const { T, $, isOpen, toggle } = await boot(t);
  T.openDesign('d2');
  T.runCommand('openItems');
  T.selectItem('o1');
  toggle('valueMove');
  assert.equal(isOpen('valueMove'), true);
  assert.ok($('#side-settings fieldset[disabled] [data-pf="props.to"]'));
  T.openDesign('d1');
  T.actions.addRevision('d1', { day: '2026-12-22', note: '' });
  T.startViewRevision(T.currentDesign().revisions[0].id);
  T.selectPart('p1');
  toggle('valueMove');
  assert.equal(isOpen('valueMove'), false);
  toggle('valueMove');
  assert.equal(isOpen('valueMove'), true);
  assert.equal($('#side-settings [data-pf="props.to"]').disabled, true);
});

test('ボタン・タブ・表: 条件別移動先・タブ移動先・行移動先・列ボタンは閉じ、件数を表示する', async (t) => {
  const { T, isOpen, now, $$ } = await boot(t);
  const sid = T.currentScreen().id;
  const add = (type) => { const id = T.actions.addPart('d1', sid, type, { x: 40, y: 400 }); return id; };
  const b = add('button');
  T.actions.updatePart('d1', sid, b, { props: { to: 'screen', screenId: 's2', routes: [{ when: '課長', designId: '', screenId: 's2' }] } });
  T.selectPart(b);
  assert.deepEqual([isOpen('type'), isOpen('routes'), now('routes')], [true, false, ['1 件', true]]);
  T.selectPart(add('tabs'));
  assert.deepEqual([isOpen('tabTargets'), now('tabTargets')], [false, ['なし', false]]);
  T.selectPart(add('table'));
  T.actions.updatePart('d1', sid, T.ui.partId, { props: {} });
  assert.equal(isOpen('rowTo'), false);
  assert.ok($$('#side-settings .pf-sec summary').length >= 2);
});

test('画面の設定・いくつか選んだ時・ステータスの流れの区分も開閉できる', async (t) => {
  const { T, isOpen, toggle, now } = await boot(t);
  for (const key of ['designInfo', 'screenInfo']) {
    assert.equal(isOpen(key), true);
    toggle(key);
    assert.equal(isOpen(key), false);
  }
  assert.match(now('designInfo')[0], /顧客管理/);
  T.runCommand('selectAll');
  toggle('multiAlign');
  assert.equal(isOpen('multiAlign'), false);
  T.actions.addPart('d1', T.currentScreen().id, 'status', { x: 40, y: 500 });
  T.runCommand('openProcess');
  assert.deepEqual([isOpen('states'), isOpen('actions')], [true, true]);
  toggle('states');
  assert.equal(isOpen('states'), false);
  assert.match(now('states')[0], /申請/);
});

test('出力した HTML: 開閉できるが、どこにも保存しない', async (t) => {
  const out = [];
  const { app: a, T: A } = await boot(t, { exportAPI: { saveHtml: async (p) => { out.push(p); return { ok: true, path: 'a.html' }; } } });
  const done = A.openExportDialog('d1');
  await tick();
  a.document.querySelector('[data-xkind="html"]').click();
  a.document.querySelector('[data-dlg="ok"]').click();
  await tick();
  await done;
  const app = bootApp({ html: out.pop().html, url: 'https://localhost/vendor/a.html' });
  t.after(() => app.close());
  const T = await app.api();
  T.selectPart('p1');
  const fold = () => app.document.querySelector('#side-settings [data-fold-key="valueMove"]');
  fold().querySelector('summary').click();
  assert.equal(fold().open, true);
  assert.equal(app.window.localStorage.getItem(PREFS), null);
  assert.deepEqual(plain(T.panelPrefs.folds), { valueMove: true });
});
