// 編集の画面の枠（v2.2.0。左のアイコンの列・アイテム一覧・右のパネルのタブと幅・下の縮小画像）の場面（278〜293）。tools/shoot-app.js の --only=frame から動かす。
// jsdom では確かめられない、位置に関わる動き（隠れていた所へ置く・固定した時の幅と倍率・境界のドラッグ・並べ替え）を、本物のマウス操作で確かめて OK / NG を出す
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const operations = require('./shoot-app-frame-operations');

const PREFS_KEY = 'mockimagemaker.panels.v1';
const check = (ok, label, detail) => console.log(`${ok ? 'OK' : 'NG'} ${label}`, detail === undefined ? '' : JSON.stringify(detail));

// デスクトップ版として開く（AI サイドバーの窓口は身代わり）。画面を 2 つ足し、1 つ目の画面を開く
async function openFramePage(browser, { ROOT, HTML_NAME, sample }, width, height) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((data) => {
    window.__test__ = {};
    window.aiSidebarAPI = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} };
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
  }, JSON.stringify(sample));
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  await page.evaluate(() => {
    const T = window.__test__;
    T.actions.addScreen('d1', 'detail', 's1');
    T.actions.addScreen('d1', 'list', 's1');
    T.openDesign('d1');
  });
  return page;
}
const stateOf = (page) => page.evaluate((key) => {
  const T = window.__test__;
  const shown = (s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; };
  return {
    zoom: T.ui.zoom, list: shown('#pal-panel'), settings: shown('#side-settings'), ai: shown('#ai-side'), panel: shown('#side-panel'),
    side: document.querySelector('#side-panel').offsetWidth, canvas: document.querySelector('.canvas-area').offsetWidth,
    parts: T.currentScreen().parts.length, prefs: JSON.parse(localStorage.getItem(key)), screens: T.currentDesign().screens.map((s) => s.name),
  };
}, PREFS_KEY);
const boxOf = async (page, sel) => (await page.$(sel)).boundingBox();
const centerOf = (b) => [b.x + b.width / 2, b.y + b.height / 2];

async function checkItemList(page, shot) {
  const s0 = await stateOf(page);
  await page.click('[data-action="toggle-item-list"]');
  await shot(page, '278_枠_アイテム一覧を開いた');
  const scr = await boxOf(page, '#stage .screen');
  const btn = await boxOf(page, '.pal-btn[data-type="number"]');
  await page.mouse.move(...centerOf(btn));
  await page.mouse.down();
  await page.mouse.move(scr.x + 400, scr.y + 200, { steps: 5 });
  check(!(await stateOf(page)).list, 'ドラッグでマウスが一覧の外へ出た後は、一覧を隠す');
  await page.mouse.move(scr.x + 30, scr.y + scr.height - 60, { steps: 5 });
  await page.mouse.up();
  const s1 = await stateOf(page);
  const x = await page.evaluate(() => window.__test__.currentPart().x);
  check(!s1.list && s1.parts === s0.parts + 1 && x < 80, '一覧の下になっていた左の列に置き、置いたアイテムと重なる一覧を閉じる', { x });
  await page.click('[data-action="toggle-item-list"]');
  await page.mouse.click(scr.x + scr.width - 30, scr.y + scr.height - 20);
  check(!(await stateOf(page)).list, '画面設計を押すと、一覧を閉じる');
  await page.click('[data-action="toggle-item-list"]');
  await page.click('#pal-pin');
  const s2 = await stateOf(page);
  check(s2.canvas === s0.canvas - 236 && s2.zoom < s0.zoom && s2.prefs.palPinned, 'ピンで固定すると横に並び、倍率を合わせ直して、設定を覚える', { canvas: s2.canvas, zoom: s2.zoom });
  await shot(page, '279_枠_アイテム一覧を固定した');
  await page.click('#pal-pin');
  await page.click('[data-action="toggle-item-list"]');
  const s3 = await stateOf(page);
  check(s3.canvas === s0.canvas && s3.zoom === s0.zoom, '固定を外すと、元の幅と倍率に戻る', { canvas: s3.canvas, zoom: s3.zoom });
}

async function checkSidePanel(page, shot) {
  const s0 = await stateOf(page);
  const drag = async (dx) => {
    const g = await boxOf(page, '#side-grip');
    await page.mouse.move(...centerOf(g));
    await page.mouse.down();
    await page.mouse.move(g.x + dx, 300, { steps: 6 });
    await page.mouse.up();
    return stateOf(page);
  };
  const wide = await drag(-200);
  check(wide.side === 400 && wide.zoom < s0.zoom && wide.prefs.sideW === 400, '境界のドラッグは 400 で止まり、放すと倍率を合わせ直す', { side: wide.side, zoom: wide.zoom });
  await shot(page, '280_枠_右のパネルを400に広げた');
  const back = await drag(300);
  check(back.side === 320 && back.zoom === s0.zoom, '320 より狭くならない', { side: back.side, zoom: back.zoom });
  await page.click('#side-tab-ai');
  const ai = await stateOf(page);
  check(ai.ai && !ai.settings && ai.side === 320 && ai.zoom === s0.zoom, '［AI に指示する］に切り替えても、幅と倍率は同じ', { side: ai.side, zoom: ai.zoom });
  await shot(page, '281_枠_AIに指示するのタブ');
  const p = await boxOf(page, '#stage .part[data-part-id="p3"]');
  await page.mouse.click(...centerOf(p));
  check((await stateOf(page)).ai, 'アイテムを 1 回押しただけでは、タブを変えない');
  await page.mouse.click(...centerOf(p), { count: 2 });
  check((await stateOf(page)).settings, 'ダブルクリックで［設定］を表示する');
  await page.click('[data-action="open-flow"]');
  check(!(await stateOf(page)).panel, '画面遷移図では、右のパネルを隠す');
  await page.click('#ais-toggle');
  await shot(page, '282_枠_画面遷移図とAI');
  await page.click('#ais-toggle');
  await page.click('[data-action="open-screen"]');
}

async function checkShots(page, shot) {
  const before = (await stateOf(page)).screens;
  const wraps = await page.$$('.sl-wrap');
  const [a, b] = [await wraps[0].boundingBox(), await wraps[2].boundingBox()];
  await page.mouse.move(...centerOf(a));
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 10, b.y + 20, { steps: 8 });
  await shot(page, '283_枠_縮小画像を並べ替えている途中');
  await page.mouse.up();
  const after = (await stateOf(page)).screens;
  check(after[2] === before[0], '縮小画像の右半分で放すと、その画面の後ろに入る', after);
  await page.evaluate(() => { for (let i = 0; i < 12; i++) window.__test__.actions.addScreen('d1', 'blank', 's1'); });
  await page.evaluate(() => { const T = window.__test__; T.openScreen(T.currentDesign().screens.at(-1).id); });
  const vis = await page.evaluate(() => { const l = document.querySelector('#screen-list').getBoundingClientRect(); const r = document.querySelector('.sl-item.active').getBoundingClientRect(); return r.left >= l.left && r.right <= l.right; });
  check(vis, '画面が多い時も、開いた画面の縮小画像が見える所まで送る');
  await shot(page, '284_枠_画面が15の時の縮小画像');
}

module.exports = async function shootFrame(browser, env) {
  const { shot } = env;
  for (const [w, h, min] of [[1264, 735, 0.65], [1584, 895, 0.85]]) { // 枠を含めて 1280 × 800・1600 × 960 のウィンドウの中身
    const page = await openFramePage(browser, env, w, h);
    const m = await page.evaluate(() => { const t = document.querySelector('#toolbar'); return { zoom: window.__test__.ui.zoom, over: t.scrollWidth - t.clientWidth }; });
    check(m.zoom >= min && m.over <= 0, `中身 ${w} × ${h} の倍率（${min * 100}% 以上）と、ツールバーのはみ出し`, m);
    await shot(page, w === 1264 ? '285_枠_中身1264' : '286_枠_中身1584');
    if (w === 1264) {
      await checkItemList(page, shot);
      await checkSidePanel(page, shot);
      await operations.checkPlaceCancel(page, shot, check);
      await operations.checkPlacedVisible(page, shot, check);
      await operations.checkZoomKept(page, check);
      await operations.checkBands(page, shot, check);
      await operations.checkKeyFocus(page, check);
      await operations.checkDiagramTools(page, shot, check);
    }
    await operations.checkLongName(page, shot, check, w);
    if (w === 1264) {
      await checkShots(page, shot);
      await operations.checkHomeMapTools(page, shot, check);
    }
    await page.close();
  }
};
