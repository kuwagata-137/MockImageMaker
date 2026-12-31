'use strict';
// v2.3.1 の A3: アイテム一覧のボタンを続けて押した時に、アイテムが同じ位置に重なっていた。押して置く時に、同じ画面のアイテムと重なる場合は、
// 重ならない位置まで下へずらして置く（間隔は方眼 2 つ分＝16）。1 個目を見えている範囲の中央に置く決定（v2.2.0）、ドラッグで置く動作、AI の並べ方は変えない。
// 画面の位置は jsdom では取れないため、位置を決めた値を返す。スクロールは、非表示の Chrome で確認する。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
// 画面設計は窓の (90, 100) から、見えている範囲（#canvas-wrap）は (68, 80) から 1000 × 580（中央は、画面設計の (478, 270)）
function fakeLayout(app) {
  app.window.HTMLElement.prototype.getBoundingClientRect = function rect() {
    if (this.matches('#stage .screen')) return box(90, 100, 1280, 800);
    if (this.matches('#canvas-wrap')) return box(68, 80, 1000, 580);
    if (this.matches('#stage .part')) return box(90 + parseFloat(this.style.left), 100 + parseFloat(this.style.top), parseFloat(this.style.width), parseFloat(this.style.height));
    return box(0, 0, 0, 0);
  };
}
async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('備品の貸出', 'kintone');
  api.openDesign(id);
  fakeLayout(app);
  const parts = () => JSON.parse(JSON.stringify(api.currentScreen().parts.map(({ type, x, y, w, h }) => ({ type, x, y, w, h }))));
  const press = (type) => {
    if ($('#pal-panel').hidden) $('[data-action="toggle-item-list"]').click();
    $(`.pal-btn[data-type="${type}"]`).click();
  };
  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const pairs = (list) => list.flatMap((a, i) => list.slice(i + 1).filter((b) => overlap(a, b)).map((b) => [a.type, b.type]));
  return { app, api, $, id, parts, press, pairs };
}

test('アイテム一覧のボタンを続けて押す: 1 個目は見えている範囲の中央、2 個目からは、重ならない位置まで下へずらす（間隔 16）', async (t) => {
  const { parts, press, pairs } = await boot(t);
  press('text1');
  const [first] = parts();
  assert.deepEqual([first.x, first.y], [320, 240], '1 個目は今までどおり（中央 (478, 270) から幅 320・高さ 64 の半分を引き、方眼に合わせる）');
  press('date');
  press('button');
  press('text2');
  const list = parts();
  assert.deepEqual(pairs(list), [], '重なる組がない');
  assert.deepEqual(list.map((p) => p.y), [240, 320, 400, 456], '前に置いたアイテムの下の端から 16 下');
  assert.deepEqual(list.map((p) => p.x), [320, 376, 432, 280], '横の位置は、種類ごとの中央のまま');
});

test('下の端を越える時: 画面の高さは変えず、右の列の同じ高さから置く。画面の中に空きがない時は、今までどおり重ねて置く', async (t) => {
  const { api, parts, press, pairs } = await boot(t);
  const height = api.currentScreen().height;
  for (let i = 0; i < 8; i++) press('text2');
  const list = parts();
  assert.deepEqual(pairs(list), []);
  assert.equal(api.currentScreen().height, height, '画面の高さを変えない');
  assert.ok(list.every((p) => p.x >= 0 && p.y >= 0 && p.x + p.w <= 1280 && p.y + p.h <= height), '画面の中に収める');
  assert.deepEqual([list[0].x, list[0].y], [280, 208]);
  assert.ok(list.some((p) => p.x === 280 + 400 + 16 && p.y === 208), '右の列（間隔 16）の、1 個目と同じ高さ');
  for (let i = 0; i < 12; i++) press('text2');
  assert.equal(parts().length, 20, '空きがなくなっても置ける');
});

test('グループ枠の中央に押して置く時は、グループ枠を避けずに中へ置く。ドラッグで置く動作と貼り付けは、重なっても避けない', async (t) => {
  const { api, id, parts, press } = await boot(t);
  const sid = api.currentScreen().id;
  api.actions.addPart(id, sid, 'frame', { x: 240, y: 160 });
  press('button');
  const btn = parts().find((p) => p.type === 'button');
  assert.deepEqual([btn.x, btn.y], [432, 248], 'グループ枠の上でも中央');
  // ドラッグで置く時（置く位置を指定する addPart）は、重なっても、その位置に置く
  const a = api.actions.addPart(id, sid, 'text1', { x: 800, y: 400 });
  const b = api.actions.addPart(id, sid, 'text1', { x: 808, y: 408 });
  const at = (pid) => { const p = api.currentScreen().parts.find((x) => x.id === pid); return [p.x, p.y]; };
  assert.deepEqual([at(a), at(b)], [[800, 400], [808, 408]]);
  const c = api.actions.addPart(id, sid, 'text1', { x: 800, y: 400 });
  assert.deepEqual(at(c), [816, 416], '同じ位置の時だけ、右下へ 16 ずらす（今までどおり）');
});

// 段階監査の指摘: スマートフォンの大きさの画面で、幅いっぱいのアイテム（テキスト（複数行）。幅 368）が、空きがあるのに重なった
// （空いている位置を探す時に、置ける範囲の左端を調べていなかった）
test('スマートフォンの大きさの画面: 幅が置ける範囲とほぼ同じアイテムも、空きがある間は重ねない', async (t) => {
  const state = { schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id: 'd1', name: '備品の貸出', target: 'kintone', look: 'kintone', description: '',
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, revisions: [],
    screens: [{ id: 's1', name: '貸出の申請', device: 'phone', width: 375, height: 667, showHeader: true, tablePos: 'right', parts: [], callouts: [] }] }] };
  const app = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify(state) } });
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  api.openDesign('d1');
  // 画面設計は窓の (500, 60) から 375 × 667。見えている範囲の中央は、画面設計の中ほど
  app.window.HTMLElement.prototype.getBoundingClientRect = function rect() {
    if (this.matches('#stage .screen')) return box(500, 60, 375, 667);
    if (this.matches('#canvas-wrap')) return box(68, 80, 1000, 580);
    if (this.matches('#stage .part')) return box(500 + parseFloat(this.style.left), 60 + parseFloat(this.style.top), parseFloat(this.style.width), parseFloat(this.style.height));
    return box(0, 0, 0, 0);
  };
  const press = (type) => {
    if ($('#pal-panel').hidden) $('[data-action="toggle-item-list"]').click();
    $(`.pal-btn[data-type="${type}"]`).click();
  };
  ['text1', 'button', 'text2', 'text1', 'button', 'text2'].forEach(press);
  const list = JSON.parse(JSON.stringify(api.currentScreen().parts.map(({ type, x, y, w, h }) => ({ type, x, y, w, h }))));
  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const pairs = list.flatMap((a, i) => list.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.type}(${a.x},${a.y})×${b.type}(${b.x},${b.y})`));
  assert.deepEqual(pairs, [], JSON.stringify(list));
  assert.ok(list.every((p) => p.x >= 0 && p.x + p.w <= 375 && p.y + p.h <= 667), '画面の外に置かない');
});
