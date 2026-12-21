// 使い方: node tools/shoot-app-walk-extras.js [出力先のフォルダ]
// v2.1.0 の受入検査の直しで追加した所（2026-12-17）を、kintone と Salesforce の見た目で、headless の Chrome で撮る（ウィンドウを表示しない）。
//   ① 操作確認モードの帯の「閲覧者」の選択欄（ビューポートの幅 1280 で、帯からはみ出さないか）
//   ② 編集の画面の札「表示対象：…」
//   ③ 右のパネルの「表示対象」の欄と、列ボタン（表の列のボタンの移動先と通知文）の欄
//   ④ 小さなウィンドウを 2 つの画面（一覧・詳細）から開いた時の背景
//   ⑤ ［新規］を表示しない　⑥ グラフの移動先と通知文　⑦ 編集移動先（右のパネルの欄と、鉛筆・［編集］を押した後の画面）
// 画像の名前は v<版>_追加_<番号>_<システム>_<場面>.png。見本は架空の業務（経費申請・担当者・課長）だけを使う。
// 帯からはみ出す・背景が開いた元と違う時は、ログに NG と書き、終了コード 1 で終わる。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');
const W = require('./system-walk-sample');

const OUT = path.resolve(process.argv[2] || path.join(W.ROOT, 'screenshots'));
const PKG = JSON.parse(fs.readFileSync(path.join(W.ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const OLD = '2026-10-01T00:00:00.000Z';
const fails = [];
const errors = [];

const screen = (id, name, kind, parts, extra = {}) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const go = (screenId) => ({ style: 'normal', action: '', to: 'screen', designId: '', screenId, url: '' });
const button = (id, label, x, y, props, extra = {}) => ({ id, type: 'button', x, y, w: 160, h: 40, no: null, label, props, ...extra });
const item = (id, name) => ({ id, name, type: 'text1', required: false, memo: '', props: {}, lookup: null, link: null });

// システム target の見本（アプリ 1 つ〔役割 担当者・課長〕・画面設計 1 つ）。一覧: レコード一覧（列ボタン［取り消し］）と［メモを書く］と課長だけの［承認する］。
// 詳細: 項目と［メモを書く］。メモの入力: 小さなウィンドウ（決めた背景は詳細）
function design(id, target, look) {
  const records = {
    id: `${id}-rec`, type: 'table', tableKind: 'records', x: 24, y: 168, w: 900, h: 160, no: 3, label: '申請の一覧',
    props: { columns: [{ id: 'c-name', ref: { itemId: 'i-name', name: '申請名' } }, { id: 'c-cancel', ref: { itemId: 'i-cancel', name: '取り消し' } }],
      colButtons: { 'c-cancel': { to: 'screen', designId: '', screenId: 's-memo', notice: '取り消しの理由を書いてください。' } } },
    view: { rows: 3, samples: { 'c-name': ['出張旅費', '消耗品', '会議費'], 'c-cancel': ['［取り消し］', '［取り消し］', '［取り消し］'] }, widths: {} },
  };
  const field = (pid, y) => ({ id: pid, type: 'text1', itemId: 'i-name', x: 24, y, w: 320, h: 64, no: null, labelPos: 'top', sample: '出張旅費' });
  // 詳細の画面の関連レコード一覧（並べて表示）。左は［新規］あり、右は［新規］を表示しない（props.noNew）
  const tiles = (pid, x, label, noNew) => ({
    id: pid, type: 'table', tableKind: 'related', x, y: 280, w: 360, h: 240, no: noNew ? 2 : 1, label,
    props: { display: 'tiles', db: { designId: id, name: '経費申請', free: false }, columns: [{ id: 'c-t1', ref: { itemId: 'i-name', name: '申請名' } }],
      cond: { from: { itemId: null, name: '' }, to: { itemId: null, name: '' } }, sort: '', perPage: '', limit: '', ...(noNew ? { noNew: true } : {}) },
    view: { rows: 2, samples: { 'c-t1': ['出張旅費', '消耗品'] }, widths: {} },
  });
  return {
    id, name: '経費申請', target, look, bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [],
    items: [item('i-name', '申請名'), item('i-cancel', '取り消し')],
    screens: [
      screen('s-list', '申請の一覧', 'list', [
        button('p-memo', 'メモを書く', 24, 104, go('s-memo'), { no: 1 }),
        button('p-ok', '承認する', 200, 104, go('s-det'), { no: 2, viewers: ['課長'] }),
        records,
      ]),
      screen('s-det', '申請の詳細', 'detail', [field('p-name', 104), button('p-memo2', 'メモを書く', 24, 200, go('s-memo')),
        tiles('p-tl-on', 24, '関連する申請', false), tiles('p-tl-off', 416, '関連する申請（［新規］なし）', true)], { editTo: 's-edit2' }),
      // 編集移動先（2026-12-17）: 編集の画面が 2 つあり、申請の詳細の鉛筆・［編集］は 2 つ目の「金額の訂正」へ移る
      screen('s-edit', '申請の編集', 'edit', [field('p-name4', 104)]),
      screen('s-edit2', '金額の訂正', 'edit', [field('p-name5', 104)]),
      screen('s-memo', 'メモの入力', 'other', [{ ...field('p-name3', 420), x: 344 }], { overlay: { under: 's-det', pos: 'center', foot: false } }),
      // グラフの移動先と通知文（2026-12-17）: 申請額の推移 → 申請の一覧・申請の件数 → 通知文だけ・部署ごとの申請額 → なし
      screen('s-dash', '申請の集計', 'other', [['p-g1', '申請額の推移', 24, go('s-list')], ['p-g2', '申請の件数', 432, { notice: '件数のレポートを開きました。' }], ['p-g3', '部署ごとの申請額', 840, {}]]
        .map(([gid, label, x, more]) => ({ id: gid, type: 'graph', x, y: 104, w: 384, h: 280, no: null, label,
          props: { chart: 'bar', byItem: '', byUnit: '', agg: 'sum', aggItem: '', samples: '4月, 120\n5月, 180\n6月, 150', unit: '万円', target: '', series: '', ...more } }))),
    ],
    mapPos: {}, processPos: {}, flowPos: {},
  };
}
const app = (id, target, designId) => ({
  id, name: '経費精算', target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds: [designId],
  roles: [{ id: `${id}-l1`, name: '担当者', memo: '' }, { id: `${id}-l2`, name: '課長', memo: '' }], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [],
});
const STATE = {
  schemaVersion: 4, settings: { customTargets: [], mapPos: {} },
  systems: [app('y-kt', 'kintone', 'd-kt'), app('y-sf', 'salesforce', 'd-sf')],
  designs: [design('d-kt', 'kintone', 'kintone'), design('d-sf', 'salesforce', 'salesforce')],
};

async function shot(page, name, clip = null) {
  await W.sleep(200);
  const file = path.join(OUT, `v${W.VERSION}_追加_${name}.png`);
  await page.screenshot({ path: file, ...(clip ? { clip } : {}) });
  console.log('saved', path.relative(W.ROOT, file));
}
const check = (ok, label, info = '') => { if (!ok) fails.push(label); console.log(`${ok ? 'OK' : 'NG'} ${label} ${info}`); };
const T = (page, fn, ...args) => page.evaluate(fn, ...args);
async function openEditor(page, designId, screenId, partId = null) {
  await T(page, (d, s, p) => { const t = window.__test__; t.openDesign(d); t.openScreen(s); if (p) t.selectPart(p); }, designId, screenId, partId);
  await W.sleep(200);
}
// 右のパネルの欄 sel（の見出し head を含む区切り）を見える所へ送り、その欄のまわりを撮る
async function shootPanel(page, sel, name, head = null) {
  await T(page, (s, h) => {
    const el = document.querySelector(s);
    const top = h ? [...document.querySelectorAll('#side-settings .pf-sub, #side-settings .field > span')].find((x) => x.textContent.includes(h)) : null;
    // 右のパネル（#side-settings。スクロールする箱）だけを送る（scrollIntoView は、ページ全体もずらすため使わない）
    const box = document.querySelector('#side-settings');
    if (el) box.scrollTop += (top || el).getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
  }, sel, head);
  await W.sleep(200);
  // 右のパネルの見えている所を撮る（上のアイテム一覧を写さない）
  const clip = await T(page, (s) => {
    if (!document.querySelector(s)) return null;
    const r = document.querySelector('#side-settings').getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: Math.min(r.bottom, 800) - r.top };
  }, sel);
  check(!!clip, `${name} の欄がある`);
  if (clip) await shot(page, name, clip);
}
async function startWalk(page) {
  await T(page, () => window.__test__.runCommand('startWalkthrough'));
  await page.waitForSelector('#walk-root #wk-stage .screen');
  await W.sleep(200);
}
async function endWalk(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#walk-root'));
}
// 帯の中で、閲覧者の選択欄と［操作確認を終了する］が帯の右の端からはみ出さないか
async function checkBand(page, label) {
  const m = await T(page, () => {
    const band = document.querySelector('#wk-band').getBoundingClientRect();
    const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return Math.round(r.right); };
    return { band: Math.round(band.right), viewer: box('#wk-band .wk-viewer'), end: box('#wk-band [data-walk="end"]') };
  });
  check(m.viewer != null && m.viewer <= m.band && m.end <= m.band, `${label} 帯の閲覧者と終了のボタンが帯に収まる`, JSON.stringify(m));
}
const underText = (page) => T(page, () => (document.querySelector('#wk-stage .sc-under') || { textContent: '' }).textContent);

async function shootSystem(page, label, designId, recId) {
  // ② 編集の画面の札・③ 右のパネルの表示対象の欄
  await openEditor(page, designId, 's-list', 'p-ok');
  await shot(page, `${label}_01_編集の画面の表示対象の札`);
  await shootPanel(page, '#side-settings [data-vw]', `${label}_02_右のパネルの表示対象の欄`, '表示対象');
  // ③ 列ボタンの欄
  await openEditor(page, designId, 's-list', recId);
  await shootPanel(page, '#side-settings [data-mt="colbtn"]', `${label}_03_右のパネルの列ボタンの欄`, '列ボタン');
  // ① 帯の閲覧者（全員と課長以外を選んだ時）
  await openEditor(page, designId, 's-list');
  await startWalk(page);
  await checkBand(page, `${label} 全員`);
  await shot(page, `${label}_04_操作確認の帯の閲覧者_全員`);
  await page.select('#wk-band [data-walk-viewer]', '担当者');
  await W.sleep(200);
  const hidden = await T(page, () => !document.querySelector('#wk-stage .part[data-part-id="p-ok"]'));
  check(hidden, `${label} 担当者を選ぶと［承認する］を表示しない`);
  await checkBand(page, `${label} 担当者`);
  await shot(page, `${label}_05_操作確認の帯の閲覧者_担当者`);
  await page.select('#wk-band [data-walk-viewer]', '');
  // ④ 一覧から開いた小さなウィンドウ
  await W.clickAt(page, '#wk-stage .part.wk-go', 'メモを書く');
  check(/一覧の|出張旅費/.test(await underText(page)) && !!(await T(page, () => document.querySelector('#wk-stage .sc-under .ptable, #wk-stage .sc-under table'))), `${label} 一覧から開いた時の背景が一覧`);
  await shot(page, `${label}_06_小さなウィンドウの背景_一覧から開いた`);
  await W.clickAt(page, '#wk-band [data-walk="back"]');
  // ④ 詳細から開いた小さなウィンドウ
  await T(page, () => window.__test__.walkGoTo({ designId: window.__test__.walkAtOf().designId, screenId: 's-det' }));
  await W.sleep(200);
  await W.clickAt(page, '#wk-stage .part.wk-go', 'メモを書く');
  check(!(await T(page, () => document.querySelector('#wk-stage .sc-under table'))), `${label} 詳細から開いた時の背景が詳細`);
  await shot(page, `${label}_07_小さなウィンドウの背景_詳細から開いた`);
  await endWalk(page);
  // ⑤ ［新規］を表示しない（関連レコード一覧の並べて表示）: 編集の画面の見出しと、右のパネルのチェック
  await openEditor(page, designId, 's-det', 'p-tl-off');
  const heads = await T(page, () => ['p-tl-on', 'p-tl-off'].map((id) => !!document.querySelector(`#stage .part[data-part-id="${id}"] .ptl-new`)));
  check(heads[0] && !heads[1], `${label} ［新規］を表示しない並べて表示の見出しに［新規］がない`, JSON.stringify(heads));
  await shot(page, `${label}_08_［新規］を表示しない_編集の画面`);
  await shootPanel(page, '#side-settings [data-pf="props.noNew"]', `${label}_09_［新規］を表示しない_右のパネル`, '表示のしかた');
  // ⑥ グラフの移動先と通知文: 右のパネルの欄と、操作確認モードの押せる印（移動先か通知文のあるグラフだけ）
  await openEditor(page, designId, 's-dash', 'p-g1');
  await shootPanel(page, '#side-settings [data-pf="props.to"]', `${label}_10_グラフの移動先と通知文_右のパネル`, '移動先');
  await startWalk(page);
  const marks = await T(page, () => ['p-g1', 'p-g2', 'p-g3'].map((id) => document.querySelector(`#wk-stage .part[data-part-id="${id}"]`).classList.contains('wk-go')));
  check(marks.join() === 'true,true,false', `${label} 移動先か通知文のあるグラフだけに押せる印`, JSON.stringify(marks));
  await shot(page, `${label}_11_グラフの押せる印_操作確認`);
  await W.clickAt(page, '#wk-stage .part.wk-go', '申請額の推移');
  check(/画面「申請の一覧」/.test(await T(page, () => document.querySelector('#wk-band .wk-where').textContent)), `${label} グラフを押すと申請の一覧へ移る`);
  await endWalk(page);
  // ⑦ 編集移動先: 右のパネルの欄と、詳細の画面の鉛筆（Salesforce は［編集］）を押した後の画面
  await openEditor(page, designId, 's-det');
  await shootPanel(page, '#side-settings [data-field="screen-edit-to"]', `${label}_12_編集移動先_右のパネル`, '編集移動先');
  await startWalk(page);
  await W.clickAt(page, label === 'kintone' ? '#wk-stage .wkk-edit' : '#wk-stage .wsf-std .wsf-btn');
  check(/画面「金額の訂正」/.test(await T(page, () => document.querySelector('#wk-band .wk-where').textContent)), `${label} 鉛筆・［編集］を押すと編集移動先の画面へ移る`);
  await shot(page, `${label}_13_編集移動先_操作確認`);
  await endWalk(page);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch(W.launchOptions());
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.evaluateOnNewDocument((data) => { window.__test__ = {}; localStorage.clear(); localStorage.setItem('mockimagemaker.v1', data); }, JSON.stringify(STATE));
    W.watchErrors(page, errors);
    await page.goto(pathToFileURL(path.join(W.ROOT, HTML_NAME)).href, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__test__ && window.__test__.ready);
    await shootSystem(page, 'kintone', 'd-kt', 'd-kt-rec');
    await shootSystem(page, 'Salesforce', 'd-sf', 'd-sf-rec');
  } finally {
    await browser.close();
  }
  if (errors.length) fails.push(`ページのエラー ${errors.length} 件`);
  console.log(fails.length ? `NG ${fails.length} 件: ${fails.join('・')}` : 'OK 全部の確かめが合った');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('NG', e);
  process.exit(1);
});
