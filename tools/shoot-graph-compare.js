'use strict';
// 比較の相手を並べるグラフと、軸のラベル・集計期間（2026-12-21）を、標準・kintone・Salesforce の見た目で、headless の Chrome で撮る（ウィンドウを表示しない）。
//   ① 編集の画面のグラフ 6 つ（集合棒・2 系列の折れ線・横棒・大きな数字・円と、欄を書いていない今までの積み上げ棒）
//   ② 集合棒グラフを選んだ時の右のパネル（凡例の名前・縦軸ラベル・横軸ラベル・集計期間の欄と設定一覧）
//   ③ PDF の元にする印刷用の HTML の画面のページ（kintone の見た目）
//   ④ 操作確認モードと ⑤ 操作確認用 HTML で、ホーム画面からアプリ「営業管理」を押して開いたグラフの画面（kintone・Salesforce の見た目）
//   ⑥ 桁の多い値（12,500,000 など）のグラフと、長い分類の名前の横棒グラフ。目盛りの数字・分類の名前・値がグラフの枠からはみ出さないか（2026-12-21）。
//     横軸の分類が 8 個（7〜9 字の名前）の積み上げ棒・縦棒で、分類の名前が隣の名前・横軸ラベルと重ならないか（編集の画面と PDF の元にする印刷用の HTML。2026-12-21）
// 使い方: node tools/shoot-graph-compare.js [出力先のフォルダ] [--walk] [--cut]（既定は screenshots/。--walk は ④⑤ だけ、--cut は ⑥ だけを撮る）。
// 画面設計の名前は架空の業務（営業管理）だけを使う。

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');
const W = require('./system-walk-sample');

const ARGS = process.argv.slice(2);
const OUT = path.resolve(ARGS.find((a) => !a.startsWith('--')) || path.join(W.ROOT, 'screenshots'));
const ONLY_WALK = ARGS.includes('--walk');
const ONLY_CUT = ARGS.includes('--cut');
const PKG = JSON.parse(fs.readFileSync(path.join(W.ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const OLD = '2026-10-01T00:00:00.000Z';
const errors = [];

const MONTHS = ['4月', '5月', '6月', '7月', '8月', '9月'];
const rows = (...cols) => MONTHS.map((m, i) => [m, ...cols.map((c) => c[i])].join(', ')).join('\n');
const graph = (id, label, x, y, h, props) => ({ id, type: 'graph', x, y, w: 576, h, no: null, label,
  props: { chart: 'bar', byItem: '', byUnit: '', agg: 'sum', aggItem: '', samples: '', unit: '', target: '', series: '', yTitle: '', xTitle: '', period: '', ...props } });
const PERIOD = '2026年4月〜9月';
// 上の段は y 104 から（kintone・Salesforce の見た目のヘッダーの高さ 88 の下）
const parts = () => [
  graph('g-grouped', '月ごとの受注額（実績と目標）', 32, 104, 320, { chart: 'grouped', samples: rows([120, 180, 150, 210, 170, 240], [150, 150, 160, 180, 190, 200]),
    series: '実績\n目標', unit: '万円', yTitle: '受注額', xTitle: '月', period: PERIOD }),
  graph('g-line', '月ごとの問い合わせ件数（今年と前年）', 672, 104, 320, { chart: 'line', samples: rows([42, 55, 48, 61, 58, 66], [38, 41, 50, 47, 52, 49]),
    series: '今年\n前年', unit: '件', yTitle: '問い合わせ件数', xTitle: '月', period: PERIOD }),
  graph('g-hbar', '担当者ごとの受注額', 32, 456, 320, { chart: 'hbar', samples: '担当者 A, 320\n担当者 B, 280\n担当者 C, 190\n担当者 D, 150', unit: '万円', yTitle: '担当者', xTitle: '受注額', period: PERIOD }),
  graph('g-pie', '種別ごとの商談の件数', 672, 456, 320, { chart: 'pie', samples: '新規, 45\n既存, 30\n紹介, 25', period: PERIOD }),
  graph('g-metric', '今月の受注額', 32, 808, 136, { chart: 'metric', samples: '今月の受注額, 1280', unit: '万円', period: '2026年9月' }),
  // 欄を書いていない今までのグラフ（今までどおり描く）
  graph('g-old', '月ごとの受注額（今までの積み上げ棒）', 672, 808, 320, { chart: 'stacked', samples: rows([120, 180, 150, 210, 170, 240], [80, 60, 110, 90, 130, 120]), series: '新規\n既存', unit: '万円' }),
];
const screen = (id) => ({ id, name: 'ホーム', kind: 'other', device: 'pc', width: 1280, height: 1160, showHeader: true, tablePos: 'right', parts: parts(), callouts: [] });
const design = (id, look) => ({ id, name: '営業管理', target: look === 'standard' ? 'その他' : look, look, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null,
  revisions: [], items: [], screens: [screen(`${id}-s`)], mapPos: {} });
const LOOKS = [['標準', 'standard'], ['kintone', 'kintone'], ['Salesforce', 'salesforce']];
// 操作確認モードで使うアプリ（kintone と Salesforce に 1 つずつ。画面設計「営業管理」を 1 つ入れる）
const app = (look) => ({ id: `y-${look}`, name: '営業管理', target: look, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds: [`d-${look}`],
  roles: [], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [] });
const WALKS = [['kintone', 'kintone'], ['Salesforce', 'salesforce']];
// ⑥ の見本: 桁の多い値の棒・集合棒と、長い分類の名前の横棒 2 つ（グラフの幅の半分を超える名前と、桁の多い値を含む）と、長い分類の名前のじょうご
const LONG = '東日本営業部 第一営業課 法人営業グループ 第三チーム（新規開拓担当）';
const DEPTS = ['お客様サポート課', 'マーケティング課', '東日本営業第一課', '法人営業グループ', '営業企画推進室', '代理店営業推進課', 'インサイド営業課', '西日本営業第二課'];
const MONTHS12 = ['4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月'];
const YM = MONTHS12.map((m, i) => `${i < 9 ? 2026 : 2027}年${m}`);
const YEARS12 = Array.from({ length: 12 }, (_, i) => String(2015 + i));
const cutParts = () => [
  graph('c-bar', '月ごとの受注額（円）', 32, 64, 320, { chart: 'bar', samples: '4月, 12,500,000\n5月, 9,800,000\n6月, 11,200,000', unit: '円', yTitle: '受注額', xTitle: '月' }),
  graph('c-grouped', '月ごとの受注額（実績と目標）', 672, 64, 320, { chart: 'grouped', samples: '4月, 12500000, 11000000\n5月, 9800000, 10500000\n6月, 11200000, 12000000',
    series: '実績\n目標', unit: '円', yTitle: '受注額' }),
  graph('c-hbar', '課ごとの受注額', 32, 416, 320, { chart: 'hbar', samples: '東日本営業部 第一営業課, 320\n西日本営業部 第二営業課, 280\n本社 営業企画部, 190', unit: '万円', yTitle: '営業課' }),
  graph('c-hbar-long', 'チームごとの受注額（円）', 672, 416, 320, { chart: 'hbar', samples: `${LONG}, 12500000\n西日本営業部 第二営業課, 9800000\n本社, 3200000`, unit: '円', xTitle: '受注額' }),
  graph('c-funnel', '段階ごとの商談の件数', 32, 768, 320, { chart: 'funnel', samples: `見込み, 24\n${LONG}の提案, 16\n見積, 11\n受注, 4` }),
  // 横軸の分類が 8 個（7〜9 字の名前）の積み上げ棒・縦棒（2026-12-21）。名前を分類 1 つ分の幅に収め、収まらない名前は 2 行に折り返す。縦棒の 1 つ目は 2 行でも収まらない名前
  graph('c-stacked8', '課ごとの受注件数（新規と既存）', 672, 768, 320, { chart: 'stacked', samples: DEPTS.map((s) => `${s}, 12, 8`).join('\n'), series: '新規\n既存', unit: '件', yTitle: '受注件数' }),
  graph('c-bar8', '課ごとの受注額（分類 8 個）', 32, 1120, 320, { chart: 'bar', samples: [`${LONG}`, ...DEPTS.slice(1)].map((s, i) => `${s}, ${120 + i * 15}`).join('\n'), unit: '万円', yTitle: '受注額', xTitle: '担当課' }),
  graph('c-bar6', '月ごとの受注額（1 行で収まる名前）', 672, 1120, 320, { chart: 'bar', samples: rows([120, 180, 150, 210, 170, 240]), unit: '万円', yTitle: '受注額', xTitle: '月' }),
  // 「2026年4月」形式の 12 か月（2026-12-21。検査の指摘 2・3）。幅 640。数字と単位（年・月）の間で分けず、「2026年／4月」に折り返す
  { ...graph('c-ym12', '月ごとの受注件数（年と月の 12 か月）', 32, 1472, 320, { chart: 'stacked', samples: YM.map((m, i) => `${m}, ${12 + (i % 4)}, ${8 + (i % 3)}`).join('\n'), series: '新規\n既存', unit: '件', yTitle: '受注件数' }), w: 640 },
  // 12 か月の縦棒・幅 320（2026-12-21 の 3 回目の判定）。「10月」「11月」「12月」は分類 1 つ分の幅に入らないので、最後の手段として「10／月」に分ける（「…」だけにしない）
  { ...graph('c-m12', '月ごとの受注額（12 か月・幅 320）', 704, 1472, 320, { chart: 'bar', samples: MONTHS12.map((m, i) => `${m}, ${120 + (i % 5) * 20}`).join('\n'), unit: '万円', yTitle: '受注額' }), w: 320 },
  // 年の名前 12 個の縦棒・幅 320（2026-12-21 の 4 回目の判定）。数字だけの名前は分ける位置がないので、直す前と同じく 1 行で全部を描く（「…」で省かない。隣と重なってよい）
  { ...graph('c-y12', '年ごとの受注額（12 年・幅 320）', 32, 1824, 320, { chart: 'bar', samples: YEARS12.map((y, i) => `${y}, ${120 + (i % 5) * 20}`).join('\n'), unit: '万円', yTitle: '受注額' }), w: 320 },
];
const cutDesign = () => ({ ...design('d-cut', 'standard'), name: '営業管理（桁の多い値）', screens: [{ ...screen('d-cut-s'), height: 2176, parts: cutParts() }] });
const STATE = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: WALKS.map(([, look]) => app(look)),
  designs: [...LOOKS.map(([, look]) => design(`d-${look}`, look)), cutDesign()] };

async function shot(page, name, clip) {
  await W.sleep(200);
  const file = path.join(OUT, `v${W.VERSION}_グラフ_${name}.png`);
  await page.screenshot({ path: file, clip });
  console.log('saved', path.relative(W.ROOT, file));
}
const rectOf = (page, sel) => page.evaluate((s) => {
  const r = document.querySelector(s).getBoundingClientRect();
  return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
}, sel);

// ── ④⑤ 操作確認モードと操作確認用 HTML ──
const fails = [];
const check = (ok, what, detail = '') => { console.log(`${ok ? 'OK' : 'NG'} ${what}${detail ? ` … ${detail}` : ''}`); if (!ok) fails.push(what); };
// ホーム画面から、アプリ「営業管理」の押せる所を押して、グラフの画面まで進む（押せる所を最大 3 回押す。実際のマウスで押す）
async function openGraphs(page) {
  for (let i = 0; i < 3; i += 1) {
    if (await page.evaluate(() => !!document.querySelector('#wk-stage .pgraph'))) return true;
    const hit = await page.evaluate(() => {
      const el = [...document.querySelectorAll('#wk-stage [data-wgo]')].find((x) => x.textContent.includes('営業管理'));
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    if (!hit) return false;
    await page.mouse.click(hit.x, hit.y);
    await W.sleep(300);
  }
  return page.evaluate(() => !!document.querySelector('#wk-stage .pgraph'));
}
// 操作確認の画面のグラフ: 6 つあり、集合棒の棒が横に並び、折れ線が 2 本、軸ラベル・集計期間・凡例が表示されているか
async function checkWalkGraphs(page, label) {
  const r = await page.evaluate(() => {
    const st = document.querySelector('#wk-stage');
    const texts = [...st.querySelectorAll('.pgraph text, .pgraph small')].map((x) => x.textContent);
    const svgs = [...st.querySelectorAll('.pgraph svg')];
    const grouped = svgs.find((s) => [...s.querySelectorAll('text')].some((x) => x.textContent === '実績'));
    const bars = grouped ? [...grouped.querySelectorAll('rect')].filter((x) => Number(x.getAttribute('height')) > 11) : [];
    const inside = (el) => { const a = el.getBoundingClientRect(); const b = el.closest('.pgraph').getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1; };
    return {
      graphs: st.querySelectorAll('.pgraph').length, texts, bars: bars.length,
      side: bars.length >= 2 ? Number(bars[0].getAttribute('x')) < Number(bars[1].getAttribute('x')) && bars[0].getAttribute('fill') !== bars[1].getAttribute('fill') : false,
      lines: st.querySelectorAll('.pgraph polyline').length,
      outside: [...st.querySelectorAll('.pgraph text')].filter((x) => !inside(x)).map((x) => x.textContent),
    };
  });
  check(r.graphs === 6, `${label} グラフが 6 つ`, String(r.graphs));
  check(r.bars === 12 && r.side, `${label} 集合棒の棒 12 本が、分類ごとに色違いで横に並ぶ`, `${r.bars} 本`);
  check(r.lines === 2, `${label} 折れ線が 2 本（今年・前年）`, String(r.lines));
  const need = ['集計期間：2026年4月〜9月', '集計期間：2026年9月', '受注額（万円）', '問い合わせ件数（件）', '月', '担当者', '実績', '目標', '今年', '前年', '（万円）'];
  const miss = need.filter((s) => !r.texts.includes(s));
  check(!miss.length, `${label} 軸ラベル・集計期間・凡例を表示する`, miss.length ? `ない: ${miss.join('・')}` : '');
  check(!r.outside.length, `${label} グラフの文字がグラフの枠からはみ出さない`, r.outside.join('・'));
}
// 操作確認の画面（帯とグラフの画面）の範囲
const walkClip = (page) => page.evaluate(() => {
  const s = document.querySelector('#wk-stage .screen') || document.querySelector('#wk-stage');
  const r = s.getBoundingClientRect();
  return { x: 0, y: 0, width: Math.min(window.innerWidth, r.right + 16), height: Math.min(window.innerHeight, r.bottom + 16) };
});
async function shootWalk(browser, page) {
  for (const [label, look] of WALKS) {
    // ④ 操作確認モード（アプリの中）
    await page.evaluate((t) => window.__test__.startSystemWalk(t), look);
    await page.waitForSelector('#walk-root #wk-band .wk-where');
    const reached = await openGraphs(page);
    check(reached, `${label} 操作確認モード: ホーム画面からアプリ「営業管理」を押してグラフの画面へ移る`);
    if (!reached) await page.evaluate((id) => window.__test__.walkGoTo({ designId: id, screenId: `${id}-s` }), `d-${look}`);
    await W.sleep(200);
    await checkWalkGraphs(page, `${label} 操作確認モード`);
    await shot(page, `${label}_④操作確認モード`, await walkClip(page));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#walk-root'));
    // ⑤ 操作確認用 HTML（__test__ のない、ベンダーが開く形）。ファイルは .devdata/walk-html/ に書き、撮った後に消す
    const html = await page.evaluate((t) => window.__test__.buildWalkHtml(window.__test__.store.state, t), look);
    const dir = path.join(W.ROOT, '.devdata', 'walk-html');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `graph-compare-${look}.html`);
    fs.writeFileSync(file, html, 'utf8');
    const wp = await W.openWalkHtml(browser, file, errors, { width: 1900, height: 1400 });
    try {
      check(await openGraphs(wp), `${label} 操作確認用 HTML: ホーム画面からアプリ「営業管理」を押してグラフの画面へ移る`);
      await checkWalkGraphs(wp, `${label} 操作確認用 HTML`);
      await shot(wp, `${label}_⑤操作確認用HTML`, await walkClip(wp));
    } finally {
      await wp.close();
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch(W.launchOptions());
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1900, height: 1400 });
    await page.evaluateOnNewDocument((data) => { window.__test__ = {}; localStorage.clear(); localStorage.setItem('mockimagemaker.v1', data); }, JSON.stringify(STATE));
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(pathToFileURL(path.join(W.ROOT, HTML_NAME)).href, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__test__ && window.__test__.ready);
    if (!ONLY_WALK && !ONLY_CUT) await shootEditor(browser, page);
    if (!ONLY_CUT) await shootWalk(browser, page);
    if (!ONLY_WALK) await shootCut(page);
  } finally {
    await browser.close();
  }
  if (errors.length) { console.log('ページのエラー:', errors.join('\n')); process.exitCode = 1; }
  if (fails.length) { console.log(`NG ${fails.length} 件`); process.exitCode = 1; }
})();

// ── ①②③ 編集の画面・右のパネル・PDF の元にする印刷用の HTML ──
async function shootEditor(browser, page) {
  // ① の見た目ごとの編集の画面・② の右のパネル・③ の印刷用の HTML を、この順に撮る
  for (const [label, look] of LOOKS) {
    await page.evaluate((id) => { window.__test__.openDesign(id); }, `d-${look}`);
    await page.evaluate(() => { const T = window.__test__; if (T.runCommand) T.runCommand('zoom-reset'); });
    await shot(page, `${label}_①グラフ6つ`, await rectOf(page, '#stage .screen'));
  }
  // ② 集合棒グラフを選んだ時の右のパネル（標準の見た目）
  await page.evaluate(() => { window.__test__.openDesign('d-standard'); window.__test__.selectPart('g-grouped'); });
  // 右のパネルの設定の欄はアイテム一覧の下でスクロールするので、撮る間だけアイテム一覧を隠し、グラフの欄を上から撮る
  await page.evaluate(() => {
    document.querySelector('#side-box').style.display = 'none';
    const f = document.querySelector('#side-settings [data-pf="props.chart"]');
    if (f) f.closest('.field').scrollIntoView({ block: 'start' });
  });
  await shot(page, '標準_②右のパネル', await rectOf(page, '#side-panel'));
  await page.evaluate(() => { document.querySelector('#side-box').style.display = ''; });
  // ③ PDF の元にする印刷用の HTML（exportDocument）の画面のページ（kintone の見た目）。デスクトップ版の PDF は、この HTML を printToPDF で出力する
  const html = await page.evaluate(() => {
    const T = window.__test__;
    const d = T.store.state.designs.find((x) => x.id === 'd-kintone');
    return T.exportDocument(d, T.store.state, { paper: 'A4', orient: 'landscape', cover: false, map: false, items: false, process: false, flow: false, settings: false }).html;
  });
  const doc = await browser.newPage();
  try {
    await doc.setViewport({ width: 1400, height: 1100 });
    await doc.setContent(html, { waitUntil: 'load' });
    await shot(doc, 'kintone_③PDFのページ', await rectOf(doc, '.pg'));
  } finally {
    await doc.close();
  }
}

// ── ⑥ 桁の多い値と長い分類の名前 ──
// グラフごとに、枠（.pgraph）からはみ出す文字を数える。横棒の分類の名前（右寄せの文字）も返す
async function shootCut(page) {
  await page.evaluate(() => { window.__test__.openDesign('d-cut'); });
  await page.evaluate(() => { const T = window.__test__; if (T.runCommand) T.runCommand('zoom-reset'); });
  await W.sleep(200);
  const r = await page.evaluate(() => [...document.querySelectorAll('#stage .screen .part')].map((el) => {
    const box = el.querySelector('.pgraph').getBoundingClientRect();
    const texts = [...el.querySelectorAll('.pgraph text')];
    const out = texts.filter((x) => { const a = x.getBoundingClientRect(); return a.left < box.left - 0.5 || a.right > box.right + 0.5; })
      .map((x) => `${x.textContent}（左 ${(x.getBoundingClientRect().left - box.left).toFixed(1)}・右 ${(box.right - x.getBoundingClientRect().right).toFixed(1)}）`);
    // 表示する文字（「…」で省いた名前の <title> を除く）
    const labels = texts.filter((x) => x.getAttribute('text-anchor') === 'end' && /\D/.test(x.textContent)).map((x) => x.firstChild.nodeValue);
    return { id: el.dataset.partId, out, labels };
  }));
  for (const g of r) check(!g.out.length, `⑥ ${g.id} の文字がグラフの枠からはみ出さない`, g.out.join('・'));
  const long = r.find((g) => g.id === 'c-hbar-long');
  const mid = r.find((g) => g.id === 'c-hbar');
  check(!!long && long.labels.some((s) => s.endsWith('…')), '⑥ グラフの幅の半分を超える分類の名前は、末尾を「…」で省く', long ? long.labels.join('・') : '');
  check(!!mid && ['東日本営業部 第一営業課', '西日本営業部 第二営業課'].every((s) => mid.labels.includes(s)), '⑥ 半分に収まる分類の名前は省かない', mid ? mid.labels.join('・') : '');
  const funnel = r.find((g) => g.id === 'c-funnel');
  check(!!funnel && funnel.labels.some((s) => s.endsWith('…')) && ['見込み', '見積', '受注'].every((s) => funnel.labels.includes(s)),
    '⑥ じょうごも、半分を超える名前だけを「…」で省く', funnel ? funnel.labels.join('・') : '');
  await checkAxisLabels(page, '⑥ 編集の画面');
  await shot(page, '標準_⑥桁の多い値と長い分類の名前', await rectOf(page, '#stage .screen'));
  // PDF の元にする印刷用の HTML でも、横軸の分類の名前が重ならないか（2026-12-21）
  const html = await page.evaluate(() => {
    const T = window.__test__;
    const d = T.store.state.designs.find((x) => x.id === 'd-cut');
    return T.exportDocument(d, T.store.state, { paper: 'A4', orient: 'landscape', cover: false, map: false, items: false, process: false, flow: false, settings: false }).html;
  });
  const doc = await page.browser().newPage();
  try {
    await doc.setViewport({ width: 1400, height: 1100 });
    await doc.setContent(html, { waitUntil: 'load' });
    await checkAxisLabels(doc, '⑥ PDF の元にする印刷用の HTML');
    // 分類 8 個の積み上げ棒と縦棒のページ（縦に長い画面は複数のページに分けるので、2 つが別のページの時は 2 枚撮る）
    const clips = await doc.evaluate((names) => [...new Set(names.map((name) => window.findGraphLabel(name).closest('.pg')))].map((pg) => {
      const r = pg.getBoundingClientRect();
      return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
    }), [...AXIS_GRAPHS.slice(0, 2), WHOLE_LINE_GRAPHS[0]]);
    for (const [i, clip] of clips.entries()) await shot(doc, `標準_⑥PDFのページ_横軸の分類の名前${clips.length > 1 ? `_${i + 1}` : ''}`, clip);
  } finally {
    await doc.close();
  }
}
// 横軸の分類の名前を確かめるグラフ（グラフの名前）。1 つ目は分類 8 個の積み上げ棒、2 つ目は 2 行でも収まらない名前を含む分類 8 個の縦棒、3 つ目は 1 行で収まる縦棒
const AXIS_GRAPHS = ['課ごとの受注件数（新規と既存）', '課ごとの受注額（分類 8 個）', '月ごとの受注額（1 行で収まる名前）', '月ごとの受注件数（年と月の 12 か月）', '月ごとの受注額（12 か月・幅 320）',
  '年ごとの受注額（12 年・幅 320）', '月ごとの受注額（円）', '月ごとの受注額（実績と目標）'];
// 1 行で全部を描く名前があり、隣と重なってよいグラフ（重なりを見ない）
const WHOLE_LINE_GRAPHS = ['年ごとの受注額（12 年・幅 320）'];
// 横軸の分類の名前（中央寄せで、横軸ラベル〔pg-axis〕でない文字）が、隣の名前・横軸ラベル・グラフの枠と重ならないか。実際の文字の範囲（getBoundingClientRect）で比べる
// ページに、グラフの名前からグラフの見出し（.plabel-text）を探す window.findGraphLabel を入れる。
// 印刷用の HTML の縦に長い画面は、ページ（.pg）ごとに画面を分けて描くので、グラフ全体（.pgraph）がページの中に入っている見出しを選ぶ。
// 編集の画面には画面の縮小画像にも同じグラフがあるので、表示している幅のいちばん大きいグラフを選ぶ（2026-12-21。前は縮小画像のグラフを測ることがあった）
const installFindLabel = () => {
  window.findGraphLabel = (name) => {
    const labs = [...document.querySelectorAll('.plabel-text')].filter((x) => x.textContent === name);
    const graphOf = (x) => x.closest('.plabel').parentElement.querySelector('.pgraph');
    const inPage = labs.filter((x) => {
      const pg = x.closest('.pg');
      const graph = graphOf(x);
      if (!pg || !graph) return true;
      const [a, b] = [graph.getBoundingClientRect(), pg.getBoundingClientRect()];
      return a.top >= b.top && a.bottom <= b.bottom;
    });
    const widthOf = (x) => (graphOf(x) ? graphOf(x).getBoundingClientRect().width : 0);
    return inPage.sort((a, b) => widthOf(b) - widthOf(a))[0] || labs[0];
  };
};
async function checkAxisLabels(page, label) {
  await page.evaluate(installFindLabel);
  const r = await page.evaluate((names) => names.map((name) => {
    const lab = window.findGraphLabel(name);
    const box = lab && lab.closest('.plabel').parentElement.querySelector('.pgraph');
    if (!box) return { name, missing: true };
    const texts = [...box.querySelectorAll('text[text-anchor="middle"]:not(.pg-axis)')];
    const rs = texts.map((x) => x.getBoundingClientRect());
    const bad = [];
    rs.forEach((a, i) => { if (i && rs[i - 1].right > a.left - 1) bad.push(`${i} 番目と ${i + 1} 番目`); });
    const xt = box.querySelector('text.pg-axis[text-anchor="middle"]');
    if (xt && rs.some((a) => a.bottom > xt.getBoundingClientRect().top)) bad.push('横軸ラベル');
    const b = box.getBoundingClientRect();
    if (rs.some((a) => a.bottom > b.bottom + 0.5)) bad.push('グラフの枠の下');
    return { name, bad, rows: texts.map((x) => x.querySelectorAll('tspan').length || 1), titles: texts.filter((x) => x.querySelector('title')).length,
      lines: texts.map((x) => [...x.querySelectorAll('tspan')].map((s) => s.textContent).join('／') || x.textContent) };
  }), AXIS_GRAPHS);
  for (const g of r.filter((x) => !WHOLE_LINE_GRAPHS.includes(x.name))) check(!g.missing && !g.bad.length, `${label}: 「${g.name}」の横軸の分類の名前が隣の名前・横軸ラベル・枠と重ならない`, g.missing ? 'グラフがない' : g.bad.join('・'));
  const [stacked8, bar8, bar6, ym12, m12, y12] = r;
  check(stacked8.rows.every((n) => n === 2) && stacked8.titles === 0, `${label}: 分類 8 個の積み上げ棒は、どの名前も 2 行に折り返し、省かない`, stacked8.lines.join('・'));
  check(bar8.titles === 1 && bar8.lines[0].endsWith('…'), `${label}: 2 行でも収まらない名前だけ、2 行目の末尾を「…」で省き <title> を付ける`, bar8.lines.join('・'));
  check(bar6.rows.every((n) => n === 1), `${label}: 1 行で収まる名前は今までどおり 1 行`, bar6.lines.join('・'));
  check(ym12.lines.every((s) => /^20\d\d年／\d+月$/.test(s)), `${label}: 「2026年4月」形式の名前は「2026年／4月」に折り返す（数字と単位の間で分けない）`, ym12.lines.join('・'));
  check(m12.titles === 0 && m12.lines.every((s) => /^\d+月$|^\d+／月$/.test(s)) && m12.lines.filter((s) => s.includes('／')).length === 3,
    `${label}: 12 か月・幅 320 の縦棒は、「10月」「11月」「12月」だけを「10／月」に分け、「…」だけの名前がない`, m12.lines.join('・'));
  check(!y12.missing && y12.titles === 0 && y12.lines.join('・') === YEARS12.join('・'), `${label}: 年の名前 12 個・幅 320 の縦棒は、直す前と同じく 1 行で全部の字を描き、「…」で省かない`, y12.lines.join('・'));
}
