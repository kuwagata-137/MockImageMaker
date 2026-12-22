// 全体検索・画面設計点検・保存状態表示（v2.2.0 段階 4）の場面。tools/shoot-app.js の --only=search から動かす。画像は「v2.2.0_段階4_…」の名前で保存する。
// jsdom では確かめられない、上の帯とツールバーのはみ出し・文字の重なり・開いた先でアイテムが見える位置・フォーカスを、本物のキーとマウスの操作で確かめて OK / NG を出す。
// 見本は test/fixtures/other-screens-state.json（架空の出張管理）と、この中で作る架空の備品管理。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const checkFix = require('./shoot-app-check-fix');

const STATE = path.resolve(__dirname, '..', 'test', 'fixtures', 'other-screens-state.json');
const LONG_NAME = '情報システム部門の備品とソフトウェアの利用権を管理するための画面設計（令和 9 年度の見直し案）';
const SIZES = [[1264, 735, 0.65], [1584, 895, 0.85]]; // 枠を含めて 1280 × 800・1600 × 960 のウィンドウの中身
const check = (ok, label, detail) => console.log(`${ok ? 'OK' : 'NG'} ${label}`, detail === undefined ? '' : JSON.stringify(detail));

const part = (id, type, x, y, label, props = {}, extra = {}) => ({ id, type, x, y, w: 200, h: type === 'heading' ? 32 : 40, no: null, label, labelPos: 'top', sample: '', placeholder: '', props, ...extra });
const move = (props = {}) => ({ style: 'primary', action: '', to: '', designId: '', screenId: '', url: '', ...props });
const field = (id, itemId, no, x, y) => ({ id, type: 'text1', itemId, x, y, w: 400, h: 64, no, labelPos: 'top' });
const item = (id, name, type = 'text1') => ({ id, name, type, required: false, memo: '', props: { maxLen: '', initial: '' }, lookup: null, link: null });
// 点検で見つかる所のある画面設計。2 つ目の画面は縦に長く、下のアイテムは開いた時に見えない
function checkDesign() {
  const scr = (id, name, height, parts) => ({ id, name, device: 'pc', width: 1280, height, showHeader: true, tablePos: 'right', callouts: [], parts });
  return {
    id: 'd-bihin', name: LONG_NAME, target: 'kintone', description: '', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', trashedAt: null, revisions: [], mapPos: {},
    items: [item('i-name', '品名'), item('i-no', '管理番号'), item('i-date', '廃棄予定日', 'date'), item('i-memo', '項目名')],
    screens: [
      scr('s-list', '備品の一覧', 800, [part('b-new', 'button', 1000, 80, '新しい備品を登録する', move({ to: 'screen', screenId: 's-new' })), part('l-rule', 'link', 24, 80, '備品管理規程を見る', move())]),
      scr('s-new', '備品の登録', 2400, [part('h-1', 'heading', 24, 64, '基本情報'), field('p-name', 'i-name', 1, 24, 120), field('p-no', 'i-no', 2, 24, 200),
        part('h-2', 'heading', 24, 2100, '廃棄の手続き'), field('p-memo', 'i-memo', 3, 24, 2150), part('b-del', 'button', 900, 2280, '廃棄を申請する', move())]),
    ],
  };
}
// 0 件になる画面設計
const cleanDesign = () => ({ ...checkDesign(), id: 'd-clean', name: '備品の棚卸し', target: 'claude', items: [item('i-c', '棚番号')], screens: [{ ...checkDesign().screens[0], id: 's-c', parts: [field('p-c', 'i-c', 1, 24, 80)] }] });
function sampleState() {
  const { biz } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  biz.designs.push(checkDesign(), cleanDesign(), checkFix.lendDesign(), checkFix.kindDesign());
  return biz;
}

async function openPage(browser, { ROOT, HTML_NAME }, [width, height], state, { desk = true, file = null } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((data, isDesk) => {
    window.__test__ = {};
    window.__xp = [];
    if (isDesk) {
      window.aiSidebarAPI = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} };
      window.aiAPI = { onRequest() {}, onStatus: (cb) => { window.__aiStatus = cb; }, ready() {} };
      window.materialsAPI = { available: true, sweep: async () => ({ ok: true }) };
      window.exportAPI = { saveHtml: async (p) => { window.__xp.push(p); return { ok: true, path: 'a.html' }; } };
    }
    if (!data) return;
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
  }, state ? JSON.stringify(state) : null, desk);
  await page.goto(pathToFileURL(file || path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}
// 上の帯の重なりとはみ出し・ツールバーのはみ出しと空き（room）を測る
const frameOf = (page) => page.evaluate(() => {
  const top = document.querySelector('.ui-top');
  const box = (sel) => { const e = top.querySelector(sel); const r = e && e.getBoundingClientRect(); return r && r.width ? [Math.round(r.left), Math.round(r.right)] : null; };
  const list = ['.brand', '.brand-design', '.brand-ver', '#save-state', '.ui-search', '.search', '#ai-chip', '#ais-toggle', '.home-seg', '.ui-btn.main'].map((s) => [s, box(s)]).filter(([, b]) => b).sort((a, b) => a[1][0] - b[1][0]);
  const bar = document.querySelector('#toolbar');
  const gap = bar && bar.querySelector('.spacer');
  return {
    zoom: window.__test__.ui.view === 'editor' ? window.__test__.ui.zoom : null, bar: bar ? bar.scrollWidth - bar.clientWidth : 0, room: gap ? Math.round(gap.getBoundingClientRect().width) : null,
    top: top.scrollWidth - top.clientWidth, overlap: list.some(([, b], i) => i > 0 && b[0] < list[i - 1][1][1]), inside: list.every(([, b]) => b[1] <= innerWidth), parts: Object.fromEntries(list),
  };
});
const frameOk = (m, min = 0) => m.bar <= 0 && m.top <= 0 && !m.overlap && m.inside && (m.zoom === null || m.zoom >= min);
const textOf = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());
// 選んだアイテムが、画面設計の欄の見える所にあるか
const partShown = (page) => page.evaluate(() => {
  const T = window.__test__;
  const e = document.querySelector(`#stage .screen .part[data-part-id="${T.ui.partId}"]`);
  if (!e) return { part: T.ui.partId, shown: false };
  const [r, w] = [e.getBoundingClientRect(), document.querySelector('#canvas-wrap').getBoundingClientRect()];
  return { part: T.ui.partId, zoom: T.ui.zoom, shown: r.top >= w.top && r.bottom <= w.bottom && r.left >= w.left && r.right <= w.right };
});
const ctrlK = async (page) => { await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); };
const openDesign = (page, id) => page.evaluate((x) => window.__test__.openDesign(x), id);
const editMemo = (page, memo) => page.evaluate((v) => window.__test__.actions.updatePart('d-bihin', 's-list', 'l-rule', { memo: v }), memo);

async function shootTopBars(page, snap, min, w) {
  await snap('最初の画面');
  let m = await frameOf(page);
  check(frameOk(m), `${w}: 最初の画面の上の帯`, m);
  await page.click('[data-action="home-map"]');
  m = await frameOf(page);
  check(frameOk(m), `${w}: 最初の画面の関連図の上の帯`, m);
  await snap('最初の画面の関連図');
  await page.click('[data-action="home-cards"]');
  await openDesign(page, 'd-bihin');
  await editMemo(page, '変更');
  m = await frameOf(page);
  check(frameOk(m, min) && /^保存済み [0-9:]{5}$/.test(await textOf(page, '#save-state')), `${w}: 編集の画面（長い名前・保存済み）`, m);
  await snap('編集の画面_長い名前');
  await page.evaluate(() => window.__aiStatus({ clients: [{ session: 'a', client: 'claude-code', version: '2.1.0', versionState: 'older' }] }));
  m = await frameOf(page);
  check(frameOk(m, min) && !!m.parts['#ai-chip'], `${w}: AI の入口の版違いの札を表示した編集の画面`, m);
  await snap('編集の画面_版違いの札');
  await page.evaluate(() => window.__test__.goHome());
  m = await frameOf(page);
  check(frameOk(m), `${w}: AI の入口の版違いの札を表示した最初の画面`, m);
  await snap('最初の画面_版違いの札');
  await page.click('[data-action="home-map"]');
  m = await frameOf(page);
  check(frameOk(m), `${w}: AI の入口の版違いの札を表示した関連図`, m);
  await page.click('[data-action="home-cards"]');
  await page.evaluate(() => window.__aiStatus({ clients: [] }));
}
async function shootOtherScreens(page, snap, w) {
  const ids = await page.evaluate(() => { const S = window.__test__.store.state; return [['アプリ', S.systems[0].id], ['システム', 'rel:kintone'], ['業務フロー図', S.bizFlows[0].id]]; });
  for (const [name, id] of ids) {
    await page.evaluate((x) => window.__test__.openSystem(x, { panel: 'swimlane' }), id);
    const m = await frameOf(page);
    check(frameOk(m), `${w}: ${name}の画面の上の帯とツールバー`, m);
    await snap(`${name}の画面`);
  }
}

async function shootSearch(page, snap, w) {
  await openDesign(page, 'd-bihin');
  const zoom0 = (await frameOf(page)).zoom;
  await page.click('.ui-search');
  await snap('全体検索_開いた時');
  await page.keyboard.type('申請');
  await snap('全体検索_結果');
  await page.keyboard.press('Escape');
  // 入力欄に入力中の Ctrl+K と、閉じた後のフォーカス
  await page.evaluate(() => { window.__test__.openScreen('s-new'); window.__test__.selectPart('p-name'); });
  await page.click('#side-settings textarea');
  await page.keyboard.type('入力しかけ');
  await ctrlK(page);
  check(await page.evaluate(() => document.activeElement.id) === 'gs-input', `${w}: 入力欄に入力中の Ctrl+K で開く`);
  await page.keyboard.press('Escape');
  await page.keyboard.type('の続き');
  const memo = await page.$eval('#side-settings textarea', (e) => e.value);
  check(memo === '入力しかけの続き', `${w}: 閉じると、入力しかけの欄に戻って続きを入力できる`, memo);
  // 見えていないアイテムへ、矢印と Enter で移る
  await ctrlK(page);
  await page.keyboard.type('廃棄');
  const names = await page.$$eval('.gs-row b', (l) => l.map((e) => e.textContent));
  for (let i = 0; i < names.indexOf('廃棄を申請する'); i += 1) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__test__.ui.partId);
  const s = await partShown(page);
  check(s.part === 'b-del' && s.shown && s.zoom === zoom0, `${w}: 見えていなかったアイテムを選んで、見える位置へ動かす（倍率は変えない）`, s);
  await snap('全体検索_開いた先');
  await checkSearchScroll(page, w);
}
// 多い結果の中を、矢印で下と上へ送る
async function checkSearchScroll(page, w) {
  await ctrlK(page);
  await page.keyboard.type('一');
  const rowShown = () => page.evaluate(() => {
    const [r, l] = [document.querySelector('.gs-row.on').getBoundingClientRect(), document.querySelector('#gs-list').getBoundingClientRect()];
    return { shown: r.top >= l.top + document.querySelector('.gs-head').offsetHeight - 1 && r.bottom <= l.bottom, rows: document.querySelectorAll('.gs-row').length };
  });
  const n = (await rowShown()).rows;
  for (let i = 0; i < n - 1; i += 1) await page.keyboard.press('ArrowDown');
  const down = await rowShown();
  for (let i = 0; i < n - 4; i += 1) await page.keyboard.press('ArrowUp');
  const up = await rowShown();
  check(down.shown && up.shown, `${w}: 矢印で選んだ行が見える所まで送り、組の見出しの後ろに隠れない`, { down, up });
  await page.keyboard.press('Escape');
}

const checkRows = (page) => page.$$eval('.ck-row b', (l) => l.map((e) => e.textContent));
async function clickCheckRow(page, text) {
  const list = await checkRows(page);
  await (await page.$$('.ck-row'))[list.findIndex((x) => x.includes(text))].click();
}
async function shootCheck(page, snap, w, min) {
  await openDesign(page, 'd-bihin');
  await page.click('#tb-check');
  await snap('画面設計点検_一覧');
  const m = await frameOf(page);
  check(frameOk(m, min), `${w}: 点検中の倍率とツールバー`, { zoom: m.zoom, bar: m.bar, room: m.room });
  const fit = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('.side-tabs .side-tab')].map((b) => [b.textContent, b.scrollWidth - b.clientWidth]), list: document.querySelector('#side-check').scrollWidth - document.querySelector('#side-check').clientWidth }));
  check(fit.tabs.every((t) => t[1] <= 0) && fit.list <= 0, `${w}: 3 つのタブと一覧が、右のパネルの幅に収まる`, fit);
  await clickCheckRow(page, '廃棄を申請する');
  const s = await partShown(page);
  check(s.part === 'b-del' && s.shown, `${w}: 行を押すと、見えていなかったアイテムを選んで見える位置へ動かす`, s);
  await snap('画面設計点検_行を開いた後');
  await checkNoticeRoundTrip(page, w);
  await clickCheckRow(page, '廃棄予定日');
  const it = await page.evaluate(() => { const [r, v] = [document.querySelector('#db-view tr.sel').getBoundingClientRect(), document.querySelector('#db-view').getBoundingClientRect()]; return { panel: window.__test__.ui.panel, item: window.__test__.ui.itemId, shown: r.top >= v.top && r.bottom <= v.bottom }; });
  check(it.panel === 'items' && it.item === 'i-date' && it.shown, `${w}: 画面に置いていない項目は、データベースの項目を開いて選ぶ`, it);
  await snap('画面設計点検_項目を開いた後');
  await openDesign(page, 'd-clean');
  await page.click('#tb-check');
  check(await textOf(page, '#side-check .ck-title') === '点検結果 0 件', `${w}: 問題のない画面設計は 0 件`);
  await snap('画面設計点検_0件');
}
// 本物の操作で通知文を入力し、欄を離れるのと同じ操作で［点検結果へ戻る］を押す（1 回押すだけで一覧に戻ることを確かめる）
async function checkNoticeRoundTrip(page, w) {
  const before = await textOf(page, '#ck-back');
  const notice = (await page.evaluateHandle(() => [...document.querySelectorAll('#side-settings label')].filter((l) => l.textContent.trim().startsWith('通知文')).map((l) => l.querySelector('input, textarea')).find(Boolean))).asElement();
  check(!!notice, `${w}: 設定に通知文の欄がある`);
  if (!notice) return;
  await page.evaluate((e) => e.scrollIntoView({ block: 'center' }), notice);
  await notice.click();
  await page.keyboard.type('申請を受け付けました。');
  await page.click('#ck-back');
  const left = await checkRows(page);
  check(left.length > 0 && !left.some((x) => x.includes('廃棄を申請する')), `${w}: 通知文を入力して［点検結果へ戻る］を 1 回押すと、一覧に戻り、直した行が消える`, { before, left });
}

async function shootSaveStates(page, snap, w) {
  await openDesign(page, 'd-bihin');
  await page.evaluate(() => { const p = Object.getPrototypeOf(localStorage); window.__setItem = p.setItem; p.setItem = () => { throw new Error('QuotaExceededError'); }; });
  await editMemo(page, '失敗');
  const m = await frameOf(page);
  check(frameOk(m) && await textOf(page, '#save-state') === '保存できていません', `${w}: 保存に失敗した時`, m.parts);
  await snap('保存状態表示_失敗');
  await page.evaluate(() => { window.__aiStatus({ clients: [{ session: 'a', client: 'claude-code', version: '2.1.0', versionState: 'older' }] }); window.__test__.goHome(); });
  const home = await frameOf(page);
  check(frameOk(home) && !!home.parts['#save-state'], `${w}: 保存の失敗と版違いの札が重なった時の最初の画面`, home.parts);
  await page.evaluate(() => { window.__aiStatus({ clients: [] }); window.__test__.openDesign('d-bihin'); });
  await page.evaluate(() => { Object.getPrototypeOf(localStorage).setItem = window.__setItem; });
}

// 出力した編集用 HTML で、ツールバーが収まり、検索と点検が動く
async function shootStandalone(browser, env, page, size) {
  const [w, , min] = size;
  await openDesign(page, 'd-bihin');
  await page.evaluate(() => { window.__xp.length = 0; window.__test__.openExportDialog('d-bihin'); });
  await page.waitForSelector('.modal [data-xkind="html"]');
  await page.click('.modal [data-xkind="html"]');
  await page.click('.modal [data-dlg="ok"]');
  await page.waitForFunction(() => window.__xp.length);
  const dir = path.join(env.ROOT, '.devdata', 'shoot-search');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sa-${w}.html`);
  fs.writeFileSync(file, await page.evaluate(() => window.__xp[0].html));
  const sa = await openPage(browser, env, size, null, { desk: false, file });
  const m = await frameOf(sa);
  check(frameOk(m, min) && !m.parts['#save-state'], `${w}: 出力した HTML の上の帯とツールバー`, m);
  await sa.click('#tb-check');
  await env.shot(sa, `段階4_出力したHTML_点検_${w}`);
  await ctrlK(sa);
  await sa.keyboard.type('廃棄を');
  await env.shot(sa, `段階4_出力したHTML_検索_${w}`);
  await sa.keyboard.press('Enter');
  await sa.waitForFunction(() => window.__test__.ui.partId);
  const s = await partShown(sa);
  check(s.part === 'b-del' && s.shown, `${w}: 出力した HTML でも、検索したアイテムを選んで見える位置へ動かす`, s);
  await sa.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

module.exports = async function shootSearchScenes(browser, env) {
  for (const size of SIZES) {
    const [w, , min] = size;
    const page = await openPage(browser, env, size, sampleState());
    const snap = (name) => env.shot(page, `段階4_${name}_${w}`);
    await shootTopBars(page, snap, min, w);
    await shootOtherScreens(page, snap, w);
    await shootSearch(page, snap, w);
    await shootCheck(page, snap, w, min);
    await shootSaveStates(page, snap, w);
    await shootStandalone(browser, env, page, size);
    await page.close();
    const fixPage = await openPage(browser, env, size, sampleState());
    await checkFix.run(fixPage, (name) => env.shot(fixPage, `段階4_${name}_${w}`), check, w);
    await fixPage.close();
  }
};
