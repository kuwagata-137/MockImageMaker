'use strict';
// v2.2.0 段階 2: 編集の画面の枠（左のアイコンの列・アイテム一覧の開閉と固定・右のパネルのタブと幅・下の縮小画像）のテスト。
// ドラッグで置く・隠れた所に置けるなどの位置に関わる動きは、jsdom では確かめられない（tools/shoot-app.js の frame の場面で確かめる）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const PREFS = 'mockimagemaker.panels.v1';
function fakeSidebarAPI() {
  const f = { cb: null, sent: [], status: async () => ({ found: true, version: '2.1.0' }), send: async (r) => { f.sent.push(plain(r)); return { ok: true }; }, stop: async () => ({ ok: true }), onEvent: (cb) => { f.cb = cb; } };
  return f;
}
async function boot(t, { prefs = null, sidebar = fakeSidebarAPI(), open = 'd1', ...opts } = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()), ...(prefs == null ? {} : { [PREFS]: typeof prefs === 'string' ? prefs : JSON.stringify(prefs) }) }, ...(sidebar ? { aiSidebarAPI: sidebar } : {}), ...opts });
  const T = await app.api();
  t.after(async () => { await tick(); await tick(); app.close(); }); // Claude Code の確認の返事を待ってから閉じる
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const fire = (el, type, init = {}) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mousemove' ? 1 : 0, ...init }));
  const click = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); fire(el, 'mousedown'); fire(el, 'mouseup'); el.click(); };
  const key = (k, target = app.document.body) => target.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const saved = () => JSON.parse(app.window.localStorage.getItem(PREFS));
  if (open) T.openDesign(open);
  await tick();
  return { app, T, $, $$, fire, click, key, saved, sidebar };
}
const shown = ($) => ({ panel: !$('#side-panel').hidden, settings: !$('#side-settings').hidden, ai: !$('#ai-side').hidden });

test('左のアイコンの列: 画面・アイテム・4 つの入口。件数は吹き出しに書き、開いているものに印を付ける', async (t) => {
  const { T, $, $$, click } = await boot(t);
  assert.deepEqual($$('#ed-rail button').map((b) => [b.dataset.action, b.textContent]), [['open-screen', '画面'], ['toggle-item-list', 'アイテム'],
    ['open-items', 'データベースの項目'], ['open-map', '関連図'], ['open-process', 'ステータスの流れ'], ['open-flow', '画面遷移図']]);
  const d = T.currentDesign();
  assert.ok($('[data-rail="screen"]').title.includes(`画面 ${d.screens.length} つ`));
  assert.ok($('[data-rail="items"]').title.includes(`${d.items.length} 個`));
  const active = () => $$('#ed-rail .active').map((b) => b.dataset.rail);
  assert.deepEqual(active(), ['screen']);
  for (const [sel, panel] of [['open-items', 'items'], ['open-map', 'map'], ['open-process', 'process'], ['open-flow', 'flow'], ['open-screen', 'screen']]) {
    click(`#ed-rail [data-action="${sel}"]`);
    assert.equal(T.ui.panel, panel);
    assert.deepEqual(active(), [panel]);
  }
  assert.equal($('#canvas-wrap').hidden, false);
});

test('アイテム一覧: ［アイテム］で開いて閉じる。画面設計を押すと閉じる。Esc は、選んでいるアイテムがあれば先に選ぶのをやめる。置く動きは今までどおり', async (t) => {
  const { T, $, click, fire, key } = await boot(t);
  const open = () => !$('#pal-panel').hidden;
  assert.equal(open(), false, '最初は閉じている');
  click('[data-action="toggle-item-list"]');
  assert.equal(open(), true);
  assert.equal($('[data-rail="palette"]').getAttribute('aria-expanded'), 'true');
  const n = T.currentScreen().parts.length;
  click('.pal-btn[data-type="text1"]');
  assert.equal(T.currentScreen().parts.length, n + 1);
  assert.equal(open(), true, 'アイテムを置いても開いたまま');
  assert.equal(T.ui.sel.length, 1);
  key('Escape');
  assert.deepEqual([T.ui.sel.length, open()], [0, true], '選ぶのをやめるのが先');
  key('Escape');
  assert.equal(open(), false);
  click('[data-action="toggle-item-list"]');
  fire($('#stage .screen'), 'mousedown');
  fire($('#stage .screen'), 'mouseup');
  assert.equal(open(), false, '画面設計を押すと閉じる');
  click('[data-action="toggle-item-list"]');
  click('[data-action="toggle-item-list"]');
  assert.equal(open(), false, 'もう一度押すと閉じる');
  // ほかのものを開いている間は隠し、［アイテム］を押すと画面設計に戻って開く
  T.runCommand('openFlow');
  click('[data-action="toggle-item-list"]');
  assert.deepEqual([T.ui.panel, open()], ['screen', true]);
});

test('アイテム一覧の固定: ピンで固定すると、画面設計を押しても Esc でも閉じない。固定と開閉は、このパソコンの設定に保存し、画面設計のデータは変えない', async (t) => {
  const { T, $, click, fire, key, saved } = await boot(t);
  const before = JSON.stringify(T.store.state);
  click('[data-action="toggle-item-list"]');
  click('#pal-pin');
  assert.equal($('#pal-panel').classList.contains('pinned'), true);
  assert.equal($('#pal-pin').getAttribute('aria-pressed'), 'true');
  assert.deepEqual([saved().palPinned, saved().palOpen], [true, true]);
  fire($('#stage .screen'), 'mousedown');
  fire($('#stage .screen'), 'mouseup');
  key('Escape');
  assert.equal($('#pal-panel').hidden, false);
  T.goHome();
  T.openDesign('d2');
  assert.equal($('#pal-panel').hidden, false, 'ほかの画面設計でも固定したまま');
  click('[data-action="toggle-item-list"]');
  assert.deepEqual([$('#pal-panel').hidden, saved().palPinned, saved().palOpen], [true, true, false], '固定したまま閉じられる');
  assert.equal(JSON.stringify(T.store.state), before);
});

test('次に起動した時: 固定したアイテム一覧・右のパネルの幅・［AI に指示する］を、前に閉じた時のまま表示する。壊れた設定は初期値にする', async (t) => {
  const a = await boot(t, { prefs: { aiOpen: true, sideW: 372, palPinned: true, palOpen: true } });
  assert.equal(a.$('#pal-panel').hidden, false);
  assert.equal(a.$('#side-panel').style.width, '372px');
  assert.deepEqual(shown(a.$), { panel: true, settings: false, ai: true });
  const b = await boot(t, { prefs: '{壊れた', open: 'd1' });
  assert.equal(b.$('#side-panel').style.width, '320px');
  assert.deepEqual([shown(b.$).settings, b.$('#pal-panel').hidden], [true, true]);
  const c = await boot(t, { prefs: { sideW: 9999 } });
  assert.equal(c.$('#side-panel').style.width, '400px', '範囲に収める');
});

test('右のパネルのタブ: アイテムを選んでも変えず、ダブルクリックで［設定］を開く。上の帯のボタンで切り替える', async (t) => {
  const { T, $, $$, click, fire, saved } = await boot(t);
  T.actions.addPart('d1', T.currentScreen().id, 'text1', { x: 40, y: 400 });
  const part = () => $$('#stage .screen .part').at(-1);
  assert.deepEqual(shown($), { panel: true, settings: true, ai: false }, '初めは［設定］');
  click('#side-tab-ai');
  assert.deepEqual(shown($), { panel: true, settings: false, ai: true });
  assert.equal(saved().aiOpen, true);
  assert.deepEqual($$('.side-tab').map((b) => b.getAttribute('aria-selected')), ['false', 'true']);
  fire(part(), 'mousedown');
  fire(part(), 'mouseup');
  assert.equal(T.ui.sel.length, 1);
  assert.equal(shown($).ai, true, '1 回押しただけでは変えない');
  fire(part(), 'dblclick');
  assert.deepEqual(shown($), { panel: true, settings: true, ai: false });
  assert.equal(saved().aiOpen, false);
  click('#ais-toggle');
  assert.equal(shown($).ai, true);
  click('#ais-toggle');
  assert.equal(shown($).settings, true);
  // 手のひらツールの間のダブルクリックでは変えない
  T.showAiTab(true);
  T.runCommand('modeHand');
  fire(part(), 'dblclick');
  assert.equal(shown($).ai, true);
});

test('図を開いている時: 関連図と画面遷移図は AI だけ（閉じるとパネルごと隠す）。ステータスの流れと項目一覧には［設定］を残す', async (t) => {
  const { T, $, click } = await boot(t);
  for (const cmd of ['openMap', 'openFlow']) {
    T.runCommand(cmd);
    assert.equal($('#side-panel').hidden, true, cmd);
    click('#ais-toggle');
    assert.deepEqual(shown($), { panel: true, settings: false, ai: true }, cmd);
    assert.equal($('#side-tab-settings').hidden, true, '［設定］は表示しない');
    click('#ais-toggle');
    assert.equal($('#side-panel').hidden, true, cmd);
  }
  for (const cmd of ['openProcess', 'openItems']) {
    T.runCommand(cmd);
    assert.deepEqual(shown($), { panel: true, settings: true, ai: false }, cmd);
    assert.equal($('#side-tab-settings').hidden, false);
  }
});

test('［設定］の表示中に AI の作業が終わると、［AI に指示する］に印を付ける。表示すると消す', async (t) => {
  const { T, $, click, sidebar } = await boot(t, { prefs: { aiOpen: true } });
  $('#ais-text').value = '項目を追加して';
  T.runCommand('aiSideSend');
  await tick();
  click('#side-tab-settings');
  assert.equal($('#side-ai-new').hidden, true, '作業中は付けない');
  sidebar.cb({ runId: sidebar.sent[0].runId, type: 'done', ok: true, text: '追加しました。', sessionId: 's' });
  assert.equal($('#side-ai-new').hidden, false);
  assert.ok($('#ais-toggle').classList.contains('new'), '図を開いている時も分かるように、上の帯のボタンにも付ける');
  click('#side-tab-ai');
  assert.equal($('#side-ai-new').hidden, true);
  assert.equal($('#ais-toggle').classList.contains('new'), false);
});

test('右のパネルの幅: 境界のドラッグとキーで 320〜400 に変え、放した時に保存する。選んだアイテムは動かさない', async (t) => {
  const { app, T, $, fire, key, saved } = await boot(t);
  const id = T.actions.addPart('d1', T.currentScreen().id, 'text1', { x: 40, y: 400 });
  T.selectPart(id);
  fire($('#side-grip'), 'mousedown', { clientX: 900 });
  fire(app.document.body, 'mousemove', { clientX: 860 });
  assert.equal($('#side-panel').style.width, '360px');
  assert.equal(app.window.localStorage.getItem(PREFS), null, '放すまで保存しない');
  fire(app.document.body, 'mousemove', { clientX: 300 });
  assert.equal($('#side-panel').style.width, '400px');
  fire(app.document.body, 'mouseup', { clientX: 300 });
  assert.equal(saved().sideW, 400);
  key('ArrowRight', $('#side-grip'));
  assert.equal(saved().sideW, 384);
  assert.equal(T.currentPart().x, 40, '矢印キーでアイテムを動かさない');
  fire($('#side-grip'), 'mousedown', { clientX: 900 });
  fire(app.document.body, 'mousemove', { clientX: 1300 });
  fire(app.document.body, 'mouseup', { clientX: 1300 });
  assert.equal(saved().sideW, 320);
});

test('ブラウザで開いた時: AI のタブを表示せず、見出しの「設定」だけにする', async (t) => {
  const { T, $, $$ } = await boot(t, { sidebar: null, prefs: { aiOpen: true } });
  assert.deepEqual($$('.side-tab').map((x) => [x.tagName, x.textContent]), [['SPAN', '設定']]);
  assert.equal($('#side-settings').hidden, false);
  T.runCommand('openFlow');
  assert.equal($('#side-panel').hidden, true);
});

test('出力した HTML: 同じ枠で開く。パネルの設定は読まず、保存もしない（どこにも保存しない決まり）', async (t) => {
  const out = [];
  const { app, T } = await boot(t, { sidebar: null, exportAPI: { saveHtml: async (p) => { out.push(p); return { ok: true, path: 'a.html' }; } } });
  const done = T.openExportDialog('d1');
  await tick();
  app.document.querySelector('[data-xkind="html"]').click();
  app.document.querySelector('[data-dlg="ok"]').click();
  await tick();
  await done;
  const saved = JSON.stringify({ aiOpen: true, sideW: 390, palPinned: true, palOpen: true });
  const v = bootApp({ html: out.pop().html, url: 'https://localhost/vendor/a.html', localStorage: { [PREFS]: saved } });
  t.after(() => v.close());
  await v.api();
  const $ = (s) => v.document.querySelector(s);
  assert.equal($('#side-panel').style.width, '320px');
  assert.equal($('#pal-panel').hidden, true);
  $('[data-action="toggle-item-list"]').click();
  $('#pal-pin').click();
  assert.equal($('#pal-panel').classList.contains('pinned'), true, '開いている間は固定できる');
  assert.equal(v.window.localStorage.getItem(PREFS), saved, '書き換えない');
});

test('前の版を見ている間: ［アイテム］は押せず、アイテム一覧を隠す。画面・図・タブは切り替えられる', async (t) => {
  const { T, $, click } = await boot(t, { prefs: { palPinned: true, palOpen: true } });
  const rev = T.actions.addRevision('d1', { note: '第 1 版' });
  assert.ok(T.startViewRevision(rev));
  assert.equal($('#pal-panel').hidden, true);
  assert.equal($('[data-rail="palette"]').disabled, true);
  click('[data-action="open-flow"]');
  assert.equal(T.ui.panel, 'flow');
  click('[data-action="open-screen"]');
  assert.equal(T.ui.panel, 'screen');
  click('#side-tab-ai');
  assert.equal(shown($).ai, true);
  click('[data-action="rev-stop-view"]');
  assert.equal($('#pal-panel').hidden, false);
  assert.equal($('[data-rail="palette"]').disabled, false);
});

// jsdom は要素の位置を取れないので、アイテム一覧（左の 236）・画面設計・中央の欄の位置を身代わりの値で返す
function fakeLayout(app) {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
  app.window.HTMLElement.prototype.getBoundingClientRect = function rect() {
    if (this.matches('#pal-panel')) return this.hidden || this.classList.contains('away') ? box(0, 0, 0, 0) : box(68, 80, 236, 580);
    if (this.matches('#stage .screen')) return box(90, 100, 1280, 800);
    if (this.matches('#canvas-wrap')) return box(68, 80, 1000, 580);
    if (this.matches('#stage .part')) return box(90 + parseFloat(this.style.left), 100 + parseFloat(this.style.top), parseFloat(this.style.width), parseFloat(this.style.height));
    return box(0, 0, 0, 0);
  };
  const $ = (sel) => app.document.querySelector(sel);
  app.document.elementFromPoint = (x) => (x < 304 && !$('#pal-panel').hidden && !$('#pal-panel').classList.contains('away') ? $('#side-box') : x >= 90 ? $('#stage .screen') : $('#ed-rail'));
}

test('アイテム一覧からのドラッグ: 押した位置から 24 ドット以内で放した時は置かず、離れれば一覧があった所にも置ける。画面設計の外で放した時は取りやめ、影を消して一覧を戻す。置いたアイテムと重なる時だけ一覧を帯に縮める', async (t) => {
  const { app, T, $, click, fire } = await boot(t);
  fakeLayout(app);
  const parts = () => T.currentScreen().parts.length;
  const drag = async (...points) => {
    if ($('#pal-panel').hidden) click('[data-action="toggle-item-list"]');
    fire($('.pal-btn[data-type="number"]'), 'mousedown', { clientX: 120, clientY: 300 });
    points.forEach(([clientX, clientY]) => fire(app.document, 'mousemove', { clientX, clientY }));
    fire(app.document, 'mouseup', { clientX: points.at(-1)[0], clientY: points.at(-1)[1] });
    await tick();
    assert.equal($('.place-ghost'), null, '影を残さない');
    assert.equal($('#pal-panel').classList.contains('away'), false);
    return { parts: parts(), list: !$('#pal-panel').hidden, edge: !$('#pal-edge').hidden };
  };
  const n = parts();
  const open = { list: true, edge: false };
  assert.deepEqual(await drag([126, 300]), { parts: n, ...open }, '6 ドットずれて押した時');
  assert.deepEqual(await drag([136, 317]), { parts: n, ...open }, '23.3 ドット');
  assert.deepEqual(await drag([500, 400], [80, 400]), { parts: n, ...open }, '画面設計の外で放した時');
  assert.deepEqual(await drag([500, 400], [700, 500]), { parts: n + 1, ...open }, '重ならない所では、一覧を開いておく');
  assert.deepEqual(await drag([130, 400], [140, 500]), { parts: n + 2, list: false, edge: true }, '一覧があった所へまっすぐ置ける。一覧と重なるので、帯に縮める');
  assert.deepEqual(await drag([500, 400], [130, 300]), { parts: n + 3, list: false, edge: true }, '離れてから、押した位置の近くへ戻した時も置ける（置く位置の影が見えているため）');
});

test('縮めたアイテム一覧の帯: 画面設計を横に送ると消える（左端のアイテムに重なって、押せなくなるため）。縦に送っても消えない', async (t) => {
  const { app, $, click, fire } = await boot(t);
  fakeLayout(app);
  click('[data-action="toggle-item-list"]');
  fire($('.pal-btn[data-type="number"]'), 'mousedown', { clientX: 120, clientY: 300 });
  fire(app.document, 'mousemove', { clientX: 140, clientY: 500 });
  fire(app.document, 'mouseup', { clientX: 140, clientY: 500 });
  await tick();
  const wrap = $('#canvas-wrap');
  const scroll = (at) => { Object.assign(wrap, at); wrap.dispatchEvent(new app.window.Event('scroll')); return !$('#pal-edge').hidden; };
  assert.deepEqual([scroll({ scrollTop: 80 }), scroll({ scrollLeft: 60 })], [true, false]);
  assert.equal($('#pal-panel').hidden, true);
});

test('縮めたアイテム一覧の帯: 0.15 秒重ねると開く。検索の文字は残し、マウスが離れても閉じない。入力欄にフォーカスがある時も開き、フォーカスは動かさない（v2.3.1 の B2）。Esc は選択が先で、画面設計を押すと消える', async (t) => {
  const { app, T, $, click, fire, key } = await boot(t);
  fakeLayout(app);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const state = () => [!$('#pal-panel').hidden, !$('#pal-edge').hidden];
  const hover = (el, type) => el.dispatchEvent(new app.window.MouseEvent(type));
  const fold = async () => {
    if ($('#pal-panel').hidden) click('[data-action="toggle-item-list"]');
    fire($('.pal-btn[data-type="number"]'), 'mousedown', { clientX: 120, clientY: 300 });
    fire(app.document, 'mousemove', { clientX: 140, clientY: 500 });
    fire(app.document, 'mouseup', { clientX: 140, clientY: 500 });
    await tick();
    assert.deepEqual(state(), [false, true]);
  };
  const [edge, rail] = [$('#pal-edge'), $('[data-rail="palette"]')];
  assert.deepEqual([edge.title, edge.tabIndex], ['アイテム一覧を開く', -1]);
  click('[data-action="toggle-item-list"]');
  $('#pal-search').value = '数';
  $('#pal-search').dispatchEvent(new app.window.Event('input', { bubbles: true }));
  await fold();
  assert.equal(rail.getAttribute('aria-expanded'), 'false');
  hover(edge, 'mouseenter');
  await wait(60);
  hover(edge, 'mouseleave');
  await wait(160);
  assert.deepEqual(state(), [false, true], '通りすがり');
  hover(edge, 'mouseenter');
  await wait(200);
  assert.deepEqual([state(), $('#pal-search').value], [[true, false], '数']);
  hover(edge, 'mouseleave');
  await wait(160);
  assert.deepEqual(state(), [true, false], '離れても閉じない');
  await fold();
  hover(rail, 'mouseenter');
  await wait(200);
  click('[data-action="toggle-item-list"]');
  assert.deepEqual(state(), [true, false], '重ねて開いた直後に押しても閉じない');
  click('[data-action="toggle-item-list"]');
  assert.deepEqual([state(), $('#pal-search').value], [[false, false], ''], '次の押しで閉じる');
  hover(rail, 'mouseleave');
  hover(rail, 'mouseenter');
  await wait(200);
  assert.deepEqual(state(), [false, false], '帯に縮めていない時は、重ねても開かない');
  await fold();
  const nameField = $('#side-settings [data-pf="label"]');
  nameField.focus();
  hover(edge, 'mouseenter');
  await wait(200);
  assert.deepEqual([state(), app.document.activeElement === nameField], [[true, false], true], '入力欄にフォーカスがある時も開く。フォーカスは検索欄へ移さない（v2.3.1 の B2）');
  hover(edge, 'mouseleave');
  await fold();
  app.document.activeElement.blur();
  key('Escape');
  assert.deepEqual([state(), T.ui.sel.length], [[false, true], 0], '選択を外すのが先');
  key('Escape');
  assert.deepEqual(state(), [false, false]);
  await fold();
  fire($('#stage .screen'), 'mousedown');
  fire($('#stage .screen'), 'mouseup');
  assert.deepEqual(state(), [false, false], '画面設計を押した時');
  assert.equal(app.window.localStorage.getItem(PREFS), null, '帯は保存しない');
});

test('倍率: 人が変えた後は、一覧の固定・幅の変更・帯の表示で合わせ直さない。［全体］を押すか画面設計を開き直すと、自動で合わせる状態に戻る', async (t) => {
  const { app, T, $, click } = await boot(t);
  const size = { width: 1304, height: 1000 };
  const define = (sel, prop, get) => Object.defineProperty($(sel), prop, { configurable: true, get });
  const measure = () => { define('#canvas-wrap', 'clientWidth', () => size.width); define('#canvas-wrap', 'clientHeight', () => size.height); };
  measure();
  T.runCommand('zoomFit');
  assert.equal(T.ui.zoom, 1);
  T.runCommand('zoomReset');
  assert.equal(T.ui.zoomAuto, false, '自動で 100% の時に倍率の数字を押しても、人が決めた倍率にする');
  T.runCommand('zoomFit');
  size.width = 664;
  T.setSideWidth(400);
  assert.equal(T.ui.zoom, 0.5, '自動の間は合わせ直す（(664 - 24) ÷ 1280）');
  T.runCommand('zoomIn');
  const mine = T.ui.zoom;
  assert.ok(mine > 0.5);
  size.width = 1304;
  T.setSideWidth(320);
  click('[data-action="toggle-item-list"]');
  click('#pal-pin');
  T.runCommand('openFlow');
  T.setSideWidth(360);
  T.runCommand('openScreenPanel');
  assert.equal(T.ui.zoom, mine, '人が変えた倍率を保つ');
  click('#tb-zoom-fit');
  assert.equal(T.ui.zoom, 1);
  // 帯の高さが変わった時（自動の間だけ）
  size.height = 424;
  define('#rv-band', 'offsetHeight', () => 40);
  T.updateEditor();
  assert.equal(T.ui.zoom, 0.5, '帯で低くなった高さに合わせる（(424 - 24) ÷ 800）');
  T.runCommand('zoomOut');
  const small = T.ui.zoom;
  define('#rv-band', 'offsetHeight', () => 80);
  T.updateEditor();
  assert.equal(T.ui.zoom, small);
  T.openDesign('d1');
  assert.equal(T.ui.zoomAuto, true, '開き直すと、自動に戻る');
  assert.equal(app.document.querySelectorAll('#canvas-wrap').length, 1);
});

test('倍率: 帯が消えた時は、帯が表示される前の倍率に戻す。帯の表示中に倍率かウィンドウの大きさを変えた時は戻さない', async (t) => {
  const { app, T, $ } = await boot(t);
  const define = (sel, prop, get) => Object.defineProperty($(sel), prop, { configurable: true, get });
  const now = { h: 1000, band: 0 };
  define('#canvas-wrap', 'clientWidth', () => 1304);
  define('#canvas-wrap', 'clientHeight', () => now.h - now.band);
  define('#rv-band', 'offsetHeight', () => now.band);
  const band = (h) => { now.band = h; T.updateEditor(); return T.ui.zoom; };
  T.runCommand('zoomFit');
  now.h = 700; // 画面を切り替えた後のように、収まる倍率（80%）より大きい倍率で見ている形
  assert.equal(T.ui.zoom, 1);
  assert.ok(band(40) < 0.85);
  assert.ok(band(80) < 0.8);
  assert.equal(band(0), 1, '帯が 2 段になった後も、最初の倍率に戻す');
  const wrap = $('#canvas-wrap');
  wrap.scrollTop = 7;
  band(40);
  band(0);
  assert.equal(wrap.scrollTop, 7, '見ていた位置に戻す');
  assert.equal(T.ui.zoomAuto, true);
  band(40);
  T.runCommand('zoomOut');
  const mine = T.ui.zoom;
  assert.equal(band(0), mine, '人が変えた倍率を保つ');
  T.runCommand('zoomFit');
  band(40);
  now.h = 1000;
  app.window.innerHeight += 300;
  assert.equal(band(0), 1, 'ウィンドウの大きさが変わった時は、今の大きさに合わせる');
  // 監査の指摘: 中央の欄の幅が変わった時と［全体］を押した時は、今の欄に合わせる
  let wide = 1304;
  define('#canvas-wrap', 'offsetWidth', () => wide);
  now.h = 700;
  band(40);
  wide = 1000;
  assert.ok(band(0) < 0.9, '中央の欄の幅が変わった時');
  now.h = 1000;
  T.runCommand('zoomFit');
  now.h = 700;
  band(40);
  T.runCommand('zoomFit');
  assert.ok(band(0) < 0.9, '［全体］を押した時');
});

test('キーだけの操作: ［アイテム］で検索の欄へ移り、一覧とメニューを Esc で閉じると、開いたボタンへ戻る', async (t) => {
  const { app, T, $, click, key } = await boot(t);
  const active = () => app.document.activeElement;
  $('[data-rail="palette"]').focus();
  $('[data-rail="palette"]').click();
  assert.equal(active().id, 'pal-search');
  key('Escape', active());
  assert.equal($('#pal-panel').hidden, true);
  assert.equal(active(), $('[data-rail="palette"]'));
  click('#tb-rev-arrow');
  $('#rev-menu-root button').focus();
  key('Escape', active());
  assert.equal($('#rev-menu-root .pop-menu'), null);
  assert.equal(active(), $('#tb-rev-arrow'));
  T.runCommand('addItemMenu');
  assert.equal(T.ui.addItemMenu, true);
  $('#db-view .pop-menu button').focus();
  key('Escape', active());
  assert.equal(T.ui.addItemMenu, false);
  assert.equal(active(), $('#db-view [data-action="add-item-menu"]'));
});

test('上の帯の名前: 名前と「（システム名）」を別の要素に分け、吹き出しに全文を書く', async (t) => {
  const { T, $ } = await boot(t);
  const name = '長い名前の画面設計'.repeat(8);
  T.actions.renameDesign('d1', name);
  assert.equal($('#ed-title b').textContent, name);
  assert.match($('#ed-title small').textContent, /^（.+）$/);
  assert.equal($('#ed-title').title, $('#ed-title').textContent);
});

test('縮小画像の「…」: 「前へ移動する」「後ろへ移動する」で並べ替える', async (t) => {
  const { T, $, $$, click } = await boot(t);
  const ids = () => plain(T.currentDesign().screens.map((s) => s.id));
  const [a, b] = ids();
  click(`.sl-more[data-id="${a}"]`);
  assert.deepEqual($$('.screen-menu button').map((x) => x.textContent), ['この画面の名前を変更する', 'この画面を複製する', 'この画面を前へ移動する', 'この画面を後ろへ移動する', 'この画面を削除する']);
  assert.equal($('.screen-menu [data-action="screen-up"]').disabled, true);
  click('.screen-menu [data-action="screen-down"]');
  assert.deepEqual(ids().slice(0, 2), [b, a]);
});
