'use strict';
// v2.2.0 段階 3: 右クリックメニュー（編集の画面のアイテム・吹き出し・何もない所）のテスト。
// 画面の端ではみ出さないこと・本物のボタンの押し方は、tools/shoot-app-editing.js で確かめる（jsdom では大きさが取れないため）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const PART_ITEMS = ['選んだものをコピーする', '選んだものを複製する', '配置（2 個以上で使用）', '選んだものを削除する'];
const GROUP_ITEMS = PART_ITEMS.map((l) => l.replace('（2 個以上で使用）', '')); // 2 個以上を選んでいる時
const EMPTY_ITEMS = ['コピーしたものを貼り付ける', 'アイテムと吹き出しをすべて選ぶ'];

async function boot(t) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) } });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  await tick();
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const fire = (el, type, init = {}) => {
    const e = new app.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 300, clientY: 200, ...init });
    el.dispatchEvent(e);
    return e;
  };
  return {
    app, T, $, $$, fire,
    partEl: (id) => $(`#stage .part[data-part-id="${id}"]`),
    right: (el, init = {}) => {
      fire(el, 'mousedown', { button: 2, buttons: 2, ...init });
      fire(app.document, 'mouseup', { button: 2, buttons: 0 });
      return fire(el, 'contextmenu', { button: 2, buttons: 0, ...init });
    },
    key: (k, init = {}) => {
      const e = new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
      (app.document.activeElement || app.document.body).dispatchEvent(e);
      return e;
    },
    menu: () => $('#ctx-menu-root [role="menu"]'),
    items: () => $$('#ctx-menu-root > [role="menu"] > [role="menuitem"]').map((b) => b.querySelector('.cm-label').textContent),
    item: (label) => $$('#ctx-menu-root [role="menuitem"]').find((b) => b.querySelector('.cm-label').textContent === label),
    focused: () => { const f = app.document.activeElement; return f && f.querySelector('.cm-label') ? f.querySelector('.cm-label').textContent : ''; },
    parts: () => T.currentScreen().parts,
    sel: () => plain(T.ui.sel.map((x) => x.id)),
  };
}

test('アイテムの上: 選んでいないアイテムは、選んでからメニューを開く。複製・削除・コピーは、ツールバーと同じ命令', async (t) => {
  const { partEl, right, menu, items, item, parts, sel, T } = await boot(t);
  T.selectPart('p1');
  const e = right(partEl('p2'));
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual([sel(), items()], [['p2'], PART_ITEMS]);
  assert.equal(item('配置（2 個以上で使用）').disabled, true, '1 個では揃えられない');
  item('選んだものを複製する').click();
  assert.equal(menu(), null, '選ぶと閉じる');
  assert.equal(parts().length, 4);
  right(partEl('p1'));
  item('選んだものを削除する').click();
  assert.deepEqual([parts().length, parts().some((p) => p.id === 'p1')], [3, false]);
  right(partEl('p3'));
  item('選んだものをコピーする').click();
  assert.equal(T.ui.clipboard.parts.length, 1);
});

test('選んだ複数の 1 つを右クリックすると、選択を保つ。配置の下位メニューから揃えられる', async (t) => {
  const { partEl, right, item, items, sel, T, $$, menu } = await boot(t);
  T.ui.sel = [{ k: 'p', id: 'p1' }, { k: 'p', id: 'p3' }];
  T.updateEditor();
  right(partEl('p3'));
  assert.deepEqual([sel(), items()], [['p1', 'p3'], GROUP_ITEMS]);
  assert.equal(item('配置').getAttribute('aria-expanded'), 'false');
  item('配置').click();
  assert.equal(item('配置').getAttribute('aria-expanded'), 'true');
  assert.equal($$('#ctx-menu-root .ctx-sub [role="menuitem"]').length, 10, '揃える 8 つと、大きさをそろえる 2 つ');
  assert.equal(item('左右に整列').disabled, true, '3 個から');
  item('左揃え').click();
  assert.equal(menu(), null);
  assert.equal(T.currentScreen().parts.find((p) => p.id === 'p3').x, 32);
});

test('何もない所: 貼り付けと「すべて選ぶ」。コピーしていない時は、貼り付けを押せない', async (t) => {
  const { $, right, items, item, partEl, parts, T, menu } = await boot(t);
  right($('#stage .screen'));
  assert.deepEqual(items(), EMPTY_ITEMS);
  assert.equal(item('コピーしたものを貼り付ける').disabled, true);
  item('アイテムと吹き出しをすべて選ぶ').click();
  assert.equal(T.ui.sel.length, 4);
  T.selectPart(null);
  right(partEl('p2'));
  item('選んだものをコピーする').click();
  right($('#canvas-wrap'));
  item('コピーしたものを貼り付ける').click();
  assert.equal(parts().length, 4);
  assert.equal(menu(), null);
});

test('吹き出しの上でも開く。設定一覧・図・入力欄の上では開かない', async (t) => {
  const { $, right, items, menu, sel, T } = await boot(t);
  right($('#stage .callout'));
  assert.deepEqual([items(), sel()], [PART_ITEMS, ['k1']]);
  T.runCommand('openItems');
  assert.equal(menu(), null, '画面を切り替えると閉じる');
  right($('#db-view'));
  assert.equal(menu(), null);
  T.runCommand('openScreenPanel');
  right($('#stage .ptable tr[data-action]'));
  assert.equal(menu(), null);
  const e = right($('#side-settings input'));
  assert.deepEqual([menu(), e.defaultPrevented], [null, false], '入力欄は、ブラウザのメニューのまま');
});

test('左右のボタンの同時押しでは、メニューを表示しない（選択と手のひらツールの切り替え）', async (t) => {
  const { app, partEl, fire, menu, T } = await boot(t);
  fire(partEl('p1'), 'mousedown', { button: 0, buttons: 1 });
  fire(partEl('p1'), 'mousedown', { button: 2, buttons: 3 });
  assert.equal(T.ui.mode, 'hand');
  fire(app.document, 'mouseup', { button: 2, buttons: 1 });
  fire(partEl('p1'), 'contextmenu', { button: 2, buttons: 1 });
  assert.equal(menu(), null);
  fire(app.document, 'mouseup', { button: 0, buttons: 0 });
  await new Promise((r) => setTimeout(r, 5));
  T.runCommand('modeSelect');
  fire(partEl('p1'), 'mousedown', { button: 2, buttons: 2 });
  fire(partEl('p1'), 'mousedown', { button: 0, buttons: 3 });
  assert.equal(T.ui.mode, 'hand');
  fire(app.document, 'mouseup', { button: 0, buttons: 2 });
  fire(app.document, 'mouseup', { button: 2, buttons: 0 });
  fire(partEl('p1'), 'contextmenu', { button: 2, buttons: 0 });
  assert.equal(menu(), null);
});

test('キー: メニューキーと Shift+F10 で開く。矢印・Home・End・Enter で選び、Esc で閉じる。選んだアイテムは動かない', async (t) => {
  const { app, key, items, focused, menu, item, T, sel, $ } = await boot(t);
  key('ContextMenu');
  assert.deepEqual(items(), EMPTY_ITEMS, '何も選んでいない時');
  key('Escape');
  assert.equal(menu(), null);
  T.ui.sel = [{ k: 'p', id: 'p1' }, { k: 'p', id: 'p2' }];
  T.updateEditor();
  const before = JSON.stringify(plain(T.currentScreen().parts));
  assert.equal(key('F10', { shiftKey: true }).defaultPrevented, true);
  assert.deepEqual([items(), focused()], [GROUP_ITEMS, '選んだものをコピーする']);
  key('ArrowUp');
  assert.equal(focused(), '選んだものを削除する');
  key('ArrowUp');
  assert.equal(focused(), '配置');
  key('ArrowRight');
  assert.equal(focused(), '左揃え');
  key('End');
  assert.equal(focused(), '高さを揃える', '押せない項目は飛ばす');
  key('ArrowLeft');
  assert.deepEqual([focused(), $('#ctx-menu-root .ctx-sub')], ['配置', null]);
  key('Home');
  assert.equal(focused(), '選んだものをコピーする');
  key('Escape');
  assert.equal(menu(), null);
  assert.deepEqual([JSON.stringify(plain(T.currentScreen().parts)), sel()], [before, ['p1', 'p2']]);
  $('#side-settings input').focus();
  key('ContextMenu');
  assert.equal(menu(), null, '入力欄の中では、ブラウザのメニューのまま');
  app.document.activeElement.blur();
  assert.equal(item('配置'), undefined);
});

test('ほかの所を押す・ホイール・ウィンドウの大きさの変更・Tab で閉じる', async (t) => {
  const { app, partEl, right, menu, fire, key, $ } = await boot(t);
  const open = () => { right(partEl('p1')); assert.ok(menu()); };
  open(); fire($('#toolbar'), 'mousedown', { button: 0, buttons: 1 }); assert.equal(menu(), null);
  open(); $('#canvas-wrap').dispatchEvent(new app.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 10 })); assert.equal(menu(), null);
  open(); app.window.dispatchEvent(new app.window.Event('resize')); assert.equal(menu(), null);
  open(); key('Tab'); assert.equal(menu(), null);
  open();
  const e = fire($('#ctx-menu-root [role="menuitem"]'), 'contextmenu', { button: 2 });
  assert.equal(e.defaultPrevented, true);
  assert.ok(menu(), 'メニューの上の右クリックでは、閉じない');
});

test('前の版を見ている間: コピーと「すべて選ぶ」だけを押せる', async (t) => {
  const { T, partEl, right, item, $ } = await boot(t);
  T.actions.addRevision('d1', { day: '2026-12-22', note: '' });
  T.startViewRevision(T.currentDesign().revisions[0].id);
  T.ui.sel = [{ k: 'p', id: 'p1' }, { k: 'p', id: 'p2' }];
  T.updateEditor();
  right(partEl('p1'));
  assert.deepEqual(GROUP_ITEMS.map((l) => item(l).disabled), [false, true, true, true]);
  item('選んだものをコピーする').click();
  right($('#stage .screen'));
  assert.deepEqual(EMPTY_ITEMS.map((l) => item(l).disabled), [true, false]);
});

test('右のパネルに入力中の文字は、右クリックした時に保存される', async (t) => {
  const { T, $, partEl, right } = await boot(t);
  T.selectPart('p1');
  const el = $('#side-settings [data-pf="label"]');
  el.focus();
  el.value = '取引先コード';
  right(partEl('p2'));
  assert.equal(T.currentDesign().items[0].name, '取引先コード');
});

test('何もない所の［コピーしたものを貼り付ける］: 右クリックした位置を左上にして貼り付ける。端でははみ出さない位置まで寄せ、いくつかの時は全体の枠の左上を合わせる', async (t) => {
  const { T, $, right, item, parts } = await boot(t);
  const zoom = T.ui.zoom;
  const at = (p) => [p.x, p.y];
  const paste = (x, y) => { // jsdom では、画面設計の左上がウィンドウの左上になる
    right($('#stage .screen'), { clientX: x * zoom, clientY: y * zoom });
    item('コピーしたものを貼り付ける').click();
    return plain(T.ui.sel.map((s) => parts().find((p) => p.id === s.id)));
  };
  T.selectPart('p2');
  T.runCommand('copyPart');
  assert.deepEqual(paste(600, 400).map(at), [[600, 400]]);
  assert.deepEqual(paste(1276, 796).map(at), [[1280 - 320, 800 - 64]], '右下の端');
  assert.deepEqual(paste(600, 4).map(at), [[600, T.bandHeight(T.currentDesign(), T.currentScreen())]], 'ヘッダーの帯のすぐ下');
  T.runCommand('pastePart');
  assert.deepEqual(plain(at(parts().at(-1))), [48, 168], 'Ctrl+V は今までと同じ（元の右下へ 16）');
  T.ui.sel = [{ k: 'p', id: 'p2' }, { k: 'p', id: 'p3' }];
  T.runCommand('copyPart');
  const n = parts().length;
  assert.deepEqual(paste(240, 480).map(at), [[240, 568], [608, 480]], '間隔は変えない');
  assert.equal(parts().length, n + 2);
  T.store.undo();
  assert.equal(parts().length, n, '1 回で元に戻る');
});
