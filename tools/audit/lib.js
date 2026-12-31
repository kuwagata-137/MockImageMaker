// 代表的な作業 T1〜T6 の操作数を計測する台本の共通部品（スキル app-audit。v2.3.0 の全体監査で作成した）。
// アプリの HTML を非表示の Chrome で開き、本物のマウスとキーで操作する。操作は 1 回ずつ記録して数える。
// 数え方は ~/.claude/skills/app-audit/references/operation-count.md のとおり:
//   クリック・ダブルクリック・右クリック = 1 回、ドラッグ = 1 回、1 つの欄への文字の入力 = 1 回、
//   キー（Enter・Esc・Tab・矢印・ショートカット）= 1 回ずつ、一連のスクロール = 1 回、
//   プルダウン（select）= 開く 1 回 + 選ぶ 1 回 = 2 回（tools/shoot-app-check-fix.js と同じ）。
// 追加した基準: トリプルクリック（欄の文字を全部選ぶ。文字の上のドラッグでも同じ 1 回）= 1 回。OS の保存のウィンドウは、［保存］を押す 1 回と数える（非表示では表示されないため、記録だけ行う）。
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer'));
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => f.endsWith('.html'));
const HERE = __dirname; // 台本とデータ（data）の場所
// 結果・画像・Chrome のプロファイルは、Git に入らない作業用のフォルダに保存する
const WORK = process.env.MIM_AUDIT_WORK || path.join(ROOT, '.devdata', 'audit-run');
const SHOTS = path.join(WORK, process.env.MIM_SHOTS || 'shots');
const OUT = path.join(WORK, process.env.MIM_OUT || 'out');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ウィンドウ 1280 × 800 の中身（tools/shoot-app-search.js の SIZES と同じ 1264 × 735）
const SIZE = process.env.MIM_SIZE ? process.env.MIM_SIZE.split('x').map(Number) : [1264, 735];

async function launch() {
  return puppeteer.launch({
    headless: true,
    ...(process.env.MIM_CHROME_PATH ? { executablePath: process.env.MIM_CHROME_PATH } : { channel: 'chrome' }),
    userDataDir: process.env.MIM_CHROME_PROFILE || path.join(WORK, 'chrome-profile'),
    args: ['--no-sandbox', '--proxy-server=direct://', '--proxy-bypass-list=*'],
  });
}

// デスクトップ版の窓口の身代わりを置いて開く（出力は window.__xp に残す）
async function openPage(browser, state, size = SIZE) {
  const page = await browser.newPage();
  await page.setViewport({ width: size[0], height: size[1] });
  await page.evaluateOnNewDocument((data) => {
    window.__test__ = {};
    window.__xp = [];
    window.exportAPI = {
      saveHtml: async (p) => { window.__xp.push(['html', p.name]); return { ok: true, path: 'C:\\Users\\sample\\Documents\\' + p.name }; },
      savePdf: async (p) => { window.__xp.push(['pdf', p.name]); return { ok: true, path: 'C:\\Users\\sample\\Documents\\' + p.name }; },
      savePng: async (p) => { window.__xp.push(['png', p.files.length]); return { ok: true, count: p.files.length, path: p.files[0].name, dir: 'C:\\Users\\sample\\Documents' }; },
      openHtml: async () => ({ ok: false, canceled: true }),
    };
    localStorage.clear();
    if (data) localStorage.setItem('mockimagemaker.v1', data);
  }, state ? JSON.stringify(state) : null);
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  return page;
}

// 操作の記録
function recorder(page, name) {
  const ops = [];
  const notes = []; // 迷った箇所・待った箇所・やり直した箇所
  const add = (kind, what, n = 1) => { ops.push({ kind, what, n }); };
  const el = async (target) => {
    if (typeof target !== 'string') return target;
    const h = await page.$(target);
    if (!h) throw new Error(`[${name}] 見つかりません: ${target}`);
    return h;
  };
  const center = async (target) => {
    const h = await el(target);
    // 見えていない時は、見える所まで送る。送った時は、スクロール 1 回として記録する
    const moved = await h.evaluate((e) => {
      const list = [];
      // 中心が見えていて、押すとその要素に当たる時は、送らない
      const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const t = cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight ? document.elementFromPoint(cx, cy) : null;
      if (t && e.contains(t)) return '';
      for (let p = e.parentElement; p; p = p.parentElement) list.push([p, p.scrollTop, p.scrollLeft]);
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const m = list.find(([p, t, l]) => p.scrollTop !== t || p.scrollLeft !== l);
      return m ? (m[0].id ? `#${m[0].id}` : m[0].className || m[0].tagName) : '';
    });
    if (moved) { add('スクロール', `目的の箇所が見えていないので、${moved} をスクロールする`); await wait(80); }
    const b = await h.boundingBox();
    if (!b) throw new Error(`[${name}] 表示されていません: ${target}`);
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  // 画面に表示されていて、その位置を押すとその要素に当たるか（ほかの物に隠れていないか）
  const hit = async (target) => {
    const h = await el(target);
    return h.evaluate((e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && e.contains(t); });
  };
  const R = {
    ops, notes, page,
    note(kind, text) { notes.push({ kind, text, at: ops.length }); },
    async click(target, what, opt = {}) {
      const [x, y] = await center(target);
      if (!(await hit(target))) throw new Error(`[${name}] ほかの物に隠れていて押せません: ${what}`);
      await page.mouse.click(x, y, opt);
      add(opt.button === 'right' ? '右クリック' : opt.count === 3 ? 'トリプルクリック' : opt.count === 2 ? 'ダブルクリック' : 'クリック', what);
      await wait(60);
    },
    async clickAt(x, y, what, opt = {}) {
      await page.mouse.click(x, y, opt);
      add(opt.button === 'right' ? '右クリック' : opt.count === 3 ? 'トリプルクリック' : opt.count === 2 ? 'ダブルクリック' : 'クリック', what);
      await wait(60);
    },
    // 文字の入力。今フォーカスのある欄へ打つ（欄を押す操作は click で別に数える）
    async type(text, what) {
      await page.keyboard.type(text);
      add('入力', `${what}「${text}」`);
      await wait(30);
    },
    async key(k, what) {
      const parts = k.split('+');
      const main = parts.pop();
      for (const m of parts) await page.keyboard.down(m);
      await page.keyboard.press(main);
      for (const m of parts.reverse()) await page.keyboard.up(m);
      add('キー', `${k}（${what}）`);
      await wait(60);
    },
    // プルダウン: 開く・選ぶの 2 回
    async select(target, value, what) {
      const h = await el(target);
      if (!(await hit(h))) throw new Error(`[${name}] ほかの物に隠れていて押せません: ${what}`);
      const done = await h.select(value);
      if (!done.length) throw new Error(`[${name}] 選べません: ${what} = ${value}`);
      add('プルダウン', `${what}（開く・選ぶ）`, 2);
      await wait(60);
    },
    async drag(from, to, what, steps = 8) {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps });
      await page.mouse.up();
      add('ドラッグ', what);
      await wait(60);
    },
    scroll(what) { add('スクロール', what); },
    extra(kind, what) { add(kind, what); },
    center, hit,
    total() { return ops.reduce((s, o) => s + o.n, 0); },
    // 記録を md の行にする
    lines() {
      let n = 0;
      return ops.map((o) => { const from = n + 1; n += o.n; return `| ${o.n === 1 ? from : `${from}〜${n}`} | ${o.kind} | ${o.what.replace(/\|/g, '｜')} |`; });
    },
    async shot(file) { await page.screenshot({ path: path.join(SHOTS, file) }); },
    save(extra = {}) {
      const out = { ...extra, name, total: R.total(), ops, notes };
      fs.writeFileSync(path.join(WORK, process.env.MIM_OUT || 'out', `${name}.json`), JSON.stringify(out, null, 2));
      console.log(`=== ${name}: 操作数 ${R.total()} 回 ===`);
      R.lines().forEach((l) => console.log(l));
      notes.forEach((x) => console.log(`[${x.kind}] ${x.text}`));
    },
  };
  fs.mkdirSync(path.join(WORK, process.env.MIM_OUT || 'out'), { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  return R;
}

// 画面に見えているボタンと入力欄の一覧（調査用）
const visible = (page, root = 'body') => page.evaluate((sel) => {
  const box = document.querySelector(sel);
  if (!box) return [];
  return [...box.querySelectorAll('button, input, select, textarea, [role="button"], [role="menuitem"], a, summary')].filter((e) => e.getClientRects().length).map((e) => {
    const r = e.getBoundingClientRect();
    const id = e.id ? `#${e.id}` : '';
    const d = Object.entries(e.dataset).map(([k, v]) => `[${k}=${v}]`).join('');
    return `${e.tagName.toLowerCase()}${id}.${String(e.className).replace(/\s+/g, '.')}${d} "${(e.innerText || e.value || e.placeholder || e.title || '').trim().replace(/\s+/g, ' ').slice(0, 40)}" @${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  });
}, root);

module.exports = { ROOT, HERE, WORK, OUT, SHOTS, SIZE, HTML_NAME, wait, launch, openPage, recorder, visible };
