// 使い方: node tools/shoot-app-data-location.js [出力先のフォルダ]
// データの保存先のウィンドウ（2026-12-21・v2.1.0 の計画外の追加。「ファイル > データの保存先…」）を、headless の Chrome で撮る（ウィンドウを表示しない。幅 1280）。
// main の窓口（preload.js の dataLocationAPI）は身代わりで、保存先の場所は架空のもの（\\server\share\…）。
//  1 既定の場所のウィンドウ ／ 2 データを移す（確認のウィンドウ）／ 3 コピーしている途中 ／ 4 ネットワークの共有フォルダを使っている時のウィンドウ ／ 5 データの保存先を切り替える ／
//  6 ネットワークの共有フォルダから既定の場所へ移す（元のフォルダのデータは残す。質問 q210 の答え）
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
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'screenshots'));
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

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    headless: true,
    ...(process.env.MIM_CHROME_PATH ? { executablePath: process.env.MIM_CHROME_PATH } : { channel: 'chrome' }),
    userDataDir: path.join(ROOT, '.devdata', 'chrome-profile'),
    args: ['--no-sandbox', '--proxy-server=direct://', '--proxy-bypass-list=*'],
  });
  try {
    let page = await openApp(browser, { info: INFO_DEFAULT, choice: { ok: true, target: SHARE_DIR, hasData: false, network: true } });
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
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
