// 使い方: node tools/shoot-app-diagrams.js [出力先のフォルダ]
// v2.0.0 #v2-3 のアプリ画面遷移図とアプリ関連図（たたき台 7・8）を撮る。アプリの画面の 2 つの図（画面遷移図は縦向きと横向き）・アプリ設計書のウィンドウ・
// アプリ設計書（PDF）の 2 つの図のページ・AI の get_view_image の画像と、ウィンドウの幅 1280 の画面を、screenshots/v2.0.0_アプリの図_番号_名前.png に保存する。
// 見本は架空の業務（アプリ「顧客管理」。test/app-diagram-fixtures.js と同じもの）で、ページの中でテスト用の窓口（window.__test__）を使って組み立てる。
// headless の Chrome で開く（ウィンドウを出さない）。操作は Puppeteer で実際にマウスを動かす。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');
const { EMPTY, buildAppSample } = require('../test/app-diagram-fixtures');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const OUT = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(ROOT, 'screenshots'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let no = 0;
const fileOf = (name) => path.join(OUT, `v2.0.0_アプリの図_${String(++no).padStart(2, '0')}_${name}.png`);
const need = (ok, msg) => { if (!ok) throw new Error(msg); };

async function openDeskApp(browser, width) {
  const page = await browser.newPage();
  await page.setViewport({ width, height: 860 });
  await page.evaluateOnNewDocument((data) => {
    window.__test__ = {};
    window.__xp = [];
    window.exportAPI = {
      saveHtml: async (p) => { window.__xp.push(['html', p]); return { ok: true, path: 'C:\\Users\\user\\Documents\\' + p.name }; },
      savePdf: async (p) => { window.__xp.push(['pdf', p]); return { ok: true, path: 'C:\\Users\\user\\Documents\\' + p.name }; },
      savePng: async (p) => { window.__xp.push(['png', p]); return { ok: true, count: p.files.length, path: p.files[0].name, dir: 'C:\\Users\\user\\Documents' }; },
      openHtml: async () => ({ ok: false, canceled: true }),
    };
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
  }, JSON.stringify(EMPTY));
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  const ids = await page.evaluate(`(async () => (${buildAppSample.toString()})(window.__test__))()`);
  await page.evaluate(() => { window.__test__.aiView.warn = null; });
  return { page, ids };
}
async function shot(page, name) {
  await sleep(200);
  const file = fileOf(name);
  await page.screenshot({ path: file });
  console.log('saved', path.relative(ROOT, file));
}
// アプリの画面の図の様子（ボックスの数・枠の数・線の数・倍率の表示・押せるボタン）
const facts = (page) => page.evaluate(() => ({
  panel: window.__test__.ui.sysPanel,
  boxes: document.querySelectorAll('#sys-map .mnode').length,
  ext: document.querySelectorAll('#sys-map .mnode.ext').length,
  frames: [...document.querySelectorAll('#sys-map .af-head')].map((t) => t.textContent),
  wires: document.querySelectorAll('#sys-map .mw-line').length,
  zoom: document.querySelector('#sys-zoom-label').textContent,
  enabled: [...document.querySelectorAll('#toolbar button[id^="sys-mode-"], #toolbar [data-sys-zoom]')].filter((b) => !b.disabled).map((b) => b.textContent.trim()),
  toolbar: (() => { const tb = document.querySelector('#toolbar'); return { client: tb.clientWidth, scroll: tb.scrollWidth }; })(),
}));

async function shootApp(browser, width, label) {
  const { page, ids } = await openDeskApp(browser, width);
  await page.evaluate((id) => window.__test__.openSystem(id), ids.app);
  await page.waitForSelector('#sys-rail button[data-panel="appflow"]');
  await page.click('#sys-rail button[data-panel="appflow"]');
  await page.waitForSelector('#sys-map .map-inner');
  let f = await facts(page);
  console.log(`画面遷移図（縦向き・幅 ${width}）:`, JSON.stringify(f));
  need(f.boxes === 10 && f.ext === 1 && f.frames.join() === '画面設計「顧客」,画面設計「商談」,画面設計「問い合わせ」,画面設計「作業指示」', `画面遷移図の中身が違う: ${JSON.stringify(f)}`);
  await shot(page, `アプリの画面_画面遷移図_縦向き${label}`);
  if (width !== 1400) { await page.close(); return; }
  // 横向き
  await page.click('#sys-view [data-action="sys-appflow-orient"][data-orient="horizontal"]');
  await sleep(200);
  f = await facts(page);
  console.log('画面遷移図（横向き）:', JSON.stringify(f));
  await shot(page, 'アプリの画面_画面遷移図_横向き');
  await page.click('#sys-view [data-action="sys-appflow-orient"][data-orient="vertical"]');
  await sleep(200);
  // ［⊡ 全体を表示］を押した後
  await page.click('#sys-zoom-fit');
  await sleep(200);
  await shot(page, 'アプリの画面_画面遷移図_全体を表示');
  // 関連図
  await page.click('#sys-rail button[data-panel="appmap"]');
  await page.waitForSelector('#sys-map .map-inner[data-view="appmap"]');
  f = await facts(page);
  console.log('関連図:', JSON.stringify(f));
  await shot(page, 'アプリの画面_関連図');
  // アプリ設計書のウィンドウ
  await page.click('#toolbar [data-action="export"]');
  await page.waitForSelector('#sys-menu-root [data-action="sys-export-doc"]');
  await page.click('#sys-menu-root [data-action="sys-export-doc"]');
  await page.waitForSelector('.modal [data-dpage]');
  const checks = await page.evaluate(() => [...document.querySelectorAll('.modal [data-dpage]')].map((x) => `${x.dataset.dpage}:${x.checked}:${x.disabled}`));
  console.log('アプリ設計書のウィンドウのチェック:', checks.join(' '));
  await shot(page, 'アプリ設計書のウィンドウ');
  await page.click('.modal [data-dlg="ok"]');
  await page.waitForFunction(() => window.__xp.some((x) => x[0] === 'pdf'), { timeout: 60000 });
  const pdf = await page.evaluate(() => window.__xp.find((x) => x[0] === 'pdf')[1]);
  await shootPdf(browser, pdf);
  // AI の get_view_image の画像
  for (const [view, name] of [['app_screenflow', 'AI_画像_アプリ画面遷移図'], ['app_map', 'AI_画像_アプリ関連図']]) {
    const r = await page.evaluate(async (v) => {
      const res = await window.__test__.aiDispatch('get_view_image', { system: '顧客管理', view: v }, { session: 's-2', client: 'claude-code' });
      return JSON.parse(JSON.stringify(res));
    }, view);
    need(r.ok && r.render && r.render.kind === 'image', `get_view_image（${view}）が画像を返さない: ${JSON.stringify(r).slice(0, 300)}`);
    console.log(`get_view_image（${view}）:`, JSON.stringify(r.result));
    const img = await browser.newPage();
    await img.setViewport({ width: r.render.width, height: r.render.height });
    await img.setContent(r.render.html, { waitUntil: 'load' });
    const file = fileOf(name);
    await img.screenshot({ path: file, fullPage: true });
    console.log('saved', path.relative(ROOT, file));
    await img.close();
  }
  await page.close();
}
// アプリ設計書（PDF）のアプリ画面遷移図とアプリ関連図のページ（印刷用の HTML を別のページに描いて撮る）
async function shootPdf(browser, pdf) {
  const doc = await browser.newPage();
  await doc.setViewport({ width: 1200, height: 900 });
  await doc.setContent(pdf.html, { waitUntil: 'load' });
  const titles = await doc.evaluate(() => [...document.querySelectorAll('body > .pg')].map((p) => (p.querySelector('.cv-kicker') ? '表紙:' + p.querySelector('.cv-title').textContent : (p.querySelector('.pg-head h2') || {}).textContent)));
  console.log('アプリ設計書（PDF）のページの並び:', titles.join(' → '));
  const pages = await doc.$$('body > .pg');
  for (const [title, name] of [['アプリ画面遷移図', 'PDF_アプリ画面遷移図のページ'], ['アプリ関連図', 'PDF_アプリ関連図のページ'], ['表紙:顧客管理', 'PDF_アプリの表紙']]) {
    const i = titles.findIndex((t) => t && t.startsWith(title));
    need(i >= 0, `PDF に「${title}」のページがない`);
    const file = fileOf(name);
    await pages[i].screenshot({ path: file });
    console.log('saved', path.relative(ROOT, file));
  }
  await doc.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    headless: true,
    ...(process.env.MIM_CHROME_PATH ? { executablePath: process.env.MIM_CHROME_PATH } : { channel: 'chrome' }),
    userDataDir: process.env.MIM_CHROME_PROFILE || path.join(ROOT, '.devdata', 'chrome-profile'), // 2 つ同時に動かす時は、別のフォルダを環境変数で渡す
    args: ['--no-sandbox', '--proxy-server=direct://', '--proxy-bypass-list=*'],
  });
  try {
    await shootApp(browser, 1400, '');
    await shootApp(browser, 1280, '_幅1280');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
