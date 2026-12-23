'use strict';
// v2.2.0 段階 7: 前の版の表示中に、変更できる物に見せないこと・押せない理由を示すことのテスト。
// 押せるものを全部押しても保存データが変わらないことは、tools/check-standalone-view.js の crawl で確かめる（CRM の見本の全部の画面設計）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { systemState, STORAGE_KEY } = require('./ai-fixtures');

async function boot(t) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(systemState()) } });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  const rev = T.actions.addRevision('d1', { note: '最初の版。' });
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  return { app, T, rev, $, $$ };
}
const REASON = /前の版を見ている間は、変更できません/;

test('前の版の表示中: 押せなくしたツールバーのボタンの吹き出しに理由を書き、見るのをやめると元の説明に戻す', async (t) => {
  const { T, rev, $, $$ } = await boot(t);
  const titles = () => $$('#toolbar button').map((b) => b.title);
  const before = titles();
  T.startViewRevision(rev);
  const off = $$('#toolbar button').filter((b) => b.disabled);
  assert.ok(off.length > 5);
  assert.deepEqual(off.filter((b) => !REASON.test(b.title)).map((b) => b.title), []);
  assert.doesNotMatch($('#toolbar [data-action="zoom-in"]').title, REASON, '押せるボタンの説明は変えない');
  T.runCommand('openItems');
  assert.doesNotMatch($('#toolbar [data-action="zoom-in"]').title, REASON, '項目一覧のために押せないボタンには、前の版の理由を書かない');
  T.runCommand('openScreenPanel');
  assert.equal($('#toolbar [data-action="export"]').title.split('前の版を見ている間は').length, 2, '描き直しても、理由を重ねて書かない');
  T.leaveViewing();
  assert.deepEqual(titles(), before);
});

test('前の版の表示中: 右のパネルと項目一覧の、押せない欄とボタンの吹き出しに理由を書く', async (t) => {
  const { T, rev, $$ } = await boot(t);
  const noReason = (roots) => $$(roots).filter((e) => e.disabled && !REASON.test((e.closest('label') || e).title)).map((e) => e.outerHTML.slice(0, 80));
  T.startViewRevision(rev);
  T.selectPart('p1');
  assert.deepEqual(noReason('#side-settings :is(input, select, textarea, button)'), []);
  T.runCommand('openItems');
  assert.ok($$('#db-view button').filter((b) => b.disabled).length > 2);
  assert.deepEqual(noReason('#db-view button'), []);
  T.leaveViewing();
  T.runCommand('openItems'); // 隠れている間の項目一覧は描き直さないので、開き直して見る
  assert.deepEqual($$('#side-settings [title], #db-view [title]').filter((e) => REASON.test(e.title)).map((e) => e.outerHTML.slice(0, 90)), []);
});

test('前の版の表示中: 右のパネルの入力欄を灰色にし、入力できる欄と見分けられるようにする', async (t) => {
  const { app, T, rev, $$ } = await boot(t);
  const colors = () => {
    T.selectPart('p1');
    const fields = $$('#side-settings :is(input[type="text"], input[type="number"], select, textarea)');
    assert.ok(fields.length > 2);
    return [...new Set(fields.map((e) => app.window.getComputedStyle(e).backgroundColor))];
  };
  assert.ok(!colors().includes('rgb(241, 245, 249)'));
  T.startViewRevision(rev);
  assert.deepEqual(colors(), ['rgb(241, 245, 249)']);
});

test('前の版の表示中: 大きさと高さを変えるつまみを表示せず、項目一覧と右のパネルに、使えない操作の案内を書かない', async (t) => {
  const { T, rev, $, $$ } = await boot(t);
  T.startViewRevision(rev);
  T.selectPart('p1');
  assert.ok($('#stage .part.sel'), '選択の枠は表示する');
  assert.equal($$('#stage .grip').length, 0);
  T.ui.sel = [{ k: 'c', id: 'k1' }];
  T.updateEditor();
  assert.ok($('#stage .callout.sel'));
  assert.equal($$('#stage .grip').length, 0);
  assert.equal($('#stage [data-drag="resize"]').style.visibility, 'hidden');
  T.runCommand('openItems');
  assert.doesNotMatch($('#db-view').textContent, /ドラッグ/);
  assert.doesNotMatch($('#side-settings').textContent, /ドラッグ/);
  T.leaveViewing();
  T.runCommand('openItems');
  assert.match($('#db-view').textContent, /ドラッグ/);
  T.runCommand('openScreenPanel');
  T.selectPart('p1');
  assert.equal($$('#stage .grip').length, 8);
  assert.notEqual($('#stage [data-drag="resize"]').style.visibility, 'hidden');
});

test('前の版の表示中: 図とステータスの設定に、使えない操作の案内を書かない', async (t) => {
  const { T, rev, $ } = await boot(t);
  const note = (command) => { T.runCommand(command); return $('#db-view .map-note').textContent; };
  const notes = () => [note('openMap'), note('openProcess') + $('#side-settings').textContent, note('openFlow')];
  const DRAG = /ドラッグ|右のパネルで変更します|ここで変更すると/;
  assert.ok(notes().every((x) => DRAG.test(x)));
  T.startViewRevision(rev);
  assert.deepEqual(notes().filter((x) => DRAG.test(x)), []);
  assert.ok($('#db-view').classList.contains('view-only'));
  T.leaveViewing();
  assert.ok(notes().every((x) => DRAG.test(x)));
  assert.ok(!$('#db-view').classList.contains('view-only'));
});

test('前の版の表示中: 右クリックメニューの押せない項目に理由を書き、押せない選択ボタンを灰色にする', async (t) => {
  const { app, T, rev, $, $$ } = await boot(t);
  T.startViewRevision(rev);
  T.selectPart('p1');
  $('#stage .part[data-part-id="p1"]').dispatchEvent(new app.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
  const off = $$('#ctx-menu-root button').filter((b) => b.disabled);
  assert.ok(off.length >= 3);
  assert.deepEqual(off.filter((b) => !REASON.test(b.title)).map((b) => b.textContent), []);
  T.ui.sel = [];
  T.updateEditor();
  const seg = $$('#side-settings .seg input:disabled + span');
  assert.ok(seg.length > 1);
  const gray = ['rgb(241, 245, 249)', 'rgb(226, 232, 240)'];
  assert.deepEqual(seg.map((e) => app.window.getComputedStyle(e).backgroundColor).filter((c) => !gray.includes(c)), []);
});
