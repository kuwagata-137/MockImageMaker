// 編集の機能（v2.2.0。アイテム検索・設定の折りたたみ・設定一括変更・右クリックメニュー・配置補助線）の場面（段階3_01〜）。tools/shoot-app.js の --only=editing から動かす。
// jsdom では確かめられない、位置に関わる動き（吸着・線・メニューのはみ出し・200 個の時の速さ）を、本物のマウスとキーの操作で確かめて OK / NG を出す。
// 単体で開いた HTML（ベンダーに渡す、編集できる HTML）でも、5 つの機能を同じように確かめる
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { systemState, item } = require('../test/ai-fixtures');

const check = (ok, label, detail) => console.log(`${ok ? 'OK' : 'NG'} ${label}`, detail === undefined ? '' : JSON.stringify(detail));
const near = (a, b, d = 0.6) => Math.abs(a - b) <= d;

// 架空の顧客管理（役割 営業・上長）。新規登録の画面に、入力欄 7 つと、8 で割り切れない位置（203）のボタンを置く
function editingSample() {
  const st = systemState();
  const d = st.designs[0];
  d.items.push(item('i4', '担当者', 'user'), item('i5', '取引開始日', 'date', { props: { initial: 'none', initialDate: '' } }), item('i6', '従業員数', 'number', { required: true, props: { min: '0', max: '', decimals: '0', initial: '', unit: '人', to: 'screen', designId: '', screenId: 's2', notice: '' } }), item('i7', '備考', 'text2'));
  const p = (id, x, y, no, itemId, type, w = 320, h = 64) => ({ id, type, x, y, w, h, no, labelPos: 'top', sample: '', placeholder: '', itemId });
  d.screens[0].parts = [
    p('p1', 32, 120, 1, 'i1', 'text1'), p('p2', 32, 208, 2, 'i2', 'text1'), p('p3', 480, 120, 3, 'i3', 'dropdown', 240),
    p('p4', 480, 208, 4, 'i4', 'user'), p('p5', 32, 296, 5, 'i5', 'date', 200), p('p6', 480, 296, 6, 'i6', 'number', 200), p('p7', 32, 384, 7, 'i7', 'text2', 560, 112),
    { id: 'b1', type: 'button', x: 203, y: 560, w: 120, h: 40, no: 8, label: '登録する', labelPos: 'top', sample: '', placeholder: '', required: false, memo: '', props: { style: 'primary', action: '', to: 'screen', designId: '', screenId: 's2', url: '' } },
    { id: 'b2', type: 'button', x: 600, y: 640, w: 120, h: 40, no: 9, label: 'キャンセル', labelPos: 'top', sample: '', placeholder: '', required: false, memo: '', props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '' } },
  ];
  return st;
}
// アイテム 200 個の画面（速さを測る）
function manySample() {
  const st = editingSample();
  st.designs[0].screens[0].height = 2000;
  st.designs[0].screens[0].parts = Array.from({ length: 200 }, (_, i) => ({ id: 'q' + i, type: 'button', x: 24 + (i % 10) * 120 + (i % 3), y: 120 + Math.floor(i / 10) * 80 + (i % 5), w: 88, h: 40, no: i + 1, label: `操作 ${i + 1}`, labelPos: 'top', sample: '', placeholder: '', required: false, memo: '', props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '' } }));
  return st;
}

async function openPage(browser, url, width, height, data) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => check(false, 'ページのエラー', String(e)));
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((json) => {
    window.__test__ = {};
    if (!json) return;
    window.aiSidebarAPI = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} };
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', json);
  }, data ? JSON.stringify(data) : null);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  if (data) await page.evaluate(() => window.__test__.openDesign('d1'));
  return page;
}

const partSel = (id) => `#stage .part[data-part-id="${id}"]`;
const boxOf = async (page, sel) => (await page.$(sel)).boundingBox();
const centerOf = (b) => [b.x + b.width / 2, b.y + b.height / 2];
const rectOf = (page, id) => page.evaluate((i) => { const p = window.__test__.currentScreen().parts.find((q) => q.id === i); return p && { x: p.x, y: p.y, w: p.w, h: p.h }; }, id);
const linesOf = (page) => page.evaluate(() => [...document.querySelectorAll('#align-guides [data-axis]')].map((e) => {
  const r = e.getBoundingClientRect();
  return { axis: e.dataset.axis, at: Number(e.dataset.at), x: r.x + r.width / 2, y: r.y + r.height / 2, thick: Math.min(r.width, r.height) };
}));
const undoAll = (page) => page.evaluate(() => { const T = window.__test__; while (T.store.canUndo()) T.store.undo(); T.selectPart(null); });
const setSel = (page, ids) => page.evaluate((list) => { const T = window.__test__; T.ui.sel = list.map((id) => ({ k: 'p', id })); T.updateEditor(); }, ids);

// from を掴んで、画面設計の座標で dx・dy だけ動かす（放さない）
async function grab(page, sel, dx, dy) {
  const zoom = await page.evaluate(() => window.__test__.ui.zoom);
  const [x, y] = centerOf(await boxOf(page, sel));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx * zoom, y + dy * zoom, { steps: 12 });
  return { zoom, x, y };
}

async function checkSearch(page, shot, tag) {
  await page.click('[data-action="toggle-item-list"]');
  check(await page.evaluate(() => document.activeElement.id === 'pal-search'), `${tag} アイテム検索: 一覧を開くと、検索欄にフォーカスする`);
  await page.keyboard.type('日');
  const hit = await page.evaluate(() => ({ items: [...document.querySelectorAll('#side-box .pal-item span')].map((e) => e.textContent), kinds: [...document.querySelectorAll('#side-box .pal-btn')].map((e) => e.innerText.trim()) }));
  check(hit.items.join() === '取引開始日' && hit.kinds.length === 2, `${tag} アイテム検索: 「日」で絞り込む`, hit);
  if (shot) await shot('アイテム検索');
  await page.keyboard.type('ない');
  if (shot) await shot('アイテム検索_一致がない時');
  // 日本語の変換（IME）。変換の途中では絞り込まず、欄の文字も消えない
  await page.keyboard.press('Escape');
  const cdp = await page.createCDPSession();
  await cdp.send('Input.imeSetComposition', { text: 'ぼた', selectionStart: 2, selectionEnd: 2 });
  const mid = await page.evaluate(() => ({ v: document.querySelector('#pal-search').value, q: window.__test__.ui.palQuery, n: document.querySelectorAll('#side-box .pal-btn').length }));
  await cdp.send('Input.imeSetComposition', { text: 'ボタン', selectionStart: 3, selectionEnd: 3 });
  await cdp.send('Input.insertText', { text: 'ボタン' });
  const done = await page.evaluate(() => ({ v: document.querySelector('#pal-search').value, q: window.__test__.ui.palQuery, kinds: [...document.querySelectorAll('#side-box .pal-btn')].map((e) => e.dataset.type) }));
  check(mid.v === 'ぼた' && mid.q === '' && mid.n > 20 && done.v === 'ボタン' && done.q === 'ボタン' && done.kinds.includes('button'), `${tag} アイテム検索: 変換の途中では一覧を変えず、確定した時に絞り込む`, { mid, done });
  await page.keyboard.press('Escape');
  const one = await page.evaluate(() => [document.querySelector('#pal-search').value, document.querySelector('#pal-panel').hidden]);
  await page.keyboard.press('Escape');
  const two = await page.evaluate(() => document.querySelector('#pal-panel').hidden);
  check(one[0] === '' && one[1] === false && two === true, `${tag} アイテム検索: Esc の 1 回目で欄を空に、2 回目で一覧を閉じる`, { one, two });
}

async function checkFolds(page, shot, tag) {
  await setSel(page, ['p6']);
  const look = () => page.evaluate(() => {
    const box = document.querySelector('#side-settings');
    return {
      folds: [...box.querySelectorAll('[data-fold-key]')].map((f) => [f.dataset.foldKey, f.open, f.querySelector(':scope > summary > .fv').textContent]),
      over: [...box.querySelectorAll('summary')].filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent), wide: box.scrollWidth - box.clientWidth, height: box.scrollHeight,
    };
  });
  const before = await look();
  if (shot) await shot('設定の折りたたみ_初めの状態');
  await page.click('#side-settings [data-fold-key="valueMove"] > summary');
  const after = await look();
  if (shot) await shot('設定の折りたたみ_値移動先を開いた');
  check(!before.folds.find((f) => f[0] === 'valueMove')[1] && after.folds.find((f) => f[0] === 'valueMove')[1] && !before.over.length && before.wide <= 0,
    `${tag} 設定の折りたたみ: 見出しを押すと開く。見出しは右へはみ出さない`, before);
  await page.focus('#side-settings [data-fold-key="valueMove"] > summary');
  await page.keyboard.press('Enter');
  const key = await page.evaluate(() => ({ open: document.querySelector('[data-fold-key="valueMove"]').open, focus: document.activeElement.parentElement.dataset.foldKey }));
  check(!key.open && key.focus === 'valueMove', `${tag} 設定の折りたたみ: Enter でも閉じ、フォーカスは見出しに残る`, key);
  // 入力中に見出しを押しても、文字が保存され、1 回で開閉する
  await page.click('#side-settings [data-pf="label"]', { count: 3 });
  await page.keyboard.type('社員数');
  await page.click('#side-settings [data-fold-key^="type"] > summary');
  const typed = await page.evaluate(() => ({ name: window.__test__.currentDesign().items.find((x) => x.id === 'i6').name, open: document.querySelector('[data-fold-key^="type"]').open }));
  check(typed.name === '社員数' && !typed.open, `${tag} 設定の折りたたみ: 入力中に見出しを押しても、文字を保存して 1 回で閉じる`, typed);
  await page.click('#side-settings [data-fold-key^="type"] > summary');
  await undoAll(page);
}

async function checkLockedFold(page, tag) {
  const open = await page.evaluate(() => {
    const T = window.__test__;
    T.openDesign('d2');
    T.openItemsPanel();
    T.selectItem('o1');
    return document.querySelector('#side-settings fieldset').disabled;
  });
  await page.click('#side-settings [data-fold-key="valueMove"] > summary');
  const now = await page.evaluate(() => document.querySelector('[data-fold-key="valueMove"]').open);
  check(open && now, `${tag} 設定の折りたたみ: 変更できない区分（取り込んだ項目）の中の見出しも、押すと開く`);
  await page.click('#side-settings [data-fold-key="valueMove"] > summary');
  await page.evaluate(() => window.__test__.openDesign('d1'));
}

async function checkBulk(page, shot, tag) {
  await setSel(page, ['p1', 'p2', 'p6', 'b1']);
  const see = () => page.evaluate(() => ({
    req: (({ checked, indeterminate }) => ({ checked, indeterminate }))(document.querySelector('[data-bulk="required"]')),
    notes: [...document.querySelectorAll('[data-bulk-note]')].map((e) => e.textContent), wide: document.querySelector('#side-settings').scrollWidth - document.querySelector('#side-settings').clientWidth,
  }));
  await page.evaluate(() => { window.__test__.actions.updatePart('d1', 's1', 'p1', { viewers: ['上長'] }); document.querySelector('[data-fold-key="multiSettings"]').scrollIntoView({ block: 'center' }); });
  const before = await see();
  if (shot) await shot('設定一括変更_値が違う時');
  await page.click('#side-settings [data-bulk="required"]');
  const after = await see();
  if (shot) await shot('設定一括変更_必須にした後');
  const req = await page.evaluate(() => { const T = window.__test__; const v = () => ['i1', 'i2', 'i6'].map((i) => T.currentDesign().items.find((x) => x.id === i).required); const a = v(); T.store.undo(); return [a, v()]; });
  check(before.req.indeterminate && after.req.checked && !after.req.indeterminate && before.wide <= 0 && JSON.stringify(req) === '[[true,true,true],[true,false,true]]',
    `${tag} 設定一括変更: 複数の値 → 全部必須 → 元に戻す 1 回で戻る`, { notes: before.notes, req });
  await undoAll(page);
}

async function checkMenu(page, shot, tag, size) {
  await page.mouse.click(...centerOf(await boxOf(page, partSel('p3'))), { button: 'right' });
  const see = () => page.evaluate(() => ({
    sel: window.__test__.ui.sel.map((x) => x.id),
    menus: [...document.querySelectorAll('.ctx-menu')].map((m) => { const r = m.getBoundingClientRect(); return { labels: [...m.querySelectorAll('.cm-label')].map((e) => e.textContent), in: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, x: r.x, y: r.y, w: r.width, h: r.height }; }),
  }));
  const a = await see();
  if (shot) await shot('右クリックメニュー_アイテムの上');
  check(a.sel.join() === 'p3' && a.menus.length === 1 && a.menus[0].labels.length === 4 && a.menus[0].in, `${tag} 右クリックメニュー: 選んでいないアイテムを選んでから開く`, a);
  await page.keyboard.press('Escape');
  await setSel(page, ['p1', 'p3', 'p5']);
  await page.mouse.click(...centerOf(await boxOf(page, partSel('p3'))), { button: 'right' });
  await page.hover('.ctx-menu [data-ctx-sub]');
  const b = await see();
  if (shot) await shot('右クリックメニュー_配置の下位メニュー');
  check(b.sel.length === 3 && b.menus.length === 2 && b.menus[1].in && b.menus[1].x >= b.menus[0].x + b.menus[0].w - 1, `${tag} 右クリックメニュー: 選択を保ち、［配置］にマウスを重ねると右に開く`, b.menus.map((m) => [m.x, m.y, m.w, m.h]));
  await page.click('.ctx-sub [data-action="align-left"]');
  check((await rectOf(page, 'p3')).x === 32, `${tag} 右クリックメニュー: 左揃え`);
  await undoAll(page);
  // 画面の端。右下の隅で開いても、メニューも下位メニューもはみ出さない（右に入らない時は、下位メニューを左に開く）
  for (const [x, y] of [[size[0] - 340, size[1] - 110], [80, 140]]) {
    await setSel(page, ['p1', 'p3']);
    await page.evaluate(([px, py]) => { const t = document.querySelector('.part[data-part-id="p3"]'); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: px, clientY: py })); }, [x === 80 ? x : size[0] - 6, x === 80 ? y : size[1] - 6]);
    await page.hover('.ctx-menu [data-ctx-sub]');
    const e = await see();
    check(e.menus.length === 2 && e.menus.every((m) => m.in) && (x === 80 || e.menus[1].x < e.menus[0].x), `${tag} 右クリックメニュー: 画面の${x === 80 ? '左上' : '右下の隅'}でもはみ出さない`, e.menus.map((m) => [m.x, m.y, m.w, m.h]));
    if (shot && x !== 80) await shot('右クリックメニュー_画面の右下の隅');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  // 何もない所
  const scr = await boxOf(page, '#stage .screen');
  await undoAll(page);
  await page.mouse.click(scr.x + scr.width * 0.8, scr.y + scr.height * 0.9, { button: 'right' });
  const c = await see();
  if (shot) await shot('右クリックメニュー_何もない所');
  check(c.menus[0].labels.length === 2, `${tag} 右クリックメニュー: 何もない所`, c.menus[0].labels);
  await page.keyboard.press('Escape');
  // 左右のボタンの同時押し（どちらを先に離しても、メニューを出さない）
  const [x, y] = centerOf(await boxOf(page, partSel('p2')));
  for (const first of ['left', 'right']) {
    const other = first === 'left' ? 'right' : 'left';
    await page.mouse.move(x, y);
    await page.mouse.down({ button: first });
    await page.mouse.down({ button: other });
    await page.mouse.up({ button: first === 'left' ? 'right' : 'left' });
    await page.mouse.up({ button: first === 'left' ? 'left' : 'right' });
    await new Promise((r) => setTimeout(r, 60));
    const m = await page.evaluate(() => [window.__test__.ui.mode, document.querySelectorAll('.ctx-menu').length]);
    check(m[0] === (first === 'left' ? 'hand' : 'select') && m[1] === 0, `${tag} 右クリックメニュー: 左右のボタンの同時押し（${first} が先）では表示しない`, m);
  }
  // キー
  await setSel(page, ['p2']);
  await page.keyboard.press('ContextMenu');
  const k1 = await see();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const n = await page.evaluate(() => window.__test__.currentScreen().parts.length);
  await page.keyboard.down('Shift');
  await page.keyboard.press('F10');
  await page.keyboard.up('Shift');
  const k2 = await see();
  await page.keyboard.press('Escape');
  const k3 = await see();
  check(k1.menus.length === 1 && n === 10 && k2.menus.length === 1 && !k3.menus.length, `${tag} 右クリックメニュー: メニューキー → ↓ → Enter で複製、Shift+F10 で開き、Esc で閉じる`, { n });
  await undoAll(page);
}

async function checkGuides(page, shot, tag) {
  // 動かす: b2 の左の端を、b1（203）の左の端へ。5 ドット（ウィンドウの上で 3 前後）手前で止める
  const { zoom } = await grab(page, partSel('b2'), -394, 1);
  const lines = await linesOf(page);
  const el = await boxOf(page, partSel('b2'));
  const ref = await boxOf(page, partSel('b1'));
  if (shot) await shot('配置補助線_動かしている途中');
  await page.mouse.up();
  const r = await rectOf(page, 'b2');
  check(r.x === 203 && r.y === 640 && near(el.x, ref.x) && lines.some((l) => l.axis === 'x' && l.at === 203 && near(l.x, ref.x, 1) && near(l.thick, 1.5, 0.3)),
    `${tag} 配置補助線: 203 の左の端に正確に合う。線の位置と太さ（ウィンドウの上で 1.5）`, { zoom, r, lines });
  check(!(await linesOf(page)).length, `${tag} 配置補助線: 放すと線が消える`);
  // その後に複製・縦だけの移動・大きさの変更をしても、横は 203 のまま
  await page.keyboard.down('Control');
  await page.keyboard.press('d');
  await page.keyboard.up('Control');
  const dup = await page.evaluate(() => { const p = window.__test__.currentPart(); return [p.x, p.y]; });
  await page.keyboard.press('Delete');
  await page.evaluate(() => window.__test__.selectPart('b2'));
  await grab(page, partSel('b2'), 0, 21);
  await page.mouse.up();
  const v = await rectOf(page, 'b2');
  await grab(page, `${partSel('b2')} [data-grip="e"]`, 27, 0); // 右の端を、p1・p2 の右の端（352）へ
  if (shot) await shot('配置補助線_大きさを変えている途中');
  await page.mouse.up();
  const w = await rectOf(page, 'b2');
  check(dup.join() === '219,656' && v.x === 203 && v.y === 664 && w.x === 203 && w.y === 664 && w.w === 149, `${tag} 配置補助線: 複製・縦の移動・幅の変更の後も、触っていない向きは変わらない`, { dup, v, w });
  await undoAll(page);
  // Alt
  await page.keyboard.down('Alt');
  await grab(page, partSel('b2'), -394, 1);
  const altLines = (await linesOf(page)).length;
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const alt = await rectOf(page, 'b2');
  check(alt.x === 208 && altLines === 0, `${tag} 配置補助線: Alt を押している間は吸着しない（8 刻みの 208）`, alt);
  await undoAll(page);
  // いくつかを動かす
  await setSel(page, ['p6', 'b2']);
  await grab(page, partSel('b2'), -273, 0);
  const g = await linesOf(page);
  if (shot) await shot('配置補助線_いくつかを動かしている途中');
  await page.mouse.up();
  const [g6, gb] = [await rectOf(page, 'p6'), await rectOf(page, 'b2')];
  check(gb.x - g6.x === 120 && g6.x === 203, `${tag} 配置補助線: いくつかを動かす時は、全体の枠でそろえ、間隔を変えない`, { g6, gb, g });
  await undoAll(page);
  // アイテム一覧から置く
  await page.click('[data-action="toggle-item-list"]');
  const btn = await boxOf(page, '.pal-btn[data-type="number"]');
  const b1 = await boxOf(page, partSel('b1'));
  await page.mouse.move(...centerOf(btn));
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 6 }); // アイテム一覧の外へ 1 回出ると、一覧の下にも置ける
  await page.mouse.move(b1.x + 8 + 3, b1.y + 60, { steps: 6 }); // 影の左上は、マウスから 8 ドット左上
  const ghost = await boxOf(page, '.place-ghost');
  if (shot) await shot('配置補助線_置いている途中');
  await page.mouse.up();
  const placed = await page.evaluate(() => { const p = window.__test__.currentPart(); return { x: p.x, y: p.y, w: p.w, h: p.h, type: p.type }; });
  const on = await boxOf(page, '#stage .part.sel');
  check(placed.type === 'number' && placed.x === 203 && near(ghost.x, on.x, 1) && near(ghost.y, on.y, 1) && near(ghost.width, on.width, 1), `${tag} 配置補助線: 置く時も 203 に合い、影の位置と大きさのとおりに置く`, { placed, ghost, on });
  await undoAll(page);
  await page.evaluate(() => { if (!document.querySelector('#pal-panel').hidden) window.__test__.togglePalette(); });
}

// アイテム 200 個の画面で、1 回の移動の処理にかかる時間（イベントの処理と、1 コマの間隔）を測る
async function measureMany(browser, url, shot) {
  const page = await openPage(browser, url, 1264, 735, manySample());
  for (const [name, ids] of [['1 個', ['q55']], ['20 個', Array.from({ length: 20 }, (_, i) => 'q' + (50 + i))]]) {
    await setSel(page, ids);
    const [x, y] = centerOf(await boxOf(page, partSel('q55')));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y + 4);
    const m = await page.evaluate(async ([px, py]) => {
      const times = [], frames = [];
      let last = performance.now();
      for (let i = 0; i < 120; i++) {
        const t = performance.now();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: px + 10 + i, clientY: py + 4 + (i % 40), buttons: 1 }));
        document.body.offsetHeight; // 描く前の配置の計算まで含める
        times.push(performance.now() - t);
        await new Promise((r) => requestAnimationFrame(r));
        frames.push(performance.now() - last);
        last = performance.now();
      }
      const stat = (l) => { const s = [...l].sort((a, b) => a - b); return { 中央: +s[60].toFixed(2), 上位5パーセント: +s[114].toFixed(2), 最大: +s[119].toFixed(2) }; };
      return { 処理ミリ秒: stat(times), コマの間隔ミリ秒: stat(frames), 線: document.querySelectorAll('#align-guides i').length };
    }, [x, y]);
    if (name === '1 個') await shot(page, '段階3_30_配置補助線_アイテム200個');
    await page.mouse.up();
    check(m.処理ミリ秒.上位5パーセント < 16, `アイテム 200 個の画面で ${name}を動かす時間（1 コマ 16 ミリ秒より短い）`, m);
    await undoAll(page);
  }
  await page.close();
}

module.exports = async function shootEditing(browser, { ROOT, HTML_NAME, shot }) {
  const url = pathToFileURL(path.join(ROOT, HTML_NAME)).href;
  let standalone = '';
  for (const [w, h, min] of [[1264, 735, 0.65], [1584, 895, 0.85]]) { // 枠を含めて 1280 × 800・1600 × 960 のウィンドウの中身
    const page = await openPage(browser, url, w, h, editingSample());
    const m = await page.evaluate(() => ({ zoom: window.__test__.ui.zoom, over: document.querySelector('#toolbar').scrollWidth - document.querySelector('#toolbar').clientWidth }));
    check(m.zoom >= min && m.over <= 0, `中身 ${w} × ${h} の倍率（${min * 100}% 以上）と、ツールバーのはみ出し`, m);
    let n = 0;
    const snap = (name) => shot(page, `段階3_${String(++n).padStart(2, '0')}_${name}_${w}x${h}`);
    const tag = `[${w}]`;
    await checkSearch(page, snap, tag);
    await checkFolds(page, snap, tag);
    await checkLockedFold(page, tag);
    await checkBulk(page, snap, tag);
    await checkMenu(page, snap, tag, [w, h]);
    await checkGuides(page, snap, tag);
    const z = await page.evaluate(() => window.__test__.ui.zoom);
    check(z === m.zoom, `${tag} 全部の操作の後も、倍率は同じ`, z);
    if (!standalone) standalone = await page.evaluate(() => { const T = window.__test__; return T.buildStandaloneHtml(T.currentDesign(), T.store.state); });
    await page.close();
  }
  await measureMany(browser, url, shot);
  // 単体で開いた HTML
  const dir = path.join(ROOT, '.devdata', 'v220', 'stage3');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'standalone-editing.html');
  fs.writeFileSync(file, standalone);
  try {
    const page = await openPage(browser, pathToFileURL(file).href, 1264, 735, null);
    const tag = '[出力した HTML]';
    await checkSearch(page, null, tag);
    await checkFolds(page, null, tag);
    await shot(page, '段階3_31_出力したHTML_1264x735');
    await checkBulk(page, null, tag);
    await checkMenu(page, null, tag, [1264, 735]);
    await checkGuides(page, null, tag);
    check(await page.evaluate(() => localStorage.getItem('mockimagemaker.panels.v1') === null), `${tag} パネルの設定を、どこにも保存しない`);
    await page.close();
  } finally {
    fs.unlinkSync(file);
  }
};
module.exports.parts = { check, openPage, editingSample, partSel, boxOf, centerOf, rectOf, linesOf, undoAll, setSel, grab }; // shoot-app-editing-audit.js が使う
