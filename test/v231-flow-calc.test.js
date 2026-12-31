'use strict';
// v2.3.1 段階 5（監査の指摘 B7・C3）: 画面の多い画面設計で、画面遷移図を開くたびに、同じ線の計算を繰り返していた。
// 計算に使う中身が前と同じ時は、前の結果を使用する（flowCalc）。中身が変わった時は、計算し直す（古い線を表示しない）。
// 線の多い図（FLOW_DRAG_LINES 本を超える）は、ボックスのドラッグの間、線を描き直さない。見本は架空の業務（顧客管理）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const $ = (app, sel) => app.document.querySelector(sel);
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const plain = (v) => JSON.parse(JSON.stringify(v));
function mouseAt(app, target, type, x, y) {
  target.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mousemove' ? 1 : 0, clientX: x, clientY: y }));
}

// 画面 screens 個の画面設計の中身。どの画面にも、共通のメニュー（menu 個のボタン）と「詳細を開く」のボタンを置く（test/flow-speed.test.js と同じ形）
function manyScreens(base, screens, menu) {
  const d = plain(base);
  const [screen, button] = [d.screens[0], d.screens[0].parts.find((p) => p.type === 'button')];
  const link = (i, j, to, label) => ({ ...button, id: `p${i}_${j}`, y: 80 + j * 50, label, props: { ...button.props, to: 'screen', screenId: `s${to}` } });
  d.screens = Array.from({ length: screens }, (_, i) => ({
    ...screen, id: `s${i}`, name: `画面${i + 1}`,
    parts: [
      ...Array.from({ length: menu }, (__, j) => Math.floor((j * screens) / menu)).filter((to) => to !== i).map((to, j) => link(i, j, to, `メニュー${j + 1}`)),
      ...[i + 1, i + 3].filter((to) => to < screens).map((to, j) => link(i, menu + j, to, '詳細を開く')),
    ],
  }));
  return d;
}
async function boot(t, opts = {}) {
  const app = bootApp(opts);
  const api = await app.api();
  t.after(() => app.close());
  return { app, api };
}
// 画面設計「顧客管理」（ボタン 1 つ）を作り、その中身を返す
function baseDesign(api) {
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const first = api.store.state.designs.find((x) => x.id === A).screens[0].id;
  api.actions.addPart(A, first, 'button', { x: 40, y: 120 });
  return plain(api.store.state.designs.find((x) => x.id === A));
}
// 保持した結果を使用せずに計算した図（比べる相手）
function fresh(api, d, saved = {}, o = {}) {
  api.flowCalcKept.clear();
  return api.viewHtml('flow', api.store.state, d, saved, o);
}

test('B7・C3: 中身が同じ画面遷移図は、2 回目から前の計算結果を使用し、同じ図になる', async (t) => {
  const { api } = await boot(t);
  const d = manyScreens(baseDesign(api), 12, 4);
  const first = fresh(api, d);
  assert.equal(api.flowCalcKept.size, 1, '計算結果を 1 つ保持する');
  const kept = [...api.flowCalcKept.values()][0];
  const second = api.viewHtml('flow', api.store.state, d, {});
  assert.equal(second, first, '2 回目も同じ図');
  assert.equal(api.flowCalcKept.size, 1);
  assert.equal([...api.flowCalcKept.values()][0], kept, '2 回目は、保持した結果をそのまま使用する（計算し直さない）');
  // 中身が同じ別の写し（保存し直した後など）でも、前の結果を使用する
  const third = api.viewHtml('flow', api.store.state, plain(d), {});
  assert.equal(third, first);
  assert.equal([...api.flowCalcKept.values()][0], kept);
});

test('B7・C3: 図に関わる中身を変えると、計算し直す（保持した結果と、計算し直した結果が同じ）', async (t) => {
  const { api } = await boot(t);
  const d0 = manyScreens(baseDesign(api), 12, 4);
  const before = fresh(api, d0);
  const changes = {
    'ボタンの名前（線の文字）': (d) => { d.screens[0].parts[0].label = '顧客を検索する'; },
    '移動先の画面': (d) => { d.screens[0].parts[0].props.screenId = 's7'; },
    '移動先を外す': (d) => { d.screens[2].parts[1].props.to = ''; },
    '画面の名前': (d) => { d.screens[3].name = '顧客の詳細'; },
    '画面の追加': (d) => { d.screens.push({ ...plain(d.screens[0]), id: 's-new', name: '追加した画面', parts: [] }); },
    '画面の削除': (d) => { d.screens.splice(5, 1); },
    '画面の並べ替え': (d) => { d.screens.splice(1, 0, d.screens.splice(4, 1)[0]); },
    'リンクに変える（線の種類）': (d) => { d.screens[0].parts[0].type = 'link'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    api.flowCalcKept.clear();
    api.viewHtml('flow', api.store.state, d0, {}); // 変える前の結果を保持した状態から始める
    const d = plain(d0);
    change(d);
    const cached = api.viewHtml('flow', api.store.state, d, {});
    assert.equal(cached, fresh(api, d), `${name}: 計算し直した結果と同じ`);
    assert.notEqual(cached, before, `${name}: 変える前の図とは違う`);
  }
  // 覚えた位置・向き・つながっていない画面の並べ方（PDF）も、別の結果として扱う
  api.flowCalcKept.clear();
  api.viewHtml('flow', api.store.state, d0, {});
  const moved = { 's:s3': { x: 400, y: 600 } };
  assert.equal(api.viewHtml('flow', api.store.state, d0, moved), fresh(api, d0, moved), '覚えた位置');
  const v = { ...plain(d0), flowVertical: true };
  api.viewHtml('flow', api.store.state, d0, {});
  assert.equal(api.viewHtml('flow', api.store.state, v, {}), fresh(api, v), '縦向き');
  api.viewHtml('flow', api.store.state, d0, {});
  assert.equal(api.viewHtml('flow', api.store.state, d0, {}, { loneBelow: true }), fresh(api, d0, {}, { loneBelow: true }), 'つながっていない画面を下に並べる');
  // 変えた後に元へ戻すと、元の図に戻る
  assert.equal(api.viewHtml('flow', api.store.state, d0, {}), before);
});

test('B7・C3: 無作為に作った画面設計を、順に変えながら描いても、保持した結果と計算し直した結果が同じ', async (t) => {
  const { api } = await boot(t);
  const base = baseDesign(api);
  let seed = 20261231;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let d = manyScreens(base, 8, 3);
  for (let k = 0; k < 40; k++) {
    d = plain(d);
    const s = d.screens[rnd(d.screens.length)];
    const p = s.parts[rnd(s.parts.length)];
    const what = rnd(4);
    if (what === 0 && p) p.props.screenId = d.screens[rnd(d.screens.length)].id;
    else if (what === 1 && p) p.label = `ボタン${rnd(5)}`;
    else if (what === 2 && p) p.type = p.type === 'button' ? 'link' : 'button';
    else s.name = `画面の名前${rnd(6)}`;
    const saved = rnd(3) ? {} : { ['s:' + d.screens[rnd(d.screens.length)].id]: { x: 40 + rnd(20) * 40, y: 40 + rnd(10) * 40 } };
    if (rnd(5) === 0) d.flowVertical = !d.flowVertical;
    const cached = api.viewHtml('flow', api.store.state, d, saved);
    const kept = new Map(api.flowCalcKept);
    assert.equal(cached, fresh(api, d, saved), `${k} 回目`);
    kept.forEach((v2, k2) => api.flowCalcKept.set(k2, v2)); // 保持した結果を戻して、次の回も、前の結果がある状態で描く
  }
});

test('B7・C3: 保持する計算結果は FLOW_CALC_KEEP 個までで、古いものから削除する', async (t) => {
  const { api } = await boot(t);
  const d = manyScreens(baseDesign(api), 6, 2);
  api.flowCalcKept.clear();
  for (let k = 0; k < api.FLOW_CALC_KEEP + 3; k++) api.viewHtml('flow', api.store.state, d, { 's:s1': { x: 40 * (k + 1), y: 400 } });
  assert.equal(api.flowCalcKept.size, api.FLOW_CALC_KEEP);
});

// 画面設計を保存領域に入れて起動し、画面遷移図を開く
async function openFlow(t, screens, menu) {
  const first = await boot(t);
  const d = manyScreens(baseDesign(first.api), screens, menu);
  const st = plain(first.api.store.state);
  st.designs = st.designs.map((x) => (x.id === d.id ? d : x));
  const { app, api } = await boot(t, { localStorage: { [KEY]: JSON.stringify(st) } });
  api.openDesign(d.id);
  click($(app, '[data-action="open-flow"]'));
  assert.equal(api.ui.panel, 'flow');
  return { app, api, id: d.id };
}

test('C3: 線が FLOW_DRAG_LINES 本を超える画面遷移図は、ドラッグの間は線を描き直さず、放した時に 1 回だけ描き直す', async (t) => {
  const { app, api, id } = await openFlow(t, 40, 10);
  const svg = $(app, '#design-map .map-inner svg');
  assert.ok(svg.querySelectorAll('.mw-line').length > api.FLOW_DRAG_LINES, '線が上限を超える見本');
  const node = $(app, '#design-map .mnode[data-node="s:s5"]');
  const [x0, y0] = [parseFloat(node.style.left), parseFloat(node.style.top)];
  mouseAt(app, node, 'mousedown', 100, 100);
  mouseAt(app, app.document, 'mousemove', 160, 140);
  mouseAt(app, app.document, 'mousemove', 220, 180);
  assert.equal($(app, '#design-map .map-inner svg'), svg, 'ドラッグの間は、線の SVG を作り直さない');
  assert.ok(svg.classList.contains('mw-stale'), '前の線を薄く表示する');
  const [x1, y1] = [parseFloat(node.style.left), parseFloat(node.style.top)]; // 動いた量は、表示の倍率と方眼で決まる
  assert.ok(x1 > x0 && y1 > y0, 'ボックスは動く');
  mouseAt(app, app.document, 'mouseup', 220, 180);
  const d = api.store.state.designs.find((x) => x.id === id);
  assert.deepEqual(plain(d.flowPos['s:s5']), { x: x1, y: y1 }, '放した位置を覚える');
  const after = $(app, '#design-map .map-inner svg');
  assert.notEqual(after, svg, '放した後に、線を描き直す');
  assert.equal(after.classList.contains('mw-stale'), false);
  const want = [...fresh(api, d, d.flowPos).matchAll(/ data-wps="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual([...after.querySelectorAll('.mw-line')].map((p) => p.getAttribute('data-wps')), want, '描き直した線は、覚えた位置で計算し直した線と同じ');
});

test('C3: 線の少ない画面遷移図は、今までどおり、ドラッグの間も線を描き直す', async (t) => {
  const { app, api } = await openFlow(t, 6, 2);
  const svg = $(app, '#design-map .map-inner svg');
  assert.ok(svg.querySelectorAll('.mw-line').length <= api.FLOW_DRAG_LINES);
  const node = $(app, '#design-map .mnode[data-node="s:s2"]');
  mouseAt(app, node, 'mousedown', 100, 100);
  mouseAt(app, app.document, 'mousemove', 180, 220);
  const now = $(app, '#design-map .map-inner svg');
  assert.notEqual(now, svg, 'ドラッグの間に、線の SVG を作り直す');
  assert.equal(now.classList.contains('mw-stale'), false);
  mouseAt(app, app.document, 'mouseup', 180, 220);
});

// ── 段階監査の指摘（2026-12-31）──
const escKey = (app) => app.document.body.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

test('段階監査 1: 画面遷移図のボックスのドラッグの途中で Esc を押すと、元の位置に戻して描き直し、放しても位置を覚えない', async (t) => {
  const { app, api, id } = await openFlow(t, 40, 10);
  const node = () => $(app, '#design-map .mnode[data-node="s:s5"]');
  const [x0, y0] = [node().style.left, node().style.top];
  const before = JSON.stringify(plain(api.store.state));
  mouseAt(app, node(), 'mousedown', 100, 100);
  mouseAt(app, app.document, 'mousemove', 220, 180);
  assert.ok($(app, '#design-map .map-inner svg').classList.contains('mw-stale'));
  escKey(app);
  assert.deepEqual([node().style.left, node().style.top], [x0, y0], '元の位置に戻る');
  assert.equal($(app, '#design-map .map-inner svg.mw-stale'), null, '線は薄いままにしない');
  assert.equal(app.document.body.classList.contains('map-dragging'), false);
  mouseAt(app, app.document, 'mousemove', 260, 200);
  mouseAt(app, app.document, 'mouseup', 260, 200);
  assert.deepEqual([node().style.left, node().style.top], [x0, y0], '取り消した後は、放しても動かない');
  assert.equal(JSON.stringify(plain(api.store.state)), before, '位置を覚えない');
  assert.equal(api.ui.panel, 'flow', '放した所の画面を開かない');
  assert.equal(api.store.state.designs.find((x) => x.id === id).flowPos['s:s5'], undefined);
});

// ステータスの流れのボックスも、同じ種類のドラッグ（drag.kind 'map'）で、同じ処理を通る
test('段階監査 1: 線の少ない画面遷移図と関連図のボックスのドラッグも、Esc で元の位置に戻る', async (t) => {
  const { app, api } = await openFlow(t, 6, 2);
  for (const [action, panel] of [['open-flow', 'flow'], ['open-map', 'map']]) {
    click($(app, `[data-action="${action}"]`));
    assert.equal(api.ui.panel, panel);
    const node = () => $(app, '#design-map .mnode');
    const [x0, y0] = [node().style.left, node().style.top];
    const before = JSON.stringify(plain(api.store.state));
    mouseAt(app, node(), 'mousedown', 100, 100);
    mouseAt(app, app.document, 'mousemove', 220, 180);
    assert.notDeepEqual([node().style.left, node().style.top], [x0, y0], `${panel}: 動く`);
    escKey(app);
    assert.deepEqual([node().style.left, node().style.top], [x0, y0], `${panel}: 元の位置に戻る`);
    mouseAt(app, app.document, 'mouseup', 220, 180);
    assert.equal(JSON.stringify(plain(api.store.state)), before, `${panel}: 位置を覚えない`);
    assert.equal(api.ui.panel, panel);
    await new Promise((r) => setTimeout(r, 10)); // 取り消した後に放した直後の click は、1 回だけ止まる（stopNextClick）
  }
});

test('段階監査 2: 出力した HTML で、開けない画面設計のボックスを動かして元の位置で放しても、線が薄いまま残らない', async (t) => {
  // 顧客管理（40 画面）の最初の画面から、別の画面設計「備品の貸出」の画面へ移るボタンを置き、顧客管理だけを HTML に出力する
  const first = await boot(t);
  const d = manyScreens(baseDesign(first.api), 40, 10);
  const B = first.api.actions.createDesign('備品の貸出', 'kintone');
  const b1 = first.api.store.state.designs.find((x) => x.id === B).screens[0].id;
  d.screens[0].parts.push({ ...plain(d.screens[0].parts[0]), id: 'p-ext', label: '備品を借りる', props: { ...d.screens[0].parts[0].props, designId: B, screenId: b1 } });
  const st = plain(first.api.store.state);
  st.designs = st.designs.map((x) => (x.id === d.id ? d : x));
  const made = await boot(t, { localStorage: { [KEY]: JSON.stringify(st) } });
  const html = made.api.buildStandaloneHtml(made.api.store.state.designs.find((x) => x.id === d.id), made.api.store.state, {});
  const { app, api } = await boot(t, { html });
  click($(app, '[data-action="open-flow"]'));
  assert.equal(api.ui.panel, 'flow');
  assert.ok($(app, '#design-map .mnode.ext'), 'この HTML に入っていない画面設計のボックスがある');
  assert.ok($(app, '#design-map .map-inner svg').querySelectorAll('.mw-line').length > api.FLOW_DRAG_LINES);
  // 先に 1 回動かして、方眼に合った位置を覚えさせる（自動で並べた位置は方眼に合わず、動かすと必ず違う位置になるため）
  mouseAt(app, $(app, '#design-map .mnode.ext'), 'mousedown', 100, 100);
  mouseAt(app, app.document, 'mousemove', 140, 140);
  mouseAt(app, app.document, 'mouseup', 140, 140);
  const node = $(app, '#design-map .mnode.ext');
  const [x0, y0] = [node.style.left, node.style.top];
  mouseAt(app, node, 'mousedown', 100, 100);
  mouseAt(app, app.document, 'mousemove', 220, 180);
  assert.ok($(app, '#design-map .map-inner svg').classList.contains('mw-stale'));
  mouseAt(app, app.document, 'mousemove', 100, 100); // 元の位置へ戻す
  mouseAt(app, app.document, 'mouseup', 100, 100);
  assert.equal(api.ui.panel, 'flow');
  const now = $(app, '#design-map .mnode.ext');
  assert.deepEqual([now.style.left, now.style.top], [x0, y0]);
  assert.equal($(app, '#design-map .map-inner svg.mw-stale'), null, '線を描き直す');
});
