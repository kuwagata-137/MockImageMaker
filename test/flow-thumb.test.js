'use strict';
// v2.0.0 の「画面遷移図の縮小画像」のテスト。画面遷移図の、この画面設計の画面のボックスに、名前の下に画面の縮小画像（thumbHtml）を描き、
// ボックスを縮小画像の分だけ高くする。ほかの画面設計の画面のボックス（灰色の点線）は、名前だけのまま。
// 見本は架空の業務（顧客管理と商談管理）だけを使い、AI のツール（aiDispatch）で組み立てる。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const STORAGE_KEY = 'mockimagemaker.v1';
const EMPTY = { schemaVersion: 3, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] };
const plain = (v) => JSON.parse(JSON.stringify(v));

// 顧客管理: 顧客一覧（パソコン）→ 顧客登録・顧客詳細、顧客登録 → 顧客詳細・顧客一覧、顧客詳細 → 顧客一覧・商談管理の商談一覧、
// スマホの顧客詳細（スマホ。どの画面ともつながらない）。顧客一覧には画像のアイテム（中に SVG の rect がある）を置く
async function bootSample(t) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(EMPTY) } });
  t.after(() => app.close());
  const T = await app.api();
  const call = async (tool, args) => {
    const r = plain(await T.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
    if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
    return r.result;
  };
  const btn = (label, to, style = 'normal') => ({ type: 'button', label, style, to });
  await call('create_design', { name: '商談管理', target: 'kintone' });
  await call('edit_screen', { design: '商談管理', ops: [{ op: 'update', screen: '画面 1', name: '商談一覧' }] });
  await call('create_design', { name: '顧客管理', target: 'kintone' });
  await call('edit_screen', { design: '顧客管理', ops: [{ op: 'update', screen: '画面 1', name: '顧客一覧' }] });
  for (const name of ['顧客登録', '顧客詳細']) await call('add_screen', { design: '顧客管理', name });
  await call('add_screen', { design: '顧客管理', name: 'スマホの顧客詳細', device: 'phone' });
  await call('layout_screen', { design: '顧客管理', screen: '顧客一覧', layout: { columns: 2, rows: [
    [{ type: 'image', label: '会社のロゴ' }], [{ type: 'link', label: '顧客名（押すと顧客詳細を開く）', to: '顧客詳細' }],
    { align: 'right', parts: [btn('＋ 顧客を登録する', '顧客登録', 'primary')] }] } });
  await call('layout_screen', { design: '顧客管理', screen: '顧客登録', layout: { columns: 2, rows: [
    { align: 'right', parts: [btn('登録する', '顧客詳細', 'primary'), btn('キャンセル', '顧客一覧')] }] } });
  await call('layout_screen', { design: '顧客管理', screen: '顧客詳細', layout: { columns: 2, rows: [
    [{ type: 'link', label: '商談を開く', to: { design: '商談管理', screen: '商談一覧' } }],
    { align: 'right', parts: [btn('一覧へ戻る', '顧客一覧')] }] } });
  const d = () => T.store.state.designs.find((x) => x.name === '顧客管理');
  const key = (name) => 's:' + d().screens.find((s) => s.name === name).id;
  return { app, T, d, key };
}
// 図の HTML を DOM にする
const parse = (app, html) => new app.window.DOMParser().parseFromString(html, 'text/html');
const boxesOf = (doc) => [...doc.querySelectorAll('.map-inner > .mnode')].map((n) => ({
  key: n.dataset.node, ext: n.classList.contains('ext'), el: n,
  x: parseFloat(n.style.left), y: parseFloat(n.style.top), w: parseFloat(n.style.width), h: parseFloat(n.style.height),
}));
// HTML の中の直角の線（data-wps）を、線の id ごとの { wps } にする
function routesOf(html) {
  const out = {};
  for (const m of html.matchAll(/data-wire="([^"]*)" data-wps="([^"]*)"/g)) out[m[1]] = { wps: m[2].split(' ').map((s) => s.split(',').map(Number)) };
  return out;
}
// 線の区間が、両端でないボックスの中を通るか（ボックスの縁から 2 内側で調べる）
function crossings(routes, boxes) {
  const out = [];
  Object.entries(routes).forEach(([id, r]) => {
    const [from, to] = id.split('|');
    r.wps.slice(1).forEach((p, i) => {
      const q = r.wps[i];
      const [x0, x1, y0, y1] = [Math.min(p[0], q[0]), Math.max(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[1], q[1])];
      boxes.filter((b) => b.key !== from && b.key !== to && x0 < b.x + b.w - 2 && x1 > b.x + 2 && y0 < b.y + b.h - 2 && y1 > b.y + 2).forEach((b) => out.push(`${id} → ${b.key}`));
    });
  });
  return out;
}
const overlapping = (boxes) => boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => `${a.key} と ${b.key}`));

test('縮小画像の大きさとボックスの高さ: 縮小画像は幅 176・高さ 110 に収め、この画面設計の画面のボックスは 64 ＋ 110 ＋ 8、ほかの画面設計の画面のボックスは 64', async (t) => {
  const { T } = await bootSample(t);
  assert.deepEqual([T.FLOW_THUMB_W, T.FLOW_THUMB_H], [176, 110]);
  assert.equal(T.flowBoxH({ key: 's:a', screen: {} }), 182);
  assert.equal(T.flowBoxH({ key: 'x:b/c', ext: '商談管理' }), 64);
});

for (const vertical of [false, true]) {
  const dir = vertical ? '縦向き' : '横向き';
  test(`画面遷移図（${dir}）: この画面設計の画面のボックスに縮小画像を描き、ほかの画面設計の画面のボックスには描かない。線はボックスの中を通らず、平行な線は 10 以上離れる`, async (t) => {
    const { app, T, d, key } = await bootSample(t);
    T.actions.setFlowVertical(d().id, vertical);
    const html = T.viewHtml('flow', T.store.state, d(), d().flowPos, { bare: true });
    const boxes = boxesOf(parse(app, html));
    assert.equal(boxes.length, 5, '顧客管理の 4 画面と、商談管理の商談一覧');
    for (const b of boxes) {
      const th = b.el.querySelector('.fthumb > .thumb');
      if (b.ext) {
        assert.equal(th, null, `${b.key}: ほかの画面設計の画面には縮小画像を描かない`);
        assert.equal(b.h, 64, `${b.key}: 名前だけの高さ`);
        continue;
      }
      assert.ok(th, `${b.key}: 縮小画像がある`);
      assert.ok(b.el.querySelector('.fthumb .thumb-scale > .screen'), `${b.key}: 縮小画像の中は画面の HTML`);
      const [w, h] = [parseFloat(th.style.width), parseFloat(th.style.height)];
      assert.ok(w <= 176 && h <= 110, `${b.key}: 縮小画像 ${w} × ${h}`);
      assert.ok(b.h >= 182, `${b.key}: ボックスの高さ ${b.h}`);
      assert.equal(b.el.querySelectorAll('.mv-badge').length, 0, `${b.key}: 縮小画像には移動先の札を描かない`);
    }
    // パソコンの画面は 176 × 110、スマホの画面は縦横の比のまま高さ 110 に収める
    const thumbOf = (name) => boxes.find((b) => b.key === key(name)).el.querySelector('.fthumb > .thumb').style;
    assert.deepEqual([thumbOf('顧客一覧').width, thumbOf('顧客一覧').height], ['176px', '110px']);
    assert.deepEqual([thumbOf('スマホの顧客詳細').width, thumbOf('スマホの顧客詳細').height], ['62px', '110px']);
    // ボックスどうしが重ならない・線がボックスの中を通らない・平行な線が近づかない（wire-overlaps と同じ下限 10）
    assert.deepEqual(overlapping(boxes), []);
    const routes = routesOf(html);
    assert.equal(Object.keys(routes).length, 5, '一覧⇔登録・一覧⇔詳細・登録→詳細・詳細→商談一覧（行きと帰りは 1 本）');
    assert.deepEqual(crossings(routes, boxes), []);
    assert.deepEqual(plain(T.wireOverlaps(routes)), []);
    // 線の端は、ボックスの縁の上にある
    Object.entries(routes).forEach(([id, r]) => {
      const [from, to] = id.split('|');
      [[r.wps[0], from], [r.wps[r.wps.length - 1], to]].forEach(([[x, y], k]) => {
        const b = boxes.find((x2) => x2.key === k);
        const onEdge = (Math.abs(x - b.x) < 1 || Math.abs(x - b.x - b.w) < 1) ? y >= b.y && y <= b.y + b.h : (Math.abs(y - b.y) < 1 || Math.abs(y - b.y - b.h) < 1) && x >= b.x && x <= b.x + b.w;
        assert.ok(onEdge, `${id} の端 (${x}, ${y}) が ${k} の縁にある`);
      });
    });
  });
}

test('伸びた高さは保存しない: ボックスを動かしても、覚えるのは位置（x・y）だけ。覚えた位置の図でもボックスは縮小画像の分の高さ', async (t) => {
  const { app, T, d, key } = await bootSample(t);
  T.actions.setViewPos(d().id, 'flow', key('顧客詳細'), { x: 880, y: 480 });
  assert.deepEqual(plain(d().flowPos[key('顧客詳細')]), { x: 880, y: 480 });
  const boxes = boxesOf(parse(app, T.viewHtml('flow', T.store.state, d(), d().flowPos, { bare: true })));
  const b = boxes.find((x) => x.key === key('顧客詳細'));
  assert.deepEqual([b.x, b.y, b.h >= 182], [880, 480, true]);
  assert.deepEqual(overlapping(boxes), []);
});

// 変更前の高さ（64）の間隔 112 で縦に並べて覚えた 3 つのボックス（y 40・152・264）は、そのまま置くと 182 の高さで重なる。
// 描く時だけ、下のボックスを、上のボックスの下の端から 48 空けた所へずらす。覚えた位置（flowPos）は変えない
for (const vertical of [false, true]) {
  test(`覚えた位置が縦に並ぶボックス（${vertical ? '縦向き' : '横向き'}）: 描く時だけ重ならない所までずらし、flowPos は変えない`, async (t) => {
    const { app, T, d, key } = await bootSample(t);
    T.actions.setFlowVertical(d().id, vertical);
    const names = ['顧客一覧', '顧客登録', '顧客詳細'];
    names.forEach((name, i) => T.actions.setViewPos(d().id, 'flow', key(name), { x: 40, y: 40 + i * 112 }));
    const before = plain(d().flowPos);
    const html = T.viewHtml('flow', T.store.state, d(), d().flowPos, { bare: true });
    const boxes = boxesOf(parse(app, html));
    assert.deepEqual(overlapping(boxes), []);
    const ys = names.map((name) => boxes.find((b) => b.key === key(name)));
    assert.deepEqual(ys.map((b) => b.x), [40, 40, 40], '横の位置は覚えた位置のまま');
    assert.equal(ys[0].y, 40, 'いちばん上のボックスは覚えた位置のまま');
    ys.slice(1).forEach((b, i) => assert.equal(b.y, ys[i].y + ys[i].h + 48, `${names[i + 1]} は、上のボックスの下の端から 48 空ける`));
    assert.deepEqual(plain(d().flowPos), before, '覚えた位置のデータは変えない');
    assert.deepEqual(crossings(routesOf(html), boxes), []);
  });
}

test('関連図とステータスの流れは、覚えた位置のボックスどうしの重なりを今までどおり直さない（mapPlace の apart は画面遷移図だけ）', async (t) => {
  const { T } = await bootSample(t);
  const model = { nodes: [{ key: 'a', name: '顧客管理' }, { key: 'b', name: '商談管理' }], edges: [] };
  const saved = { a: { x: 40, y: 40 }, b: { x: 40, y: 80 } };
  const pos = plain(T.mapWireLayout(model, saved, [], () => 64));
  assert.deepEqual([pos.a.y, pos.b.y], [40, 80], 'apart を渡さなければ、覚えた位置のまま');
  const apart = plain(T.mapWireLayout(model, saved, [], () => 64, false, true));
  assert.deepEqual([apart.a.y, apart.b.y], [40, 40 + 64 + 48], 'apart を渡すと、重ならない所までずらす');
});

test('つながっていない画面だけの画面設計（横向き・縦向き）: 縮小画像の分だけ高いボックスどうしが重ならない', async (t) => {
  const { app, T } = await bootSample(t);
  const r = plain(await T.aiDispatch('create_design', { name: '在庫管理', target: 'kintone' }, { session: 's-1', client: 'claude-code' }));
  assert.ok(r.ok);
  for (const name of ['在庫一覧', '入庫登録', '出庫登録', '棚卸', '在庫詳細', '倉庫一覧']) {
    plain(await T.aiDispatch('add_screen', { design: '在庫管理', name }, { session: 's-1', client: 'claude-code' }));
  }
  const d = () => T.store.state.designs.find((x) => x.name === '在庫管理');
  for (const vertical of [false, true]) {
    T.actions.setFlowVertical(d().id, vertical);
    for (const o of [{}, { loneBelow: true }]) {
      const boxes = boxesOf(parse(app, T.viewHtml('flow', T.store.state, d(), d().flowPos, { bare: true, ...o })));
      assert.equal(boxes.length, 7);
      assert.ok(boxes.every((b) => b.h === 182));
      assert.deepEqual(overlapping(boxes), [], `${vertical ? '縦向き' : '横向き'}${o.loneBelow ? '・下に並べる' : ''}`);
    }
  }
});

test('図の切り出しと分割は、縮小画像の中の画面の SVG（画像のアイテムの rect など）を数えない', async (t) => {
  const { T, d } = await bootSample(t);
  const html = T.viewHtml('flow', T.store.state, d(), d().flowPos, { bare: true });
  assert.match(html, /<div class="fthumb">[\s\S]*<rect x="1" y="1" width="38" height="30"/, '縮小画像の中に、画像のアイテムの rect がある');
  const stripped = T.withoutFlowThumbs(html);
  assert.doesNotMatch(stripped, /fthumb|thumb-scale|class="screen/, '縮小画像を除いた文字には、画面の HTML が残らない');
  assert.equal((stripped.match(/class="mnode/g) || []).length, 5, 'ボックスは残る');
  assert.equal((stripped.match(/<\/div>/g) || []).length, (stripped.match(/<div\b/g) || []).length, 'div の始まりと終わりの数がそろう');
  // 切り出しの左の端は、いちばん左のボックス（x = 40）から余白 16 を引いた 24。縮小画像の中の rect（画面の中の位置 1, 1）を数えると 0 まで広がる。
  // 上の端は、ボックスの上の線の文字があるので 24 より上になるが、0 までは広がらない
  const c = plain(T.diagramCrop(html));
  assert.equal(c.x0, 24);
  assert.ok(c.y0 > 0, `上の端 ${c.y0}`);
  assert.deepEqual(c, plain(T.diagramCrop(stripped)));
  const sh = plain(T.diagramShapes(html));
  assert.equal(sh.boxes.length, 5);
  assert.deepEqual(sh, plain(T.diagramShapes(stripped)));
});

test('PDF の画面遷移図のページと AI の画像（get_view_image の screenflow）にも縮小画像を描く', async (t) => {
  const { app, T, d } = await bootSample(t);
  const doc = T.exportDocument(d(), T.store.state, { paper: 'A4', orient: 'landscape', flow: true }, '2026-12-14T00:00:00.000Z');
  const page = doc.pages.map((h) => parse(app, h)).find((p) => p.querySelector('.map-inner[data-view="flow"]'));
  assert.ok(page, '画面遷移図のページがある');
  assert.equal(page.querySelectorAll('.mnode:not(.ext) .fthumb > .thumb').length, 4);
  assert.equal(page.querySelectorAll('.mnode.ext .fthumb').length, 0);
  const r = plain(await T.aiDispatch('get_view_image', { design: '顧客管理', view: 'screenflow' }, { session: 's-1', client: 'claude-code' }));
  assert.ok(r.ok, JSON.stringify(r.error));
  const img = parse(app, r.render.html);
  assert.equal(img.querySelectorAll('.mnode:not(.ext) .fthumb > .thumb').length, 4);
});

test('何ページかに分けた画面遷移図: ページの範囲に入る縮小画像と線だけを入れる。ボックスは全部のページに入れる', async (t) => {
  const { app, T, d } = await bootSample(t);
  const html = T.viewHtml('flow', T.store.state, d(), {}, { idPrefix: 'xp-flow', bare: true });
  const tiles = T.diagramTiles(html, T.diagramCrop(html), 420, 300);
  assert.ok(tiles && tiles.n > 1, '何ページかに分かれる');
  const seen = new Set();
  const wires = new Set();
  for (let i = 0; i < tiles.n; i += 1) {
    const [R, Q] = [tiles.rows[Math.floor(i / tiles.cols.length)], tiles.cols[i % tiles.cols.length]];
    const page = parse(app, T.tileFigureHtml(html, tiles, i, 1, 'xp-flow'));
    const lines = [...page.querySelectorAll('path.mw-line')];
    lines.forEach((p) => wires.add(p.dataset.wire));
    const near = (p) => {
      const pts = p.dataset.wps.split(' ').map((s) => s.split(',').map(Number));
      const [xs, ys] = [pts.map((q) => q[0]), pts.map((q) => q[1])];
      return Math.min(...xs) < Q.d1 + 24 && Math.max(...xs) > Q.d0 - 24 && Math.min(...ys) < R.d1 + 24 && Math.max(...ys) > R.d0 - 24;
    };
    assert.ok(lines.every(near), `${i + 1} ページ目に、範囲の外だけを通る線がない`);
    const boxes = [...page.querySelectorAll('.mnode')];
    assert.equal(boxes.length, 5, 'ボックスは省かない');
    boxes.filter((b) => !b.classList.contains('ext')).forEach((b) => {
      const [x, y, w, h] = ['left', 'top', 'width', 'height'].map((k) => parseFloat(b.style[k]));
      const inside = x < Q.d1 && x + w > Q.d0 && y < R.d1 && y + h > R.d0;
      assert.equal(!!b.querySelector('.fthumb > .thumb'), inside, `${i + 1} ページ目の ${b.textContent.slice(0, 12)}`);
      if (inside) seen.add(b.dataset.node);
    });
  }
  assert.equal(seen.size, 4, 'どの縮小画像も、どれかのページに入る');
  assert.equal(wires.size, parse(app, html).querySelectorAll('path.mw-line').length, 'どの線も、どれかのページに入る');
});

test('飛び越えの半円は、始点が範囲の外でも、ふくらみか終点が範囲に近ければ残す', async (t) => {
  const { T } = await bootSample(t);
  const arc = (d) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="5"/>`;
  const cases = [
    ['M-60,50 A40,40 0 0 1 20,50', true, '終点が範囲の中'],
    ['M100,-40 A60,60 0 0 1 220,-40', true, '始点と終点は上の外、ふくらみが範囲の近く'],
    ['M400,50 A5,5 0 0 1 410,50', false, '離れた半円'],
  ];
  cases.forEach(([d, keep, name]) => {
    const html = T.wiresWithin(`<svg><g class="mw-arcs">${arc(d)}</g></svg>`, { x: 0, y: 0, w: 300, h: 100 });
    assert.equal(html.includes(d), keep, name);
  });
});
