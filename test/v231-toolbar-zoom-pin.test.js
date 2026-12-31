'use strict';
// v2.3.1 の A14: 狭い幅で、ツールバーの倍率の表示が、右端に固定した組（［点検］〜［操作確認］）の下に隠れていた。
// ツールバーに入りきらない幅の時だけ、［−］・倍率・［＋］の 3 つを、右端に固定した組のすぐ左に固定する。ボタンの順序と、入りきる幅の見た目は変えない。
// 位置そのものは jsdom では確かめられないため、非表示の Chrome で、改修前の画像と比べて確かめる

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const ORDER = ['undo', 'redo', 'fold-menu', 'fold-menu', 'fold-menu', 'fold-menu', 'mode-select', 'mode-hand', 'zoom-out', 'zoom-reset', 'zoom-in', 'zoom-fit', 'move-targets',
  'design-check', 'rev-menu', 'export', 'walkthrough'];

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  api.openDesign(api.actions.createDesign('顧客管理', 'kintone'));
  const bar = app.document.querySelector('#toolbar');
  return { app, api, bar };
}

test('［−］・倍率・［＋］は、3 つだけの組に入れる。ツールバーのボタンの順序は変えない', async (t) => {
  const { bar } = await boot(t);
  const zoom = bar.querySelector('.ui-zoom-pin');
  assert.ok(zoom, '倍率の組');
  assert.deepEqual([...zoom.querySelectorAll('button')].map((b) => b.dataset.action), ['zoom-out', 'zoom-reset', 'zoom-in']);
  const shown = [...bar.querySelectorAll('button')].filter((b) => !b.closest('.fold-pop') && b.dataset.action !== 'home' && b.dataset.action !== 'back-system');
  assert.deepEqual(shown.map((b) => b.dataset.action), ORDER);
  assert.equal(bar.querySelectorAll('.ui-pin').length, 1, '右端に固定する組（K8）は変えない');
});

test('入りきる幅では固定しない（位置も影も変えない）。入りきらない幅の時だけ、固定して影を付ける', async (t) => {
  const { app, bar } = await boot(t);
  const zoom = bar.querySelector('.ui-zoom-pin');
  const css = () => app.window.getComputedStyle(zoom);
  assert.equal(bar.classList.contains('over'), false);
  assert.notEqual(css().position, 'sticky');
  bar.classList.add('over');
  assert.equal(css().position, 'sticky');
  assert.notEqual(css().boxShadow, 'none');
});

test('入りきらない幅かどうかは、ツールバーの中身の幅で決める。固定する位置は、右端に固定した組の幅に合わせる', async (t) => {
  const { app, api, bar } = await boot(t);
  const pin = bar.querySelector('.ui-pin');
  const zoom = bar.querySelector('.ui-zoom-pin');
  const size = (scrollWidth, clientWidth) => {
    Object.defineProperty(bar, 'scrollWidth', { value: scrollWidth, configurable: true });
    Object.defineProperty(bar, 'clientWidth', { value: clientWidth, configurable: true });
    Object.defineProperty(pin, 'offsetWidth', { value: 290, configurable: true });
    Object.defineProperty(zoom, 'offsetWidth', { value: 104, configurable: true });
    app.window.dispatchEvent(new app.window.Event('resize'));
  };
  size(1196, 1008);
  assert.equal(bar.classList.contains('over'), true);
  assert.equal(zoom.style.right, '280px', '右端の組の幅から、右の余白 10 を引いた位置');
  assert.equal(bar.style.scrollPaddingRight, '394px', 'キーで移ったボタンが、固定した 2 つの組の下に隠れない');
  size(1196, 1264);
  assert.equal(bar.classList.contains('over'), false);
  assert.equal(bar.style.scrollPaddingRight, '290px');
  api.runCommand('openFlow');
  size(1196, 1008);
  assert.equal(bar.classList.contains('over'), true, '図を開いている間も同じ');
});

// 段階監査の指摘: 中身 1008 で、Tab で［手のひら］へ移ると、固定した倍率の組の下に隠れたままだった
test('フォーカスのあるボタンが、固定した組の下に隠れる時は、隠れない所までツールバーをスクロールする', async (t) => {
  const { app, bar } = await boot(t);
  const box = (left, right) => ({ left, right, top: 40, bottom: 76, width: right - left, height: 36, x: left, y: 40 });
  const hand = bar.querySelector('[data-action="mode-hand"]');
  app.window.HTMLElement.prototype.getBoundingClientRect = function rect() {
    if (this === hand) return box(536, 613);
    if (this.matches('.ui-zoom-pin')) return box(575, 700);
    if (this.matches('.ui-pin')) return box(700, 1000);
    return box(0, 0);
  };
  let moved = 0;
  Object.defineProperty(bar, 'scrollLeft', { configurable: true, get: () => moved, set: (v) => { moved = v; } });
  hand.focus();
  assert.equal(moved, 0, '入りきる幅（倍率の組を固定していない）では、右端の組に隠れないボタンは送らない');
  hand.blur();
  bar.classList.add('over');
  hand.focus();
  assert.equal(moved, 613 - 575 + 4, '倍率の組の左まで送る');
  moved = 0;
  bar.querySelector('[data-action="zoom-in"]').focus();
  assert.equal(moved, 0, '固定した組の中のボタンは送らない');
});
