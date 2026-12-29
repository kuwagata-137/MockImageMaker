// 使い方: node tools/shoot-app-data-location.js [出力先のフォルダ]
// データの保存先のウィンドウ（2026-12-21・v2.1.0 の計画外の追加。「ファイル > データの保存先…」）を、headless の Chrome で撮る（ウィンドウを表示しない。幅 1280）。
// main の窓口（preload.js の dataLocationAPI）は身代わりで、保存先の場所は架空のもの（\\server\share\…）。
//  1 既定の場所のウィンドウ ／ 2 データを移す（確認のウィンドウ）／ 3 コピーしている途中 ／ 4 ネットワークの共有フォルダを使っている時のウィンドウ ／ 5 データの保存先を切り替える ／
//  6 ネットワークの共有フォルダから既定の場所へ移す（元のフォルダのデータは残す。質問 q210 の答え）
//  7 フォルダの構成を変えるボタン ／ 8 1 段上のフォルダへ移す ／ 9 1 段上のフォルダへ移せない理由と、AI の出力の保存先に接続できない時 ／ 10 AI の出力の保存先を変更する ／
//  11 出力ファイルを整理する（閉じた一覧）／ 12 同じ一覧を開いた形 ／ 13 整理の結果（v2.2.2。質問 q219）
//  14 旧版の件数とボタン ／ 15 旧版を削除する（フォルダを選んだ形）／ 16 削除の結果（v2.3.0 段階 5。--only=old で、この 3 つだけを撮る）
// 画像の名前は v<版>_データの保存先_<番号>_<場面>.png。Chrome のプロファイルは作業フォルダの .devdata/chrome-profile に置く（tools/shoot.js と同じ）。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const VERSION = HTML_NAME.replace(/^mock_v|\.html$/g, '');
const OUT = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(ROOT, 'screenshots'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;
const DEFAULT_DIR = 'C:\\Users\\（ユーザー名）\\AppData\\Roaming\\MockImageMaker\\data';
const SHARE_DIR = '\\\\server\\share\\共有データ\\モックイメージメーカー';

async function shot(page, name) {
  await sleep(150);
  const file = path.join(OUT, `v${VERSION}_データの保存先_${name}.png`);
  await page.screenshot({ path: file });
  console.log('saved', file);
}

// 身代わりの窓口を入れて開く。scene.info は今の保存先、scene.choice は選んだ保存先
async function openApp(browser, scene) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluateOnNewDocument((s) => {
    window.__test__ = {};
    localStorage.clear();
    window.dataLocationAPI = {
      info: async () => s.info,
      choose: async () => s.choice,
      chooseAi: async () => s.aiChoice,
      organizePlan: async () => s.organizePlan,
      organize: async () => s.organized,
      oldPlan: async () => s.oldPlan,
      removeOld: async () => s.oldRemoved,
      onProgress: (cb) => { window.__dlProgress = cb; },
      apply: () => new Promise(() => { window.__dlProgress({ done: 48, total: 132, bytes: 21 * 1024 * 1024, totalBytes: 58 * 1024 * 1024 }); }), // コピーしている途中のまま止める
    };
  }, scene);
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href);
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}

const INFO_DEFAULT = { ok: true, dir: DEFAULT_DIR, isDefault: true, defaultDir: DEFAULT_DIR, network: false, designsBytes: 3.4 * MB, materials: { files: 128, bytes: 54 * MB }, total: { files: 132, bytes: 58 * MB } };
const INFO_SHARE = { ...INFO_DEFAULT, dir: SHARE_DIR, isDefault: false, network: true };

// v2.2.2 の 3 つのボタンの場面。1 段深いフォルダに、AI の出力が直下に並んでいる共有フォルダ
const DEEP_DIR = `${SHARE_DIR.replace(/[^\\]+$/, '')}画面設計のデータ\\モックイメージメーカー`;
const PARENT_DIR = DEEP_DIR.replace(/\\[^\\]+$/, '');
const AI_INSIDE = { dir: `${DEEP_DIR}\\AI の出力`, files: 312, bytes: 1240 * MB, custom: false, unreachable: false, loose: 311 };
const INFO_DEEP = { ...INFO_SHARE, dir: DEEP_DIR, total: { files: 444, bytes: 1298 * MB }, ai: AI_INSIDE, up: { show: true, ok: true, reason: '', target: PARENT_DIR } };
const INFO_BLOCKED = {
  ...INFO_DEEP,
  ai: { ...AI_INSIDE, dir: '\\\\server\\share\\共有データ\\AI の出力', files: 0, bytes: 0, custom: true, unreachable: true, loose: 0 },
  up: { ...INFO_DEEP.up, ok: false, reason: `1 段上のフォルダ（${PARENT_DIR}）に、モックイメージメーカーの物でないファイルかフォルダがあるため、移せません（会議資料.xlsx、打合せメモ）。` },
};
const AI_CHOICE = { ok: true, target: '\\\\server\\share\\共有データ\\AI の出力', isDefault: false, from: AI_INSIDE.dir, fromUnreachable: false, files: 312, bytes: 1240 * MB, removesOld: false, network: true };
// 番号違いの出力 count 個の一覧（古い順。最後が最新版）
const series = (folder, base, ext, count) => Array.from({ length: count }, (_, i) => {
  const latest = i === count - 1;
  const from = i ? `${base} (${i + 1}).${ext}` : `${base}.${ext}`;
  return { from, to: latest ? `${folder}\\${base}.${ext}` : `${folder}\\旧版\\${base}_202612${String(i % 28 + 1).padStart(2, '0')}-1030${String(i % 60).padStart(2, '0')}.${ext}`, latest };
});
const ORGANIZE_PLAN = {
  ok: true, root: AI_INSIDE.dir,
  folders: [
    { folder: 'kintone_顧客管理', files: [...series('kintone_顧客管理', '顧客台帳', 'html', 4), ...series('kintone_顧客管理', '顧客台帳', 'pdf', 3), ...series('kintone_顧客管理', '顧客管理_アプリ設計書', 'pdf', 2)] },
    { folder: 'kintone_備品貸出', files: series('kintone_備品貸出', '貸出申請', 'html', 38) },
    { folder: 'kintone_アプリ未登録', files: series('kintone_アプリ未登録', '訪問メモ', 'pdf', 1) },
    { folder: 'Salesforce_システム全体', files: series('Salesforce_システム全体', 'Salesforce_操作確認', 'html', 29) },
  ],
  left: [{ name: '打合せメモ.txt', reason: '名前が一致する画面設計・アプリ・システムが、今のデータにないため、判別できません' },
    { name: '申請.pdf', reason: '同じ名前の別の画面設計かアプリの出力の可能性があり、判別できません' }],
};
const ORGANIZED = { ok: true, latest: 5, old: 71, failed: [{ name: '貸出申請 (38).html', reason: 'ほかのアプリで開かれているか、移す権限がないため、移せませんでした' }] };

// 「旧版」の一覧（v2.3.0 段階 5）
const oldFiles = (base, ext, count, size) => Array.from({ length: count }, (_, i) => ({ name: `${base}_202612${String(28 - i % 28).padStart(2, '0')}-1030${String(i % 60).padStart(2, '0')}.${ext}`, size: size * MB, mtimeMs: Date.UTC(2026, 11, 28 - i % 28, 1, 30) }));
const OLD_PLAN = { ok: true, root: PARENT_DIR, folders: [
  { folder: 'kintone_顧客管理', files: [...oldFiles('顧客台帳', 'html', 3, 4.2), ...oldFiles('顧客管理_アプリ設計書', 'pdf', 2, 9.5)], others: 1 },
  { folder: 'kintone_備品貸出', files: oldFiles('貸出申請', 'html', 37, 3.1), others: 0 },
  { folder: 'Salesforce_システム全体', files: oldFiles('Salesforce_操作確認', 'html', 28, 12.4), others: 0 },
] };
const allOld = OLD_PLAN.folders.flatMap((f) => f.files);
const INFO_OLD = { ...INFO_SHARE, dir: PARENT_DIR, total: { files: 444, bytes: 1298 * MB }, ai: { ...AI_INSIDE, dir: PARENT_DIR, loose: 0, inbox: `${PARENT_DIR}\\AI の出力`, old: { files: allOld.length, bytes: allOld.reduce((n, f) => n + f.size, 0) } } };
const OLD_REMOVED = { ok: true, files: 41, bytes: 145 * MB, failed: [{ name: 'kintone_備品貸出\\旧版\\貸出申請_20261228-103000.html', reason: '削除できませんでした（ほかのアプリが使用しています）' }] };
async function shootOldScenes(browser) {
  const page = await openWindow(browser, INFO_OLD);
  await shot(page, '14_旧版の件数とボタン');
  await page.click('#dialog-root [data-dl-old]');
  await waitTitle(page, '旧版を削除する');
  await page.click('#dialog-root .dl-list summary');
  for (const n of [1, 2]) await page.click(`#dialog-root .dl-list details:nth-child(${n}) [data-old-folder]`);
  await shot(page, '15_旧版を削除する');
  await page.click('#dialog-root [data-dlg="ok"]');
  await waitTitle(page, '削除の結果');
  await shot(page, '16_削除の結果');
  await page.close();
}

async function openWindow(browser, info) {
  const page = await openApp(browser, { info, aiChoice: AI_CHOICE, organizePlan: ORGANIZE_PLAN, organized: ORGANIZED, oldPlan: OLD_PLAN, oldRemoved: OLD_REMOVED });
  await page.evaluate(() => window.__test__.runCommand('dataLocation'));
  await page.waitForSelector('#dialog-root .dl-buttons');
  return page;
}
const waitTitle = (page, title) => page.waitForFunction((t) => (document.querySelector('#dialog-root .modal h2') || {}).textContent === t, {}, title);

async function shootFolderScenes(browser) {
  let page = await openWindow(browser, INFO_DEEP);
  await shot(page, '7_フォルダの構成を変えるボタン');
  await page.click('#dialog-root [data-dl-up]');
  await waitTitle(page, 'データを 1 段上のフォルダへ移す');
  await shot(page, '8_1段上のフォルダへ移す');
  await page.close();
  page = await openWindow(browser, INFO_BLOCKED);
  await shot(page, '9_1段上のフォルダへ移せない理由');
  await page.close();
  page = await openWindow(browser, INFO_DEEP);
  await page.click('#dialog-root [data-dl-organize]');
  await waitTitle(page, '出力ファイルを整理する');
  await shot(page, '11_出力ファイルを整理する');
  await page.click('#dialog-root .dl-list summary');
  await shot(page, '12_出力ファイルを整理する_開いた一覧');
  await page.click('#dialog-root [data-dlg="ok"]');
  await waitTitle(page, '整理の結果');
  await shot(page, '13_整理の結果');
  await page.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    headless: true,
    ...(process.env.MIM_CHROME_PATH ? { executablePath: process.env.MIM_CHROME_PATH } : { channel: 'chrome' }),
    userDataDir: path.join(ROOT, '.devdata', 'chrome-profile'),
    args: ['--no-sandbox', '--proxy-server=direct://', '--proxy-bypass-list=*'],
  });
  try {
    await shootOldScenes(browser);
    if (process.argv.includes('--only=old')) return;
    let page = await openApp(browser, { info: INFO_DEFAULT, choice: { ok: true, target: SHARE_DIR, hasData: false, network: true, makesFolder: true } });
    await page.evaluate(() => window.__test__.runCommand('dataLocation'));
    await page.waitForSelector('#dialog-root [data-dl="choose"]');
    await shot(page, '1_既定の場所');
    await page.click('#dialog-root [data-dl="choose"]');
    await page.waitForFunction(() => /データを移す/.test((document.querySelector('#dialog-root .modal h2') || {}).textContent || ''));
    await shot(page, '2_データを移す');
    await page.click('#dialog-root [data-dlg="ok"]');
    await page.waitForFunction(() => /コピーしています/.test((document.querySelector('#dl-progress') || {}).textContent || ''));
    await shot(page, '3_コピーしている途中');
    await page.close();
    page = await openApp(browser, { info: INFO_SHARE, choice: { ok: true, target: 'D:\\業務データ\\モックイメージメーカー', hasData: true, network: false } });
    await page.evaluate(() => window.__test__.runCommand('dataLocation'));
    await page.waitForSelector('#dialog-root [data-dl="default"]');
    await shot(page, '4_ネットワークの共有フォルダ');
    await page.click('#dialog-root [data-dl="choose"]');
    await page.waitForFunction(() => /切り替える/.test((document.querySelector('#dialog-root .modal h2') || {}).textContent || ''));
    await shot(page, '5_データの保存先を切り替える');
    await page.close();
    page = await openApp(browser, { info: INFO_SHARE, choice: { ok: true, target: DEFAULT_DIR, hasData: false, network: false } });
    await page.evaluate(() => window.__test__.runCommand('dataLocation'));
    await page.waitForSelector('#dialog-root [data-dl="default"]');
    await page.click('#dialog-root [data-dl="default"]');
    await page.waitForFunction(() => /データを移す/.test((document.querySelector('#dialog-root .modal h2') || {}).textContent || ''));
    await shot(page, '6_共有フォルダから移す');
    await page.close();
    await shootFolderScenes(browser);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
