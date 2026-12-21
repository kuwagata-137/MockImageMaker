'use strict';
// 比較の相手を並べるグラフと、軸のラベル・集計期間（2026-12-21）を、標準・kintone・Salesforce の見た目で、headless の Chrome で撮る（ウィンドウを表示しない）。
//   ① 編集の画面のグラフ 6 つ（集合棒・2 系列の折れ線・横棒・大きな数字・円と、欄を書いていない今までの積み上げ棒）
//   ② 集合棒グラフを選んだ時の右のパネル（凡例の名前・縦軸ラベル・横軸ラベル・集計期間の欄と設定一覧）
//   ③ PDF の元にする印刷用の HTML の画面のページ（kintone の見た目）
//   ④ 操作確認モードと ⑤ 操作確認用 HTML で、ホーム画面からアプリ「営業管理」を押して開いたグラフの画面（kintone・Salesforce の見た目）
//   ⑥ 桁の多い値（12,500,000 など）のグラフと、長い分類の名前の横棒グラフ。目盛りの数字・分類の名前・値がグラフの枠からはみ出さないか（2026-12-21）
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
const cutParts = () => [
  graph('c-bar', '月ごとの受注額（円）', 32, 64, 320, { chart: 'bar', samples: '4月, 12,500,000\n5月, 9,800,000\n6月, 11,200,000', unit: '円', yTitle: '受注額', xTitle: '月' }),
  graph('c-grouped', '月ごとの受注額（実績と目標）', 672, 64, 320, { chart: 'grouped', samples: '4月, 12500000, 11000000\n5月, 9800000, 10500000\n6月, 11200000, 12000000',
    series: '実績\n目標', unit: '円', yTitle: '受注額' }),
  graph('c-hbar', '課ごとの受注額', 32, 416, 320, { chart: 'hbar', samples: '東日本営業部 第一営業課, 320\n西日本営業部 第二営業課, 280\n本社 営業企画部, 190', unit: '万円', yTitle: '営業課' }),
  graph('c-hbar-long', 'チームごとの受注額（円）', 672, 416, 320, { chart: 'hbar', samples: `${LONG}, 12500000\n西日本営業部 第二営業課, 9800000\n本社, 3200000`, unit: '円', xTitle: '受注額' }),
  graph('c-funnel', '段階ごとの商談の件数', 32, 768, 320, { chart: 'funnel', samples: `見込み, 24\n${LONG}の提案, 16\n見積, 11\n受注, 4` }),
];
const cutDesign = () => ({ ...design('d-cut', 'standard'), name: '営業管理（桁の多い値）', screens: [{ ...screen('d-cut-s'), height: 1120, parts: cutParts() }] });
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
  await shot(page, '標準_⑥桁の多い値と長い分類の名前', await rectOf(page, '#stage .screen'));
}
