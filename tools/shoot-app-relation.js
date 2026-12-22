// 使い方: node tools/shoot-app-relation.js [出力先のフォルダ]
// v2.0.0 #v2-4（たたき台 2）のシステムの画面とアプリ相関図を、headless の Chrome で撮る（ウィンドウを表示しない）。
// 見本は架空の業務（kintone に出張申請・承認・出張台帳のアプリ 3 つ、Salesforce に顧客管理のアプリ 1 つ）で、AI のツール（テスト用の窓口の aiDispatch）で組み立てる。
// 画像の名前は v<版>_アプリ相関図_<番号>_<場面>.png。Chrome のプロファイルは作業フォルダの .devdata/chrome-profile に置く（tools/shoot.js と同じ）。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const VERSION = HTML_NAME.replace(/^mock_v|\.html$/g, '');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'screenshots'));
const EMPTY = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name) {
  await sleep(150);
  await page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.hidden = true; }); // AI の変更のお知らせは写さない
  const file = path.join(OUT, `v${VERSION}_アプリ相関図_${name}.png`);
  await page.screenshot({ path: file });
  console.log('saved', file);
}

// 見本を AI のツールで組み立てる（アプリ 4 つ・画面設計 4 つ・アプリ相関図の工程 7 つと矢印 6 本）
async function buildSample(page) {
  const call = async (tool, args) => {
    const r = await page.evaluate((t, a) => window.__test__.aiDispatch(t, a, { session: 's-1', client: 'claude-code' }), tool, args);
    if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
    return r.result;
  };
  const apps = [['出張申請アプリ', 'kintone', '出張申請'], ['承認アプリ', 'kintone', '承認'], ['出張台帳アプリ', 'kintone', '出張台帳'], ['顧客管理', 'Salesforce', '顧客']];
  for (const [name, target, design] of apps) {
    await call('create_system', { name, target });
    await call('create_design', { name: design, target, system: name });
    await call('edit_screen', { design, ops: [{ op: 'update', screen: '画面 1', name: '一覧' }] });
    await call('layout_screen', { design, screen: '一覧', layout: { columns: 2, rows: [[{ type: 'search' }], [{ type: 'table', label: `${design}の一覧`, tableKind: 'records', rows: 5, span: 2 }]] } });
    await call('add_screen', { design, name: '詳細', layout: { columns: 2, rows: [[{ type: 'text1', label: '申請番号' }, { type: 'date', label: '出発日' }]] } });
  }
  const ref = (design, screen) => ({ design, screen });
  await call('set_app_relation', {
    target: 'kintone', description: '出張の申請・承認・台帳のアプリで、申請番号と承認結果を受け渡す。',
    steps: [
      { key: 'a', role: '出張申請アプリ', kind: 'start', text: '出張を申請する', ref: ref('出張申請', '詳細') },
      { key: 'b', role: '承認アプリ', kind: 'input', text: '承認依頼を登録する', ref: ref('承認', '一覧') },
      { key: 'c', role: '承認アプリ', kind: 'decision', text: '承認する' },
      { key: 'd', role: '出張申請アプリ', kind: 'task', text: '申請を直す', ref: ref('出張申請', '詳細') },
      { key: 'e', role: '出張台帳アプリ', kind: 'input', text: '台帳に登録する', ref: ref('出張台帳', '一覧') },
      { key: 'f', role: '出張台帳アプリ', kind: 'doc', text: '出張の記録を残す' },
      { key: 'g', role: '出張申請アプリ', kind: 'end', text: '結果を受け取る' },
    ],
    edges: [
      { from: 'a', to: 'b', label: '申請番号' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd', label: '差し戻し' }, { from: 'd', to: 'b', label: '申請番号' },
      { from: 'c', to: 'e', label: '承認結果' }, { from: 'e', to: 'f' }, { from: 'e', to: 'g', label: '台帳番号' },
    ],
  });
  // AI の紫の印とお知らせを片付けて、最初の画面に戻る
  await page.evaluate(() => { const T = window.__test__; T.aiView.cards.clear(); T.aiView.band = null; T.aiView.warn = null; T.goHome(); });
  return call;
}

async function openApp(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 860 });
  await page.evaluateOnNewDocument((data) => {
    window.__test__ = {};
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
  }, JSON.stringify(EMPTY));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text()); });
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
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
    const page = await openApp(browser);
    const call = await buildSample(page);
    // 01: 最初の画面のシステムの見出し（名前にマウスを乗せた所）
    await page.hover('.sys-list .sys-sec[data-target="kintone"] button.nm');
    await shot(page, '01_最初の画面のシステムの見出し');
    // 02・03: システムの画面のアプリ相関図（横向き・縦向き）
    await page.click('.sys-list .sys-sec[data-target="kintone"] button.nm');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    await page.setViewport({ width: 1600, height: 960 });
    await page.evaluate(() => window.__test__.renderSystem());
    await shot(page, '02_システムの画面_アプリ相関図_横向き');
    const orient = async (sel) => { await page.click('#toolbar .fold-btn[data-fold="sys-orient"]'); await page.click(sel); }; // ［向き］のメニューの中（v2.2.0）
    await orient('#sys-orient-v');
    await shot(page, '03_システムの画面_アプリ相関図_縦向き');
    await orient('#sys-orient-h');
    // 04: 工程の右のパネル（リンク先）
    await page.evaluate(() => {
      const T = window.__test__;
      const o = T.findSwim(T.store.state, T.ui.systemId);
      T.selectStep(o.swimlane.steps.find((w) => w.text === '出張を申請する').id);
      document.querySelector('#sys-side .sw-ref').scrollIntoView({ block: 'end' });
    });
    await shot(page, '04_工程の右のパネル_リンク先');
    // 05: リンク先を開いた編集の画面（「システムへ戻る」）
    await page.click('#sys-side [data-action="sys-ref-open"]');
    await page.waitForFunction(() => window.__test__.ui.view === 'editor');
    await shot(page, '05_リンク先を開いた編集の画面');
    await page.click('#tb-home');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    // 06・07: 概要・履歴
    await page.click('#sys-rail button[data-panel="overview"]');
    await shot(page, '06_システムの画面_概要');
    await page.click('#sys-rail button[data-panel="history"]');
    await shot(page, '07_システムの画面_履歴');
    // 08: ウィンドウの幅 1280（中の幅 1264）のアプリ相関図
    await page.click('#sys-rail button[data-panel="swimlane"]');
    await page.setViewport({ width: 1264, height: 800 });
    await page.evaluate(() => window.__test__.renderSystem());
    await page.click('#sys-zoom-fit');
    console.log('ツールバーの幅（中の幅 1264）:', JSON.stringify(await page.evaluate(() => { const tb = document.querySelector('#toolbar'); return { client: tb.clientWidth, scroll: tb.scrollWidth }; })));
    await shot(page, '08_ウィンドウの幅1280_アプリ相関図');
    // 09: Salesforce のシステムの画面（アプリ 1 つ）
    await page.evaluate(() => window.__test__.openSystem(window.__test__.relationId('salesforce')));
    await shot(page, '09_Salesforceのシステムの画面');
    // 10: AI の図の画像（get_view_image の target・view "swimlane"）
    const r = await page.evaluate(() => window.__test__.aiDispatch('get_view_image', { target: 'kintone', view: 'swimlane' }, { session: 's-1', client: 'claude-code' }));
    if (!r.ok) throw new Error(`get_view_image: ${JSON.stringify(r.error)}`);
    console.log('get_view_image:', JSON.stringify(r.result));
    const img = await browser.newPage();
    await img.setViewport({ width: r.render.width, height: r.render.height });
    await img.setContent(r.render.html, { waitUntil: 'load' });
    await shot(img, '10_AIの図の画像');
    console.log('get_app_relation:', JSON.stringify(await call('get_app_relation', { target: 'kintone' })).slice(0, 300));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error('NG', e);
  process.exit(1);
});
