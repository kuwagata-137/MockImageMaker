// 欄を操作した後のフォーカスの確認（v2.2.0 段階 4 の再確認の指摘 中A）。node tools/shoot-app.js --only=focus から動かす。
// 右のパネル・データベースの項目・アプリとシステムと業務フロー図の画面の欄を、本物のキーで 1 つずつ操作し、次の 3 つを確かめる。
//  1. 描き直した後もフォーカスが残る（body に落ちない）。同じ欄が残っていれば、その欄にある
//  2. 続けて ↓・→・Delete を押しても、アイテムと工程が動かない・消えない
//  3. 文字の欄に入力して Tab を押すと、次の欄へ移る
// 見本は test/fixtures/other-screens-state.json（架空の出張管理）に、全部の種類のアイテムを置いた画面設計を加えた物。
// 環境変数 MIM_FOCUS_ONLY に名前の一部を書くと、その画面と設定だけを調べる。MIM_FOCUS_MAX は、外れを表示する数。MIM_FOCUS_HTML は、調べる HTML（直す前の版と比べる時）。
// MIM_FOCUS_SCENE は、動かす場面の名前（checkMouseThenKeys など）。MIM_FOCUS_OLD は、マウスの操作の結果を比べる前の版の HTML。
// 欄が多いので、4 つのページで分担する。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { installPageTools } = require('./shoot-app-focus-page');
const scenes = { ...require('./shoot-app-focus-mouse'), ...require('./shoot-app-focus-scenes') };

const STATE = path.resolve(__dirname, '..', 'test', 'fixtures', 'other-screens-state.json');
const check = (ok, label, detail) => console.log(`${ok ? 'OK' : 'NG'} ${label}`, detail === undefined ? '' : JSON.stringify(detail));
const LABELS = {
  lost: '操作した後もフォーカスが残る', moved: '同じ欄が残っていれば、その欄にフォーカスがある',
  stuck: '文字の欄で Tab を押すと、次の欄へ移る', keys: '続けて ↓・→・Delete を押しても、アイテムと工程が変わらない',
  held: 'マウスで操作した後は、フォーカスが欄に残らない（文字の欄とメニューを開くボタンを除く）',
};

async function openPage(browser, { ROOT, HTML_NAME }, html = process.env.MIM_FOCUS_HTML || HTML_NAME) {
  const page = await (await browser.createBrowserContext()).newPage(); // 保存領域を、ページごとに分ける
  await page.setViewport({ width: 1584, height: 895 });
  await page.evaluateOnNewDocument((data) => {
    window.__test__ = {};
    window.aiSidebarAPI = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} };
    window.aiAPI = { onRequest() {}, onStatus() {}, ready() {}, connectInfo: async () => ({ claudeCommand: 'claude mcp add mockimagemaker', json: '{}', dev: false }), copyText: async () => true };
    // ウィンドウ（AI メモリ・データの保存先・出力）を開くための、main の窓口の身代わり
    const done = async () => ({ ok: true });
    const rules = ['数値の項目には、単位を付ける', '入力欄は、2 列に並べる'].map((text, i) => ({
      id: `m${i}`, scope: 'item', scopeLabel: 'データベースの項目', text, origin: 'auto', createdAt: '2026-12-22T01:10:00.000Z', lastUsedAt: null,
      enabled: true, author: '設計 太郎', evidence: '', rev: 1, status: 'active', suspendedBy: null,
    }));
    const scopes = [{ id: 'common', label: '共通' }, { id: 'item', label: 'データベースの項目' }];
    window.aiMemoryAPI = {
      list: async () => ({ ok: true, rules, conflicts: [], broken: 0, brokenFiles: [], brokenWritingFile: null, notice: '', limits: { rules: 100, ruleChars: 200 }, scopes }),
      words: async () => ({ ok: true, words: [], limits: { words: 300, wordChars: 60 }, notice: '', broken: 0, brokenFiles: [] }), onChanged() {},
      add: done, update: done, setEnabled: done, remove: done, removeBroken: done, resolve: done, undo: done, addWord: done, removeWord: done,
    };
    const dir = '架空の保存先';
    window.dataLocationAPI = {
      info: async () => ({ ok: true, dir, isDefault: true, defaultDir: dir, network: false, designsBytes: 1000, materials: { files: 1, bytes: 1000 }, total: { files: 2, bytes: 2000 } }),
      choose: async () => null, onProgress() {}, apply: done,
    };
    window.exportAPI = { savePdf: done };
    window.materialsAPI = { available: true, sweep: async () => ({ ok: true }) };
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
  }, JSON.stringify(JSON.parse(fs.readFileSync(STATE, 'utf8')).biz));
  await (await page.createCDPSession()).send('Emulation.setFocusEmulationEnabled', { enabled: true }); // 前面にないページでも、フォーカスを受ける
  await page.goto(pathToFileURL(path.resolve(ROOT, html)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}

const F = (page, fn, arg) => page.evaluate((name, x) => window.__F[name](x), fn, arg);

// フォーカスのある欄を、本物のキーで操作する（日付と色は、選ぶ小さな画面を開かずに値を入れる）
async function operate(page, info) {
  const setValue = (v) => page.evaluate((value) => {
    const e = document.activeElement;
    e.value = value;
    ['input', 'change'].forEach((type) => e.dispatchEvent(new Event(type, { bubbles: true })));
  }, v);
  if (info.type === 'date') return setValue('2026-12-24');
  if (info.type === 'color') return setValue('#336699');
  if (info.tag === 'SELECT') return page.keyboard.press(info.options[0] >= info.options[1] - 1 ? 'ArrowUp' : 'ArrowDown');
  if (info.type === 'checkbox') return page.keyboard.press('Space');
  if (info.type === 'radio') return page.keyboard.press('ArrowRight');
  if (!info.text) return page.keyboard.press('Enter');
  await page.keyboard.type('7');
  return page.keyboard.press('Tab');
}

const short = (id) => (id || '（なし）').replace(/\\"/g, '"').slice(0, 170);
// 欄 n を操作して、外れを wrong に加える。フォーカスを当てられない欄では false（最後の欄の Tab は、ページの外へ移るので外れにしない）
async function auditField(page, n, ids, wrong) {
  const info = await F(page, 'focus', ids[n]);
  if (!info.on) return false;
  const before = await F(page, 'after');
  await operate(page, info);
  let now = await F(page, 'after');
  if (now.dialog) { // 確認のウィンドウが開くボタン。Esc で閉じた後も、フォーカスが残る
    await page.keyboard.press('Escape');
    await new Promise((r) => setTimeout(r, 30));
    now = await F(page, 'after');
  }
  if (now.dialog || now.view !== before.view) return true; // ほかの画面を開くボタン
  const left = await F(page, 'ids');
  const writes = info.text && info.type !== 'date';
  if (!now.active && !(writes && info.last)) wrong.lost.push(short(ids[n]));
  else if (now.active && writes && now.active === ids[n] && left.length > n + 1) wrong.stuck.push(short(ids[n]));
  else if (now.active && !writes && !['radio', 'submit', 'button'].includes(info.type) && now.active !== ids[n] && left.includes(ids[n]) && now.side === before.side) wrong.moved.push(`${short(ids[n])} → ${short(now.active)}`);
  if (!now.chosen || !await F(page, 'pressable')) return true;
  const things = await F(page, 'things');
  for (const k of ['ArrowDown', 'ArrowRight', 'Delete']) await page.keyboard.press(k);
  if (await F(page, 'things') !== things) wrong.keys.push(short(ids[n]));
  return true;
}

// 欄をマウスで押し、フォーカスが欄に残っていれば wrong.held に加える（選択欄は、一覧を開いて閉じてから値を変える。shoot-app-focus-mouse.js の pickByMouse と同じ）
async function auditByMouse(page, id, wrong) {
  const at = await F(page, 'mouseAt', id);
  if (!at) return false;
  const view = (await F(page, 'after')).view;
  await page.mouse.click(at.x, at.y);
  if (at.select) {
    await page.keyboard.press('Escape');
    await F(page, 'pickOther', id);
  }
  if ((await F(page, 'after')).dialog) await page.keyboard.press('Escape'); // 開いた確認のウィンドウを閉じる
  await new Promise((r) => setTimeout(r, 20));
  const now = await F(page, 'after');
  if (!now.dialog && now.view === view && await F(page, 'heldByMouse')) wrong.held.push(`${short(id)} → ${short(now.active)}`);
  return true;
}

// 位置の番号と id だけが違う同じ形の欄は、1 回だけ調べる
const formOf = (name, id) => name.replace(/（.*/, '') + id.replace(/"(id|i|step|edge|role|item|note|mat|partId|state|key|t)":"[^"]*"/g, '');
async function auditPart(page, turn, turns) {
  const names = await page.evaluate(installPageTools, 'd-focus');
  const wrong = { lost: [], moved: [], stuck: [], keys: [], held: [] };
  const seen = new Set();
  let count = 0;
  let mouse = 0;
  for (let i = 0; i < names.length; i += 1) {
    if (i % turns !== turn) continue;
    if (process.env.MIM_FOCUS_ONLY && !names[i].includes(process.env.MIM_FOCUS_ONLY)) continue;
    const ids = await F(page, 'enter', i);
    for (let n = 0; n < ids.length; n += 1) {
      const form = formOf(names[i], ids[n]);
      if (seen.has(form)) continue;
      seen.add(form);
      await F(page, 'enter', i);
      const part = { lost: [], moved: [], stuck: [], keys: [], held: [] };
      try {
        if (await auditField(page, n, ids, part)) count += 1;
        await F(page, 'enter', i);
        if (await auditByMouse(page, ids[n], part)) mouse += 1;
      } catch (e) { console.log('NG 確認の途中のエラー', names[i], short(ids[n]), e.message); }
      Object.keys(part).forEach((k) => part[k].forEach((x) => wrong[k].push(`${names[i]}: ${x}`)));
    }
  }
  return { count, mouse, subjects: names.length, wrong };
}

module.exports = async function shootFocusScenes(browser, env) {
  await shootScenes(browser, env);
  if (process.env.MIM_FOCUS_ONLY !== 'なし') await shootAudit(browser, env);
};
// 決まった操作の場面とウィンドウ（欄の全数調査の前に行う。MIM_FOCUS_ONLY=なし の時は、ここだけを行う）
async function shootScenes(browser, env) {
  const page = await openPage(browser, env);
  await page.evaluate(() => { window.__F = { base: structuredClone(window.__test__.store.state) }; });
  const only = process.env.MIM_FOCUS_SCENE;
  const openOld = process.env.MIM_FOCUS_OLD ? () => openPage(browser, env, process.env.MIM_FOCUS_OLD) : null;
  for (const [name, scene] of Object.entries(scenes)) {
    if (only && name !== only) continue;
    // 直す前の版では途中で止まる場面があるので、場面ごとに続ける
    try { await scene(page, check, { shot: env.shot, operate, openOld }); } catch (e) { check(false, `${name} が途中で止まった`, e.message); }
  }
  await page.browserContext().close();
}
async function shootAudit(browser, env) {
  const errors = [];
  const parts = await Promise.all([0, 1, 2, 3].map(async (turn) => {
    const page = await openPage(browser, env);
    page.on('pageerror', (e) => errors.push(e.message));
    const part = await auditPart(page, turn, 4);
    await page.browserContext().close();
    return part;
  }));
  const r = { count: parts.reduce((n, p) => n + p.count, 0), mouse: parts.reduce((n, p) => n + p.mouse, 0), subjects: parts[0].subjects, wrong: {} };
  Object.keys(LABELS).forEach((k) => { r.wrong[k] = parts.flatMap((p) => p.wrong[k]); });
  Object.entries(LABELS).forEach(([k, label]) => {
    check(!r.wrong[k].length, `${label}（画面と設定 ${r.subjects} 種類・欄 ${k === 'held' ? r.mouse : r.count} 個）`, { 外れ: r.wrong[k].length });
    r.wrong[k].slice(0, Number(process.env.MIM_FOCUS_MAX || 12)).forEach((x) => console.log(`  ${x}`));
  });
  check(!errors.length, 'ページのエラーがない', [...new Set(errors)].slice(0, 5));
}
