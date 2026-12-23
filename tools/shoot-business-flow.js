// 使い方: node tools/shoot-business-flow.js [出力先のフォルダ]
// v2.0.0 #v2-5（たたき台 1・3）の業務フロー図を、headless の Chrome で撮る（ウィンドウを表示しない）。
// 見本は架空の業務（出張の申請から精算まで。kintone の出張申請アプリと、Salesforce の旅費精算アプリにまたがる）。アプリと画面設計は AI のツール
// （テスト用の窓口の aiDispatch）で組み立て、業務フロー図は「＋ MPD から業務フロー図を追加する」を押して作る。資料の窓口（materialsAPI）は身代わりで、
// MPD の案は本物の bdm-swimlane.js で作る（test/fixtures の出張申請の図に、グループ枠と補足を追加した物。取り込み直しは、工程の名前の変更・削除・追加・並べ替えをした物）。
// 画像の名前は v<版>_業務フロー図_<番号>_<場面>.png。Chrome のプロファイルは作業フォルダの .devdata/chrome-profile に置く（tools/shoot.js と同じ）。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');
const { homeAddMenu } = require('./check-electron-through-ui');
const { bdmPlan } = require('../bdm-swimlane');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const VERSION = HTML_NAME.replace(/^mock_v|\.html$/g, '');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'screenshots'));
const EMPTY = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── MPD の見本 ──
const TRIP = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'materials', 'bdm-trip-state.json'), 'utf8'));
const MPD_V1 = {
  ...TRIP, diagramName: '出張の申請から精算まで',
  nodes: [...TRIP.nodes, { id: 'e20', type: 'group_box', x: 10, y: 60, w: 200, h: 200, text: '申請の手続き', lid: 'e1' }, { id: 'e21', type: 'supplement', x: 230, y: 200, w: 100, h: 40, text: '旅費規程を確認する', lid: 'e2' }],
  edges: [...TRIP.edges, { id: 'e22', from: 'e21', to: 'e7', label: '', fromLabel: '', toLabel: '', fromLid: null, toLid: null }], uid: 22,
};
function mpdV2() {
  const s = JSON.parse(JSON.stringify(MPD_V1));
  s.nodes.find((n) => n.id === 'e5').text = '出張の申請書を書く';
  s.nodes = s.nodes.filter((n) => n.id !== 'e10');
  s.edges = s.edges.filter((e) => e.to !== 'e10');
  s.nodes.push({ id: 'e30', type: 'rect', lid: 'e3', x: 500, y: 540, w: 120, h: 37, text: '旅費を振り込む' });
  s.edges.push({ id: 'e31', from: 'e9', to: 'e30', label: '' });
  s.uid = 31;
  return s;
}
const PLANS = { 'm-1.html': bdmPlan(MPD_V1), 'm-2.html': bdmPlan(mpdV2()) };

async function shot(page, name, { toast = false } = {}) {
  await sleep(150);
  if (!toast) await page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.hidden = true; });
  const file = path.join(OUT, `v${VERSION}_業務フロー図_${name}.png`);
  await page.screenshot({ path: file });
  console.log('saved', file);
}

// アプリ 2 つ・画面設計 3 つを AI のツールで組み立てる（出張申請アプリ〔kintone〕: 出張申請・承認、旅費精算アプリ〔Salesforce〕: 旅費精算）
async function buildApps(page) {
  const call = async (tool, args) => {
    const r = await page.evaluate((t, a) => window.__test__.aiDispatch(t, a, { session: 's-1', client: 'claude-code' }), tool, args);
    if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
    return r.result;
  };
  await call('create_system', { name: '出張申請アプリ', target: 'kintone' });
  await call('create_system', { name: '旅費精算アプリ', target: 'Salesforce' });
  await call('create_design', { name: '出張申請', target: 'kintone', system: '出張申請アプリ' });
  await call('edit_screen', { design: '出張申請', ops: [{ op: 'update', screen: '画面 1', name: '申請の一覧' }] });
  await call('layout_screen', { design: '出張申請', screen: '申請の一覧', layout: { columns: 2, rows: [[{ type: 'search' }], [{ type: 'table', label: '出張申請の一覧', tableKind: 'records', rows: 5, span: 2 }]] } });
  await call('add_screen', { design: '出張申請', name: '申請の入力', layout: { columns: 2, rows: [[{ type: 'text1', label: '行き先' }, { type: 'date', label: '出発日' }], [{ type: 'number', label: '概算の旅費' }], [{ type: 'button', label: '申請する', to: '申請の一覧' }]] } });
  await call('edit_process', { design: '出張申請', ops: [{ op: 'set_states', states: ['下書き', '承認待ち', '承認済み'] }] });
  await call('create_design', { name: '承認', target: 'kintone', system: '出張申請アプリ' });
  await call('edit_screen', { design: '承認', ops: [{ op: 'update', screen: '画面 1', name: '承認待ちの一覧' }] });
  await call('layout_screen', { design: '承認', screen: '承認待ちの一覧', layout: { columns: 2, rows: [[{ type: 'table', label: '承認待ちの申請', tableKind: 'records', rows: 4, span: 2 }]] } });
  await call('create_design', { name: '旅費精算', target: 'Salesforce', system: '旅費精算アプリ' });
  await call('edit_screen', { design: '旅費精算', ops: [{ op: 'update', screen: '画面 1', name: '精算の入力' }] });
  await call('layout_screen', { design: '旅費精算', screen: '精算の入力', layout: { columns: 2, rows: [[{ type: 'text1', label: '申請番号' }, { type: 'number', label: '旅費' }]] } });
  await page.evaluate(() => { const T = window.__test__; T.aiView.cards.clear(); T.aiView.band = null; T.aiView.warn = null; T.goHome(); });
  return call;
}

async function openApp(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 860 });
  // 資料の窓口の身代わり。pick は、__mpdQueue の先頭の MPD を写した返事。bdmPlan は、写した MPD の案（node で作った案）
  await page.evaluateOnNewDocument((data, plans) => {
    window.__test__ = {};
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
    window.__mpdQueue = [];
    let n = 0;
    window.materialsAPI = {
      available: true,
      pick: async () => {
        const name = window.__mpdQueue.shift();
        if (!name) return { ok: false, canceled: true };
        n += 1;
        return { ok: true, added: [{ id: `m-${n}`, name, kind: 'bdm', size: 48213, file: `m-${n}.html` }], skipped: [] };
      },
      addDropped: async () => ({ ok: true, added: [], skipped: [] }),
      read: async () => ({ ok: false, error: { code: 'unavailable', message: '身代わり' } }),
      bdmPlan: async (req) => ({ ok: true, plan: plans[req.file] }),
      bdmExport: async (req) => ({ ok: true, path: `C:\\出力\\${req.name}`, warnings: [], counts: {} }),
      onSaveDialog: () => {},
      sweep: async () => ({ ok: true, removedFiles: 0, removedDirs: 0 }),
      removeSystem: async () => ({ ok: true, removed: 0 }),
    };
  }, JSON.stringify(EMPTY), PLANS);
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text()); });
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}

// 工程のリンク先を AI のツールで付ける（人が右のパネルで選ぶのと同じ中身）
async function linkSteps(call, flow) {
  await call('set_business_flow', {
    flow,
    links: [
      { step: '出張を申請する', ref: { target: 'kintone', app: '出張申請アプリ', design: '出張申請', screen: '申請の入力', state: '下書き' } },
      { step: '出張申請システムに入力', ref: { app: '出張申請アプリ', design: '出張申請', screen: '申請の一覧' } },
      { step: '上長が承認する', ref: { app: '出張申請アプリ', design: '承認', screen: '承認待ちの一覧' } },
      { step: '概算払いを処理する', ref: { app: '旅費精算アプリ', design: '旅費精算', screen: '精算の入力' } },
      { step: '出張精算書', ref: { app: '旅費精算アプリ', design: '旅費精算' } },
    ],
  });
}
const selectStepByText = (page, text) => page.evaluate((t) => {
  const T = window.__test__;
  const f = T.findBizFlow(T.store.state, T.ui.systemId);
  T.selectStep(f.swimlane.steps.find((w) => w.text === t).id);
}, text);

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
    const call = await buildApps(page);
    // 業務フロー図を作る（「＋ MPD から業務フロー図を追加する」）
    await page.evaluate(() => { window.__mpdQueue.push('出張の申請から精算まで.html'); });
    await homeAddMenu(page, 'add-biz');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    const flowId = await page.evaluate(() => window.__test__.ui.systemId);
    await linkSteps(call, flowId);
    await page.evaluate(() => { const T = window.__test__; T.aiView.band = null; T.aiView.warn = null; T.goHome(); });
    // 01: 最初の画面の左の一覧の「業務フロー図」の段
    await page.hover('.sys-list .sys-item.biz');
    await shot(page, '01_最初の画面の業務フロー図の段');
    // 02: 業務フロー図の画面（取り込み直しの前）
    await page.setViewport({ width: 1600, height: 960 });
    await page.click('.sys-list .sys-item.biz');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    await page.evaluate(() => window.__test__.renderSystem());
    await page.click('#sys-zoom-fit');
    await shot(page, '02_業務フロー図の画面_取り込み直しの前');
    // 03: 工程の右のパネル（リンク先と元にした MPD の工程）
    await selectStepByText(page, '概算払いを処理する');
    await page.evaluate(() => document.querySelector('#sys-side .biz-src').scrollIntoView({ block: 'end' }));
    await shot(page, '03_工程の右のパネル_リンク先と元にしたMPDの工程');
    // 04: 取り込み直しの確認のウィンドウ（工程の名前の変更・削除・追加・並べ替えをした MPD）
    await page.evaluate(() => { window.__mpdQueue.push('出張の申請から精算まで_第2版.html'); window.__test__.selectStep(null); });
    await page.click('#toolbar [data-action="sys-biz-reimport"]');
    await page.waitForSelector('#dialog-root .modal');
    await shot(page, '04_取り込み直しの確認のウィンドウ');
    // 05: 取り込み直しの後（工程の id とリンク先を保つ）
    await page.click('#dialog-root [data-dlg="ok"]');
    await page.waitForFunction(() => /取り込み直しました/.test(document.querySelector('#toast').textContent));
    await page.click('#sys-zoom-fit');
    await shot(page, '05_業務フロー図の画面_取り込み直しの後', { toast: true });
    // 06: 元にした MPD
    await page.click('#sys-rail button[data-panel="source"]');
    await shot(page, '06_元にしたMPD');
    // 07: 履歴（MPD を取り込み直す前の状態）
    await page.click('#sys-rail button[data-panel="history"]');
    await shot(page, '07_履歴');
    // 08: 画面設計の側の一覧（編集の画面の右のパネルの「業務フロー図の工程」）
    await page.click('#sys-rail button[data-panel="swimlane"]');
    await selectStepByText(page, '出張の申請書を書く');
    await page.click('#sys-side [data-action="sys-ref-open"]');
    await page.waitForFunction(() => window.__test__.ui.view === 'editor');
    await page.evaluate(() => document.querySelector('#side-settings .biz-uses').scrollIntoView({ block: 'center' }));
    await shot(page, '08_画面設計の側の業務フロー図の工程');
    // 09: 工程から操作確認モード
    await page.click('#tb-home');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    await selectStepByText(page, '出張の申請書を書く');
    await page.click('#sys-side [data-action="sys-biz-walk"]');
    await page.waitForSelector('#walk-root');
    await shot(page, '09_工程から操作確認モード');
    await page.evaluate(() => window.__test__.endWalkthrough());
    // 10: ウィンドウの幅 1280（中の幅 1264）の業務フロー図
    await page.click('#tb-home');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    await page.setViewport({ width: 1264, height: 800 });
    await page.evaluate(() => window.__test__.renderSystem());
    await page.click('#sys-zoom-fit');
    console.log('ツールバーの幅（中の幅 1264）:', JSON.stringify(await page.evaluate(() => { const tb = document.querySelector('#toolbar'); return { client: tb.clientWidth, scroll: tb.scrollWidth }; })));
    await shot(page, '10_ウィンドウの幅1280_業務フロー図');
    // 11: 最初の画面（幅 1280）
    await page.evaluate(() => window.__test__.goHome());
    await shot(page, '11_ウィンドウの幅1280_最初の画面');
    // 12: AI の図の画像（get_view_image の flow・view "swimlane"）
    const r = await page.evaluate((id) => window.__test__.aiDispatch('get_view_image', { flow: id, view: 'swimlane' }, { session: 's-1', client: 'claude-code' }), flowId);
    if (!r.ok) throw new Error(`get_view_image: ${JSON.stringify(r.error)}`);
    console.log('get_view_image:', JSON.stringify(r.result));
    const img = await browser.newPage();
    await img.setViewport({ width: r.render.width, height: r.render.height });
    await img.setContent(r.render.html, { waitUntil: 'load' });
    await shot(img, '12_AIの図の画像');
    console.log('get_business_flow:', JSON.stringify(await call('get_business_flow', { flow: flowId })).slice(0, 400));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error('NG', e);
  process.exit(1);
});
