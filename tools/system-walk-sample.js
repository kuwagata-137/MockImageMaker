// v2.1.0 のシステム全体の操作確認モードの見本（架空の業務）と、アプリを headless の Chrome で開く処理。
// tools/shoot-app-system-walk.js（撮影）と tools/check-walk-html.js（操作確認用 HTML の確認）が使う。
// 見本は AI のツール（テスト用の窓口の aiDispatch）で組み立てる:
//   kintone   … アプリ「営業管理」（顧客管理・案件管理・日報）・「総務」（備品貸出）・（アプリ未登録）の「会議室予約」
//   Salesforce … アプリ「営業」（取引先・商談・ダッシュボード〔画面種別がホームの画面。アプリのホームに表示する〕）・「サポート」（ケース）
//   Claude で作るアプリ … アプリ「経費精算」（経費申請）
// 画面設計の画面には、ほかの画面へ移るボタン・リンクの文字（to）を入れる。備品貸出の［取引先を見る］は、kintone の範囲の外（Salesforce の取引先）へ移る。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const VERSION = HTML_NAME.replace(/^mock_v|\.html$/g, '');
const EMPTY = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// アプリ（[名前, システム]）
const APPS = [['営業管理', 'kintone'], ['総務', 'kintone'], ['営業', 'Salesforce'], ['サポート', 'Salesforce'], ['経費精算', 'Claude で作るアプリ']];
// 画面設計。cols は一覧の表の列、detail は 2 つ目の画面の名前、go は一覧の画面に置くほかの画面設計へのボタン（[ボタンの文字, 画面設計]）
const DESIGNS = [
  { name: '顧客管理', target: 'kintone', app: '営業管理', cols: ['顧客名', '担当者', '電話番号'], detail: '顧客の登録', go: [['案件を見る', '案件管理']] },
  { name: '案件管理', target: 'kintone', app: '営業管理', cols: ['案件名', '顧客名', '金額'], detail: '案件の詳細', go: [['日報を書く', '日報']] },
  { name: '日報', target: 'kintone', app: '営業管理', cols: ['日付', '書いた人', '訪問先'], detail: '日報の入力' },
  { name: '備品貸出', target: 'kintone', app: '総務', cols: ['備品名', '借りた人', '返す日'], detail: '貸出の申請', go: [['取引先を見る', '取引先']] },
  { name: '会議室予約', target: 'kintone', app: null, cols: ['会議室', '日時', '予約した人'], detail: '予約の入力' },
  { name: '取引先', target: 'Salesforce', app: '営業', cols: ['取引先名', '電話', '取引先 所有者'], detail: '取引先の詳細', go: [['商談を見る', '商談']], bandTabs: ['ホーム', '取引先', '商談', 'レポート'] },
  { name: '商談', target: 'Salesforce', app: '営業', cols: ['商談名', '取引先名', 'フェーズ'], detail: '商談の詳細', bandTabs: ['ホーム', '取引先', '商談', 'レポート'] },
  { name: 'ケース', target: 'Salesforce', app: 'サポート', cols: ['ケース番号', '件名', '状況'], detail: 'ケースの詳細' },
  { name: '経費申請', target: 'Claude で作るアプリ', app: '経費精算', cols: ['申請日', '金額', '状態'], detail: '申請の入力' },
];

// アプリ「営業」のダッシュボードの画面（大きな数字 3 つ・じょうご・棒グラフと、商談の一覧へのボタン）
const DASHBOARD_LAYOUT = { columns: 3, rows: [
  [{ type: 'graph', label: '今月の受注額', props: { chart: 'metric', samples: '今月の受注額, 1280', unit: '万円' } },
    { type: 'graph', label: '進行中の商談', props: { chart: 'metric', samples: '進行中の商談, 24', unit: '件' } },
    { type: 'graph', label: '受注率', props: { chart: 'metric', samples: '受注率, 32', unit: '%' } }],
  [{ type: 'graph', label: '段階ごとの商談の件数', props: { chart: 'funnel', samples: '見込み, 24\n提案, 16\n見積, 11\n交渉, 7\n受注, 4' } },
    { type: 'graph', label: '月ごとの受注額', span: 2, props: { chart: 'bar', samples: '8月, 210\n9月, 170\n10月, 240\n11月, 260', unit: '万円' } }],
  { align: 'right', parts: [{ type: 'button', label: '商談を見る', to: { design: '商談', screen: '一覧' } }] },
] };

// 一覧の画面（検索・表・新規登録のボタンとほかの画面設計へのボタン）と、2 つ目の画面（入力欄と［一覧に戻る］）の並べ方
function listLayout(d) {
  const buttons = [{ type: 'button', label: '新規登録', style: 'primary', to: d.detail }]
    .concat((d.go || []).map(([label, design]) => ({ type: 'button', label, to: { design, screen: '一覧' } })));
  return { columns: 2, rows: [
    [{ type: 'search' }],
    [{ type: 'table', label: `${d.name}の一覧`, tableKind: 'records', rows: 5, span: 2, props: { columns: d.cols } }],
    { align: 'right', parts: buttons },
  ] };
}
function detailLayout(d) {
  return { columns: 2, rows: [
    [{ item: d.cols[0] }, { item: d.cols[1] }],
    [{ item: d.cols[2] }],
    { align: 'right', parts: [{ type: 'button', label: '保存', style: 'primary', to: '一覧' }, { type: 'link', label: '一覧に戻る', to: '一覧' }] },
  ] };
}

// 見本を組み立てる。画面を全部作ってから、移動先（to）のあるアイテムを並べる（to に書けるのは、もうある画面だけ）
async function buildSample(page) {
  const call = async (tool, args) => {
    const r = await page.evaluate((t, a) => window.__test__.aiDispatch(t, a, { session: 's-1', client: 'claude-code' }), tool, args);
    if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
    return r.result;
  };
  for (const [name, target] of APPS) await call('create_system', { name, target });
  for (const d of DESIGNS) {
    await call('create_design', { name: d.name, target: d.target, ...(d.app ? { system: d.app } : {}), ...(d.bandTabs ? { bandTabs: d.bandTabs } : {}) });
    await call('edit_screen', { design: d.name, ops: [{ op: 'update', screen: '画面 1', name: '一覧' }] });
    await call('add_screen', { design: d.name, name: d.detail });
    await call('edit_items', { design: d.name, ops: d.cols.map((name) => ({ op: 'add', name, type: 'text1' })) }); // 表の列はデータベースの項目
  }
  for (const d of DESIGNS) {
    await call('layout_screen', { design: d.name, screen: '一覧', layout: listLayout(d) });
    await call('layout_screen', { design: d.name, screen: d.detail, layout: detailLayout(d) });
  }
  // アプリ「営業」のダッシュボード（v2.1.0 段階 4）: 画面種別がホームの画面 1 つ。アプリのホームに、この画面を表示する
  await call('create_design', { name: 'ダッシュボード', target: 'Salesforce', system: '営業' });
  await call('edit_screen', { design: 'ダッシュボード', ops: [{ op: 'update', screen: '画面 1', name: 'ダッシュボード', kind: 'home' }] });
  await call('layout_screen', { design: 'ダッシュボード', screen: 'ダッシュボード', layout: DASHBOARD_LAYOUT });
  // AI の紫の印とお知らせを片付けて、最初の画面に戻る
  await page.evaluate(() => { const T = window.__test__; T.aiView.cards.clear(); T.aiView.band = null; T.aiView.warn = null; T.goHome(); });
  return call;
}

// headless の Chrome の起動の設定（tools/shoot.js と同じプロファイル。ウィンドウを表示しない）
const launchOptions = () => ({
  headless: true,
  ...(process.env.MIM_CHROME_PATH ? { executablePath: process.env.MIM_CHROME_PATH } : { channel: 'chrome' }),
  userDataDir: process.env.MIM_CHROME_PROFILE || path.join(ROOT, '.devdata', 'chrome-profile'), // 2 つ同時に動かす時は、別のフォルダを環境変数で渡す
  args: ['--no-sandbox', '--proxy-server=direct://', '--proxy-bypass-list=*'],
});

// ページのエラーをログに出力し、数を数える（errors.length が 0 かを確かめに使う）
function watchErrors(page, errors) {
  page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('[page]', m.text()); } });
}

// アプリを空のデータで開き、見本を組み立てる
async function openSampleApp(browser, errors, viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument((data) => {
    window.__test__ = {};
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
  }, JSON.stringify(EMPTY));
  watchErrors(page, errors);
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  await buildSample(page);
  await sleep(100);
  return page;
}

// 操作確認用 HTML（__test__.buildWalkHtml）を作って .devdata/walk-html/ に書き、そのファイルの場所を返す。
// ファイルの名前は英字にする（Windows の Node で日本語の名前のファイルを消すと落ちることがあるため。消す時は existsSync＋unlinkSync）
async function writeWalkHtml(page, target) {
  const html = await page.evaluate((t) => window.__test__.buildWalkHtml(window.__test__.store.state, t), target);
  const dir = path.join(ROOT, '.devdata', 'walk-html');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${target}-walkthrough.html`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.writeFileSync(file, html, 'utf8');
  return file;
}

// 操作確認用 HTML を開く（前のデータが残らないように localStorage を空にする。__test__ は置かない〔ベンダーが開く時と同じ〕）
async function openWalkHtml(browser, file, errors, viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (_) { /* file: の保存領域が使えない時は何もしない */ } });
  watchErrors(page, errors);
  await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  await page.waitForSelector('#walk-root #wk-band .wk-where', { timeout: 10000 });
  await sleep(150);
  return page;
}

// ── 操作確認モードの中を押す・読む ──
// sel に当たる要素のうち、文字 text を含むもの（text が null なら最初のもの）の画面の上の四角
const rectOf = (page, sel, text = null) => page.evaluate((s, t) => {
  const el = [...document.querySelectorAll(s)].find((x) => t == null || x.textContent.includes(t));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
}, sel, text);
// 実際にマウスで押す（headless の Chrome の中で。ウィンドウは表示しない）
async function clickAt(page, sel, text = null) {
  const c = await rectOf(page, sel, text);
  if (!c) throw new Error(`押す所が見つからない: ${sel} ${text || ''}`);
  await page.mouse.click(c.x, c.y);
  await sleep(150);
  return c;
}
// 帯の今の状態（場所の文字・［← 戻る］の文字と押せるか・［⌂ ホーム画面に戻る］が押せるか・［操作確認を終了する］があるか・通知）
const bandState = (page) => page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const back = q('#wk-band [data-walk="back"]'), home = q('#wk-band [data-walk="home"]'), msg = q('#wk-msg');
  return {
    root: !!q('#walk-root'), where: q('#wk-band .wk-where') ? q('#wk-band .wk-where').textContent : null,
    back: back ? back.textContent : null, backOn: !!(back && !back.disabled), homeOn: !!(home && !home.disabled),
    end: !!q('#wk-band [data-walk="end"]'), msg: msg && !msg.hidden ? msg.textContent : '',
  };
});

module.exports = { ROOT, VERSION, sleep, launchOptions, watchErrors, openSampleApp, writeWalkHtml, openWalkHtml, rectOf, clickAt, bandState };
