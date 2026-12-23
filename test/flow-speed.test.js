'use strict';
// 線の多い画面遷移図の計算時間（2026-12-23）。どの画面にも共通のメニューがある 110 画面の画面設計（線 約 2,900 本）で、
// 線の計算が 4 分を超えて終わらなかった。画面設計の名前は架空の業務（顧客管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const SCREENS = 110;
const MENU = 30; // どの画面にも置く、共通のメニューの項目の数
// 秒。単独では 10 秒以内に終わる（2026-12-23 に 4〜7 秒）。ほかの試験と同時に動くと 3 倍ほどかかるため、上限を広げてある。修正前は 4 分を超えていた
const LIMIT = 30;

for (const vertical of [false, true]) {
  test(`110 画面・線 約 2,900 本の画面遷移図（${vertical ? '縦向き' : '横向き'}）の計算が上限の時間内に終わる`, async (t) => {
    const app = bootApp();
    const api = await app.api();
    t.after(() => app.close());
    const A = api.actions.createDesign('顧客管理', 'kintone');
    const first = api.store.state.designs.find((x) => x.id === A).screens[0].id;
    api.actions.addPart(A, first, 'button', { x: 40, y: 120 });
    const d = JSON.parse(JSON.stringify(api.store.state.designs.find((x) => x.id === A)));
    const [screen, button] = [d.screens[0], d.screens[0].parts.find((p) => p.type === 'button')];
    const link = (i, j, to, label) => ({ ...button, id: `p${i}_${j}`, y: 80 + j * 50, label, props: { ...button.props, to: 'screen', screenId: `s${to}` } });
    d.screens = Array.from({ length: SCREENS }, (_, i) => ({
      ...screen, id: `s${i}`, name: `画面${i + 1}`,
      parts: [
        ...Array.from({ length: MENU }, (__, j) => Math.floor((j * SCREENS) / MENU)).filter((to) => to !== i).map((to, j) => link(i, j, to, `メニュー${j + 1}`)),
        ...[i + 1, i + 3].filter((to) => to < SCREENS).map((to, j) => link(i, MENU + j, to, '詳細を開く')),
      ],
    }));
    if (vertical) d.flowVertical = true;
    const t0 = Date.now();
    const html = api.viewHtml('flow', api.store.state, d, {});
    const sec = (Date.now() - t0) / 1000;
    assert.ok((html.match(/class="mw-line"/g) || []).length > 2500, '線が 2,500 本を超える見本');
    assert.ok(sec < LIMIT, `${sec} 秒`);
  });
}
