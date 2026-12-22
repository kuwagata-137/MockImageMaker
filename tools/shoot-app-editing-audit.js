// 編集の機能（v2.2.0 段階 3）の、監査の指摘の確認。tools/shoot-app.js の --only=editing-audit から動かす。
// ページ全体のずれ・区分の開閉・右クリックした位置への貼り付け・ドラッグの途中の Esc と Alt・ウィンドウの外で放した時を、本物のマウスとキーで確かめて OK / NG を出す
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { swStep, swEdge } = require('../test/ai-fixtures');
const S = require('./shoot-app-editing-shift');
const E = require('./shoot-app-editing');

const { check, openPage, editingSample, partSel, boxOf, centerOf, rectOf, linesOf, undoAll, setSel, grab } = E.parts;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.textContent.trim() : null; }, sel);

function auditSample() {
  const st = editingSample();
  st.bizFlows = [{ id: 'bf-1', name: '顧客登録の流れ', description: '', createdAt: '', updatedAt: '', trashedAt: null, source: null, revisions: [],
    roles: [{ id: 'l1', name: '営業', memo: '' }], swimlane: { steps: [swStep('w1', 'l1', 0, 'start', '始まり'), swStep('w2', 'l1', 1, 'input', '登録する')], edges: [swEdge('e1', 'w1', 'w2')] } }];
  return st;
}

async function checkFoldPlaces(page, shot, tag) {
  await setSel(page, ['p1']);
  await page.click('#side-settings [data-fold-key^="type"] > summary');
  await setSel(page, ['b2']);
  const own = await page.evaluate(() => document.querySelector('#side-settings [data-fold-key^="type"]').open);
  check(own, `${tag} 種類の欄: テキスト（1行）の欄を閉じても、ボタンの欄は開いたまま`);
  await page.click('#side-settings [data-fold-key^="type"] > summary');
  await setSel(page, ['p1']);
  await page.click('#tb-check');
  const saved = () => page.evaluate(() => JSON.stringify(window.__test__.panelPrefs.folds));
  const before = await saved();
  await page.evaluate(() => { const b = [...document.querySelectorAll('.ck-row')].find((x) => x.textContent.includes('キャンセル')); b.click(); });
  const s = await page.evaluate(() => {
    const f = document.querySelector('#side-settings [data-fold-key^="type"]'), box = document.querySelector('#side-settings').getBoundingClientRect(), r = f.getBoundingClientRect();
    return { open: f.open, seen: r.top >= box.top - 1 && r.top < box.bottom - 60, sel: window.__test__.ui.partId };
  });
  if (shot) await shot('点検の行から開いた移動先の欄');
  check(s.open && s.seen && s.sel === 'b2' && await saved() === before, `${tag} 点検の行: 閉じていた［ボタンの欄］（移動先）を開いて見せ、開閉の記録は変えない`, s);
  await page.evaluate(() => window.__test__.runCommand('endCheck'));
  await setSel(page, ['p1']);
  await setSel(page, ['b2']);
  check(!(await page.evaluate(() => document.querySelector('#side-settings [data-fold-key^="type"]').open)), `${tag} 点検の行: ほかを選んでから戻ると、記録のとおり閉じている`);
  await page.click('#side-settings [data-fold-key^="type"] > summary');
  await setSel(page, ['p1']);
  await page.click('#side-settings [data-fold-key^="type"] > summary');
}

async function checkProcess(page, shot, tag) {
  await page.evaluate(() => { const T = window.__test__; T.runCommand('openProcess'); });
  const r = await page.evaluate(() => ['ps-add', 'pa-add'].map((a) => { const b = document.querySelector(`#side-settings [data-action="${a}"]`); return !!b && b.getClientRects().length > 0 && !b.closest('details'); }));
  await shot('ステータスの流れの設定');
  check(r.every(Boolean), `${tag} ステータスの流れ: ［ステータスを追加する］［操作を追加する］がいつも見え、折りたためない`, r);
  await page.evaluate(() => window.__test__.openDesign('d1'));
}

async function checkPasteHere(page, shot, tag) {
  const scr = await boxOf(page, '#stage .screen');
  const zoom = await page.evaluate(() => window.__test__.ui.zoom);
  await setSel(page, ['b1', 'b2']);
  await page.keyboard.down('Control');
  await page.keyboard.press('c');
  await page.keyboard.up('Control');
  const paste = async (x, y) => {
    await page.mouse.click(scr.x + x * zoom, scr.y + y * zoom, { button: 'right' });
    await page.click('.ctx-menu [data-action^="paste-part"]');
    return page.evaluate(() => { const T = window.__test__; const ps = T.ui.sel.map((s) => T.currentScreen().parts.find((p) => p.id === s.id)); const m = (f, k) => Math[f](...ps.map(k)); return { x: m('min', (p) => p.x), y: m('min', (p) => p.y), r: m('max', (p) => p.x + p.w), b: m('max', (p) => p.y + p.h) }; });
  };
  const a = await paste(700, 420);
  await shot('右クリックした位置へ貼り付けた後');
  check(Math.abs(a.x - 700) <= 4 && Math.abs(a.y - 420) <= 4, `${tag} 貼り付け: 右クリックした位置（700, 420）が、全体の枠の左上`, a);
  await undoAll(page);
  const e = await paste(1262, 780);
  check(e.r <= 1280 && e.b <= 800 && e.r >= 1272 && e.b >= 792, `${tag} 貼り付け: 右下の端では、はみ出さない位置まで寄せる`, e);
  await undoAll(page);
}

async function checkEscAlt(page, shot, tag) {
  const before = await rectOf(page, 'b2');
  const { zoom, x, y } = await grab(page, partSel('b2'), -394, 1);
  const tip = await textOf(page, '#align-tip');
  if (shot) await shot('ドラッグ中の Alt の案内');
  const px = () => page.evaluate((s) => document.querySelector(s).style.left, partSel('b2'));
  const on = [await px(), (await linesOf(page)).length];
  await page.keyboard.down('Alt');
  const off = [await px(), (await linesOf(page)).length];
  const held = await textOf(page, '#align-tip');
  if (shot) await shot('Alt を押している間');
  await page.keyboard.up('Alt');
  const again = [await px(), (await linesOf(page)).length];
  check(/Alt/.test(tip || '') && on.join() === '203px,2' && off.join() === '208px,0' && again.join() === '203px,2', `${tag} Alt: 押した時と放した時に、マウスを動かさなくても切り替わる。案内を表示する`, { tip, held, on, off, again });
  await page.keyboard.press('Escape');
  const el = await boxOf(page, partSel('b2'));
  await page.mouse.move(x - 100 * zoom, y - 80, { steps: 4 });
  const moved = await boxOf(page, partSel('b2'));
  await page.mouse.up();
  const after = await rectOf(page, 'b2');
  const st = await page.evaluate(() => ({ undo: window.__test__.store.canUndo(), tip: !!document.querySelector('#align-tip'), sel: window.__test__.ui.partId }));
  check(JSON.stringify(after) === JSON.stringify(before) && Math.abs(el.x - moved.x) < 0.1 && !st.undo && !st.tip && st.sel === 'b2', `${tag} Esc: 移動を取り消し、動かして放しても変わらず、履歴にも残らない`, { after, st });
  // 大きさの変更
  await grab(page, `${partSel('b2')} [data-grip="e"]`, 80, 0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  // 複数の移動
  await setSel(page, ['p6', 'b2']);
  await grab(page, partSel('b2'), -120, -40);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const all = [await rectOf(page, 'b2'), await rectOf(page, 'p6')];
  check(JSON.stringify(all[0]) === JSON.stringify(before) && all[1].x === 480 && !(await page.evaluate(() => window.__test__.store.canUndo())), `${tag} Esc: 大きさの変更と、複数の移動も取り消す`, all);
  // アイテム一覧から置く途中
  await page.click('[data-action="toggle-item-list"]');
  const n = await page.evaluate(() => window.__test__.currentScreen().parts.length);
  await page.mouse.move(...centerOf(await boxOf(page, '.pal-btn[data-type="number"]')));
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.move(720, 420);
  await page.mouse.up();
  const p = await page.evaluate(() => [window.__test__.currentScreen().parts.length, document.querySelectorAll('.place-ghost, #align-guides, #align-tip').length]);
  check(p[0] === n && p[1] === 0, `${tag} Esc: アイテム一覧から置く途中でも取りやめる`, p);
  await page.evaluate(() => { if (!document.querySelector('#pal-panel').hidden) window.__test__.togglePalette(); });
}

// ウィンドウの外でマウスを放した時。外で放しても、そこで終わり、戻ってから動かしても付いてこない
async function checkReleaseOutside(page, tag, [w]) {
  await grab(page, partSel('b2'), 40, 0);
  await page.mouse.move(w + 200, 300, { steps: 4 });
  await page.mouse.up();
  const a = await rectOf(page, 'b2');
  await page.mouse.move(600, 400, { steps: 3 });
  const b = await rectOf(page, 'b2');
  const st = await page.evaluate(() => [document.querySelectorAll('#align-guides, #align-tip').length, document.body.className]);
  check(JSON.stringify(a) === JSON.stringify(b) && a.x + a.w <= 1280 && st[0] === 0 && !/moving/.test(st[1]), `${tag} ウィンドウの右の外で放すと、画面設計の右の端で止まり、戻っても動かない`, { a, st });
  await undoAll(page);
}

async function checkTexts(page, shot, tag) {
  await setSel(page, ['p1', 'p2']);
  await page.evaluate(() => document.querySelector('[data-bulk="required"]').closest('.set-fold').scrollIntoView({ block: 'nearest' }));
  await page.evaluate(() => { document.documentElement.scrollTop = 0; document.body.scrollTop = 0; });
  await shot('設定一括変更の説明');
  await page.click('[data-action="toggle-item-list"]');
  await page.keyboard.type('一覧');
  const r = await page.evaluate(() => [...document.querySelectorAll('#side-box .pal-btn')].map((b) => ({ t: b.dataset.type, by: (b.querySelector('.pal-by') || {}).textContent, over: b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1 })));
  await shot('アイテム検索_別の言葉で一致');
  check(r.some((x) => x.t === 'table' && x.by) && !r.some((x) => x.over), `${tag} アイテム検索: 「一覧」で「表」が見つかり、文字がはみ出さない`, r);
  await page.evaluate(() => window.__test__.togglePalette());
  await page.mouse.click(...centerOf(await boxOf(page, partSel('p3'))), { button: 'right' });
  const m = await page.evaluate(() => { const b = document.querySelector('[data-ctx-sub]'); return [b.textContent, b.disabled, b.scrollWidth <= b.clientWidth]; });
  await shot('右クリックメニュー_1 個の時の配置');
  check(/2 個以上で使用/.test(m[0]) && m[1] && m[2], `${tag} 右クリックメニュー: 1 個の時は、［配置］を押せない理由を表示する`, m);
  await page.keyboard.press('Escape');
}

module.exports = async function shootEditingAudit(browser, { ROOT, HTML_NAME, shot }) {
  const url = pathToFileURL(path.join(ROOT, HTML_NAME)).href;
  const [w, h] = [1264, 735];
  let page = await openPage(browser, url, w, h, auditSample());
  let n = 0;
  const snap = (name) => shot(page, `段階3_4${n++}_監査後_${name}`);
  const html = await page.evaluate(() => { const T = window.__test__; return T.buildStandaloneHtml(T.currentDesign(), T.store.state); });
  // 指摘 1
  const ids = await S.addAllTypes(page);
  await S.checkForced(page, check, '[アプリ]');
  await page.evaluate(() => { const T = window.__test__; T.openDesign('d1'); T.openScreen('s1'); });
  const seg = await page.evaluate(() => { const b = document.querySelector('#side-settings'); b.scrollTop = b.scrollHeight; const r = document.querySelector('[name="table-pos"][value="bottom"], [data-field="table-pos"][value="bottom"]').closest('label').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await page.mouse.click(...seg);
  await wait(50);
  const top = await page.evaluate(() => Math.round(-document.querySelector('#app').getBoundingClientRect().top));
  await snap('設定一覧の位置を押した後');
  check(top === 0, '[アプリ] 「設定一覧の位置」の［画面の下］を押しても、上の帯とツールバーが動かない', { ずれ: top });
  await page.evaluate(() => { document.documentElement.scrollTop = 0; document.body.scrollTop = 0; });
  S.report(check, '[アプリ・編集の画面]', await S.checkEditor(page, ids));
  const desk = [];
  for (const c of S.DESK_CASES) desk.push(await S.pressAll(page, c));
  S.report(check, '[アプリ・図とウィンドウ]', desk);
  await page.close();
  // 指摘 2〜10
  page = await openPage(browser, url, w, h, auditSample());
  await checkFoldPlaces(page, snap, '[アプリ]');
  await checkProcess(page, snap, '[アプリ]');
  await checkPasteHere(page, snap, '[アプリ]');
  await checkEscAlt(page, snap, '[アプリ]');
  await checkReleaseOutside(page, '[アプリ]', [w, h]);
  await checkTexts(page, snap, '[アプリ]');
  await page.close();
  // 大きいウィンドウ
  page = await openPage(browser, url, 1584, 895, auditSample());
  await grab(page, partSel('b2'), -394, 1);
  await snap('ドラッグ中の Alt の案内_1584x895');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.close();
  // 出力した HTML
  const dir = path.join(ROOT, '.devdata', 'v220', 'stage3');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'standalone-audit.html');
  fs.writeFileSync(file, html);
  try {
    page = await openPage(browser, pathToFileURL(file).href, w, h, null);
    await checkFoldPlaces(page, null, '[出力した HTML]');
    await checkEscAlt(page, null, '[出力した HTML]');
    await S.checkForced(page, check, '[出力した HTML]');
    S.report(check, '[出力した HTML]', await S.checkEditor(page, await S.addAllTypes(page)));
    await page.close();
  } finally {
    fs.unlinkSync(file);
  }
};
