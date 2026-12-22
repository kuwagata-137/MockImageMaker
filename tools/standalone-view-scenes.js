// 出力した HTML と、前の版の表示・AI の変更の帯の場面（v2.2.0 段階 7）。tools/check-standalone-view.js から動かす。架空の顧客管理だけを使う
'use strict';

const { editingSample } = require('./shoot-app-editing').parts;
const { installViewCrawl } = require('./standalone-view-crawl');

const SIZES = [[1264, 735], [1584, 895]]; // 枠を含めて 1280 × 800・1600 × 960 のウィンドウの中身
const KEY = 'mockimagemaker.v1', PREFS = 'mockimagemaker.panels.v1';
const SECRETS = { memory: '目印メモリの決まり', word: '目印辞書の語', prefs: '目印パネルの設定', note: '目印設計ノート', snapshot: '目印版の写し', trash: '目印ごみ箱の説明' };
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 出力した HTML に入ってはいけない所（AI メモリ・辞書・パネルの設定・設計ノート・版の写し・ごみ箱の画面設計）に、目印の文字を入れた見本
function secretSample() {
  const st = editingSample();
  const [d] = st.designs;
  const snap = { ...structuredClone(d), description: SECRETS.snapshot };
  delete snap.revisions;
  d.revisions = [{ id: 'r1', kind: 'revision', no: 1, date: '2026-10-02T00:00:00.000Z', note: '最初の版。', baseNo: null, changes: null, snapshot: snap }];
  st.designs[2].description = SECRETS.trash;
  st.systems[0].notes = { summary: SECRETS.note };
  return st;
}

async function openAt(env, url, [width, height], { data = null, desktop = false } = {}) {
  const page = await env.browser.newPage();
  page.on('pageerror', (e) => env.check(false, 'ページのエラー', String(e)));
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((json, desk, keys, secrets) => {
    window.__test__ = {};
    window.__saved = [];
    // 保存のウィンドウの身代わり（書いた中身を __saved に残す）
    window.showSaveFilePicker = async ({ suggestedName }) => ({ name: suggestedName, createWritable: async () => { let t = ''; return { write: async (x) => { t += x; }, close: async () => { window.__saved.push({ name: suggestedName, html: t }); } }; } });
    // 印刷画面は開かず、印刷する文書だけを __prints に残す
    window.__prints = [];
    new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => {
      if (n.id !== 'mim-print-frame') return;
      n.addEventListener('load', () => { n.contentWindow.print = () => window.__prints.push(n.srcdoc); }, { once: true });
    }))).observe(document, { childList: true, subtree: true });
    if (!json) return;
    localStorage.clear();
    localStorage.setItem(keys[0], json);
    localStorage.setItem(keys[1], JSON.stringify({ aiOpen: true, sideW: 390, palPinned: true, palOpen: true, folds: { viewers: true, [secrets.prefs]: true } }));
    if (!desk) return;
    window.aiSidebarAPI = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} };
    const memory = { notes: [{ id: 'n1', text: secrets.memory, enabled: true }], words: [{ id: 'w1', from: secrets.word, to: '語' }] };
    window.aiMemoryAPI = new Proxy({}, { get: (_, k) => (k === 'onChanged' ? () => {} : async () => structuredClone(memory)) });
  }, data ? JSON.stringify(data) : null, desktop, [KEY, PREFS], SECRETS);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}
// アプリで画面設計 d1 を HTML に出力する
async function exportHtml(env, url, data, desktop) {
  const page = await openAt(env, url, SIZES[0], { data, desktop });
  const html = await page.evaluate(() => { const T = window.__test__; T.openDesign('d1'); return T.buildStandaloneHtml(T.currentDesign(), T.store.state); });
  await page.close();
  return html;
}
// 押せる物（見えていて、押せない状態でなく、上に何も重なっていない）と、重なって押せない物の一覧
const hitTest = (page, roots) => page.evaluate((sel) => {
  const out = { on: 0, covered: [], outside: [], off: 0 };
  document.querySelectorAll(sel).forEach((e) => {
    if (!e.checkVisibility()) return;
    const r = e.getBoundingClientRect();
    if (!r.width) return;
    const name = (e.textContent.trim() || e.title || e.id).slice(0, 24);
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) { out.outside.push(name); return; }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(e.contains(hit) || hit.contains(e))) { out.covered.push([name, hit && (hit.id || hit.className)]); return; }
    out[e.disabled ? 'off' : 'on'] += 1;
  });
  return out;
}, roots);
const overflow = (page) => page.evaluate(() => ['.ui-top', '.sa-bar', '#toolbar', '#rv-band', '#ai-band', '#ai-warn'].map((s) => {
  const e = document.querySelector(s);
  return e && e.checkVisibility() ? [s, e.scrollWidth - e.clientWidth] : null;
}).filter((x) => x && x[1] > 0));

// ── 出力した HTML ──
async function html(env) {
  const { check, shot } = env;
  const out = await exportHtml(env, env.appUrl, secretSample(), true);
  // script の中の「目印」はないので、文書全体で見る
  Object.entries(SECRETS).forEach(([k, v]) => check(!out.includes(v), `出力した HTML に「${v}」（${k}）が入っていない`));
  const url = env.write('standalone.html', out);
  for (const size of env.sizes || SIZES) {
    const tag = `[${size[0]}]`;
    const page = await openAt(env, url, size);
    const first = await page.evaluate(() => {
      const shown = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility()).map((e) => e.id || e.className);
      const T = window.__test__;
      return { ai: shown('#ais-toggle, #ai-chip, .side-tab:not(.lone), #side-ai, .ai-side, [data-action^="ai-"], [data-action="show-ai-tab"]'), words: [...document.querySelectorAll('#app button, #app h2, #app h3, #app label')].filter((e) => e.checkVisibility() && /AI|Claude/.test(e.textContent + e.title)).map((e) => e.textContent.trim()), zoom: T.ui.zoom, head: document.querySelector('#side-panel').innerText.split('\n')[0], sideW: document.querySelector('#side-panel').getBoundingClientRect().width, pal: document.querySelector('#pal-panel').checkVisibility(), prefs: localStorage.getItem('mockimagemaker.panels.v1') };
    });
    check(!first.ai.length && !first.words.length, `${tag} AI サイドバー・AI メモリ・連携の入口が見えない`, first);
    check(first.sideW === 320 && !first.pal, `${tag} 出力した人のパネルの設定（幅・固定）を引き継がない`);
    check(!(await overflow(page)).length, `${tag} 上の帯・案内の帯・ツールバーがはみ出さない`, await overflow(page));
    const hit = await hitTest(page, '.ui-top button, #sa-bar button, #toolbar > .rgroup .ui-btn, #toolbar .fold-btn, #ed-rail button, .ui-strip button');
    check(!hit.covered.length && !hit.outside.length, `${tag} ボタンが全部、画面の中にあって重ならない`, hit);
    await shot(page, `01_出力したHTML_${size.join('x')}`);
    await rail(page, env, tag);
    await findAndCheck(page, env, tag, size);
    await menusAndMode(page, env, tag);
    await printPdf(page, env, tag);
    // file: のページどうしは保存領域が同じなので、アプリが保存した設定が見えている。それを書き換えないことを確かめる
    check((await page.evaluate((k) => localStorage.getItem(k), PREFS)) === first.prefs, `${tag} 操作した後も、パネルの設定を保存しない`);
    await page.close();
  }
}
async function rail(page, env, tag) {
  for (const [key, view] of [['items', 'items'], ['map', 'map'], ['process', 'process'], ['flow', 'flow'], ['screen', 'screen']]) {
    await page.click(`#ed-rail [data-rail="${key}"]`);
    const s = await page.evaluate(() => ({ panel: window.__test__.ui.panel, side: document.querySelector('#side-panel').checkVisibility(), text: document.querySelector('#db-view').innerText.slice(0, 40) }));
    env.check(s.panel === view, `${tag} 左の［${key}］で移る`, s);
  }
}
async function findAndCheck(page, env, tag, size) {
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await page.waitForSelector('#gs-input');
  env.check((await text(page, '#gs-list')).includes('この画面設計の名前と'), `${tag} 全体検索の案内は、この画面設計だけの言葉`);
  await page.type('#gs-input', '備考');
  await page.waitForSelector('.gs-row');
  await env.shot(page, `02_出力したHTML_全体検索_${size.join('x')}`);
  await page.keyboard.press('Enter');
  const found = await page.evaluate(() => ({ dialog: !!document.querySelector('.modal'), sel: window.__test__.ui.sel, item: window.__test__.ui.itemId, title: document.querySelector('#side-settings').innerText.slice(0, 60) }));
  env.check(!found.dialog && (found.sel.length || found.item), `${tag} 検索結果の行で、その場所を開く`, found);
  await page.click('#toolbar [data-action="design-check"]');
  await page.waitForSelector('#side-check .ck-row');
  await env.shot(page, `03_出力したHTML_点検_${size.join('x')}`);
  const n = (await page.$$('#side-check .ck-row')).length;
  await page.click('#side-check .ck-row');
  const row = await page.evaluate(() => ({ back: document.querySelector('#side-check').innerText, sel: window.__test__.ui.sel.length }));
  env.check(n > 0 && /点検結果/.test(row.back), `${tag} 点検の行を押すと、その場所を開いて［点検結果へ戻る］を表示する`, { n, ...row });
  await page.evaluate(() => { window.__test__.runCommand('endCheck'); window.__test__.selectPart(null); });
}
async function menusAndMode(page, env, tag) {
  for (const key of ['screen', 'edit', 'align', 'items']) {
    await page.click(`#toolbar .fold-btn[data-fold="${key}"]`);
    const hit = await hitTest(page, `#toolbar .rgroup[data-fold="${key}"] .fold-pop button`);
    env.check(hit.on + hit.off > 0 && !hit.covered.length && !hit.outside.length, `${tag} メニュー ${key} が開いて、全部見える`, hit);
    await page.keyboard.press('Escape');
  }
  await page.click('#tb-walk');
  env.check(await page.evaluate(() => !!document.querySelector('#walk-root #wk-band')), `${tag} ［操作確認］で操作確認モードを始める`);
  await page.keyboard.press('Escape');
}
async function printPdf(page, env, tag) {
  await page.click('#tb-pdf');
  await page.waitForSelector('.modal [data-dlg="ok"]');
  await page.click('.modal [data-dlg="ok"]');
  await page.waitForFunction(() => window.__prints.length > 0, { timeout: 20000 });
  const n = await page.evaluate(() => (window.__prints[0].match(/class="pg[ "]/g) || []).length);
  env.check(n > 3, `${tag} ［PDF を出力する］で、印刷する文書を作る`, { ページ: n });
}

// ── 保存し直す ──
async function save(env) {
  const { check } = env;
  let url = env.write('standalone-save.html', await exportHtml(env, env.appUrl, secretSample(), true));
  let saved = '';
  for (const round of [1, 2]) {
    const page = await openAt(env, url, SIZES[0]);
    const tag = `[${round} 回目]`;
    check((await text(page, '#sa-state')) === '', `${tag} 開いた時は、保存していない変更がない`);
    await page.click('#stage .part[data-part-id="p2"]');
    await page.evaluate(() => { const s = document.querySelector('#side-settings [data-pf="label"], #side-settings [data-if="name"], #side-settings input[type="text"]'); s.focus(); s.select(); });
    await page.keyboard.type(`会社名${round}`);
    await page.keyboard.down('Control'); await page.keyboard.press('s'); await page.keyboard.up('Control'); // 入力の途中で保存する
    await page.waitForFunction(() => window.__saved.length === 1);
    const s = await page.evaluate(() => ({ state: document.querySelector('#sa-state').textContent, dirty: window.__test__.isStandaloneDirty(), name: window.__saved[0].name }));
    check(s.state === '✓ 保存しました' && !s.dirty, `${tag} 入力の途中の Ctrl+S で保存し、状態を表示する`, s);
    saved = await page.evaluate(() => window.__saved[0].html);
    check(saved.includes(`会社名${round}`), `${tag} 入力の途中の文字も保存する`);
    await page.click('#stage .part[data-part-id="b1"]');
    await page.keyboard.press('ArrowRight');
    check((await text(page, '#sa-state')) === '● 保存していない変更があります', `${tag} 変更すると「保存していない変更があります」を表示する`);
    await page.click('#toolbar [data-action="save-html"]');
    await page.waitForFunction(() => window.__saved.length === 2);
    saved = await page.evaluate(() => window.__saved[1].html);
    url = env.write(`standalone-save${round}.html`, saved);
    await page.close();
  }
  Object.values(SECRETS).forEach((v) => check(!saved.includes(v), `保存し直した HTML に「${v}」が入っていない`));
  await importInto(env, saved, '会社名2', '保存し直した HTML');
}
// アプリに取り込む（同じ画面設計があるので、確認のウィンドウで置き換える）。一覧にない時は、追加する
async function importInto(env, out, word, label) {
  const page = await openAt(env, env.appUrl, SIZES[0], { data: secretSample(), desktop: true });
  const res = await page.evaluate(async (h) => {
    const T = window.__test__;
    const p = T.importHtmlText(h);
    await new Promise((r) => setTimeout(r, 200));
    const ok = document.querySelector('.modal [data-dlg="ok"]');
    if (ok) ok.click();
    const r = await p;
    const d = T.store.state.designs.find((x) => x.id === 'd1');
    return { status: r && r.status, items: d.items.map((i) => i.name), revs: d.revisions.map((x) => x.kind), snapshot: !!(d.revisions.find((x) => x.id === 'r1') || {}).snapshot };
  }, out);
  env.check(res.status === 'replaced' && res.items.includes(word), `${label}を、アプリに取り込んで置き換える`, res);
  env.check(res.snapshot && res.revs.includes('import'), `${label}: 改訂履歴の版の写しを残し、「取り込む前の状態」を追加する`, res);
  const added = await page.evaluate(async (h) => {
    const T = window.__test__;
    T.actions.trashDesign('d1'); T.actions.deleteDesignForever('d1');
    const r = await T.importHtmlText(h);
    T.openDesign('d1');
    return { status: r && r.status, parts: T.currentScreen().parts.length };
  }, out);
  env.check(added.status === 'added' && added.parts === 9, `${label}を、一覧にない時は追加し、開ける`, added);
  await page.close();
}

// ── 前の版のアプリで出力した HTML ──
async function importOld(env) {
  if (!env.oldUrl) { console.log('--old がないので、確かめない'); return; }
  const out = await exportHtml(env, env.oldUrl, secretSample(), false);
  const page = await openAt(env, env.write('old.html', out), SIZES[0]);
  await page.evaluate(() => { window.__test__.actions.updateItem('d1', 'i2', { label: '会社名（旧版で変更）' }); return window.__test__.saveStandalone(); });
  const saved = await page.evaluate(() => window.__saved[0].html);
  await page.close();
  await importInto(env, saved, '会社名（旧版で変更）', '前の版のアプリで出力した HTML');
}

// ── 前の版の表示 ──
// CRM の見本（アイテムの種類が多い）で、画面設計ごとに版を作り、前の版を開いて全部押す
async function view(env) {
  const { check, shot } = env;
  const data = secretSample();
  for (const size of env.sizes || SIZES) {
    const page = await openAt(env, env.appUrl, size, { data, desktop: true });
    await page.evaluate(() => { const T = window.__test__; T.openDesign('d1'); T.showAiTab(false); T.actions.updateItem('d1', 'i2', { label: '変更した名前' }); T.startViewRevision('r1'); });
    const states = { '画面': '', '項目一覧': 'openItems', '関連図': 'openMap', 'ステータスの流れ': 'openProcess', '画面遷移図': 'openFlow' };
    for (const [i, [name, cmd]] of Object.entries(states).entries()) {
      await page.evaluate((c) => window.__test__.runCommand(c || 'openScreenPanel'), cmd);
      const hit = await hitTest(page, '#rv-band button, #toolbar .ui-btn, #toolbar .fold-btn, #ed-rail button, .ui-top button, #side-panel .side-tab');
      check(!hit.covered.length && !hit.outside.length && !(await overflow(page)).length, `[${size[0]}] 前の版の${name}: 帯・ツールバー・左の列・右のパネルが重ならない`, { hit, over: await overflow(page) });
      await shot(page, `1${i}_前の版_${name}_${size.join('x')}`);
    }
    await page.evaluate(() => { const T = window.__test__; T.runCommand('openScreenPanel'); T.selectPart('p1'); });
    await shot(page, `15_前の版_アイテムを選んだ_${size.join('x')}`);
    await viewByHand(page, env, `[${size[0]}]`, size);
    await page.close();
  }
}
// 本物のマウスとキーで、前の版の画面設計を触る（どれも、何も変わらない）
async function viewByHand(page, env, tag, size) {
  const base = await page.evaluate(() => { const T = window.__test__; window.__base = JSON.stringify([T.store.realState, T.store.state]); return window.__base.length; });
  const same = async (what) => {
    const ok = await page.evaluate(() => { const T = window.__test__; return T.store.isViewing && JSON.stringify([T.store.realState, T.store.state]) === window.__base; });
    env.check(ok, `${tag} 前の版: ${what}で、何も変わらない`);
  };
  const center = async (sel) => { const b = await (await page.$(sel)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const [x, y] = await center('#stage .part[data-part-id="p3"]');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 60, { steps: 5 }); await page.mouse.up();
  await same('アイテムのドラッグ');
  await page.mouse.click(x, y);
  for (const k of ['Delete', 'Backspace', 'ArrowRight', 'F2', 'Enter', 'a']) await page.keyboard.press(k);
  for (const k of ['c', 'v', 'd', 'x', 'z', 'y', 'a', 'g']) { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); }
  await same('キー（Delete・矢印・Ctrl+V など）');
  await page.mouse.click(x, y, { count: 2 });
  await same('ダブルクリック');
  await page.mouse.click(x, y, { button: 'right' });
  const menu = await page.$$eval('#ctx-menu-root [role="menuitem"]', (l) => l.map((b) => [b.textContent.trim(), !b.disabled]));
  await env.shot(page, `16_前の版_右クリック_${size.join('x')}`);
  env.check(menu.filter(([, on]) => on).every(([t]) => /コピーする|すべて選ぶ/.test(t)), `${tag} 前の版の右クリックメニューは、コピーと「すべて選ぶ」だけ押せる`, menu);
  await page.keyboard.press('Escape');
  const [sx, sy] = await center('#screen-list .sl-item');
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx + 140, sy, { steps: 8 }); await page.mouse.up();
  await same('縮小画像のドラッグ');
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await page.waitForSelector('#gs-input');
  await page.type('#gs-input', '区分');
  await page.keyboard.press('Enter');
  await wait(50);
  await same('全体検索の行');
  await page.click('#toolbar [data-action="design-check"]');
  await env.shot(page, `17_前の版_点検_${size.join('x')}`);
  if (await page.$('#side-check .ck-row')) await page.click('#side-check .ck-row');
  await same('点検の行');
  return base;
}

// ── 前の版の表示中に、押せるものを全部押す ──
async function crawl(env) {
  const page = await openAt(env, env.appUrl, SIZES[0], { data: secretSample(), desktop: true });
  await page.evaluate(installViewCrawl);
  const names = await page.evaluate(() => window.__V.prepare());
  const all = { 押した数: 0, 状態の数: 0 };
  for (const i of env.designs.length ? env.designs : names.keys()) {
    const r = await page.evaluate((n) => window.__V.run(n), i);
    all.押した数 += r.pressed; all.状態の数 += r.states;
    env.check(!r.changed.length, `前の版の「${names[i]}」: 押せるものを全部押しても、保存データが変わらない`, r.changed.length ? r.changed.slice(0, 8) : { 押した数: r.pressed });
    if (r.refused.length) console.log('  押せるが、断られるもの:', JSON.stringify([...new Set(r.refused)].slice(0, 20)));
    if (r.silent.length) console.log('  押せるが、何も起きないもの:', JSON.stringify([...new Set(r.silent)].slice(0, 20)));
    if (r.noReason.length) console.log('  押せない理由が吹き出しにないもの:', JSON.stringify([...new Set(r.noReason)].slice(0, 30)));
  }
  console.log('  合計:', JSON.stringify(all));
  await page.close();
}

// ── AI の変更の帯 ──
async function bands(env) {
  const { check, shot } = env;
  const page = await openAt(env, env.appUrl, SIZES[0], { data: secretSample(), desktop: true });
  const ai = (tool, args) => page.evaluate((t, a) => window.__test__.aiDispatch(t, a, { session: 's-1', client: 'claude-code' }), tool, args);
  const open = (view) => page.evaluate((v) => { const T = window.__test__; T.leaveViewing(); T.openDesign('d1'); T.showAiTab(v === 'AI'); }, view);
  const PANELS = { '編集の画面': 'openScreenPanel', '項目一覧': 'openItems', '関連図': 'openMap', 'ステータスの流れ': 'openProcess', '画面遷移図': 'openFlow' };
  const ROOTS = '#rv-band button, .ai-band button, #toolbar .ui-btn, #toolbar .fold-btn, #ed-rail button, .ui-top button, #side-panel .side-tab, .ui-strip .pager button, .ui-strip #tb-pager button';
  // need は、その場面で表示しているはずの帯（表示していないまま合格にしない）
  const verify = async (kind, width, need) => {
    for (const [name, cmd] of Object.entries(PANELS)) {
      await page.evaluate((c) => window.__test__.runCommand(c), cmd);
      const hit = await hitTest(page, ROOTS);
      const over = (await overflow(page)).filter(([s]) => !(s === '#toolbar' && width < 1133));
      const outside = width < 1133 ? [] : hit.outside; // 幅 1133 未満のツールバーは、横にスクロールする
      const box = await page.evaluate(() => {
        const rect = (s) => { const e = document.querySelector(s); return e && e.checkVisibility() ? e.getBoundingClientRect() : null; };
        const t = rect('#toolbar'), b = rect('.editor-body'), list = [...document.querySelectorAll('#rv-band, .ai-band')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
        return { bands: list.length, shown: ['#rv-band', '#ai-band', '#ai-warn'].filter((x) => rect(x)), heights: list.map((r) => Math.round(r.height)), ok: list.every((r, i) => r.top >= (i ? list[i - 1].bottom : t.bottom) - 0.5 && r.bottom <= b.top + 0.5) };
      });
      check(need.every((x) => box.shown.includes(x)) && box.ok && !hit.covered.length && !outside.length && !over.length, `[${width}] ${kind}・${name}`, { box, covered: hit.covered, outside, over });
    }
  };
  for (const width of env.sizes ? env.sizes.map(([w]) => w) : [1100, 1264, 1420, 1584]) {
    await page.setViewport({ width, height: width === 1584 ? 895 : 735 });
    const size = `${width}x${width === 1584 ? 895 : 735}`;
    await open('設定');
    let r = await ai('edit_parts', { design: 'd1', screen: 's1', ops: [{ op: 'update', part: 'b2', label: `キャンセル${width}` }] });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    await verify('紫の帯', width, ['#ai-band']);
    await page.evaluate(() => window.__test__.runCommand('openScreenPanel'));
    await shot(page, `20_紫の帯_${size}`);
    await page.evaluate(() => window.__test__.startViewRevision('r1'));
    await verify('前の版の黄色い帯（紫の帯の後）', width, ['#rv-band']);
    await open('AI');
    await page.evaluate((w) => window.__test__.actions.updateItem('d1', 'i2', { label: `会社名${w}` }), width); // 元に戻す履歴がある時だけ、オレンジの帯が出る
    r = await ai('update_design', { design: 'd2', description: `受注を管理する。${width}` });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    await verify('オレンジの帯', width, ['#ai-warn']);
    await page.evaluate(() => window.__test__.runCommand('openScreenPanel'));
    await shot(page, `21_オレンジの帯_${size}`);
    await page.evaluate(() => window.__test__.startViewRevision('r1'));
    await verify('前の版の黄色い帯とオレンジの帯', width, ['#rv-band', '#ai-warn']);
    await page.evaluate(() => window.__test__.runCommand('openScreenPanel'));
    await shot(page, `22_前の版とオレンジの帯_${size}`);
  }
  await page.close();
}

// ── 帯が消えた後の倍率と表示位置 ──
// 高さ 800 で合わせた倍率のまま高さ 1000 の画面を見ている形から、紫の帯を出して閉じる
async function bandZoom(env) {
  const { check } = env;
  for (const [width, height] of SIZES) {
    const page = await openAt(env, env.appUrl, [width, height], { data: secretSample(), desktop: true });
    const now = () => page.evaluate(() => { const w = document.querySelector('#canvas-wrap'); return { zoom: window.__test__.ui.zoom, left: Math.round(w.scrollLeft), top: Math.round(w.scrollTop) }; });
    let n = 0;
    const around = async (during, ready) => {
      await page.evaluate(() => { const T = window.__test__; T.panelPrefs.palPinned = false; T.actions.updateScreen('d1', 's1', { height: 800 }); T.openDesign('d1'); T.runCommand('openScreenPanel'); T.actions.updateScreen('d1', 's1', { height: 1000 }); });
      if (ready) await page.evaluate(ready);
      const before = await now();
      n += 1;
      const r = await page.evaluate((i) => window.__test__.aiDispatch('edit_parts', { design: 'd1', screen: 's1', ops: [{ op: 'update', part: 'b2', label: `戻る${i}` }] }, { session: 's-1', client: 'claude-code' }), n);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      const shown = await now();
      if (during) await page.evaluate(during);
      await page.click('[data-action="ai-band-close"]');
      const wide = await page.evaluate(() => document.querySelector('#stage .screen').getBoundingClientRect().width <= document.querySelector('#canvas-wrap').clientWidth);
      return { before, shown, after: await now(), wide };
    };
    const TOP = () => { document.querySelector('#canvas-wrap').scrollTop = 0; };
    const BOTTOM = () => { const w = document.querySelector('#canvas-wrap'); w.scrollTop = w.scrollHeight; };
    for (const [name, ready] of [['上端', TOP], ['下端', BOTTOM]]) {
      const r = await around(null, ready);
      check(r.shown.zoom < r.before.zoom && JSON.stringify(r.after) === JSON.stringify(r.before), `[${width}] 帯が消えると、${name}を見ていた倍率と位置に戻る`, r);
    }
    const pin = await around(() => window.__test__.togglePalPin());
    check(pin.wide, `[${width}] 帯の表示中に一覧を固定した後は、画面設計の左右が切れない`, pin);
    const fit = await around(() => window.__test__.runCommand('zoomFit'));
    check(fit.wide && fit.after.zoom < fit.before.zoom, `[${width}] 帯の表示中に［全体］を押した後は、全体が収まる倍率にする`, fit);
    await page.close();
  }
}

module.exports = { html, save, import: importOld, view, crawl, bands, 'band-zoom': bandZoom };
