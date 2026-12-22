// マウスで設定を操作した後のキー操作の場面（v2.2.0 段階 4 の最後の監査の指摘 中C・軽微D・軽微E）。tools/shoot-app-focus.js から呼ぶ。
// マウスで右のパネルの欄を操作した後は、矢印キー・Delete・Ctrl+C／V／Z・Esc が、選んだアイテムと工程の操作として効く（v2.1.0 と同じ）。
// 環境変数 MIM_FOCUS_OLD に前の版の HTML を書くと、同じマウスとキーの操作を前の版でも行い、結果（アイテムと工程の位置・数・選んだ数）を比べる。
'use strict';

const { lendDesign } = require('./shoot-app-check-fix');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SIDE = '#side-settings';
// 操作の名前 → [見本（part は 1 個・parts は 2 個・step は工程を選ぶ。item は項目）, マウスの操作]
const click = (sel) => (page) => page.click(sel);
const pickByKeys = (sel) => async (page) => { await page.click(sel); await wait(120); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await wait(120); };
const OPS = {
  'アイテムを押す': ['part', click('#stage .part[data-part-id="q0"]')],
  '見出しの文字を押す': ['part', async (page) => { await page.click(await page.$(`${SIDE} summary`) ? `${SIDE} summary` : `${SIDE} .panel-title`); }],
  '配置のボタン（上揃え）': ['parts', click(`${SIDE} [data-action="align-top"]`)],
  'チェックボックス（必須）': ['part', click(`${SIDE} label.check:has([data-pf="required"])`)],
  '選択ボタン（項目名の位置）': ['part', async (page) => { const h = await page.evaluateHandle(() => [...document.querySelectorAll('#side-settings input[type=radio][data-pf="labelPos"]')].find((x) => !x.checked).closest('label')); await h.click(); }],
  '選択欄（移動先。キーで選ぶ）': ['button', pickByKeys(`${SIDE} [data-pf="props.to"]`)],
  '選択欄（移動先。マウスで選ぶ）': ['button', (page) => pickByMouse(page, `${SIDE} [data-pf="props.to"]`)],
  '工程の色': ['step', click('#sys-side [data-action="sys-step-color"]:nth-of-type(3)')],
  '工程の文字の揃え': ['step', click('#sys-side [data-action="sys-step-align"][data-align="right"]')],
  '工程の枠の点線': ['step', click('#sys-side input[type=checkbox]')],
};
const KEYS = {
  '→': ['ArrowRight'], 'Delete': ['Delete'], 'Ctrl+C・Ctrl+V': ['Control+c', 'Control+v'], 'Ctrl+Z': ['Control+z'], 'Esc': ['Escape'],
};

// 選択欄の一覧は、ブラウザがページの外に開く。一覧の中のマウスの操作は、ページに届かず、道具からも送れない（CDP も Electron もページへ送る）。
// ページに届くのは、欄を押した時の mousedown・mouseup・click と、選んだ時の input・change だけなので、一覧を本物のマウスで開いて閉じた後に、input・change を同じ順で送る
async function pickByMouse(page, sel) {
  await page.click(sel);
  await wait(120);
  await page.keyboard.press('Escape'); // 一覧を閉じる。一覧を開いている間のキーは、ページに届かない
  await wait(60);
  await page.$eval(sel, (e) => { e.selectedIndex = 1; ['input', 'change'].forEach((type) => e.dispatchEvent(new Event(type, { bubbles: true }))); });
}

async function press(page, key) {
  const [mod, k] = key.includes('+') ? key.split('+') : [null, key];
  if (mod) await page.keyboard.down(mod);
  await page.keyboard.press(k);
  if (mod) await page.keyboard.up(mod);
}

// 見本を毎回作り直して、選ぶ物をマウスで押す
async function setup(page, kind) {
  await page.evaluate((d, k) => {
    const T = window.__test__;
    if (!window.__M) window.__M = structuredClone(T.store.state);
    T.goHome();
    T.store.state = structuredClone(window.__M);
    T.store.undoStack.length = 0;
    T.ui.clipboard = null;
    if (T.panelPrefs && T.panelPrefs.folds) Object.keys(T.panelPrefs.folds).forEach((f) => { delete T.panelPrefs.folds[f]; }); // 前の操作で閉じた区分を開く
    d.screens[0].parts.push({ ...d.screens[2].parts[0], id: 'q0', x: 32, y: 200 }, { ...d.screens[2].parts[1], id: 'q1', x: 400, y: 280 });
    T.store.state.designs.push(d);
    if (k !== 'step') { T.openDesign(d.id); return; }
    const y = T.store.state.systems[0];
    T.openSystem(y.id, { panel: 'swimlane' });
  }, lendDesign(), kind);
  if (kind === 'step') await page.evaluate(() => window.__test__.selectStep(window.__test__.store.state.systems[0].swimlane.steps[1].id));
  else await page.click(`#stage .part[data-part-id="${kind === 'button' ? 'b2' : 'q0'}"]`);
  if (kind === 'parts') { await page.keyboard.down('Control'); await page.click('#stage .part[data-part-id="q1"]'); await page.keyboard.up('Control'); }
}
const look = (page) => page.evaluate(() => {
  const T = window.__test__;
  const e = document.activeElement;
  const at = e === document.body ? 'ページ全体' : `${e.tagName} ${JSON.stringify({ ...e.dataset })}`;
  if (T.ui.view === 'system') {
    const { steps } = T.store.state.systems[0].swimlane;
    return { at, sel: T.ui.stepSels.length, n: steps.length, paste: !!T.ui.swimPaste, things: steps.map((x) => ({ ...x, id: '', roleId: '', ref: null })) };
  }
  const { parts } = T.currentScreen();
  return { at, sel: T.ui.sel.length, n: parts.length, paste: false, things: [parts.map((p) => [p.type, p.x, p.y, p.labelPos, p.props ? p.props.to || '' : '']), T.currentDesign().items.map((x) => !!x.required)] };
});

// 1 つの版で、操作 × キーの結果を全部取る
async function traceAll(page) {
  const out = {};
  for (const [op, [kind, run]] of Object.entries(OPS)) {
    for (const [name, keys] of Object.entries(KEYS)) {
      await setup(page, kind);
      await run(page);
      const before = await look(page);
      const noUndo = name === 'Ctrl+Z' && /アイテム|見出し/.test(op); // 元に戻す変更がない
      for (const k of keys) await press(page, k);
      const after = await look(page);
      out[`${op} の後の ${name}`] = { focus: before.at, changed: noUndo || JSON.stringify([before.sel, before.paste, before.things]) !== JSON.stringify([after.sel, after.paste, after.things]), result: JSON.stringify([after.sel, after.n, after.paste, after.things]) };
    }
  }
  return out;
}

async function checkMouseThenKeys(page, check, { openOld }) {
  const now = await traceAll(page);
  const stuck = Object.entries(now).filter(([, r]) => r.focus !== 'ページ全体' || !r.changed).map(([k, r]) => `${k}: ${r.focus}`);
  check(!stuck.length, `マウスで設定を操作した後のキーが、選んだアイテムと工程の操作として効く（${Object.keys(OPS).length} 操作 × ${Object.keys(KEYS).length} キー）`, stuck);
  if (!openOld) return;
  const before = await traceAll(await openOld());
  // 前の版は、工程の設定のチェックボックスを押した後だけ、フォーカスが欄に残り、キーが効かなかった（data-sw の欄だけ、フォーカスを戻していた）。ほかの欄とそろえた
  const diff = Object.keys(now).filter((k) => !k.startsWith('工程の枠の点線') && now[k].result !== before[k].result).map((k) => ({ 操作: k, 前の版: before[k].result.slice(0, 160), 今の版: now[k].result.slice(0, 160) }));
  check(!diff.length, `同じマウスとキーの操作の結果が、前の版と全部同じ（工程の枠の点線を除く ${Object.keys(now).filter((k) => !k.startsWith('工程の枠の点線')).length} 通り）`, diff);
}

// 軽微D: 設定一括変更の［必須］が「複数の値」の時、Space で変えた後も同じ欄にフォーカスが残る
async function checkMixedByKey(page, check) {
  await setup(page, 'parts');
  await page.evaluate(() => { const T = window.__test__; T.store.commit((s) => { s.designs.find((d) => d.id === 'd-lend').items.find((x) => x.id === T.currentScreen().parts.find((p) => p.id === 'q0').itemId).required = true; }); });
  const sel = `${SIDE} [data-bulk="required"]`;
  const mixed = await page.$eval(sel, (e) => { e.focus(); return e.indeterminate; });
  await page.keyboard.press('Space');
  const at = await page.evaluate(() => document.activeElement.dataset.bulk || document.activeElement.tagName);
  check(mixed && at === 'required', '設定一括変更の［必須］が「複数の値」の時、Space で変えた後も同じ欄にフォーカスが残る', { mixed, at });
}

module.exports = { checkMouseThenKeys, checkMixedByKey };
