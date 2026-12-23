// 選択ボタンとチェックボックスを押した時に、ページ全体がずれないことの確認（v2.2.0 段階 3 の監査の指摘 1）。tools/shoot-app-editing.js から呼ぶ。
// 透明にして重ねた入力欄は、位置の基準が右のパネルの外にあると、押した時のフォーカスで、ブラウザがページ全体をスクロールする。
// 画面・アイテムの種類・ウィンドウごとに、見えている選択ボタンとチェックボックスを全部、本物のマウスで押し、スクロールバーのない所のずれを測る
'use strict';

const LABELS = 'label:has(input[type="radio"]), label:has(input[type="checkbox"])';

// 欄 box の i 個目の選択ボタンを、欄の真ん中までスクロールしてから、押す位置を返す（なければ null）
const placeOf = (page, box, i) => page.evaluate(([sel, labels, at]) => {
  const root = document.querySelector(sel);
  if (!root) return null;
  const el = [...root.querySelectorAll(labels)].filter((e) => !e.querySelector('input').disabled && e.getClientRects().length)[at];
  if (!el) return null;
  const mid = () => { const r = el.getBoundingClientRect(); return [r.x + Math.min(r.width / 2, 40), r.y + r.height / 2]; };
  let s = root;
  while (s && !(s.scrollHeight > s.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
  if (s) s.scrollTop += mid()[1] - (s.getBoundingClientRect().top + s.clientHeight / 2);
  const input = el.querySelector('input');
  return { at: mid(), name: `${input.dataset.pf || input.dataset.field || input.dataset.sw || input.name || Object.keys(input.dataset)[0] || ''}=${input.value}`, seg: !!el.closest('.seg, .sw-kinds') };
}, [box, LABELS, i]);
// スクロールバーのない所（html・body と、overflow: hidden の枠）の、ずれの合計。測った後は 0 に戻す
const shiftOf = (page) => page.evaluate(() => {
  let sum = 0;
  document.querySelectorAll('html, body, body *').forEach((el) => {
    if (!el.scrollTop && !el.scrollLeft) return;
    const st = getComputedStyle(el);
    const root = el === document.documentElement || el === document.body;
    if (el.scrollTop && (root || /hidden|clip/.test(st.overflowY))) { sum += Math.abs(el.scrollTop); el.scrollTop = 0; }
    if (el.scrollLeft && (root || /hidden|clip/.test(st.overflowX)) && !el.matches('input')) { sum += Math.abs(el.scrollLeft); el.scrollLeft = 0; }
  });
  return Math.round(sum);
});

// 1 つの画面（open で開く。毎回、開いた時の中身に戻してから次のボタンを押す）
async function pressAll(page, { name, box, open }) {
  const bad = [];
  let n = 0, segs = 0;
  for (; n < 80; n++) {
    await page.evaluate(() => { const x = document.querySelector('[data-dlg="cancel"]'); if (x) x.click(); });
    await page.evaluate(open.fn, open.arg);
    if (box === '.modal') await new Promise((r) => setTimeout(r, 30));
    const p = await placeOf(page, box, n);
    if (!p) break;
    if (p.seg) segs++;
    await shiftOf(page);
    await page.mouse.click(...p.at);
    await new Promise((r) => setTimeout(r, 15)); // スクロールのイベントを待つ
    const v = await shiftOf(page);
    if (v) bad.push(`${p.name}: ${v}`);
  }
  return { name, n, segs, bad };
}

const reset = 'const T = window.__test__; while (T.store.canUndo()) T.store.undo();';
const fn = (body) => new Function('arg', reset + body);
const selectPart = fn("T.openDesign('d1'); T.openScreen('s2'); T.selectPart(null); T.selectPart(arg);");

// 全部の種類のアイテムを置いた画面を作り、種類ごとの id を返す
const addAllTypes = (page) => page.evaluate(() => {
  const T = window.__test__;
  T.openDesign('d1');
  T.actions.updateScreen('d1', 's2', { height: 6000 });
  const ids = T.PALETTE_GROUPS.flatMap((g) => g.types).filter((t) => t !== 'callout').map((t, i) => [t, T.actions.addPart('d1', 's2', t, { x: 24, y: 80 + i * 180 })]).filter((x) => x[1]);
  T.store.clearHistory();
  return ids;
});

async function checkEditor(page, ids) {
  const cases = [
    { name: '画面の設定', box: '#side-settings', open: { fn: fn("T.openDesign('d1'); T.openScreen('s1');"), arg: null } },
    { name: '小さなウィンドウの画面の設定', box: '#side-settings', open: { fn: fn("T.openDesign('d1'); T.actions.updateScreen('d1', 's1', { under: 's2' }); T.openScreen('s1');"), arg: null } },
    { name: '複数選択', box: '#side-settings', open: { fn: fn("T.openDesign('d1'); T.openScreen('s1'); T.runCommand('selectAll');"), arg: null } },
    ...ids.map(([type, id]) => ({ name: type, box: '#side-settings', open: { fn: selectPart, arg: id } })),
  ];
  const out = [];
  for (const c of cases) out.push(await pressAll(page, c));
  return out;
}
const DESK_CASES = [
  { name: 'データベースの項目', box: '#side-settings', open: { fn: fn("T.openDesign('d1'); T.openItemsPanel(); T.selectItem('i3');"), arg: null } },
  { name: 'ステータスの流れ', box: '#side-settings', open: { fn: fn("T.openDesign('d1'); T.runCommand('openProcess');"), arg: null } },
  { name: 'スイムレーン図の工程', box: '#sys-side', open: { fn: fn("T.openSystem('y1', { panel: 'swimlane' }); T.selectStep('w2');"), arg: null } },
  { name: 'スイムレーン図の線', box: '#sys-side', open: { fn: fn("T.openSystem('y1', { panel: 'swimlane' }); T.selectEdge('e1');"), arg: null } },
  { name: '業務フロー図の工程', box: '#sys-side', open: { fn: fn("T.openSystem('bf-1', { panel: 'swimlane' }); T.selectStep('w2');"), arg: null } },
  { name: 'アプリの概要', box: '#sys-view', open: { fn: fn("T.openSystem('y1', { panel: 'home' });"), arg: null } },
  { name: '出力のウィンドウ', box: '.modal', open: { fn: fn("T.openDesign('d1'); T.openExportDialog('d1');"), arg: null } },
  { name: 'アプリ設計書のウィンドウ', box: '.modal', open: { fn: fn("T.openSystem('y1'); T.openSystemDocDialog('y1');"), arg: null } },
  { name: '新しい画面設計のウィンドウ', box: '.modal', open: { fn: fn("T.goHome(); T.runCommand('newDesign');"), arg: null } },
  { name: '新しいアプリのウィンドウ', box: '.modal', open: { fn: fn("T.goHome(); T.runCommand('newSystem');"), arg: null } },
];

const report = (check, tag, rows) => {
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const bad = rows.filter((r) => r.bad.length);
  check(!bad.length && sum('segs') > 0, `${tag} 選択ボタン ${sum('segs')} 個とチェックボックス ${sum('n') - sum('segs')} 個（${rows.length} か所）を押しても、ページ全体がずれない`,
    bad.length ? bad.map((r) => `${r.name}: ${r.bad.length}/${r.n} 個（例 ${r.bad[0]}）`) : rows.map((r) => `${r.name} ${r.n}`).join('・'));
};
// ページ全体と、アプリの枠を無理にスクロールしても、元に戻る
async function checkForced(page, check, tag) {
  const left = await page.evaluate(async () => {
    const pad = document.createElement('div');
    pad.style.cssText = 'position:absolute;top:0;left:0;width:9000px;height:9000px;pointer-events:none';
    document.body.appendChild(pad);
    window.scrollTo(300, 400);
    document.body.scrollTop = 200;
    const moved = document.documentElement.scrollTop + document.body.scrollTop;
    await new Promise((r) => setTimeout(r, 80));
    const now = document.documentElement.scrollTop + document.documentElement.scrollLeft + document.body.scrollTop;
    pad.remove();
    return { moved, now };
  });
  check(left.moved > 0 && left.now === 0, `${tag} ページ全体を無理にスクロールしても、すぐに元の位置へ戻る`, left);
}

module.exports = { pressAll, addAllTypes, checkEditor, DESK_CASES, report, checkForced };
