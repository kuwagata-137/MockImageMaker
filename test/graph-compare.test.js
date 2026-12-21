'use strict';
// 比較の相手を並べるグラフと、軸のラベル・集計期間（2026-12-21）のテスト。
// 集合棒グラフ（系列の棒を横に並べる）・2 系列以上の折れ線グラフ・縦軸ラベル・横軸ラベル・集計期間の表示、右のパネルの欄、設定一覧、
// 出力（PDF のページ・単体で開く HTML）、AI のツール（get_catalog・layout_screen・get_kintone_app）。今までのグラフの描き方が変わらないことも確かめる。
// 画面設計の名前は架空の業務（営業管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { screen, design, STORAGE_KEY } = require('./ai-fixtures');

const plain = (v) => JSON.parse(JSON.stringify(v));
const $ = (app, sel) => app.document.querySelector(sel);
const $$ = (app, sel) => [...app.document.querySelectorAll(sel)];
const partEl = (app, id) => $$(app, '#stage .screen .part').find((e) => e.dataset.partId === id);
function setValue(el, value) {
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
}
function choose(app, key, value) {
  const el = $(app, `#side-settings [data-pf="${key}"][value="${value}"]`);
  el.checked = true;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
}

async function bootGraph(t, props = {}) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const did = api.actions.createDesign('営業管理', 'other');
  api.openDesign(did);
  const sid = api.currentScreen().id;
  const id = api.actions.addPart(did, sid, 'graph', { x: 64, y: 56 });
  const update = (patch) => api.actions.updatePart(did, sid, id, patch);
  if (Object.keys(props).length) update({ props });
  const part = () => api.currentScreen().parts.find((p) => p.id === id);
  const svg = () => partEl(app, id).querySelector('.pgraph svg');
  const texts = () => [...svg().querySelectorAll('text')].map((x) => x.textContent);
  return { app, api, did, sid, id, part, update, svg, texts, el: () => partEl(app, id) };
}

test('集合棒グラフ: 1 行に「分類, 値1, 値2…」で、分類ごとに系列の棒を横に並べる（積み上げない）。凡例は系列名', async (t) => {
  const { svg, texts, update } = await bootGraph(t, { chart: 'grouped', samples: '4月, 120, 100\n5月, 180, 150\n6月, 150, 160', series: '実績\n目標', unit: '万円' });
  const rects = [...svg().querySelectorAll('rect')];
  assert.equal(rects.length, 3 * 2 + 2, '棒 3 分類 × 2 系列と、凡例の四角 2 つ');
  const bars = rects.filter((r) => Number(r.getAttribute('height')) > 11);
  const n = (r, k) => Number(r.getAttribute(k));
  // 同じ分類の 2 本は、横に並び（x が違う）、どちらも下の軸から立つ（積み上げない）
  const [a, b] = [bars[0], bars[1]];
  assert.ok(n(a, 'x') < n(b, 'x'), '1 本目が左');
  assert.ok(Math.abs((n(a, 'y') + n(a, 'height')) - (n(b, 'y') + n(b, 'height'))) < 0.2, '2 本とも同じ下の端から立つ');
  assert.ok(Math.abs(n(a, 'height') / n(b, 'height') - 120 / 100) < 0.01, '棒の高さは系列ごとの値に比例する');
  assert.deepEqual([a.getAttribute('fill'), b.getAttribute('fill')], ['#3b82f6', '#f59e0b']);
  assert.ok(['4月', '5月', '6月', '実績', '目標', '（万円）'].every((s) => texts().includes(s)), texts().join('|'));
  // 目盛りのいちばん上は、積み上げた合計（340）ではなく、いちばん大きい値（180）から決める
  assert.ok(texts().includes('200') && !texts().includes('400'), texts().join('|'));
  update({ props: { series: '' } });
  assert.ok(['値 1', '値 2'].every((s) => texts().includes(s)), '凡例の名前がない系列は「値 N」');
});

test('折れ線グラフ: 凡例の名前を 2 つ以上書くと、系列ごとに線を描く。1 つ以下なら今までどおり 1 本（「1,200」は 1 つの値）', async (t) => {
  const { svg, texts, update } = await bootGraph(t, { chart: 'line', samples: '4月, 120, 100\n5月, 180, 150\n6月, 150, 160', series: '今年\n前年' });
  const lines = () => [...svg().querySelectorAll('polyline')];
  assert.equal(lines().length, 2);
  assert.deepEqual(lines().map((l) => l.getAttribute('stroke')), ['#3b82f6', '#f59e0b']);
  assert.equal(svg().querySelectorAll('circle').length, 6, '点は 3 分類 × 2 系列');
  assert.ok(['今年', '前年'].every((s) => texts().includes(s)));
  update({ props: { series: '', samples: '4月, 1,200\n5月, 800\n6月, 1,000' } });
  assert.equal(lines().length, 1, '凡例の名前がなければ 1 本');
  assert.equal(lines()[0].getAttribute('points').split(' ').length, 3);
  assert.ok(!texts().some((s) => /^値 /.test(s)), '凡例の名前がない折れ線は凡例を出さない');
  assert.ok(texts().includes('1200'), `「1,200」は 1 つの値として目盛りを決める（1 と 200 に分けると、いちばん上は 200）: ${texts().join('|')}`);
  update({ props: { series: '今年', samples: '4月, 120\n5月, 180' } });
  assert.equal(lines().length, 1);
  assert.ok(texts().includes('今年'), '凡例の名前が 1 つの時は、凡例だけ出す');
});

test('縦軸ラベル・横軸ラベル: 棒・折れ線・積み上げ棒・集合棒は、縦軸ラベル（値の単位）を左上、横軸ラベルを下の中央に表示する。横棒は縦が分類・横が値', async (t) => {
  const { texts, update, svg } = await bootGraph(t, { chart: 'bar', samples: '4月, 120\n5月, 180', unit: '万円', yTitle: '受注額', xTitle: '月' });
  const at = (s) => [...svg().querySelectorAll('text')].find((x) => x.textContent === s);
  assert.ok(at('受注額（万円）'), texts().join('|'));
  assert.ok(at('月'));
  assert.equal(at('月').getAttribute('text-anchor'), 'middle');
  assert.ok(Number(at('月').getAttribute('y')) > Number(at('4月').getAttribute('y')), '横軸ラベルは分類の下');
  for (const chart of ['line', 'stacked', 'grouped']) {
    update({ props: { chart } });
    assert.ok(at('受注額（万円）') && at('月'), chart);
  }
  update({ props: { chart: 'hbar', yTitle: '担当者', xTitle: '受注額' } });
  assert.ok(at('担当者'), '横棒の縦軸ラベル（分類の軸）は単位を付けない');
  assert.ok(at('受注額（万円）'), '横棒の横軸ラベル（値の軸）に値の単位を付ける');
  update({ props: { chart: 'pie' } });
  assert.ok(!at('担当者') && !at('受注額（万円）'), '軸のないグラフでは軸ラベルを表示しない');
});

test('今までのグラフ（軸ラベル・集計期間がない）は今までどおり描く: 単位は「（万円）」だけ、棒は青 1 色、積み上げ棒は凡例と積み上げ', async (t) => {
  const { svg, texts, update } = await bootGraph(t, { chart: 'bar', samples: '4月, 120\n5月, 180', unit: '万円' });
  assert.ok(texts().includes('（万円）'));
  const bars = [...svg().querySelectorAll('rect')];
  assert.equal(bars.length, 2);
  assert.ok(bars.every((r) => r.getAttribute('fill') === '#3b82f6'));
  assert.equal(svg().querySelectorAll('g').length, 0, '集計期間がなければ、グラフをずらさない');
  update({ props: { chart: 'stacked', samples: '5月, 120, 80\n6月, 180, 60', series: '新規\n既存' } });
  assert.equal(svg().querySelectorAll('rect').length, 2 * 2 + 2);
  assert.ok(texts().includes('240'), `積み上げ棒の目盛りは合計（240）から決める（いちばん大きい値の 180 からではない）: ${texts().join('|')}`);
});

test('集計期間: どのグラフも左上に「集計期間：…」を表示し、その下にグラフを描く。大きな数字は値の下に表示する', async (t) => {
  const { svg, texts, update, el } = await bootGraph(t, { chart: 'grouped', samples: '4月, 120, 100', series: '実績\n目標', period: '2026年4月〜9月' });
  assert.equal(texts()[0], '集計期間：2026年4月〜9月');
  assert.match(svg().querySelector('g').getAttribute('transform'), /translate\(0,18\)/);
  for (const chart of ['pie', 'funnel', 'gauge', 'hbar', 'line']) {
    update({ props: { chart, samples: '4月, 120\n5月, 180' } });
    assert.ok(texts().includes('集計期間：2026年4月〜9月'), chart);
  }
  update({ props: { chart: 'metric', samples: '受注額, 1280', unit: '万円' } });
  assert.equal(el().querySelector('.pmetric b').textContent, '1,280');
  assert.equal(el().querySelector('.pmetric span').textContent, '万円');
  assert.equal(el().querySelector('.pmetric .pg-period').textContent, '集計期間：2026年4月〜9月');
  update({ props: { period: '<b>x</b>' } });
  assert.equal(el().querySelector('.pmetric .pg-period').textContent, '集計期間：<b>x</b>', '集計期間の文字は esc する');
});

test('右のパネル: 集合棒・折れ線に凡例の名前、軸のあるグラフに縦軸ラベルと横軸ラベル、どのグラフにも集計期間。設定一覧に書く', async (t) => {
  const { app, api, id, part } = await bootGraph(t);
  api.selectPart(id);
  const side = (sel) => $(app, `#side-settings ${sel}`);
  const hint = (key) => side(`[data-pf="${key}"]`).closest('.field').textContent;
  assert.ok(side('[data-pf="props.yTitle"]') && side('[data-pf="props.xTitle"]') && side('[data-pf="props.period"]'));
  assert.equal(side('[data-pf="props.series"]'), null, '棒グラフは凡例の名前を出さない');
  assert.match(hint('props.yTitle'), /値の軸/);
  choose(app, 'props.chart', 'grouped');
  assert.equal(part().props.chart, 'grouped');
  assert.ok(side('[data-pf="props.series"]'));
  setValue(side('[data-pf="props.series"]'), '実績\n目標');
  setValue(side('[data-pf="props.yTitle"]'), '受注額');
  setValue(side('[data-pf="props.xTitle"]'), '月');
  setValue(side('[data-pf="props.period"]'), '2026年4月〜9月');
  assert.deepEqual(plain([part().props.series, part().props.yTitle, part().props.xTitle, part().props.period]), ['実績\n目標', '受注額', '月', '2026年4月〜9月']);
  const out = side('#pf-out').textContent;
  for (const s of ['グラフ＝集合棒グラフ', '凡例＝実績・目標', '縦軸ラベル＝受注額', '横軸ラベル＝月', '集計期間＝2026年4月〜9月']) assert.ok(out.includes(s), `${s}: ${out}`);
  choose(app, 'props.chart', 'line');
  assert.ok(side('[data-pf="props.series"]'));
  assert.match(hint('props.samples'), /凡例の名前を 2 つ以上書いた時は/);
  choose(app, 'props.chart', 'hbar');
  assert.match(hint('props.yTitle'), /分類の軸/);
  assert.match(hint('props.xTitle'), /値の軸/);
  choose(app, 'props.chart', 'pie');
  assert.equal(side('[data-pf="props.yTitle"]'), null, '軸のないグラフは軸ラベルを出さない');
  assert.ok(side('[data-pf="props.period"]'));
  assert.doesNotMatch(side('#pf-out').textContent, /縦軸ラベル/, '軸のないグラフは設定一覧に軸ラベルを書かない');
  choose(app, 'props.chart', 'metric');
  assert.match(hint('props.period'), /値の下に表示する/);
});

test('出力: PDF のページと単体で開く HTML に、集合棒グラフ・軸ラベル・集計期間と、設定一覧の行が入る。保存して読み直しても欄が残る', async (t) => {
  const { app, api, did, part } = await bootGraph(t, { chart: 'grouped', samples: '4月, 120, 100', series: '実績\n目標', unit: '万円', yTitle: '受注額', xTitle: '月', period: '2026年4月〜9月' });
  const d = api.store.state.designs.find((x) => x.id === did);
  const doc = api.exportDocument(d, api.store.state, { paper: 'A4', orient: 'landscape', cover: false, map: false, items: false, process: false, flow: false, settings: true });
  const html = doc.pages.join('');
  for (const s of ['集計期間：2026年4月〜9月', '受注額（万円）', '>月<', '>実績<', '縦軸ラベル＝受注額', '横軸ラベル＝月', '集計期間＝2026年4月〜9月', 'グラフ＝集合棒グラフ']) assert.ok(html.includes(s), s);
  const standalone = api.buildStandaloneHtml(d, api.store.state);
  assert.ok(standalone.includes('"yTitle":"受注額"') && standalone.includes('"period":"2026年4月〜9月"'), '単体で開く HTML のデータに欄が入る');
  const again = bootApp({ localStorage: { [api.STORAGE_KEY]: JSON.stringify(plain(api.store.state)) } });
  const T = await again.api();
  t.after(() => again.close());
  const p = T.store.state.designs.find((x) => x.id === did).screens[0].parts.find((x) => x.id === part().id);
  assert.deepEqual(plain([p.props.chart, p.props.yTitle, p.props.xTitle, p.props.period]), ['grouped', '受注額', '月', '2026年4月〜9月']);
  assert.ok(app);
});

test('古いデータ: 縦軸ラベル・横軸ラベル・集計期間がないグラフは、読み込むと空の文字で補い、データの版は上げない', async (t) => {
  const old = { id: 'g1', type: 'graph', x: 32, y: 64, w: 480, h: 320, no: 1, label: '月ごとの受注額',
    props: { chart: 'line', byItem: '', byUnit: '', agg: 'sum', aggItem: '', samples: '4月, 120\n5月, 180', unit: '万円', target: '', series: '' } };
  const st = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [design('d1', '営業管理', 'kintone', { screens: [screen('s1', 'ホーム', [old])] })] };
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(st) } });
  const api = await app.api();
  t.after(() => app.close());
  assert.equal(api.SCHEMA_VERSION, 4);
  const p = api.store.state.designs[0].screens[0].parts[0];
  assert.deepEqual(plain([p.props.yTitle, p.props.xTitle, p.props.period]), ['', '', '']);
  api.openDesign('d1');
  const svg = partEl(app, 'g1').querySelector('.pgraph svg');
  assert.equal(svg.querySelectorAll('polyline').length, 1);
  assert.ok([...svg.querySelectorAll('text')].some((x) => x.textContent === '（万円）'));
});

test('AI: get_catalog に集合棒と軸ラベル・集計期間の説明、layout_screen で欄を書ける、get_kintone_app は集合棒を縦棒グラフの「集合」で作る', async (t) => {
  const st = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [design('d1', '営業管理', 'kintone', { screens: [screen('s1', 'ホーム')] })] };
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(st) } });
  const T = await app.api();
  t.after(() => app.close());
  const send = async (tool, args = {}) => plain(await T.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  const call = async (tool, args = {}) => { const r = await send(tool, args); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
  const c = await call('get_catalog');
  const g = c.parts.find((p) => p.type === 'graph').props;
  assert.ok(g.chart.includes('"grouped"（集合棒グラフ）'));
  assert.match(g.chart, /比較の相手/);
  assert.ok(['yTitle', 'xTitle', 'period'].every((k) => g[k]), Object.keys(g).join('・'));
  await call('layout_screen', { design: 'd1', screen: 's1', layout: { rows: [[{ type: 'graph', label: '月ごとの受注額', props: {
    chart: 'grouped', samples: '4月, 120, 100\n5月, 180, 150', series: '実績\n目標', unit: '万円', yTitle: '受注額', xTitle: '月', period: '2026年4月〜9月' } }]] } });
  const p = plain(T.store.state.designs[0].screens[0].parts.find((x) => x.type === 'graph'));
  assert.deepEqual([p.props.chart, p.props.yTitle, p.props.xTitle, p.props.period], ['grouped', '受注額', '月', '2026年4月〜9月']);
  const ng = await send('edit_parts', { design: 'd1', screen: 's1', ops: [{ op: 'update', part: p.id, props: { chart: 'clustered' } }] });
  assert.equal(ng.ok, false);
  assert.match(ng.error.message, /"grouped"/);
  const r = await call('get_kintone_app', { design: 'd1' });
  assert.match(r.manualSteps.join('\n'), /グラフ「月ごとの受注額」.*縦棒グラフの表示モード「集合」で作る/);
  assert.doesNotMatch(r.warnings.join('\n'), /月ごとの受注額/, '集合棒は kintone の縦棒グラフで作れる');
});
