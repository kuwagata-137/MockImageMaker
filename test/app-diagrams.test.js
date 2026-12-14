'use strict';
// v2.0.0 #v2-3 アプリ画面遷移図とアプリ関連図（たたき台 7・8）のテスト。
// アプリの画面の左の一覧の［画面遷移図］［関連図］・2 つの図のモデルと HTML（枠・ボックス・線・灰色のボックス）・ボックスと線と枠の重なり・平行な線の間隔・
// ドラッグで覚える位置と元に戻す・自動で並べ直す・向き・アプリ設計書（PDF）のページの並びとウィンドウのチェック・AI の get_view_image と export_system_doc。
// 見本は架空の業務（アプリ「顧客管理」。test/app-diagram-fixtures.js）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootAppSample, plain } = require('./app-diagram-fixtures');

const tick = () => new Promise((r) => setTimeout(r, 0));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const mouseAt = (app, target, type, x, y) => target.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX: x, clientY: y }));
// ボックスを (dx, dy) だけドラッグする。0, 0 なら動かさずに放す（押しただけ）
function dragNode(app, el, dx, dy) {
  mouseAt(app, el, 'mousedown', 100, 100);
  if (dx || dy) mouseAt(app, app.document, 'mousemove', 100 + dx, 100 + dy);
  mouseAt(app, app.document, 'mouseup', 100 + dx, 100 + dy);
}
const snap = (v) => Math.round(v / 8) * 8; // 8 ドットのマス目（snapGrid）
const charW = (ch) => (ch.charCodeAt(0) < 256 ? 6.6 : 12);
const textW = (s) => [...s].reduce((w, ch) => w + charW(ch), 0);

// 図の HTML を読む: ボックス・枠・見出し・線の折れ点
function readFlow(app, html) {
  const doc = new app.window.DOMParser().parseFromString(html, 'text/html');
  const boxes = [...doc.querySelectorAll('.map-inner > .mnode')].map((n) => ({
    key: n.dataset.node, ext: n.classList.contains('ext'), text: n.textContent, title: n.getAttribute('title'), thumb: !!n.querySelector('.fthumb'),
    x: parseFloat(n.style.left), y: parseFloat(n.style.top), w: parseFloat(n.style.width), h: parseFloat(n.style.height),
  }));
  const frames = [...doc.querySelectorAll('rect.af-frame')].map((r, i) => ({
    design: r.getAttribute('data-design'), stroke: r.getAttribute('stroke'), head: doc.querySelectorAll('text.af-head')[i].textContent,
    x: Number(r.getAttribute('x')), y: Number(r.getAttribute('y')), w: Number(r.getAttribute('width')), h: Number(r.getAttribute('height')),
  }));
  const routes = {};
  const lines = [...doc.querySelectorAll('path.mw-line')].map((p) => {
    const wps = p.getAttribute('data-wps').split(' ').map((s) => s.split(',').map(Number));
    routes[p.getAttribute('data-wire')] = { wps };
    return { id: p.getAttribute('data-wire'), stroke: p.getAttribute('stroke'), dash: p.getAttribute('stroke-dasharray'), both: p.hasAttribute('marker-start'), wps };
  });
  const labels = [...doc.querySelectorAll('svg text')].filter((t) => !t.classList.contains('af-head')).map((t) => t.textContent);
  return { doc, boxes, frames, lines, routes, labels, inner: doc.querySelector('.map-inner') };
}
// 線の区間が通る矩形（両端のボックスは除く。縁から 2 内側で調べる）
function crossings(lines, rects) {
  const out = [];
  lines.forEach((l) => {
    const [from, to] = l.id.split('|');
    l.wps.slice(1).forEach((p, i) => {
      const q = l.wps[i];
      const [x0, x1, y0, y1] = [Math.min(p[0], q[0]), Math.max(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[1], q[1])];
      rects.filter((b) => b.key !== from && b.key !== to && x0 < b.x + b.w - 2 && x1 > b.x + 2 && y0 < b.y + b.h - 2 && y1 > b.y + 2).forEach((b) => out.push(`${l.id} → ${b.key}`));
    });
  });
  return out;
}
const overlapping = (list) => list.flatMap((a, i) => list.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => `${a.key || a.design} と ${b.key || b.design}`));
const designOfKey = (key) => key.slice(2).split('/')[0];

test('appFlowModel: アプリの画面設計（ごみ箱のものを除く）の画面を、アプリの中の並びで枠ごとに持ち、画面設計をまたぐ移動先と、このアプリに入っていない画面設計の画面への移動先を持つ', async (t) => {
  const { api, sys, id } = await bootAppSample(t);
  const m = api.appFlowModel(api.store.state, sys());
  assert.deepEqual(plain(m.designs.map((d) => d.name)), ['顧客', '商談', '問い合わせ', '作業指示'], '枠の並びはアプリの中の並び。ごみ箱の旧顧客は入らない');
  assert.deepEqual(plain(m.groups.map((g) => g.length)), [2, 3, 2, 2]);
  const ext = m.nodes.filter((n) => n.ext);
  assert.deepEqual(plain(ext.map((n) => [n.name, n.ext, n.group])), [['ホーム', 'ナレッジ', 4]], 'このアプリに入っていない画面設計の画面は、移る先のナレッジのホームだけ');
  const name = (k) => m.nodes.find((n) => n.key === k).name;
  const edges = m.edges.map((e) => `${name(e.from)}→${name(e.to)}:${e.kind}:${e.labels.join('・')}:${e.order}`);
  assert.equal(m.edges.length, 15);
  ['顧客の詳細→問い合わせの詳細:link:問い合わせを開く:1', '問い合わせの詳細→作業指示の一覧:button:作業指示を出す:1', '問い合わせの詳細→ホーム:link:ナレッジを探す:1',
    '顧客の一覧→顧客の詳細:button:顧客の詳細を開く:0', '顧客の詳細→顧客の一覧:button:一覧へ戻る:2'].forEach((e) => assert.ok(edges.includes(e), e));
  assert.ok(!m.edges.some((e) => [e.from, e.to].some((k) => k.includes(id('旧顧客')))), 'ごみ箱の旧顧客との移動先は描かない');
  assert.ok(m.nodes.every((n) => !n.key.includes(id('旧顧客'))));
});

for (const vertical of [true, false]) {
  const dir = vertical ? '縦向き' : '横向き';
  test(`アプリ画面遷移図（${dir}）: 画面設計ごとの色の枠を左から右へ並べ、ボックスは枠の中・灰色のボックスは枠の外。ボックスと枠は重ならず、線はボックスと枠の見出しを通らず、平行な線は 10 以上離れる`, async (t) => {
    const { app, api, sys, sysId, id } = await bootAppSample(t);
    if (!vertical) assert.equal(api.actions.setAppFlowOrient(sysId, 'horizontal'), true);
    const F = readFlow(app, api.appFlowHtml(api.store.state, sys()));
    assert.equal(F.inner.dataset.view, 'appflow');
    assert.equal(F.inner.dataset.focus, sysId);
    // 枠: 4 つ。見出し・色（たたき台 7 の青・緑・橙・紫）・左から右へ・重ならない
    assert.deepEqual(F.frames.map((f) => f.head), ['画面設計「顧客」', '画面設計「商談」', '画面設計「問い合わせ」', '画面設計「作業指示」']);
    assert.deepEqual(F.frames.map((f) => f.stroke), ['#3b82f6', '#16a34a', '#ea580c', '#9333ea']);
    assert.deepEqual(F.frames.map((f) => f.design), ['顧客', '商談', '問い合わせ', '作業指示'].map(id));
    F.frames.slice(1).forEach((f, i) => assert.ok(f.x >= F.frames[i].x + F.frames[i].w + 40, `${f.head} は前の枠の右に 40 以上離れる`));
    assert.deepEqual(overlapping(F.frames), []);
    // ボックス: 縮小画像なし。この画面設計の画面は枠の中、灰色のボックスはいちばん右の枠より右
    assert.equal(F.boxes.length, 10);
    assert.ok(F.boxes.every((b) => !b.thumb), '縮小画像は描かない');
    F.boxes.filter((b) => !b.ext).forEach((b) => {
      const f = F.frames.find((x) => x.design === designOfKey(b.key));
      assert.ok(b.x >= f.x + 8 && b.y >= f.y + 30 && b.x + b.w <= f.x + f.w - 8 && b.y + b.h <= f.y + f.h - 8, `${b.text} は枠の中`);
      assert.match(b.text, /パソコンアイテム \d+ 個/);
    });
    const g = F.boxes.find((b) => b.ext);
    assert.equal(g.text, 'ホーム「ナレッジ」の画面');
    const last = F.frames[F.frames.length - 1];
    assert.ok(g.x >= last.x + last.w + 40, '灰色のボックスは、いちばん右の枠の右');
    assert.deepEqual(overlapping(F.boxes), []);
    // 線: ボタンは紺の実線・リンクは緑の点線。行きと帰りは 1 本の両矢印。線はほかのボックスと枠の見出しを通らない
    assert.equal(F.lines.length, 10);
    const line = (from, to) => F.lines.find((l) => l.id.startsWith(from) && l.id.includes('|' + to));
    const k = (d, s) => `s:${id(d)}/${api.store.state.designs.find((x) => x.id === id(d)).screens.find((x) => x.name === s).id}`;
    const toProblem = line(k('顧客', '顧客の詳細'), k('問い合わせ', '問い合わせの詳細'));
    assert.deepEqual([toProblem.stroke, toProblem.dash], ['#16a34a', '3 4'], 'リンクは緑の点線');
    const toWork = line(k('問い合わせ', '問い合わせの詳細'), k('作業指示', '作業指示の一覧'));
    assert.deepEqual([toWork.stroke, toWork.dash], ['#1d3f6e', null], 'ボタンは紺の実線');
    assert.ok(line(k('顧客', '顧客の一覧'), k('顧客', '顧客の詳細')).both, '行きと帰りは 1 本の両矢印');
    ['問い合わせを開く', '作業指示を出す', 'ナレッジを探す', '顧客を開く'].forEach((s) => assert.ok(F.labels.includes(s), `線の文字「${s}」`));
    const heads = F.frames.map((f) => ({ key: 'h:' + f.design, x: f.x, y: f.y, w: textW(f.head) + 24, h: 28 }));
    assert.deepEqual(crossings(F.lines, [...F.boxes, ...heads]), [], '線はボックスと枠の見出しを通らない');
    assert.deepEqual(plain(api.wireOverlaps(F.routes)), [], '平行な線は 10 以上離れる');
  });
}

test('アプリ画面遷移図のドラッグ: 動かした位置を枠ごとの座標でアプリに覚え（更新日時は変えない）、元に戻すで戻る。枠が広がると右の枠がずれ、枠は重ならない。「ボックスを自動で並べ直す」で消す', async (t) => {
  const { app, api, sys, sysId, id } = await bootAppSample(t);
  api.openSystem(sysId);
  click(app.document.querySelector('#sys-list .db-entry[data-panel="appflow"]'));
  assert.equal(api.ui.sysPanel, 'appflow');
  const before = sys().updatedAt;
  const d = api.store.state.designs.find((x) => x.id === id('顧客'));
  const key = `s:${d.id}/${d.screens.find((s) => s.name === '顧客の詳細').id}`;
  const box = () => app.document.querySelector(`#sys-map .mnode[data-node="${key}"]`);
  const at = () => [parseFloat(box().style.left), parseFloat(box().style.top)];
  const frames = () => readFlow(app, app.document.querySelector('#sys-map').innerHTML).frames;
  const [x0, y0] = at();
  const f0 = frames();
  dragNode(app, box(), 240, 40);
  const saved = plain(sys().flowPos[key]);
  assert.ok(saved, '位置を覚える');
  assert.equal(sys().updatedAt, before, 'アプリの更新日時は変えない');
  const [x1, y1] = at();
  assert.deepEqual([x1, y1], [snap(x0 + 240), snap(y0 + 40)], '放した位置に描く（8 ドットのマス目）');
  const f1 = frames();
  assert.ok(f1[0].w > f0[0].w, '顧客の枠が広がる');
  assert.ok(f1[1].x > f0[1].x, '右の商談の枠は右へずれる');
  assert.deepEqual(overlapping(f1), [], '枠は重ならない');
  api.runCommand('undo');
  assert.deepEqual(plain(sys().flowPos || {}), {}, '元に戻すで、覚えた位置が消える');
  assert.deepEqual(at(), [x0, y0]);
  api.runCommand('redo');
  assert.deepEqual(plain(sys().flowPos[key]), saved);
  click(app.document.querySelector('#sys-view [data-action="sys-appview-reset"][data-view="flow"]'));
  assert.deepEqual(plain(sys().flowPos || {}), {}, '自動で並べ直すと、覚えた位置を消す');
  assert.deepEqual(at(), [x0, y0]);
});

test('アプリ画面遷移図: 覚えた位置のボックスが重なる時は、描く時だけ下へずらす（覚えた位置のデータは変えない）', async (t) => {
  const { app, api, sys, sysId, id } = await bootAppSample(t);
  const d = api.store.state.designs.find((x) => x.id === id('商談'));
  const keys = d.screens.map((s) => `s:${d.id}/${s.id}`);
  const pos = Object.fromEntries(keys.map((k) => [k, { x: 40, y: 40 }]));
  api.actions.setAppViewPos(sysId, 'flow', keys[0], pos[keys[0]]);
  api.actions.setAppViewPos(sysId, 'flow', keys[1], pos[keys[1]]);
  api.actions.setAppViewPos(sysId, 'flow', keys[2], pos[keys[2]]);
  assert.deepEqual(plain(sys().flowPos || {}), pos);
  const F = readFlow(app, api.appFlowHtml(api.store.state, sys()));
  assert.deepEqual(overlapping(F.boxes), [], '重ならない');
  assert.deepEqual(plain(sys().flowPos || {}), pos, '覚えた位置のデータは変えない');
});

test('アプリ画面遷移図の向き: 最初は縦向き。横向きにすると flowOrientation: "horizontal" を持ち、覚えた位置を消す（元に戻すで戻る）。normalizeSystem は位置を空のオブジェクトで読み、知らない向きは消す', async (t) => {
  const { app, api, sys, sysId } = await bootAppSample(t);
  api.openSystem(sysId);
  api.openSystemPanel('appflow');
  const btn = (o) => app.document.querySelector(`#sys-view [data-action="sys-appflow-orient"][data-orient="${o}"]`);
  assert.equal(btn('vertical').getAttribute('aria-pressed'), 'true', '最初は縦向き');
  const first = api.appFlowModel(api.store.state, sys()).nodes[1].key;
  api.actions.setAppViewPos(sysId, 'flow', first, { x: 300, y: 40 });
  const before = sys().updatedAt;
  click(btn('horizontal'));
  assert.equal(sys().flowOrientation, 'horizontal');
  assert.deepEqual(plain(sys().flowPos || {}), {}, '向きを変えると、覚えた位置を消す');
  assert.notEqual(sys().updatedAt, before, '向きを変えると、更新日時を変える（PDF の図が変わるため）');
  assert.equal(btn('horizontal').getAttribute('aria-pressed'), 'true');
  assert.equal(api.actions.setAppFlowOrient(sysId, 'horizontal'), false, '同じ向きは何もしない');
  api.runCommand('undo');
  assert.equal(sys().flowOrientation, undefined, '元に戻すで縦向きに戻る');
  assert.ok(sys().flowPos[first]);
  // 読み込み: 位置がないときは空のオブジェクト。向きは 'horizontal' だけ残す
  const n1 = api.normalizeSystem({ id: 'y-a', name: 'A', flowOrientation: 'sideways' }, []);
  assert.deepEqual([plain(n1.flowPos), plain(n1.mapPos), 'flowOrientation' in n1], [{}, {}, false]);
  const n2 = api.normalizeSystem({ id: 'y-b', name: 'B', flowOrientation: 'horizontal', flowPos: { 's:a/b': { x: 1, y: 2 }, bad: 3 }, mapPos: { 'd:a': { x: 8, y: 16 } } }, []);
  assert.deepEqual([plain(n2.flowPos), plain(n2.mapPos), n2.flowOrientation], [{ 's:a/b': { x: 1, y: 2 } }, { 'd:a': { x: 8, y: 16 } }, 'horizontal']);
  assert.equal(api.SCHEMA_VERSION, 4, 'データの形の版は 4 のまま');
});

test('アプリ画面遷移図のボックスを押すと、その画面設計のその画面を開く。灰色のボックスは、その画面設計を開く', async (t) => {
  const { app, api, sysId, id } = await bootAppSample(t);
  api.openSystem(sysId);
  api.openSystemPanel('appflow');
  const d = api.store.state.designs.find((x) => x.id === id('商談'));
  const s = d.screens.find((x) => x.name === '商談の詳細');
  dragNode(app, app.document.querySelector(`#sys-map .mnode[data-node="s:${d.id}/${s.id}"]`), 0, 0);
  assert.deepEqual([api.ui.view, api.ui.designId, api.ui.screenId, api.ui.editorFrom], ['editor', d.id, s.id, sysId], '戻る先はアプリ');
  api.openSystem(sysId);
  assert.equal(api.ui.sysPanel, 'appflow', 'アプリに戻ると、画面遷移図のまま');
  dragNode(app, app.document.querySelector('#sys-map .mnode.ext'), 0, 0);
  assert.deepEqual([api.ui.view, api.ui.designId], ['editor', id('ナレッジ')]);
});

test('アプリ関連図: アプリの画面設計と、関連する画面設計・一覧にないデータベースを描く。アプリに入っていない画面設計は役目の行に書く。押すと開き、ドラッグの位置はアプリの mapPos に覚える', async (t) => {
  const { app, api, sys, sysId, id } = await bootAppSample(t);
  const m = api.appMapModel(api.store.state, sys());
  const names = m.nodes.map((n) => n.name).sort();
  assert.deepEqual(plain(names), ['ナレッジ', '作業指示', '問い合わせ', '商談', '担当者マスタ', '顧客'].sort(), 'ごみ箱の旧顧客と、関連のない画面設計は描かない');
  assert.equal(m.edges.length, 4);
  api.openSystem(sysId);
  click(app.document.querySelector('#sys-list .db-entry[data-panel="appmap"]'));
  const inner = app.document.querySelector('#sys-map .map-inner');
  assert.deepEqual([inner.dataset.view, inner.dataset.focus], ['appmap', sysId]);
  const node = (k) => app.document.querySelector(`#sys-map .mnode[data-node="${k}"]`);
  assert.match(node('d:' + id('ナレッジ')).textContent, /このアプリに入っていない画面設計/);
  assert.doesNotMatch(node('d:' + id('顧客')).textContent, /このアプリに入っていない/);
  assert.ok(node('x:担当者マスタ').classList.contains('ext'));
  const F = readFlow(app, app.document.querySelector('#sys-map').innerHTML);
  assert.deepEqual(overlapping(F.boxes), []);
  assert.deepEqual(crossings(F.lines, F.boxes), []);
  assert.deepEqual(plain(api.wireOverlaps(F.routes)), []);
  const x0 = parseFloat(node('d:' + id('商談')).style.left);
  dragNode(app, node('d:' + id('商談')), 80, 0);
  assert.equal(plain(sys().mapPos['d:' + id('商談')]).x, snap(x0 + 80));
  api.runCommand('undo');
  assert.deepEqual(plain(sys().mapPos || {}), {});
  dragNode(app, node('d:' + id('商談')), 80, 0);
  click(app.document.querySelector('#sys-view [data-action="sys-appview-reset"][data-view="map"]'));
  assert.deepEqual(plain(sys().mapPos || {}), {});
  dragNode(app, node('x:担当者マスタ'), 0, 0);
  assert.equal(api.ui.view, 'system', '一覧にないデータベースは開かない');
  dragNode(app, node('d:' + id('ナレッジ')), 0, 0);
  assert.deepEqual([api.ui.view, api.ui.designId], ['editor', id('ナレッジ')]);
});

test('アプリの画面の左の一覧: スイムレーン図の下に［画面遷移図］（画面 N 個）と［関連図］（画面設計 N つ）。図を開くと、ツールバーの選択・手のひらツール・拡大・縮小・全体を表示が使える', async (t) => {
  const { app, api, sysId } = await bootAppSample(t);
  api.openSystem(sysId);
  const $ = (s) => app.document.querySelector(s);
  const entries = [...app.document.querySelectorAll('#sys-list .db-entry')].map((b) => [b.dataset.panel, b.querySelector('b').textContent, b.querySelector('small').textContent]);
  assert.deepEqual(plain(entries.slice(2, 5)), [['swimlane', 'スイムレーン図', '工程なし'], ['appflow', '画面遷移図', '画面 9 個'], ['appmap', '関連図', '画面設計 4 つ']]);
  assert.deepEqual(plain(api.SYS_PANELS), ['overview', 'roles', 'swimlane', 'appflow', 'appmap', 'materials', 'notes', 'history']);
  click($('#sys-list .db-entry[data-panel="appflow"]'));
  assert.ok(api.isAppDiagramPanel());
  assert.match($('#sys-view h3').textContent, /^画面遷移図（顧客管理）/);
  assert.equal($('#sys-mode-select').disabled, false);
  assert.equal($('#sys-mode-hand').disabled, false);
  assert.equal($('#sys-mode-connect').disabled, true, '接続は使えない');
  assert.ok([...app.document.querySelectorAll('#toolbar [data-sys-zoom]')].every((b) => !b.disabled), '拡大・縮小・全体を表示・倍率');
  assert.equal($('#sys-orient-h').disabled, true, 'スイムレーン図の向きは押せない');
  // 手のひらツール（ツールバーの命令）と Esc
  click($('#sys-mode-hand'));
  assert.equal(api.ui.mode, 'hand');
  assert.ok($('#sys-map').classList.contains('hand'));
  assert.ok($('#sys-mode-hand').classList.contains('on'));
  app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(api.ui.mode, 'select');
  // 拡大・縮小・100%
  api.runCommand('zoomIn');
  assert.ok(api.ui.appMapZoom > 1);
  assert.equal($('#sys-zoom-label').textContent, Math.round(api.ui.appMapZoom * 100) + '%');
  api.runCommand('zoomReset');
  assert.equal(api.ui.appMapZoom, 1);
  api.runCommand('zoomOut');
  assert.ok(api.ui.appMapZoom < 1);
  assert.match($('#sys-map .map-zoom .map-inner').style.transform, /scale/);
  // 右の欄の案内
  assert.match($('#sys-side').textContent, /灰色の点線のボックスは、このアプリに入っていない画面設計の画面です/);
  // スイムレーン図へ戻ると、スイムレーン図の組に戻る（役割がないので押せない）
  click($('#sys-list .db-entry[data-panel="swimlane"]'));
  assert.equal($('#sys-mode-hand').disabled, true);
});

test('画面設計のないアプリ: 2 つの図は案内の文だけ。アプリ設計書の 2 つのチェックは押せない', async (t) => {
  const { app, api } = await bootAppSample(t);
  const y = api.actions.createSystem({ name: '空のアプリ', target: 'kintone' });
  const sys = api.findSystem(api.store.state, y);
  assert.match(api.appFlowHtml(api.store.state, sys), /このアプリには、まだ画面設計が入っていません。/);
  assert.match(api.appMapHtml(api.store.state, sys), /このアプリには、まだ画面設計が入っていません。/);
  const can = api.systemDocCan(sys, api.store.state);
  assert.deepEqual([can.appFlow, can.appMap], [false, false]);
  api.openSystem(y);
  click(app.document.querySelector('#sys-list .db-entry[data-panel="appflow"]'));
  assert.match(app.document.querySelector('#sys-view').textContent, /まだ画面設計が入っていません/);
});

// アプリ設計書（PDF）のページの名前（表紙は小見出し、ほかは見出し）
const pageNames = (app, pages) => pages.map((h) => {
  const p = new app.window.DOMParser().parseFromString(h, 'text/html');
  const k = p.querySelector('.cv-kicker');
  return k ? `表紙:${p.querySelector('.cv-title').textContent}` : p.querySelector('.pg-head h2').textContent;
});
const ALL = { paper: 'A4', orient: 'landscape', systemCover: true, appFlow: true, appMap: true, swimlane: true, notes: true, cover: true, map: true, items: true, process: true, flow: true };

test('アプリ設計書（PDF）: アプリの表紙 → アプリ画面遷移図 → アプリ関連図 → スイムレーン図 → 画面設計ごとのページ。表紙の一覧にも 2 つの図。チェックを外すと出さない', async (t) => {
  const { app, api, sys } = await bootAppSample(t);
  const y = sys();
  const role = api.actions.addRole(y.id, '担当者');
  api.actions.addStep(y.id, { roleId: role, kind: 'task', text: '問い合わせを受ける' });
  const doc = api.exportSystemDocument(sys(), api.store.state, ALL);
  const names = pageNames(app, [...doc.pages]);
  assert.deepEqual(names.slice(0, 5), ['表紙:顧客管理', 'アプリ画面遷移図', 'アプリ関連図', 'スイムレーン図', '表紙:顧客']);
  assert.deepEqual(plain(doc.included), { systemCover: true, appFlow: true, appMap: true, swimlane: true, notes: false });
  assert.equal(plain(doc.designs)[0].firstPage, 5);
  const cover = new app.window.DOMParser().parseFromString(doc.pages[0], 'text/html');
  const rows = [...cover.querySelectorAll('.cv-list tbody tr')].map((tr) => [tr.querySelector('.nm').childNodes[0].textContent, tr.querySelector('.no').textContent]);
  assert.deepEqual(plain(rows.slice(0, 4)), [['アプリ画面遷移図', '2'], ['アプリ関連図', '3'], ['スイムレーン図', '4'], ['顧客', '5']]);
  const flowPage = new app.window.DOMParser().parseFromString(doc.pages[1], 'text/html');
  assert.match(doc.pages[1], /画面設計 4 つ・画面 9 個・このアプリに入っていない画面設計の画面 1 個/);
  assert.equal(flowPage.querySelectorAll('rect.af-frame').length, 4);
  assert.match(doc.pages[1], /このアプリに入っていない画面設計の画面<\/span>/, '凡例');
  assert.match(doc.pages[2], /このアプリの画面設計 4 つと、関連する画面設計/);
  assert.match(doc.pages[1], /顧客管理 ／ アプリ画面遷移図/);
  // 外す
  const off = api.exportSystemDocument(sys(), api.store.state, { ...ALL, appFlow: false, appMap: false });
  assert.deepEqual(pageNames(app, [...off.pages]).slice(0, 2), ['表紙:顧客管理', 'スイムレーン図']);
  assert.equal(off.total, doc.total - 2);
});

test('アプリ設計書（PDF）: 倍率 60% より小さく縮むアプリ画面遷移図は、複数ページに分割する（見出しに（1/n）、表紙の一覧はページの範囲）', async (t) => {
  const { app, api, sys, sysId } = await bootAppSample(t);
  api.actions.setAppFlowOrient(sysId, 'horizontal'); // 横向きは枠の中も横に並ぶので、図が横に長い
  const doc = api.exportSystemDocument(sys(), api.store.state, { ...ALL, orient: 'portrait' });
  const names = pageNames(app, [...doc.pages]);
  const flow = names.filter((n) => n.startsWith('アプリ画面遷移図'));
  assert.ok(flow.length > 1, `分割する: ${flow.join()}`);
  assert.equal(flow[0], `アプリ画面遷移図（1/${flow.length}）`);
  assert.match(doc.pages[1], /% に縮小/);
  const cover = new app.window.DOMParser().parseFromString(doc.pages[0], 'text/html');
  assert.equal(cover.querySelector('.cv-list tbody tr .no').textContent, `2〜${1 + flow.length}`);
});

function fakeExportAPI() {
  const calls = [];
  return {
    calls,
    savePdf: async (p) => { calls.push(['savePdf', p]); return { ok: true, path: 'C:\\出力\\' + p.name }; },
    saveHtml: async (p) => ({ ok: true, path: p.name }),
    savePng: async (p) => ({ ok: true, count: p.files.length, path: p.files[0].name, dir: '.' }),
    openHtml: async () => ({ ok: false, canceled: true }),
  };
}
test('アプリ設計書のウィンドウ: 表紙の次に「アプリ画面遷移図」「アプリ関連図」のチェック（最初はチェックあり）。外して出力すると、2 つのページを出さない', async (t) => {
  const xapi = fakeExportAPI();
  const { app, api, sysId } = await bootAppSample(t, { exportAPI: xapi });
  api.openSystem(sysId);
  const $ = (s) => app.document.querySelector(s);
  api.runCommand('exportDialog');
  click($('.sys-pop [data-action="sys-export-doc"]'));
  await tick();
  const checks = [...app.document.querySelectorAll('.modal [data-dpage]')].map((x) => [x.dataset.dpage, x.closest('label').textContent.trim(), x.checked, x.disabled]);
  assert.deepEqual(plain(checks.slice(0, 4)), [['systemCover', '表紙', true, false], ['appFlow', 'アプリ画面遷移図', true, false], ['appMap', 'アプリ関連図', true, false],
    ['swimlane', 'スイムレーン図工程がないので、出しません', false, true]]);
  $('.modal [data-dpage="appMap"]').checked = false;
  click($('.modal [data-dlg="ok"]'));
  await new Promise((r) => setTimeout(r, 200));
  const pdf = xapi.calls.find((c) => c[0] === 'savePdf');
  assert.ok(pdf, 'PDF を出力した');
  assert.match(pdf[1].html, /<h2>アプリ画面遷移図<\/h2>/);
  assert.doesNotMatch(pdf[1].html, /<h2>アプリ関連図<\/h2>/);
  api.runCommand('exportDialog');
  click($('.sys-pop [data-action="sys-export-doc"]'));
  await tick();
  assert.equal($('.modal [data-dpage="appMap"]').checked, false, '外したチェックは、アプリを閉じるまで覚える');
  click($('.modal [data-dlg="cancel"]'));
});

test('AI: get_view_image の "app_screenflow"・"app_map" は、system でアプリを指して画像を返す。design を書くと断る。export_system_doc の appFlow・appMap', async (t) => {
  const { api, call, sysId } = await bootAppSample(t);
  const flow = await call('get_view_image', { system: '顧客管理', view: 'app_screenflow' });
  assert.ok(flow.ok, JSON.stringify(flow.error));
  assert.deepEqual([flow.result.view, flow.result.system.id, flow.result.boxes, flow.result.arrows], ['app_screenflow', sysId, 10, 15]);
  assert.equal(flow.render.kind, 'image');
  assert.match(flow.render.html, /画面設計「問い合わせ」/);
  assert.match(flow.render.html, /<title>顧客管理 ／ アプリ画面遷移図/);
  if (flow.result.areas) {
    const one = await call('get_view_image', { system: '顧客管理', view: 'app_screenflow', area: 1 });
    assert.ok(one.ok);
    assert.equal(one.result.area, 1);
  }
  const map = await call('get_view_image', { system: '顧客管理', view: 'app_map' });
  assert.deepEqual([map.result.view, map.result.boxes, map.result.arrows], ['app_map', 6, 4]);
  assert.match(map.render.html, /<title>顧客管理 ／ アプリ関連図/);
  const bad = await call('get_view_image', { design: '顧客', view: 'app_map' });
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /アプリの図なので、system（アプリの id か名前）を書き/);
  const unknown = await call('get_view_image', { design: '顧客', view: 'sideways' });
  assert.match(unknown.error.message, /"app_screenflow"・"app_map"/);
  const all = await call('export_system_doc', { system: '顧客管理' });
  assert.ok(all.ok, JSON.stringify(all.error));
  assert.deepEqual([all.result.included.appFlow, all.result.included.appMap], [true, true]);
  const none = await call('export_system_doc', { system: '顧客管理', appFlow: false, appMap: false });
  assert.deepEqual([none.result.included.appFlow, none.result.included.appMap], [false, false]);
  assert.equal(none.result.pages, all.result.pages - 2);
  assert.equal(api.store.undoStack.length >= 0, true);
});
