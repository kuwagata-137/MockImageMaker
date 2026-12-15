'use strict';
// v2.1.0 の受入修正「操作確認モードの倍率」のテスト。ユーザーの指摘（原文）「操作確認を始めた後は実際の画面の倍率でページが表示されるようにする。」
// 「画面のスクロールができるようにする。ズームもできるようにする。」
// 始めた時は 100%。欄の下の右の［－ 縮小］［倍率（押すと 100%）］［＋ 拡大］［⊡ 全体を表示］・Ctrl＋＋／－／0・Ctrl＋ホイール・アプリのメニューの命令で倍率を変える。
// 倍率はほかの画面へ移っても保ち、始め直すと 100% に戻る。画面一覧を開いても変えない。操作確認用 HTML でも同じ。
// jsdom では要素の大きさが取れないので、見た目（100% で始まること・スクロールで右端と下端まで見られること・倍率の操作の位置）は headless の Chrome で撮って確かめる。
// 画面設計の名前は架空の業務（顧客管理・商談）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const key = (app, k, opts = {}) => {
  const ev = new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
  app.document.dispatchEvent(ev);
  return ev;
};
const wheel = (app, el, opts) => {
  const ev = new app.window.WheelEvent('wheel', { bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(ev);
  return ev;
};
const $ = (app, sel) => app.document.querySelector(sel);
const $$ = (app, sel) => [...app.document.querySelectorAll(sel)];

// 顧客管理（顧客の一覧・顧客の詳細）と商談（商談の一覧）。顧客の一覧に、顧客の詳細と商談の一覧へ移るボタンを置く
async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const B = api.actions.createDesign('商談', 'salesforce');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const a1 = d(A).screens[0].id;
  api.actions.updateScreen(A, a1, { name: '顧客の一覧' });
  const a2 = api.actions.addScreen(A, 'blank', a1);
  api.actions.updateScreen(A, a2, { name: '顧客の詳細' });
  const b1 = d(B).screens[0].id;
  api.actions.updateScreen(B, b1, { name: '商談の一覧' });
  const put = (type, props, label, y) => {
    const id = api.actions.addPart(A, a1, type, { x: 40, y });
    api.actions.updatePart(A, a1, id, { label, props });
    return id;
  };
  const ids = { own: put('button', { to: 'screen', screenId: a2 }, '詳細を見る', 120), other: put('button', { to: 'screen', designId: B, screenId: b1 }, '商談を見る', 180) };
  api.openDesign(A);
  return { app, api, A, B, a1, a2, b1, ids };
}
const zoom = (api) => api.walkState().zoom;
const label = (app) => $(app, '#wk-zoom-label').textContent;
const zoomBtn = (app, k) => $(app, `#walk-root .wk-zoom [data-walk="${k}"]`);
const scaled = (app) => $(app, '#wk-stage .wk-fit').firstElementChild.style.transform;
const pressPart = (app, id) => click($(app, `#wk-stage .part[data-part-id="${id}"]`));

test('始めた時: 倍率は 100%（実際の画面の大きさ）。欄の下の右に［－ 縮小］［100%］［＋ 拡大］［⊡ 全体を表示］（編集の画面のツールバーと同じ文言と .tbtn）', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  assert.equal(zoom(api), 1);
  assert.equal(label(app), '100%');
  assert.equal($(app, '#wk-stage .wk-fit').dataset.scale, '1');
  assert.equal(scaled(app), 'scale(1)');
  // 倍率の操作は、帯ではなく欄の下の細い帯（.wk-foot）に置く
  const group = $(app, '#walk-root > .wk-foot > .wk-zoom');
  assert.ok(group, '欄の下の帯の中');
  assert.equal($(app, '#wk-band .wk-zoom'), null, '上の帯には置かない');
  assert.deepEqual($$(app, '#walk-root .wk-zoom button').map((b) => [b.dataset.walk, b.textContent, b.classList.contains('tbtn')]), [
    ['zoom-out', '－ 縮小', true], ['zoom-reset', '100%', true], ['zoom-in', '＋ 拡大', true], ['zoom-fit', '⊡ 全体を表示', true],
  ]);
  assert.ok(zoomBtn(app, 'zoom-reset').classList.contains('zoom-label'));
  assert.match(zoomBtn(app, 'zoom-in').title, /Ctrl\+＋・Ctrl\+ホイール/);
  assert.match(zoomBtn(app, 'zoom-reset').title, /100% に戻します（Ctrl\+0）/);
  // 上の帯のボタンは今までどおり（倍率のボタンは帯に入らない）
  assert.deepEqual($$(app, '#wk-band [data-walk]').map((el) => el.dataset.walk), ['back', 'home', 'list', 'end']);
});

test('始めた時: 欄の幅にかかわらず 100% で始める。100% の時は欄の左右の余白をなくし、画面が欄より広い時は横にスクロールして右端まで見る（監査役の B5）', async (t) => {
  const { app, api } = await boot(t);
  // 欄（#wk-stage）の幅だけを決める（jsdom は幅を計算しないため）。既定のウィンドウの中身の幅 1264
  const proto = app.window.HTMLElement.prototype;
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get() { return this.id === 'wk-stage' ? 1264 : 0; } });
  t.after(() => { delete proto.clientWidth; });
  api.runCommand('startWalkthrough');
  assert.equal(zoom(api), 1, '幅に合わせた倍率にしない');
  assert.equal(label(app), '100%');
  const stage = $(app, '#wk-stage');
  const cs = () => app.window.getComputedStyle(stage);
  assert.ok(stage.classList.contains('wk-full'));
  assert.deepEqual([cs().paddingLeft, cs().paddingRight], ['0px', '0px'], '100% の時は左右の余白がない');
  assert.equal(cs().paddingTop, '24px', '上の余白は残す');
  // 横のスクロールで右端まで届くことは、jsdom では位置を計算しないため、撮影（.devdata/walkzoom/shoot-walk-top.js）と Electron の確認で確かめる
  // 100% より小さくすると余白が戻り、100% に戻すと余白をなくす
  click(zoomBtn(app, 'zoom-out'));
  assert.equal(stage.classList.contains('wk-full'), false);
  assert.equal(cs().paddingLeft, '24px');
  click(zoomBtn(app, 'zoom-reset'));
  assert.ok(stage.classList.contains('wk-full'));
  // ほかの画面へ移っても 100% のまま、余白はない
  pressPart(app, $(app, '#wk-stage .part.wk-go').dataset.partId);
  assert.equal(zoom(api), 1);
  assert.ok($(app, '#wk-stage').classList.contains('wk-full'));
});

test('ボタン: ［＋ 拡大］［－ 縮小］は編集の画面と同じ刻み（ZOOM_STEPS の 10%〜200%）。倍率の表示（100% など）を押すと 100% に戻る', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  click(zoomBtn(app, 'zoom-in'));
  assert.equal(zoom(api), 1.1);
  assert.equal(label(app), '110%');
  assert.equal(scaled(app), 'scale(1.1)');
  click(zoomBtn(app, 'zoom-out'));
  click(zoomBtn(app, 'zoom-out'));
  assert.equal(zoom(api), 0.9);
  assert.equal(label(app), '90%');
  click(zoomBtn(app, 'zoom-reset'));
  assert.equal(zoom(api), 1);
  assert.equal(label(app), '100%');
  for (let i = 0; i < 30; i++) click(zoomBtn(app, 'zoom-in'));
  assert.equal(zoom(api), 2, 'いちばん大きい倍率は 200%');
  for (let i = 0; i < 30; i++) click(zoomBtn(app, 'zoom-out'));
  assert.equal(zoom(api), 0.1, 'いちばん小さい倍率は 10%');
  assert.equal(label(app), '10%');
  assert.equal($(app, '#wk-msg').hidden, true, '「ほかの操作はできません」の通知は出さない');
});

test('キーとホイールとアプリのメニュー: Ctrl＋＋／－／0・Ctrl＋ホイールで倍率を変える。アプリのメニューの命令（zoomIn・zoomOut・zoomReset）も同じ', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  assert.equal(key(app, '+', { ctrlKey: true }).defaultPrevented, true, 'ブラウザの拡大にしない');
  assert.equal(zoom(api), 1.1);
  key(app, ';', { ctrlKey: true }); // 日本語のキーボードの「＋」のキー
  assert.equal(zoom(api), 1.2);
  key(app, '-', { ctrlKey: true });
  assert.equal(zoom(api), 1.1);
  key(app, '0', { ctrlKey: true });
  assert.equal(zoom(api), 1);
  const stage = $(app, '#wk-stage');
  assert.equal(wheel(app, stage, { deltaY: -100, ctrlKey: true }).defaultPrevented, true, 'ブラウザ全体の拡大縮小にしない');
  assert.equal(zoom(api), 1.1);
  wheel(app, stage, { deltaY: 100, ctrlKey: true });
  wheel(app, stage, { deltaY: 100, ctrlKey: true });
  assert.equal(zoom(api), 0.9);
  assert.equal(wheel(app, stage, { deltaY: 100 }).defaultPrevented, false, 'Ctrl のないホイールは、ブラウザのスクロールのまま');
  assert.equal(zoom(api), 0.9);
  assert.equal(wheel(app, stage, { deltaY: 100, shiftKey: true }).defaultPrevented, true, 'Shift＋ホイールは、欄を横に送る');
  assert.equal(wheel(app, stage, { deltaX: 100, shiftKey: true }).defaultPrevented, false, '横の量のあるホイールは、ブラウザに任せる');
  assert.equal(api.runCommand('zoomIn'), true);
  assert.equal(zoom(api), 1);
  api.runCommand('zoomReset');
  api.runCommand('zoomOut');
  assert.equal(zoom(api), 0.9);
  assert.equal($(app, '#wk-msg').hidden, true, '「ほかの操作はできません」の通知は出さない');
});

test('画面を移っても倍率を保つ（ほかの画面設計へ・［← 戻る］・［⌂ ホーム画面に戻る］・画面一覧を開く）。始め直すと 100% に戻る', async (t) => {
  const { app, api, ids } = await boot(t);
  api.runCommand('startWalkthrough');
  click(zoomBtn(app, 'zoom-in'));
  click(zoomBtn(app, 'zoom-in'));
  assert.equal(zoom(api), 1.2);
  pressPart(app, ids.own);
  assert.match($(app, '#wk-band .wk-where').textContent, /画面「顧客の詳細」/);
  assert.equal(zoom(api), 1.2);
  assert.equal(scaled(app), 'scale(1.2)', '移った先の画面にも同じ倍率');
  assert.equal(label(app), '120%');
  click($(app, '#wk-band [data-walk="back"]'));
  pressPart(app, ids.other);
  assert.match($(app, '#wk-band .wk-where').textContent, /画面設計「商談」/);
  assert.equal(scaled(app), 'scale(1.2)');
  click($(app, '#wk-band [data-walk="back"]')); // 顧客管理（kintone）に戻ってから、kintone のポータルへ
  click($(app, '#wk-band [data-walk="home"]'));
  assert.ok($(app, '#wk-stage .screen.wkh'), 'ホーム画面');
  assert.equal(scaled(app), 'scale(1.2)', 'ホーム画面にも同じ倍率');
  click($(app, '#wk-band [data-walk="list"]'));
  assert.ok($(app, '#walk-root').classList.contains('wl-open'));
  assert.equal(zoom(api), 1.2, '画面一覧を開いても変えない');
  assert.equal(scaled(app), 'scale(1.2)');
  click($(app, '#wk-band [data-walk="list"]'));
  assert.equal(zoom(api), 1.2, '画面一覧を閉じても変えない');
  app.window.dispatchEvent(new app.window.Event('resize'));
  assert.equal(zoom(api), 1.2, 'ウィンドウの大きさを変えても変えない');
  api.runCommand('endWalkthrough');
  assert.equal(api.walkState(), null);
  api.runCommand('startWalkthrough');
  assert.equal(zoom(api), 1, '始め直すと 100%');
  assert.equal(label(app), '100%');
  assert.equal(scaled(app), 'scale(1)');
});

test('kintone の共通ヘッダーを置いた画面（.wk-page）も、共通ヘッダーと画面を合わせて倍率をかける', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  const page = $(app, '#wk-stage .wk-fit > .wk-page');
  assert.ok(page, 'kintone の画面設計の画面は .wk-page');
  click(zoomBtn(app, 'zoom-out'));
  const fit = $(app, '#wk-stage .wk-fit');
  const p = $(app, '#wk-stage .wk-fit > .wk-page');
  assert.equal(p.style.transform, 'scale(0.9)');
  assert.equal(parseFloat(fit.style.width), parseFloat(p.style.width) * 0.9);
  assert.equal(parseFloat(fit.style.height), parseFloat(p.style.height) * 0.9);
});

test('［⊡ 全体を表示］: 画面全体が帯の下の欄に収まる倍率（walkScale）にする。欄の大きさが分からない時（jsdom）は 100%', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('startWalkthrough');
  click(zoomBtn(app, 'zoom-in'));
  click(zoomBtn(app, 'zoom-fit'));
  assert.equal(zoom(api), 1, '欄の大きさが分からない時は 100%');
  // 欄の大きさを決めて（幅 1264・高さ 668）押す
  const stage = $(app, '#wk-stage');
  Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 1264 });
  Object.defineProperty(stage, 'clientHeight', { configurable: true, value: 668 });
  click(zoomBtn(app, 'zoom-out')); // 100% より小さい時の余白（左右も 24）で比べる。［⊡ 全体を表示］は、余白を含めて収まる倍率にする
  const cs = app.window.getComputedStyle(stage);
  const pad = (a, b) => (parseFloat(cs[a]) || 0) + (parseFloat(cs[b]) || 0);
  const el = $(app, '#wk-stage .wk-fit').firstElementChild;
  const want = api.walkScale(parseFloat(el.style.width), parseFloat(el.style.height), 1264 - pad('paddingLeft', 'paddingRight'), 668 - pad('paddingTop', 'paddingBottom'));
  assert.ok(want < 1, '共通ヘッダーと画面（1280 × 888）は欄に収まらない');
  api.runCommand('zoomFit');
  assert.equal(zoom(api), want);
  assert.equal(label(app), `${Math.round(want * 100)}%`);
  // ［⊡ 全体を表示］で決めた倍率も、ほかの画面へ移っても保つ
  pressPart(app, $(app, '#wk-stage .part.wk-go').dataset.partId);
  assert.equal(zoom(api), want);
});

test('操作確認用 HTML: 100% で始まり、倍率の操作が使える', async (t) => {
  const { api } = await boot(t);
  const v = bootApp({ html: api.buildWalkHtml(api.store.state, 'kintone'), url: 'https://localhost/vendor/kintone_操作確認.html' });
  t.after(() => v.close());
  const api2 = await v.api();
  assert.equal(api2.isWalkOnly(), true);
  assert.equal(zoom(api2), 1);
  assert.equal(label(v), '100%');
  click(zoomBtn(v, 'zoom-in'));
  assert.equal(zoom(api2), 1.1);
  key(v, '0', { ctrlKey: true });
  assert.equal(zoom(api2), 1);
  click($(v, '#wk-stage [data-wgo="design"]'));
  click(zoomBtn(v, 'zoom-out'));
  assert.equal(scaled(v), 'scale(0.9)');
});
