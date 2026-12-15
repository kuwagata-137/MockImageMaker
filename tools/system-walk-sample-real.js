// v2.1.0 の受入検査の筋書き（v2.1.0_開発計画.md の 14 章の S1〜S7）を確かめる見本（架空の業務）。
// ユーザーの実際の画面設計の形を、名前だけ架空にして全部入れる: 詳細の画面が 2 つある画面設計（2 種類のレコード）・名前が「〇〇確認」の詳細の画面・
// ステータスの操作（条件で 2 つに分かれる［申請する］・課長と部長の［承認する］・最後の承認の後に開く画面〔操作の after〕）・ツリーで選んで分かれる申請・
// テーブルの行から内訳・タブ・見た目が標準の画面設計・小さなウィンドウ・「前の画面に戻る」の［キャンセル］・スマホの画面・タブの多い Salesforce のアプリ。
// 14 章の「追加」の形（行の値ごとに開く画面・タイル・操作する人と条件の言葉のルート）は system-walk-sample-real-kintone-branches.js、
// Salesforce の製品の［新規］［編集］で開く画面は、取引先の画面設計に入れた。
// 移り先の欄（routes・rowTo・tabTargets・lineTargets・tileTargets・操作の after・移動先 'back'）は props に直接書く（右のパネルと AI のツールは作っている途中のため）。
// 保存データの形（データの形の版 4）で組み立て、localStorage から読み込ませる。id を固定し、試験の手で書いた期待値（画面の名前）と照らし合わせる。
// 使うもの: test/walk-scenarios*.test.js・test/walk-unmarked-press.test.js・.devdata/scenarios/shoot-scenarios.js
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const K = require('./system-walk-sample-real-kintone');
const KB = require('./system-walk-sample-real-kintone-branches');
const SF = require('./system-walk-sample-real-salesforce');
const { STAMP } = require('./system-walk-sample-real-parts');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const VERSION = HTML_NAME.replace(/^mock_v|\.html$/g, '');
const STORAGE_KEY = 'mockimagemaker.v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// アプリ（kintone のスペース・Salesforce のアプリ）。並びの順が、ホーム画面とアプリケーションランチャーの並び
const app = (id, name, target, designIds) => ({
  id, name, description: '', target, createdAt: STAMP, updatedAt: STAMP, trashedAt: null, designIds,
  roles: [], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [], flowPos: {}, mapPos: {},
});
const APPS = [
  app('y-k-apply', '申請管理', 'kintone', ['d-apply', 'd-preq', 'd-partner', 'd-expense']),
  app('y-k-budget', '経理', 'kintone', ['d-budget']),
  app('y-k-general', '総務', 'kintone', ['d-goods', 'd-desk']),
  app('y-k-works', '工事管理', 'kintone', ['d-notice']),
  app('y-s-sales', '営業', 'salesforce', ['d-sf-dash', 'd-sf-opp', 'd-sf-acc']),
  app('y-s-service', 'サービス', 'salesforce', ['d-sf-case', 'd-sf-kb']),
  app('y-s-all', '総合管理', 'salesforce', SF.GENERAL_IDS),
];

// 見本の保存データ（毎回、新しい写しを返す）。会議室予約は kintone の（アプリ未登録）の画面設計
function buildRealState() {
  const designs = [...K.designs(), ...KB.designs(), ...SF.designs()];
  return JSON.parse(JSON.stringify({ schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: APPS, designs }));
}
// システムごとの、範囲の画面設計の id（試験で、全部の画面を回る時に使う）
const TARGET_DESIGNS = { kintone: [...K.IDS, ...KB.IDS], salesforce: SF.IDS };

// headless の Chrome の起動の設定（ウィンドウを表示しない）。プロファイルは profileDir
const launchOptions = (profileDir) => ({
  headless: true,
  ...(process.env.MIM_CHROME_PATH ? { executablePath: process.env.MIM_CHROME_PATH } : { channel: 'chrome' }),
  userDataDir: profileDir,
  args: ['--no-sandbox', '--proxy-server=direct://', '--proxy-bypass-list=*'],
});

// アプリを、見本の保存データで開く（テスト用の窓口 window.__test__ を置く）。errors にページのエラーを集める
async function openRealApp(browser, { viewport, errors }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument((key, data) => {
    window.__test__ = {};
    localStorage.clear();
    localStorage.setItem(key, data);
  }, STORAGE_KEY, JSON.stringify(buildRealState()));
  page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('[page]', m.text()); } });
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}

module.exports = {
  ROOT, VERSION, STORAGE_KEY, sleep, buildRealState, TARGET_DESIGNS, GENERAL_NAMES: SF.GENERAL_NAMES, launchOptions, openRealApp,
};
