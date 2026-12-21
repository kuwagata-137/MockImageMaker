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

// 不具合（2026-12-21・別セッションの報告）: 桁の多い値で縦軸の目盛りの数字の左が切れ、横棒グラフで長い分類の名前の左が切れた。
// 左の余白を、目盛りの数字と分類の名前の幅から決める（今の余白で収まるグラフは変えない）。文字の位置は jsdom で取れないので、余白（軸の線の x）で確かめる
test('桁の多い値: 目盛りの数字が入るように、棒・集合棒・折れ線の左の余白を広げる。今の余白（44）で収まる値は変えない', async (t) => {
  const { svg, texts, update } = await bootGraph(t, { chart: 'bar', samples: '4月, 12,500,000\n5月, 9,800,000' });
  const axisX = () => Number([...svg().querySelectorAll('line')].find((l) => l.getAttribute('x1') === l.getAttribute('x2')).getAttribute('x1'));
  const tick = (s) => [...svg().querySelectorAll('text')].find((x) => x.textContent === s);
  assert.ok(texts().includes('16000000'));
  assert.ok(axisX() >= 8 * 11 * 0.6 + 9, `8 桁の目盛りの数字の幅（約 53）と間を空ける: ${axisX()}`);
  assert.equal(Number(tick('16000000').getAttribute('x')), axisX() - 5, '目盛りの数字は軸の 5 左に右寄せ');
  for (const chart of ['grouped', 'line']) {
    update({ props: { chart, samples: '4月, 12500000, 11000000\n5月, 9800000, 10500000', series: '実績\n目標' } });
    assert.ok(axisX() > 44, chart);
  }
  update({ props: { chart: 'bar', samples: '4月, 120\n5月, 18,000', series: '' } });
  assert.equal(axisX(), 44, '5 桁までの値は今までどおり 44');
});

test('横棒グラフの長い分類の名前: 名前が入るように左の余白を広げ、グラフの幅の半分を超える名前は末尾を「…」で省く。短い名前は今までどおり 96', async (t) => {
  const { svg, update, part } = await bootGraph(t, { chart: 'hbar', samples: '本社, 320\n支店, 280' });
  const barX = () => Number(svg().querySelector('rect').getAttribute('x'));
  const labels = () => [...svg().querySelectorAll('text[text-anchor="end"]')].map((x) => x.firstChild.nodeValue); // 表示する文字（<title> を除く）
  assert.equal(barX(), 96, '短い名前は今までどおり');
  update({ props: { samples: '東日本営業部 第一営業課, 320\n本社 営業企画部, 190' } });
  assert.ok(barX() > 96 && barX() < (part().w - 2) / 2, `名前の幅まで広げる: ${barX()}`);
  assert.deepEqual(labels(), ['東日本営業部 第一営業課', '本社 営業企画部'], '収まる名前は省かない');
  update({ props: { samples: '東日本営業部 第一営業課 法人営業グループ 第三チーム（新規開拓担当）, 12500000\n本社, 3200000' } });
  assert.equal(barX(), Math.round((part().w - 2) / 2), '左の余白はグラフの幅の半分で止める');
  const [long, short] = labels();
  assert.ok(long.endsWith('…') && long.startsWith('東日本営業部'), long);
  assert.equal(short, '本社');
});

test('じょうごの長い分類の名前: 名前が入るように左の余白を広げ、グラフの幅の半分を超える名前は末尾を「…」で省く。短い名前は今までどおり', async (t) => {
  const { svg, update, part } = await bootGraph(t, { chart: 'funnel', samples: '見込み, 24\n提案, 16\n受注, 4' });
  const leftOf = () => Number(svg().querySelector('text[text-anchor="end"]').getAttribute('x')) + 8; // 分類の名前は余白の 8 左に右寄せ
  const labels = () => [...svg().querySelectorAll('text[text-anchor="end"]')].map((x) => x.firstChild.nodeValue); // 表示する文字（<title> を除く）
  assert.equal(leftOf(), 3 * 12 + 12, '短い名前は今までどおり（字数 × 12 ＋ 12）');
  update({ props: { samples: '見込み, 24\n東日本営業部 第一営業課 法人営業グループ 第三チーム（新規開拓担当）の提案, 16\n受注, 4' } });
  assert.equal(leftOf(), Math.round((part().w - 2) / 2), '左の余白はグラフの幅の半分で止める');
  const [a, b, c] = labels();
  assert.deepEqual([a, c], ['見込み', '受注'], '収まる名前は省かない');
  assert.ok(b.endsWith('…') && b.startsWith('東日本営業部'), b);
});

test('「…」で省いた分類の名前だけ、<title> に名前の全体を入れる（esc を通す）。省いていない名前には入れない（検査の B-L1）', async (t) => {
  const name = '<b>東日本営業部</b> 第一営業課 法人営業グループ 第三チーム & 新規開拓担当 $& $$ の皆さん'; // $& と $$ は置き換えの記号にしない（検査の B-T1）
  const { svg, update } = await bootGraph(t, { chart: 'hbar', samples: `${name}, 320\n本社, 190` });
  const titles = () => [...svg().querySelectorAll('text[text-anchor="end"]')].map((x) => (x.querySelector('title') ? x.querySelector('title').textContent : null));
  for (const chart of ['hbar', 'funnel']) {
    update({ props: { chart } });
    assert.deepEqual(titles(), [name, null], `${chart}: 省いた名前だけ <title> を持つ`);
    assert.equal(svg().querySelector('title b'), null, `${chart}: 名前の中の < > は文字のまま（esc）`);
  }
  update({ props: { samples: '本社, 320\n支店, 190' } });
  assert.equal(svg().querySelectorAll('title').length, 0, '収まる名前だけのグラフは <title> を入れない');
});

// 不具合（2026-12-21・試験役の報告）: 縦棒・積み上げ棒・集合棒・折れ線の横軸の分類の名前が、分類 1 つ分の幅（step）に収まらず、隣の名前と重なった
// （幅 576・分類 8 個・7〜9 字の名前）。名前を step の幅に収め、収まらない名前は 2 行に折り返し、2 行でも収まらない名前は 2 行目の末尾を「…」で省く。
// 文字の位置は jsdom で取れないので、アプリと同じ見積もり（全角＝字の大きさ 11・半角＝その 0.6 倍）で、行ごとの幅が step に収まるかを確かめる。名前は架空の営業の課
const DEPTS = ['お客様サポート課', 'マーケティング課', '東日本営業第一課', '法人営業グループ', '営業企画推進室', '代理店営業推進課', 'インサイド営業課', '西日本営業第二課'];
const estW = (s) => [...s].reduce((a, c) => a + (c.charCodeAt(0) > 0xff ? 11 : 6.6), 0);
const deptSamples = (names, two) => names.map((s) => (two ? `${s}, 120, 80` : `${s}, 120`)).join('\n');
// 横軸の分類の名前（中央寄せで、横軸ラベル〔pg-axis〕でない文字）。<tspan> で分けた名前は行ごと、1 行の名前は表示する文字（<title> を除く）
function axisLabels(svg) {
  return [...svg.querySelectorAll('text[text-anchor="middle"]:not(.pg-axis)')].map((x) => {
    const spans = [...x.querySelectorAll('tspan')];
    const title = x.querySelector('title');
    return { el: x, x: Number(x.getAttribute('x')), y: Number(x.getAttribute('y')), lines: spans.length ? spans.map((s) => s.textContent) : [x.firstChild.nodeValue], title: title ? title.textContent : null };
  });
}
// 名前が分類 1 つ分の幅（step）に収まり、隣の名前と重ならないこと。1 行の名前と、言葉の区切りで 2 行に折り返した名前は各行が step 以下。
// 「…」で省いた名前（<title> あり）は、「…」で終わる行が step − 6（左右の余白 3 ずつ）以下。1 行目に言葉を丸ごと置いた時は、その行は step まで使う（2026-12-21 の再判定）。
// step を超えてよいのは、分ける位置がなく、直す前と同じく 1 行で全部を描いた名前（<title> なし）だけ（4 回目の判定。その名前は、隣と重なるかを見ない）
function assertLabelsFit(labels, what) {
  const step = labels[1].x - labels[0].x;
  const half = (l) => Math.max(...l.lines.map(estW)) / 2;
  const over = (l) => Math.max(...l.lines.map(estW)) > step + 0.15;
  labels.forEach((l, i) => {
    assert.ok(l.lines.length <= 2, `${what}: 2 行まで（${l.lines.join('／')}）`);
    if (over(l)) {
      assert.ok(l.lines.length === 1 && l.title == null && !l.lines[0].endsWith('…'), `${what}: 「${l.lines.join('／')}」が step（${step.toFixed(1)}）を超えるのは、1 行で全部を描いた名前だけ`);
      return;
    }
    const maxW = (s) => (l.title != null && s.endsWith('…') ? step - 6 : step);
    l.lines.forEach((s) => assert.ok(estW(s) <= maxW(s) + 0.15, `${what}: 「${s}」の幅 ${estW(s).toFixed(1)} が ${maxW(s).toFixed(1)}（分類 1 つ分の幅 ${step.toFixed(1)}）に収まる`));
    if (i && !over(labels[i - 1])) assert.ok(labels[i - 1].x + half(labels[i - 1]) <= l.x - half(l) + 0.15, `${what}: ${i} 番目と ${i + 1} 番目の名前が重ならない`);
  });
  return step;
}
const baseY = (svg) => Number([...svg.querySelectorAll('line')].find((l) => l.getAttribute('y1') === l.getAttribute('y2') && l.getAttribute('stroke') === '#64748b').getAttribute('y1'));

test('横軸の分類の名前: 幅 576・分類 8 個の積み上げ棒・縦棒・集合棒・折れ線で、名前を分類 1 つ分の幅に収める。収まらない名前は 2 行に折り返し、下の余白を 1 行分広げる', async (t) => {
  const { api, did, sid, id, svg, update } = await bootGraph(t, { chart: 'stacked', samples: deptSamples(DEPTS, true), series: '新規\n既存' });
  api.actions.movePart(did, sid, id, { x: 64, y: 56, w: 576, h: 320 });
  const h = () => Number(svg().getAttribute('height'));
  for (const chart of ['stacked', 'bar', 'grouped', 'line']) {
    update({ props: chart === 'bar' ? { chart, samples: deptSamples(DEPTS, false), series: '' } : { chart, samples: deptSamples(DEPTS, true), series: '新規\n既存' } });
    const labels = axisLabels(svg());
    assert.equal(labels.length, 8, chart);
    const step = assertLabelsFit(labels, chart);
    assert.ok(Math.abs(step - (574 - 44 - 12) / 8) < 0.2, `${chart}: 分類 1 つ分の幅 ${step}`);
    assert.deepEqual(labels.map((l) => l.lines.join('')), DEPTS, `${chart}: 2 行に収まる名前は省かない`);
    assert.ok(labels.every((l) => l.lines.length === 2 && l.title === null), `${chart}: どの名前も 2 行（省いていないので <title> はない）`);
    assert.equal(baseY(svg()), h() - 24 - 13, `${chart}: 下の余白を 1 行分（13）広げる`);
    assert.equal(labels[0].y, h() - 24 - 13 + 16, `${chart}: 1 行目は今までと同じく軸の 16 下`);
  }
  // 横軸ラベルがある時も、2 行目の名前と横軸ラベルが重ならない
  update({ props: { xTitle: '担当課' } });
  const xt = [...svg().querySelectorAll('text.pg-axis')].find((x) => x.textContent === '担当課');
  assert.ok(Number(xt.getAttribute('y')) - (axisLabels(svg())[0].y + 13) >= 12, '2 行目の名前と横軸ラベルの間を空ける');
  // 1 行で収まるグラフは今までどおり（<tspan> を使わず、下の余白は 24）
  update({ props: { chart: 'stacked', samples: '4月, 120, 80\n5月, 180, 60\n6月, 150, 90', xTitle: '' } });
  assert.equal(svg().querySelectorAll('tspan').length, 0);
  assert.equal(baseY(svg()), h() - 24);
  assert.deepEqual(axisLabels(svg()).map((l) => l.y), [h() - 8, h() - 8, h() - 8]);
});

test('横軸の分類の名前: 2 行でも収まらない名前は 2 行目の末尾を「…」で省き、<title> に名前の全体を入れる（esc を通す）。省いていない名前には入れない', async (t) => {
  const name = '<b>東日本営業部</b> 第一営業課 法人営業グループ & $& $$ の皆さん'; // $& と $$ は置き換えの記号にしない（検査の B-T1）
  const { api, did, sid, id, svg, update } = await bootGraph(t, { chart: 'bar', samples: deptSamples([name, ...DEPTS.slice(1)], false) });
  api.actions.movePart(did, sid, id, { x: 64, y: 56, w: 576, h: 320 });
  for (const chart of ['bar', 'stacked']) {
    if (chart === 'stacked') update({ props: { chart, samples: deptSamples([name, ...DEPTS.slice(1)], true), series: '新規\n既存' } });
    const labels = axisLabels(svg());
    assertLabelsFit(labels, chart);
    const [first, ...rest] = labels;
    assert.equal(first.lines.length, 2, chart);
    assert.ok(first.lines[1].endsWith('…'), `${chart}: ${first.lines.join('／')}`);
    assert.equal(first.title, name, `${chart}: 省いた名前だけ <title> を持つ`);
    assert.equal(svg().querySelector('title b'), null, `${chart}: 名前の中の < > は文字のまま（esc）`);
    assert.ok(rest.every((l) => l.title === null), `${chart}: 省いていない名前は <title> を持たない`);
  }
});

test('横軸の分類の名前: PDF の元にする印刷用の HTML のグラフも、編集の画面と同じく 2 行に折り返す', async (t) => {
  const { app, api, did, sid, id, svg } = await bootGraph(t, { chart: 'stacked', samples: deptSamples(DEPTS, true), series: '新規\n既存' });
  api.actions.movePart(did, sid, id, { x: 64, y: 56, w: 576, h: 320 });
  const d = api.store.state.designs.find((x) => x.id === did);
  const html = api.exportDocument(d, api.store.state, { paper: 'A4', orient: 'landscape', cover: false, map: false, items: false, process: false, flow: false, settings: false }).pages.join('');
  assert.ok(html.includes('>サポート課</tspan>'), '印刷用の HTML のグラフも 2 行に折り返す');
  const box = app.document.createElement('div');
  box.innerHTML = html;
  assert.equal(box.querySelector('.pgraph svg').outerHTML, svg().outerHTML, '編集の画面と同じグラフの絵');
});

// 検査の A-1（2026-12-21）: 折り返すかどうかを step − 6 で決めていたため、step に収まる名前（step − 6 ＜ 名前の幅 ≦ step）まで 2 行に分けた
// （12 か月・部品の幅 348〜420 の「10月」〔見積もり 24.2〕が「10」と「月」に分かれた）。折り返すかどうかは step で決め、左右の余白 3 は折り返した後の行の幅だけに使う
test('横軸の分類の名前: step に収まる名前（step − 6 より広く、step 以下）は、1 行のまま描く（今までと同じ絵）', async (t) => {
  const MONTHS = ['4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月'];
  const { api, did, sid, id, svg, update } = await bootGraph(t, { chart: 'bar' });
  const h = () => Number(svg().getAttribute('height'));
  for (const [n, w] of [[12, 352], [12, 416], [10, 328], [8, 280]]) { // 部品の幅は 8 の倍数（置いた後の幅で step が決まる）
    api.actions.movePart(did, sid, id, { x: 64, y: 56, w, h: 320 });
    for (const chart of ['bar', 'stacked', 'grouped', 'line']) {
      const two = chart !== 'bar';
      update({ props: { chart, samples: MONTHS.slice(0, n).map((m, i) => (two ? `${m}, ${100 + i}, ${50 + i}` : `${m}, ${100 + i * 7}`)).join('\n'), series: two ? '新規\n既存' : '' } });
      const what = `${chart}・分類 ${n} 個・幅 ${w}`;
      const labels = axisLabels(svg());
      const step = assertLabelsFit(labels, what);
      assert.ok(step - 6 < estW('10月') && estW('10月') <= step, `${what}: 「10月」の幅 ${estW('10月').toFixed(1)} が境界（${(step - 6).toFixed(1)}〜${step.toFixed(1)}）にある`);
      assert.deepEqual(labels.map((l) => l.lines), MONTHS.slice(0, n).map((m) => [m]), `${what}: どの名前も 1 行`);
      assert.equal(svg().querySelectorAll('tspan').length, 0, what);
      assert.equal(baseY(svg()), h() - 24, `${what}: 下の余白は今までどおり 24`);
    }
  }
});

// 検査の B-3（2026-12-21）: 折り返す処理（graphAxisLabelLines）が、名前の中の全角の空白を半角の空白に変えた。全角の空白は残し、半角の空白・タブ・改行の続きだけを 1 つの半角の空白にまとめる。
// ただし、描いたグラフの名前は、サンプル値の読み取り（parseGraphSamples・parseStackedSamples の NFKC）が全角の空白を半角に直すので、1 行の名前も折り返した名前も半角の空白になる（今までどおり）
test('横軸の分類の名前: 折り返す処理は、名前の中の全角の空白を全角のまま残し、空白の所で折り返す。半角の空白・タブ・改行の続きは 1 つの半角の空白にまとめる', async (t) => {
  const { app, api, did, sid, id, svg, update } = await bootGraph(t);
  const lines = (s, step) => plain(app.window.graphAxisLabelLines(s, step));
  // 区切りは、長い方の行が最も短くなる所（指摘 3）。2 行目の全角の空白は全角のまま
  assert.deepEqual(lines('東日本営業部　第一課　法人営業', 129.5), { lines: ['東日本営業部', '第一課　法人営業'], cut: false });
  assert.deepEqual(lines('東日本営業部 \t 第一課\n法人営業', 129.5), { lines: ['東日本営業部', '第一課 法人営業'], cut: false });
  assert.deepEqual(lines('本社　法務課  第一係', 129.5), { lines: ['本社　法務課  第一係'], cut: false }, 'step に収まる名前は、空白もそのまま');
  api.actions.movePart(did, sid, id, { x: 64, y: 56, w: 576, h: 320 });
  update({ props: { samples: '東日本営業部　第一課　法人営業, 120\n本社　法務課, 121\n営業所, 122\n支店, 123' } });
  const labels = axisLabels(svg());
  assertLabelsFit(labels, '縦棒・分類 4 個・幅 576');
  assert.deepEqual(labels.map((l) => l.lines), [['東日本営業部', '第一課 法人営業'], ['本社 法務課'], ['営業所'], ['支店']], '描いたグラフでは、1 行の名前も折り返した名前も、同じく半角の空白');
});

// 検査の追加の指摘 1〜3（2026-12-21。試験役が見本のグラフ〔12 か月・部署 8 個 × 4 種類 × 幅 240〜960〕で 2 行になる名前を調べた結果）。CLAUDE.md の「言葉の途中で改行させない」に合わせる。
// 部品の大きさを決めて描くため、アプリの graphSvg を直接呼ぶ（置いた部品の幅は 8 の倍数にそろうため）。名前は架空の営業の課
const DEPTS2 = ['営業1課', '営業2課', 'お客様サポート課', 'カスタマー課', 'マーケティング課', '法務課', '経理課', '人事課'];
function drawnLabels(app, w, chart, names) {
  const samples = names.map((s, i) => (chart === 'bar' ? `${s}, ${300 + i * 40}` : `${s}, ${300 + i * 40}, ${100 + i * 9}`)).join('\n');
  const box = app.document.createElement('div');
  box.innerHTML = app.window.graphSvg({ type: 'graph', w, h: 320, props: { chart, samples, series: chart === 'bar' ? '' : '前年\n今年', unit: '', yTitle: '', xTitle: '', period: '' } });
  return axisLabels(box.querySelector('svg'));
}
const linesOf = (labels, name) => labels.find((l) => l.lines.join('') === name || l.title === name).lines;

test('横軸の分類の名前（指摘 1）: 長音の「ー」と小さい仮名は、前の字と同じ言葉にし、行の先頭に置かない。レーンの見出しの言葉の分け方も同じ', async (t) => {
  const { app } = await bootGraph(t);
  for (const chart of ['bar', 'stacked', 'grouped', 'line']) {
    const labels = drawnLabels(app, 480, chart, DEPTS2);
    assertLabelsFit(labels, `${chart}・幅 480`);
    for (const l of labels) assert.ok(!/^[ーァィゥェォッャュョヮぁぃぅぇぉっゃゅょゎ]/.test(l.lines[1] || ''), `${chart}・幅 480: 「${l.lines.join('／')}」の 2 行目の先頭が長音・小さい仮名でない`);
  }
  // 言葉の分け方（swimLaneWords。レーンの見出しと共通）: ひらがなの後の「ー」で分けない
  assert.deepEqual(plain(app.window.swimLaneWords('らーめん屋')), ['らーめん', '屋']);
  assert.deepEqual(plain(app.window.swimLaneWords('カスタマー課')), ['カスタマー', '課']);
});

test('横軸の分類の名前（指摘 2）: 数字と、その後ろの単位の漢字の間では分けない（「営業／1課」「2026年／4月」）', async (t) => {
  const { app } = await bootGraph(t);
  const MONTHS = ['4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月'].map((m, i) => `${i < 9 ? 2026 : 2027}年${m}`);
  for (const chart of ['bar', 'stacked', 'grouped', 'line']) {
    const depts = drawnLabels(app, 360, chart, DEPTS2);
    assertLabelsFit(depts, `${chart}・幅 360`);
    assert.deepEqual(linesOf(depts, '営業1課'), ['営業', '1課'], `${chart}・幅 360`);
    const months = drawnLabels(app, 680, chart, MONTHS); // step 51.83: 前は「2026年4／月」「2026年1／0月」に分かれた
    assertLabelsFit(months, `${chart}・幅 680`);
    assert.deepEqual(linesOf(months, '2026年10月'), ['2026年', '10月'], `${chart}・幅 680`);
    assert.deepEqual(linesOf(months, '2026年4月'), ['2026年', '4月'], `${chart}・幅 680`);
  }
  assert.deepEqual(plain(app.window.swimLaneWords('2026年4月')), ['2026年', '4月']);
  assert.deepEqual(plain(app.window.swimLaneWords('営業1課')), ['営業', '1課']);
});

test('横軸の分類の名前（指摘 3）: 2 行の両方が収まる言葉の区切りの中から、長い方の行が最も短くなる区切りを選ぶ（「お客様／サポート課」）', async (t) => {
  const { app } = await bootGraph(t);
  for (const chart of ['bar', 'stacked', 'grouped', 'line']) {
    const labels = drawnLabels(app, 740, chart, DEPTS2); // step 85.25: 「お客様サポート」（77）も 1 行目に入るが、2 行目が「課」1 字になる
    assertLabelsFit(labels, `${chart}・幅 740`);
    assert.deepEqual(linesOf(labels, 'お客様サポート課'), ['お客様', 'サポート課'], `${chart}・幅 740`);
    assert.deepEqual(linesOf(labels, 'マーケティング課'), ['マーケティング', '課'], `${chart}・幅 740`); // 区切りが 1 つだけの名前
  }
});

// 統括役の判断（2026-12-21）: 言葉の区切りで折り返す時の各行の幅は、step まで使ってよい（1 行の名前を step まで認めたのと同じ基準。各行が step 以下なら隣の名前と重ならない）。
// 左右の余白 3（step − 6）は、字の幅で分けるしかない時と「…」で省く時だけに使う。前は、幅 480〜560 の「2026年」（37.4）が step − 6 を超え、「2026／年4月」に分かれた
test('横軸の分類の名前: 言葉の区切りで折り返す行は step まで使う（「2026年」が step − 6 より広く step 以下の時も「2026年／4月」）', async (t) => {
  const { app } = await bootGraph(t);
  const MONTHS = ['4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月'].map((m, i) => `${i < 9 ? 2026 : 2027}年${m}`);
  for (const chart of ['bar', 'stacked', 'grouped', 'line']) {
    const months = drawnLabels(app, 560, chart, MONTHS); // step 41.83: 「2026年」（37.4）は step − 6（35.83）より広く、step 以下
    const step = assertLabelsFit(months, `${chart}・幅 560`);
    assert.ok(step - 6 < estW('2026年') && estW('2026年') <= step, `${chart}・幅 560: 「2026年」の幅が境界（${(step - 6).toFixed(1)}〜${step.toFixed(1)}）にある`);
    assert.deepEqual(months.map((l) => l.lines), MONTHS.map((m) => m.replace(/年/, '年\n').split('\n')), `${chart}・幅 560: どの名前も「年」の後ろで折り返す`);
  }
});

// 検査の再判定（2026-12-21）で統括役が決めた言葉の区切り: 数字の前の「第」「約」「各」「全」は数字と同じ言葉。数字の後ろには単位の字だけを 2 字までまとめる。
// 「〜」の後ろで区切る。最初の言葉が step に収まる時は、その言葉を 1 行目に丸ごと置き、2 行目を step − 6 で「…」にする。
// 3 回目の判定（2026-12-21）で決めた、字の幅で分ける位置の優先順位: ① 数字の続きの途中・「第」と数字の間・数字と単位の字の間・長音などの前を避けた位置、
// ② 最後の手段として数字と直後の単位の字の間（「10／月」）。4 回目の判定（2026-12-21）: ③ 分ける位置がない名前・1 行目が step に入らない名前・2 行目が「…」だけになる名前は、
// 「…」で省かず、直す前と同じく 1 行で全部を描く（直す前より見える字を減らさないため）
const NTH = Array.from({ length: 10 }, (_, i) => `第${i + 1}営業課`);
const RANGES = ['2026年度計画', '2026年度実績', '4月〜6月', '7月〜9月', '10月〜12月', '1月〜3月'];
test('横軸の分類の名前（再判定）: 幅 480 の「第N営業課」10 個は「第1／営業課」に分ける（「第／1営業課」にしない）', async (t) => {
  const { app } = await bootGraph(t);
  for (const chart of ['bar', 'stacked', 'grouped', 'line']) {
    const labels = drawnLabels(app, 480, chart, NTH);
    assertLabelsFit(labels, `${chart}・幅 480`);
    assert.deepEqual(labels.map((l) => l.lines), NTH.map((n) => n.replace(/営/, '\n営').split('\n')), `${chart}・幅 480`);
  }
});

test('横軸の分類の名前（再判定）: 境界の step で、言葉の区切り・字の幅で分ける所・「…」で省く所が決めたとおりになる', async (t) => {
  const { app } = await bootGraph(t);
  const L = (s, step) => plain(app.window.graphAxisLabelLines(s, step));
  const table = [
    // [名前, step, 行, 省いたか]。step は、名前や言葉の幅（estW）ちょうどと、それより 0.1 狭い値
    ['第1営業課', 50.6, ['第1営業課'], false],
    ['第1営業課', 50.5, ['第1', '営業課'], false],
    ['第10営業課', 57.2, ['第10営業課'], false],
    ['第10営業課', 57.1, ['第10', '営業課'], false],
    ['第1四半期', 50.5, ['第1', '四半期'], false],
    ['2025年度第1四半期', 50.6, ['2025年度', '第1四半期'], false],
    ['2026年度計画', 48.4, ['2026年度', '計画'], false],
    ['1次審査担当者', 55, ['1次', '審査担当者'], false],
    ['営業1課', 22, ['営業', '1課'], false],
    ['2026年4月', 37.4, ['2026年', '4月'], false],
    ['10月〜12月', 35.2, ['10月〜', '12月'], false],
    ['4月〜6月', 30.3, ['4月〜', '6月'], false],
    // 両方の行が収まる区切りがなく、最初の言葉が step に収まる: 最初の言葉を 1 行目に丸ごと置き、2 行目を step − 6 で「…」にする
    ['お客様サポート課', 37.75, ['お客様', 'サ…'], true],
    ['お客様サポート課', 33, ['お客様', 'サ…'], true],
    // 最初の言葉が step に収まらない: 字の幅（step − 6）で分ける。数字の続きの途中では分けず、その前で分ける
    ['お客様サポート課', 32.9, ['お客', '様…'], true],
    ['FY2026年度', 40, ['FY', '202…'], true],
    // 避けた位置がない時の最後の手段: 数字と直後の単位の字の間で分ける（1 行目は step − 6 に入らなければ step まで。省かない 2 行目は step まで）
    ['2026年度計画', 48.3, ['2026', '年度計画'], false],
    ['10月〜12月', 35.1, ['10', '月…'], true],
    ['10月', 24.1, ['10', '月'], false],
    ['10月', 15.2, ['10', '月'], false],
    ['4月', 15.2, ['4', '月'], false],
    ['4月', 11, ['4', '月'], false],
    // 分ける位置がない（数字の途中しかない）・2 行目が「…」だけになる: 直す前と同じく 1 行で全部を描く（4 回目の判定）
    ['10月', 11.8, ['10月'], false],
    ['12345', 20, ['12345'], false],
    ['2026', 20, ['2026'], false],
    ['18:00', 20, ['18:00'], false],
    ['4月', 10.9, ['4月'], false],
    // 4 回目の判定の区切り: 2 字の単位の言葉（部門・年生など）は数字とまとめる
    ['第1部門予算', 39.6, ['第1部門', '予算'], false],
    ['1年生の担当', 39.6, ['1年生の', '担当'], false],
    // 3 回目の判定の区切り: 単位の字に「万」「千」「億」「兆」「目」を追加し、3 字までまとめる。「約」「全」などは言葉の先頭にある時だけ数字とまとめる
    ['10万円未満', 35.2, ['10万円', '未満'], false],
    ['1回目以上', 28.6, ['1回目', '以上'], false],
    ['契約1年未満', 39.6, ['契約', '1年未満'], false],
    ['安全10箇条', 35.2, ['安全', '10箇条'], false],
  ];
  for (const [name, step, lines, cut] of table) assert.deepEqual(L(name, step), { lines, cut }, `${name}・step ${step}`);
});

test('横軸の分類の名前（再判定）: 範囲の名前（「〜」）と年度の名前を幅 200〜1000 で描いても、2 行目の先頭が「〜」・長音にならず、数字の途中・「第」と数字の間で分けない。数字と単位の字の間は最後の手段の時だけ', async (t) => {
  const { app } = await bootGraph(t);
  const UNIT = /[年月日時分秒週期度回件人円号課部係班番次位個本台社名枚歳点倍割％%]/;
  const sets = [RANGES, NTH, ['第1四半期', '第2四半期', '第3四半期', '第4四半期'], DEPTS2];
  for (const names of sets) for (const chart of ['bar', 'stacked', 'grouped', 'line']) for (let w = 200; w <= 1000; w += 40) {
    const labels = drawnLabels(app, w, chart, names);
    assertLabelsFit(labels, `${chart}・幅 ${w}`);
    for (const l of labels.filter((x) => x.lines.length > 1)) {
      const [e, h] = [l.lines[0].slice(-1), l.lines[1].slice(0, 1)];
      const what = `${chart}・幅 ${w}「${l.lines.join('／')}」`;
      assert.ok(!/^[ーｰぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ、。・）」』〜～]/.test(l.lines[1]), `${what}: 2 行目の先頭が長音・小さい仮名・記号でない`);
      assert.ok(!(/[0-9]/.test(e) && /[0-9]/.test(h)), `${what}: 数字の途中で分けない`);
      assert.ok(!(/[第約各全]/.test(e) && /[0-9]/.test(h)), `${what}: 「第」と数字の間で分けない`);
      // 数字と直後の単位の字の間は、最後の手段の時だけ（1 行目が数字だけ〔前に「第」など〕の時。3 回目の判定）。2 字目以降の単位の字の前では分けない
      assert.ok(!(/[0-9]/.test(e) && UNIT.test(h)) || /^[第約各全]?[0-9]+$/.test(l.lines[0]), `${what}: 数字と単位の字の間で分けるのは、最後の手段の時だけ`);
      assert.ok(!(UNIT.test(e) && /[0-9]/.test(l.lines[0].slice(-2, -1)) && UNIT.test(h)), `${what}: 2 字目の単位の字の前で分けない`);
    }
  }
});

// 3 回目の判定（2026-12-21）: 12 か月の縦棒などで部品の幅が狭い時、「10月」などが「…」だけになっていた（PDF では <title> も使えず、名前が分からない）
const MONTH12 = ['4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月'];
test('横軸の分類の名前（3 回目の判定）: 12 か月を部品の幅 240〜344 で描いても、どの月の名前も 1 字以上の名前の字が見え、「…」だけの名前がない（「10／月」の形を含む）', async (t) => {
  const { app } = await bootGraph(t);
  for (const chart of ['bar', 'stacked', 'grouped', 'line']) for (const w of [240, 270, 300, 320, 344]) {
    const labels = drawnLabels(app, w, chart, MONTH12);
    const what = `${chart}・幅 ${w}`;
    assertLabelsFit(labels, what);
    assert.equal(labels.length, 12, what);
    for (const l of labels) {
      assert.ok(/[0-9月]/.test(l.lines[0]), `${what}: 「${l.lines.join('／')}」の 1 行目に名前の字がある`);
      assert.ok(l.lines.join('').replace(/…/g, '') !== '', `${what}: 「${l.lines.join('／')}」が「…」だけでない`);
      assert.equal(l.title, null, `${what}: 「${l.lines.join('／')}」は省かない`);
    }
    assert.deepEqual(linesOf(labels, '10月'), w < 348 ? ['10', '月'] : ['10月'], what);
  }
});

// 4 回目の判定（2026-12-21）: 数字だけの名前（年・時刻）は分ける位置がない。前回の版は「2…」「1…」に省き、12 個とも同じ表示になった（直す前は 1 行で詰まって並び、読めた）
const YEARS = Array.from({ length: 12 }, (_, i) => String(2015 + i));
const TIMES = Array.from({ length: 12 }, (_, i) => `${7 + i}:00`);
test('横軸の分類の名前（4 回目の判定）: 年・時刻の名前は、分類 8・10・12 個のどの幅でも、直す前と同じく 1 行で全部の字を描き、「…」で省かない', async (t) => {
  const { app } = await bootGraph(t);
  for (const names of [YEARS, TIMES]) for (const n of [8, 10, 12]) for (const chart of ['bar', 'stacked', 'grouped', 'line']) for (const w of [200, 240, 270, 300, 340, 380]) {
    const labels = drawnLabels(app, w, chart, names.slice(0, n));
    const what = `${chart}・分類 ${n} 個・幅 ${w}`;
    assertLabelsFit(labels, what);
    assert.deepEqual(labels.map((l) => l.lines), names.slice(0, n).map((x) => [x]), `${what}: 1 行で全部の字を描く`);
    assert.ok(labels.every((l) => l.title == null), `${what}: 「…」で省かない`);
  }
});

test('横軸の分類の名前（4 回目の判定）: 1 字＋「…」の行と、2 行目が「…」だけの名前を作らない（12 か月・第N営業課・範囲の名前・年・時刻 × 幅 200〜1000）', async (t) => {
  const { app } = await bootGraph(t);
  for (const names of [MONTH12, NTH, RANGES, YEARS, TIMES, DEPTS2]) for (const chart of ['bar', 'line']) for (let w = 200; w <= 1000; w += 40) {
    const labels = drawnLabels(app, w, chart, names);
    const what = `${chart}・幅 ${w}`;
    assertLabelsFit(labels, what);
    for (const l of labels) {
      assert.ok(!l.lines.some((x) => x === '…'), `${what}: 「${l.lines.join('／')}」に「…」だけの行がない`); // 1 字＋「…」で step を超える行がないことは assertLabelsFit で見る
      if (l.title != null) assert.ok(l.lines.length === 2 && l.lines[1].endsWith('…'), `${what}: 「…」で省くのは 2 行目の末尾だけ（${l.lines.join('／')}）`);
    }
  }
});
