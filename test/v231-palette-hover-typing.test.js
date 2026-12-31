'use strict';
// v2.3.1 の B2: 名前を入力した後（入力欄にフォーカスがある時）に、固定していないアイテム一覧の細い帯か左の［アイテム］にマウスを重ねても、一覧が開かなかった。
// 入力欄にフォーカスがある時も、重ねると開く。重ねて開いた時は、検索欄へフォーカスを移さない（入力の続きが検索欄に入らないようにするため）。
// ［アイテム］を押して開いた時に検索欄へフォーカスを移す決定、ドラッグの途中は重ねても開かない動作は変えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  api.openDesign(api.actions.createDesign('備品の貸出', 'kintone'));
  app.window.HTMLElement.prototype.getBoundingClientRect = function rect() {
    if (this.matches('#pal-panel')) return this.hidden || this.classList.contains('away') ? box(0, 0, 0, 0) : box(68, 80, 236, 580);
    if (this.matches('#stage .screen')) return box(90, 100, 1280, 800);
    if (this.matches('#canvas-wrap')) return box(68, 80, 1000, 580);
    if (this.matches('#stage .part')) return box(90 + parseFloat(this.style.left), 100 + parseFloat(this.style.top), parseFloat(this.style.width), parseFloat(this.style.height));
    return box(0, 0, 0, 0);
  };
  app.document.elementFromPoint = (x) => (x < 304 && !$('#pal-panel').hidden && !$('#pal-panel').classList.contains('away') ? $('#side-box') : x >= 90 ? $('#stage .screen') : $('#ed-rail'));
  const fire = (el, type, o = {}) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mousemove' ? 1 : 0, ...o }));
  const hover = (el, type) => el.dispatchEvent(new app.window.MouseEvent(type));
  const state = () => [!$('#pal-panel').hidden, !$('#pal-edge').hidden];
  // アイテム一覧を開き、「数値」を一覧と重なる位置へドラッグして置く（一覧が細い帯に縮む）
  const fold = async () => {
    if ($('#pal-panel').hidden) $('[data-action="toggle-item-list"]').click();
    fire($('.pal-btn[data-type="number"]'), 'mousedown', { clientX: 120, clientY: 300 });
    fire(app.document, 'mousemove', { clientX: 140, clientY: 500 });
    fire(app.document, 'mouseup', { clientX: 140, clientY: 500 });
    await wait(0);
    assert.deepEqual(state(), [false, true]);
  };
  const field = () => $('#side-settings [data-pf="label"]');
  return { app, api, $, hover, state, fold, field };
}

test('項目名を入力している時に、細い帯にマウスを重ねると、アイテム一覧が開く。フォーカスと入力中の文字は、項目名の欄に残す', async (t) => {
  const { app, $, hover, state, fold, field } = await boot(t);
  await fold();
  const el = field();
  el.focus();
  el.value = '数量';
  el.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  hover($('#pal-edge'), 'mouseenter');
  await wait(200);
  assert.deepEqual(state(), [true, false], '一覧が開く');
  assert.equal(app.document.activeElement, el, 'フォーカスは項目名の欄に残す（検索欄へ移さない）');
  assert.equal(field().value, '数量', '入力中の文字を残す');
  assert.notEqual(app.document.activeElement, $('#pal-search'));
});

test('左の［アイテム］に重ねた時も同じ。重ねて開いた後に［アイテム］を押した時は、今までどおり検索欄へフォーカスを移す', async (t) => {
  const { app, $, hover, state, fold, field } = await boot(t);
  await fold();
  field().focus();
  const rail = $('#ed-rail [data-rail="palette"]');
  hover(rail, 'mouseenter');
  await wait(200);
  assert.deepEqual(state(), [true, false]);
  assert.equal(app.document.activeElement, field());
  rail.click();
  assert.deepEqual(state(), [true, false], '重ねて開いた直後に押しても閉じない');
  assert.equal(app.document.activeElement, $('#pal-search'), '押した時は検索欄へ');
});

test('通りすがり（0.15 秒より短い）では開かない。帯に縮めていない時は、重ねても開かない', async (t) => {
  const { $, hover, state, fold, field } = await boot(t);
  await fold();
  field().focus();
  hover($('#pal-edge'), 'mouseenter');
  await wait(60);
  hover($('#pal-edge'), 'mouseleave');
  await wait(160);
  assert.deepEqual(state(), [false, true]);
});
