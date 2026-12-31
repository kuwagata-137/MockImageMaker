// 使用説明書の画面の撮影。写し元は MultipurposeDiagramMaker の マニュアル/作成ツール/capture-puppeteer.js（注釈の描き方・切り抜き・_manifest.json）。
//
// 使い方（リポジトリのルートで）:
//   node manual/作成ツール/capture.js            … 全部の章を撮る（manual/images/ へ出す）
//   node manual/作成ツール/capture.js home edit  … 章を絞って撮る（_manifest.json は今あるものに足す）
//   Chrome のプロファイルは、起動のたびに別の一時フォルダを使う。場所を決める時は、環境変数 MIM_CHROME_PROFILE にフォルダを書く（章を分けて同時に動かす時は、別々のフォルダにする）
//   画像を確かめるだけの時は、環境変数 MIM_MANUAL_OUT に別のフォルダを書くと、画像と _manifest.json をそこへ出す（manual/images は変えない）
//   その後 node manual/作成ツール/build.js で、アプリの中の使い方（manual/manual.html）と Word の別冊を作る
//
// ブラウザ: puppeteer（devDependencies）があればそれを、なければ playwright の Chromium を使う
//   （クラウドのセッションで npm が使えないときは NODE_PATH=/opt/node22/lib/node_modules で playwright を使う）。
//   差のある所（画面の大きさ・evaluate の引数）は下の薄い関数でそろえる。
// Linux では日本語が中国語の字体に落ちるので、IPA P ゴシックを先にする fonts.conf を一時ファイルに書いて FONTCONFIG_FILE で渡す（Windows では何もしない）。
// 窓は出さない（headless）。見本は架空の業務（アプリ「出張管理」など）だけを使い、AI の道具（テスト用の窓口の aiDispatch）で組み立てる。
// 注釈（赤い枠・番号・カーソルの絵・矢印・札）は、撮る直前にページのいちばん上へ重ねる SVG で描き、撮ったら外す。
//   注釈の先が見つからないときは例外で止める（画面が変わって注釈が黙ってずれるのを防ぐ）。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML_NAME = PKG.build.files.find((f) => /^mock_v.*\.html$/.test(f));
const OUT = process.env.MIM_MANUAL_OUT ? path.resolve(process.env.MIM_MANUAL_OUT) : path.join(ROOT, 'manual', 'images');
const MANIFEST = path.join(OUT, '_manifest.json');
// 窓の大きさ。アプリを初めて開いたときの窓（1280 × 800）に合わせる。画像は 2 倍の細かさで撮る
const VW = 1280, VH = 800, DSF = 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ============================================================
//  ブラウザ（puppeteer と playwright の差をそろえる）
// ============================================================
function setupLinuxFonts() {
  if (process.platform !== 'linux' || process.env.FONTCONFIG_FILE) return;
  const conf = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <match target="pattern">
    <test name="lang" compare="contains"><string>ja</string></test>
    <edit name="family" mode="prepend" binding="strong"><string>IPAPGothic</string></edit>
  </match>
  <alias binding="strong"><family>sans-serif</family><prefer><family>DejaVu Sans</family><family>IPAPGothic</family><family>Noto Color Emoji</family></prefer></alias>
  <selectfont><rejectfont><glob>/usr/share/fonts/truetype/wqy/*</glob><glob>/usr/share/fonts/opentype/unifont/*</glob></rejectfont></selectfont>
</fontconfig>
`;
  const p = path.join(os.tmpdir(), 'mim-manual-fonts.conf');
  fs.writeFileSync(p, conf);
  process.env.FONTCONFIG_FILE = p;
}

async function launch() {
  setupLinuxFonts();
  let pp = null;
  try { pp = require('puppeteer'); } catch (e) { /* playwright を使う */ }
  if (pp) {
    const opts = { headless: true, args: ['--no-sandbox'] };
    if (process.env.MIM_CHROME_PATH) opts.executablePath = process.env.MIM_CHROME_PATH;
    if (process.env.MIM_CHROME_PROFILE) opts.userDataDir = path.resolve(process.env.MIM_CHROME_PROFILE);
    const browser = await pp.launch(opts);
    return {
      browser, kind: 'puppeteer',
      newPage: async () => {
        const p = await browser.newPage();
        await p.setViewport({ width: VW, height: VH, deviceScaleFactor: DSF });
        // Windows のコントラストの表示（ハイコントラスト）のとき、Chrome はページの色を置き換える（白が暗い灰色に撮れた。2026-10-26）。置き換えを止めて撮る
        const cdp = await p.createCDPSession();
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'none' }] });
        return p;
      },
      setSize: (w, h) => page.setViewport({ width: w, height: h, deviceScaleFactor: DSF }),
      size: () => page.viewport(),
      initScript: (fn, arg) => page.evaluateOnNewDocument(fn, arg),
      eval: (fn, arg) => page.evaluate(fn, arg),
    };
  }
  const { chromium } = require('playwright');
  // 日付の欄の形（2026/11/02）は Chromium が環境変数 LANG で決める（locale の指定だけでは 11/02/2026 のまま）
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8', LANGUAGE: 'ja' } });
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: DSF, locale: 'ja-JP', forcedColors: 'none' });
  return {
    browser, kind: 'playwright',
    newPage: () => ctx.newPage(),
    setSize: (w, h) => page.setViewportSize({ width: w, height: h }),
    size: () => page.viewportSize(),
    initScript: (fn, arg) => page.addInitScript(fn, arg),
    eval: (fn, arg) => page.evaluate(fn, arg),
  };
}

// ============================================================
//  ページの中で動かす: 注釈と場所の求め方（ページを開くたびに入れ直す）
// ============================================================
function pageHelpers() {
  const NSV = 'http://www.w3.org/2000/svg';
  const RED = '#dc2626';
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  // 先 → 画面の上の四角 {x,y,w,h}。先は 'セレクタ' ／ {sel, text, i, pad} ／ {c:[x,y,w,h]}（画面の座標）／ 配列（全部を囲む）
  const box = (t) => {
    if (Array.isArray(t)) {
      const bs = t.map(box);
      const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y));
      const x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h));
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    if (typeof t === 'string') t = { sel: t };
    let b;
    if (t.sel) {
      let els = [...document.querySelectorAll(t.sel)].filter(vis);
      if (t.text) els = els.filter((el) => el.textContent.includes(t.text));
      if (t.i != null) els = els[t.i] ? [els[t.i]] : [];
      if (!els.length) throw new Error('注釈の先が見つかりません: ' + t.sel + (t.text ? ' / ' + t.text : ''));
      const rs = els.map((el) => el.getBoundingClientRect());
      const x0 = Math.min(...rs.map((r) => r.left)), y0 = Math.min(...rs.map((r) => r.top));
      const x1 = Math.max(...rs.map((r) => r.right)), y1 = Math.max(...rs.map((r) => r.bottom));
      b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } else if (t.c) {
      b = { x: t.c[0], y: t.c[1], w: t.c[2], h: t.c[3] };
    } else throw new Error('注釈の先の書き方が違います: ' + JSON.stringify(t));
    const pad = t.pad || 0;
    return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
  };
  // 点: [x,y]（画面の座標）／ {...先, at:'c|t|b|l|r|tl|tr|bl|br', dx, dy}
  const pt = (p) => {
    if (Array.isArray(p)) return p;
    if (typeof p === 'string') p = { sel: p };
    const b = box(p), at = p.at || 'c';
    let x = b.x + b.w / 2, y = b.y + b.h / 2;
    if (at.includes('l')) x = b.x;
    if (at.includes('r')) x = b.x + b.w;
    if (at.includes('t')) y = b.y;
    if (at.includes('b')) y = b.y + b.h;
    return [x + (p.dx || 0), y + (p.dy || 0)];
  };
  const mk = (tag, attrs, parent) => {
    const el = document.createElementNS(NSV, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  };
  // 注釈を描く。返すのは描いたものを囲む四角（切り抜きに含めるため）
  const draw = (items) => {
    clear();
    const W = innerWidth, H = innerHeight;
    const host = document.createElement('div');
    host.id = '__mnl_anno';
    host.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none;z-index:2147483647`;
    const svg = mk('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    host.appendChild(svg);
    document.body.appendChild(host);
    const defs = mk('defs', {}, svg);
    const mar = mk('marker', { id: '__mnl_ah', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
    mk('path', { d: 'M0,0 L10,5 L0,10 z', fill: RED }, mar);
    const ext = [];
    const grow = (x0, y0, x1, y1) => ext.push([x0, y0, x1, y1]);
    const badge = (x, y, num, r) => {
      r = r || 12;
      mk('circle', { cx: x, cy: y, r: r + 1.5, fill: '#fff' }, svg);
      mk('circle', { cx: x, cy: y, r, fill: RED }, svg);
      const t = mk('text', { x, y: y + r * 0.38, 'text-anchor': 'middle', 'font-size': r * 1.15, 'font-weight': 700, fill: '#fff', 'font-family': 'Arial,sans-serif' }, svg);
      t.textContent = String(num);
      grow(x - r - 2, y - r - 2, x + r + 2, y + r + 2);
    };
    const label = (x, y, text, side, fs) => { // side: 'r'＝(x,y) の右に／'l'＝左に／'b'＝下に／'t'＝上に
      fs = fs || 13;
      const t = mk('text', { 'font-size': fs, 'font-weight': 700, fill: '#991b1b', 'font-family': 'sans-serif' }, svg);
      t.textContent = text;
      const tw = t.getComputedTextLength(), ph = fs + 10, pw = tw + 16;
      let bx = x, by = y - ph / 2;
      if (side === 'l') bx = x - pw;
      if (side === 'b') { bx = x - pw / 2; by = y; }
      if (side === 't') { bx = x - pw / 2; by = y - ph; }
      bx = Math.max(2, Math.min(W - pw - 2, bx)); by = Math.max(2, Math.min(H - ph - 2, by));
      const r = mk('rect', { x: bx, y: by, width: pw, height: ph, rx: 5, fill: '#fff', stroke: RED, 'stroke-width': 1.8 }, svg);
      svg.insertBefore(r, t);
      t.setAttribute('x', bx + 8); t.setAttribute('y', by + ph / 2 + fs * 0.36);
      grow(bx, by, bx + pw, by + ph);
    };
    const cursor = (x, y) => { // 矢印のカーソル（先が (x,y)）
      const g = mk('g', { transform: `translate(${x},${y}) scale(1.35)` }, svg);
      mk('path', { d: 'M0,0 L0,17 L4.2,13 L7.3,20 L10,18.8 L7,12 L12.5,12 Z', fill: '#fff', stroke: '#111', 'stroke-width': 1.3, 'stroke-linejoin': 'round' }, g);
      grow(x - 2, y - 2, x + 19, y + 29);
    };
    for (const it of items) {
      if (it.box) {
        const b = box(it.box);
        const p = it.pad != null ? it.pad : 4;
        const x = b.x - p, y = b.y - p, w = b.w + p * 2, h = b.h + p * 2;
        mk('rect', { x, y, width: w, height: h, rx: it.rx != null ? it.rx : 6, fill: 'none', stroke: RED, 'stroke-width': it.sw || 3, 'stroke-dasharray': it.dash ? '8,5' : 'none' }, svg);
        grow(x - 2, y - 2, x + w + 2, y + h + 2);
        if (it.n != null) {
          const at = it.at || 'tl', r = it.r || 12;
          let bx = x, by = y;
          if (at.includes('r')) bx = x + w;
          if (at.includes('b')) by = y + h;
          if (at === 't' || at === 'b') bx = x + w / 2;
          if (at === 'l' || at === 'r') by = y + h / 2;
          bx += it.bdx || 0; by += it.bdy || 0;
          badge(bx, by, it.n, r);
          if (it.label) label(bx + (it.labelSide === 'l' ? -r - 4 : r + 4), by, it.label, it.labelSide || 'r', it.fs);
        }
      }
      if (it.badge != null) { const [x, y] = pt(it.at); badge(x, y, it.badge, it.r); }
      if (it.arrow) {
        const [x0, y0] = pt(it.arrow[0]), [x1, y1] = pt(it.arrow[1]);
        mk('line', { x1: x0, y1: y0, x2: x1, y2: y1, stroke: RED, 'stroke-width': it.sw || 3, 'stroke-dasharray': it.solid ? 'none' : '7,5', 'marker-end': 'url(#__mnl_ah)' }, svg);
        grow(Math.min(x0, x1) - 6, Math.min(y0, y1) - 6, Math.max(x0, x1) + 6, Math.max(y0, y1) + 6);
      }
      if (it.cursor) { const [x, y] = pt(it.cursor); cursor(x, y); }
      if (it.text) { const [x, y] = pt(it.at); label(x, y, it.text, it.side || 'r', it.fs); }
    }
    if (!ext.length) return null;
    const x0 = Math.min(...ext.map((e) => e[0])), y0 = Math.min(...ext.map((e) => e[1]));
    const x1 = Math.max(...ext.map((e) => e[2])), y1 = Math.max(...ext.map((e) => e[3]));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const clear = () => { const el = document.getElementById('__mnl_anno'); if (el) el.remove(); };
  window.__mnl = { box, pt, draw, clear };
}

// ============================================================
//  撮影の共通の処理
// ============================================================
let B, page;
const manifest = {}; // この起動で撮った画像の記録（終わりに _manifest.json へ足す）
const ev = (fn, arg) => B.eval(fn, arg);
const pt = (p) => ev((q) => window.__mnl.pt(q), p);

const box = (t) => ev((q) => window.__mnl.box(q), t);

// ページの中で動かす（読み込む前に置く）: 保存の中身を空にし、デスクトップ版の窓口の身代わりを置く
function seedPage(o) {
  window.__test__ = {};
  localStorage.clear();
  localStorage.setItem('mockimagemaker.v1', JSON.stringify({ schemaVersion: o.schemaVersion, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] }));
  if (!o.desk) return;
  const docs = 'C:\\Users\\user\\Documents\\';
  window.exportAPI = {
    saveHtml: async (p) => ({ ok: true, path: docs + p.name }),
    savePdf: async (p) => ({ ok: true, path: docs + p.name }),
    savePng: async (p) => ({ ok: true, count: p.files.length, path: p.files[0].name, dir: docs }),
    openHtml: async () => ({ ok: false, canceled: true }),
  };
  // AI の窓口（「AI とつなぐ」の窓と紫の札）。つながっている AI は window.__aiStatus で変える
  window.aiAPI = {
    onRequest: () => {}, onStatus: (fn) => { window.__aiStatus = fn; }, ready: () => {},
    connectInfo: async () => o.connectInfo, copyText: async () => true,
  };
  // AI サイドバーの窓口（9.8）。デスクトップ版にはいつもあるので、どの章の図にも、右のパネルの［AI に指示する］が写る（v2.2.0）。
  // 本物の Claude Code は起動しない。送った指示は window.__aisReq に控え、main からの知らせ（進み具合・返事）は window.__aisEmit で送る
  window.aiSidebarAPI = {
    status: async () => ({ found: true, version: '2.1.263' }),
    send: async (req) => { window.__aisReq = req; return { ok: true }; },
    stop: async () => ({ ok: true }),
    onEvent: (cb) => { window.__aisEmit = cb; },
  };
  // AI メモリの窓口（9.7。v2.2.0）。決まり（o.memory.rules）と語の置き換え（o.memory.words）を返すだけで、保存はしない
  const done = async () => ({ ok: true });
  window.aiMemoryAPI = {
    list: async () => ({ ok: true, rules: o.memory.rules, conflicts: [], broken: 0, brokenFiles: [], brokenWritingFile: null, notice: '', limits: { rules: 100, ruleChars: 200 }, scopes: o.memory.scopes }),
    words: async () => ({ ok: true, words: o.memory.words, limits: { words: 300, wordChars: 60 }, notice: '', broken: 0, brokenFiles: [] }),
    onChanged() {}, add: done, update: done, setEnabled: done, remove: done, removeBroken: done, undo: done, resolve: done, addWord: done, removeWord: done,
  };
  // 資料の窓口（資料の入口を出すため。ファイルは読まない）
  const canceled = async () => ({ ok: false, canceled: true });
  window.materialsAPI = {
    available: true, pick: canceled, addDropped: canceled, read: canceled, bdmPlan: canceled, bdmExport: canceled,
    sweep: async () => ({ ok: true, removedFiles: 0, removedDirs: 0 }), removeSystem: async () => ({ ok: true, removed: 0 }),
  };
  // 業務フロー図（第 8 章。v2.0.0 #v2-5）の MPD の窓口の身代わり。o.bizPlans があるときだけ置く（ファイルは読まない・書かない）。
  // pick は window.__mpdQueue の先頭の名前の MPD を写した返事（n 回目は m-n.html）、bdmPlan はその MPD の案（node で本物の bdm-swimlane.js から作った案）
  if (o.bizPlans) {
    window.__mpdQueue = [];
    let n = 0;
    Object.assign(window.materialsAPI, {
      pick: async () => {
        const name = window.__mpdQueue.shift();
        if (!name) return { ok: false, canceled: true };
        n += 1;
        return { ok: true, added: [{ id: 'm-' + n, name, kind: 'bdm', size: 48213, file: 'm-' + n + '.html' }], skipped: [] };
      },
      bdmPlan: async (req) => ({ ok: true, plan: o.bizPlans[req.file] }),
      bdmExport: async (req) => ({ ok: true, path: docs + req.name, warnings: [], counts: {} }),
    });
  }
}

// AI メモリの適用範囲（ai-memory-model.js の SCOPES と同じ並び）
const MEMORY_SCOPES = [{ id: 'common', label: '共通' }, { id: 'screen', label: '画面' }, { id: 'item', label: 'データベースの項目' }, { id: 'diagram', label: '図' }, { id: 'text', label: '説明文' }];

// 新しいページでアプリを開き直す（章ごとに開き直し、前の章の操作と、前に置いた読み込み前の処理が残らないようにする）
async function open(opts = {}) {
  if (page) await page.close();
  page = await B.newPage();
  page.on('pageerror', (e) => { console.error('ページの失敗:', e.message); });
  await B.setSize(opts.size ? opts.size[0] : VW, opts.size ? opts.size[1] : VH);
  const html = fs.readFileSync(path.join(ROOT, HTML_NAME), 'utf8');
  const schemaVersion = Number((html.match(/const SCHEMA_VERSION = (\d+)/) || [])[1] || 3);
  // 「AI とつなぐ」の窓の登録の文（インストールした版の形。場所は見本）
  const { connectInfo } = require(path.join(ROOT, 'automation-connect.js'));
  const where = 'C:\\Users\\user\\AppData\\Local\\Programs\\MockImageMaker';
  const info = connectInfo({ packaged: true, execPath: where + '\\MockImageMaker.exe', resourcesPath: where + '\\resources', root: ROOT });
  await B.initScript(seedPage, { schemaVersion, desk: opts.desk !== false, connectInfo: info, memory: { scopes: MEMORY_SCOPES, rules: [], words: [], ...opts.memory }, bizPlans: opts.bizPlans || null });
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  await ev(pageHelpers);
  await sleep(150);
}

// AI の道具で見本を組む（テスト用の窓口 aiDispatch）。失敗したら止める
async function call(tool, args) {
  const r = await ev((a) => window.__test__.aiDispatch(a[0], a[1], { session: 'manual', client: 'claude-code' }), [tool, args]);
  if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
  return r;
}
// AI の紫の印（カードの札・帯）を外して最初の画面に戻る（見本を AI の道具で組んだ跡を写さない）
async function clearAiMarks() {
  await ev(() => { const T = window.__test__; T.aiView.cards.clear(); T.aiView.band = null; T.goHome(); });
  await sleep(150);
}

// 押す先が窓の外にあれば、窓の中へ送ってから動かす
async function move(p) {
  if (!Array.isArray(p)) {
    await ev((q) => {
      if (typeof q === 'string') q = { sel: q };
      if (!q.sel) return;
      let els = [...document.querySelectorAll(q.sel)];
      if (q.text) els = els.filter((el) => el.textContent.includes(q.text));
      const el = q.i != null ? els[q.i] : els[0];
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    }, p);
  }
  const [x, y] = await pt(p);
  await page.mouse.move(x, y, { steps: 6 });
  return [x, y];
}
async function click(p) { const [x, y] = await move(p); await page.mouse.down(); await page.mouse.up(); await sleep(150); return [x, y]; }

// 撮る。opts:
//   clip … 省略＝画面の全体（JPEG）／先（box と同じ書き方）＝その範囲を切り抜く（PNG）
//   pad  … 切り抜きの余白（CSS の px・既定 16）
//   anno … 注釈の並び（pageHelpers の draw）
async function shot(name, opts = {}) {
  let annoBox = null;
  if (opts.anno && opts.anno.length) annoBox = await ev((a) => window.__mnl.draw(a), opts.anno);
  await sleep(60);
  const { width: vw, height: vh } = B.size();
  let clip = null;
  if (opts.clip) {
    let b = await box(opts.clip);
    if (annoBox) {
      const x0 = Math.min(b.x, annoBox.x), y0 = Math.min(b.y, annoBox.y);
      const x1 = Math.max(b.x + b.w, annoBox.x + annoBox.w), y1 = Math.max(b.y + b.h, annoBox.y + annoBox.h);
      b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    const p = opts.pad != null ? opts.pad : 16;
    const x0 = Math.max(0, Math.floor(b.x - p)), y0 = Math.max(0, Math.floor(b.y - p));
    const x1 = Math.min(vw, Math.ceil(b.x + b.w + p)), y1 = Math.min(vh, Math.ceil(b.y + b.h + p));
    clip = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  const fmt = opts.fmt || (clip ? 'png' : 'jpeg');
  const file = name + (fmt === 'png' ? '.png' : '.jpg');
  const so = { path: path.join(OUT, file), type: fmt };
  if (fmt === 'jpeg') so.quality = 85;
  if (clip) so.clip = clip;
  // puppeteer は切り抜くとき、既定で窓の大きさを一時的に変える。モックイメージメーカーは窓の大きさが変わるとアプリのメニューを閉じるので、変えずに撮る
  if (clip && B.kind === 'puppeteer') so.captureBeyondViewport = false;
  await page.screenshot(so);
  await ev(() => window.__mnl.clear());
  manifest[name] = { file, w: clip ? clip.width : vw, h: clip ? clip.height : vh, dsf: DSF };
  console.log(`  ${file}  ${manifest[name].w}×${manifest[name].h}`);
}

// ============================================================
//  見本（架空の業務: アプリ「出張管理」。システムは kintone）
//  v2.0.0（#v2-2 階層再編）から、前の「システム」はアプリと呼ぶ。名前は、用語の「システム」（kintone など）と取り違えないよう「出張管理」にした
//  （画面設計の名前「出張申請」とも別の名前にする）。AI のツールの名前・引数の名前（create_system・system）は、互換のため system のまま
// ============================================================
const SYS = '出張管理';
const T = (fn, arg) => ev(fn, arg); // ページの中で window.__test__ を使う短い書き方
const designId = (name) => T((n) => window.__test__.store.state.designs.find((d) => d.name === n).id, name);
const systemId = () => T((n) => window.__test__.store.state.systems.find((y) => y.name === n).id, SYS);
// 画面の部品を、項目名か文字で探して id を返す（AI の道具の get_screen）
async function partId(design, screen, label) {
  const r = await call('get_screen', { design, screen });
  const p = r.result.parts.find((x) => x.label === label);
  if (!p) throw new Error(`アイテムが見つかりません: ${design} ／ ${screen} ／ ${label}`);
  return p.id;
}

// 見本を組む。アプリ 1 つ（システムは kintone。役割 3・画面設計 3・スイムレーン・資料・設計ノート）と、どのアプリにも入っていない画面設計 2 つ
// （日報は kintone、取引先マスタは Salesforce。最初の画面の左の一覧に、kintone のアプリと（アプリ未登録）・Salesforce の（アプリ未登録）が並ぶ）
// 画面設計は、作る先が kintone・Salesforce でも標準の見た目で作る（使用説明書の画像の多くは標準の見た目で説明する。ほかの見た目は 3.10 の looks で撮る）
async function sampleAll({ notes = true, materials = true } = {}) {
  await call('create_system', { name: SYS, target: 'kintone', description: '出張の事前申請と、上長の承認、旅費の精算までをまとめるアプリ。紙の申請書と押印をやめ、申請から精算までの進捗を、誰でも見られるようにする。' });
  await call('update_system', { system: SYS, ops: [
    { op: 'add', name: '申請者', memo: '出張する社員' }, { op: 'add', name: '上長', memo: '申請者の課の課長' }, { op: 'add', name: '経理', memo: '経理課の担当者' },
  ] });

  // 社員マスタ（出張申請のルックアップ元）
  await call('create_design', { name: '社員マスタ', target: 'kintone', look: 'standard', description: '社員の番号・氏名・所属', system: SYS });
  await call('edit_items', { design: '社員マスタ', ops: [
    { op: 'add', name: '社員番号', type: 'text1', required: true }, { op: 'add', name: '氏名', type: 'text1', required: true },
    { op: 'add', name: '所属', type: 'text1' }, { op: 'add', name: '役職', type: 'dropdown', props: { options: ['一般', '主任', '課長', '部長'] } },
  ] });
  await call('add_screen', { design: '社員マスタ', template: 'list', name: '一覧' });
  await call('add_screen', { design: '社員マスタ', template: 'detail', name: '詳細' });
  await call('edit_screen', { design: '社員マスタ', ops: [{ op: 'delete', screen: '画面 1' }] });

  // 出張申請
  await call('create_design', { name: '出張申請', target: 'kintone', look: 'standard', description: '出張の事前申請と、上長の承認', system: SYS });
  await call('edit_items', { design: '出張申請', ops: [
    { op: 'add', name: '申請者', type: 'user', required: true },
    { op: 'add', name: '社員番号', type: 'text1', required: true },
    { op: 'add', name: '行き先', type: 'text1', required: true, props: { maxLen: '50' } },
    { op: 'add', name: '交通手段', type: 'radio', props: { options: ['電車', '飛行機', '車'], initial: '電車' } },
    { op: 'add', name: '出発日', type: 'date', required: true },
    { op: 'add', name: '帰着日', type: 'date', required: true },
    { op: 'add', name: '概算の金額', type: 'number', props: { unit: '円', min: '0' } },
    { op: 'add', name: '目的', type: 'text2', memo: '訪問先と用件を書く' },
  ] });
  await call('edit_items', { design: '出張申請', ops: [
    { op: 'lookup', item: '社員番号', lookup: { design: '社員マスタ', key: '社員番号', copies: [{ from: '氏名', to: '氏名', create: true }, { from: '所属', to: '所属', create: true }] } },
  ] });
  await call('edit_items', { design: '出張申請', ops: [{ op: 'move', item: '氏名', after: '社員番号' }, { op: 'move', item: '所属', after: '氏名' }] });
  await call('edit_process', { design: '出張申請', ops: [
    { op: 'set_states', states: ['申請', '承認待ち', '承認済み', '精算済み'] },
    { op: 'add_action', name: '申請する', from: '申請', to: '承認待ち', role: '申請者' },
    { op: 'add_action', name: '承認する', from: '承認待ち', to: '承認済み', role: '上長', cond: '概算の金額が 10 万円まで' },
    { op: 'add_action', name: '差し戻す', from: '承認待ち', to: '申請', role: '上長' },
    { op: 'add_action', name: '精算を済ませる', from: '承認済み', to: '精算済み', role: '経理' },
  ] });
  await call('edit_screen', { design: '出張申請', ops: [{ op: 'update', screen: '画面 1', name: '一覧' }] });
  await call('add_screen', { design: '出張申請', template: 'blank', name: '新規申請' });
  await call('add_screen', { design: '出張申請', template: 'detail', name: '詳細' });
  await call('add_screen', { design: '出張申請', template: 'steps', name: '承認' });

  // 旅費精算（出張申請から項目を取り込む）
  await call('create_design', { name: '旅費精算', target: 'kintone', look: 'standard', description: '出張から戻った後の旅費の精算', system: SYS });
  await call('edit_items', { design: '旅費精算', ops: [
    { op: 'import', from: '出張申請', items: ['行き先', '出発日', '帰着日'] },
    { op: 'add', name: '交通費', type: 'number', props: { unit: '円' } },
    { op: 'add', name: '宿泊費', type: 'number', props: { unit: '円' } },
    { op: 'add', name: '合計', type: 'calc', props: { formula: '交通費 + 宿泊費', unit: '円' } },
    { op: 'add', name: '領収書', type: 'file' },
  ] });
  await call('edit_screen', { design: '旅費精算', ops: [{ op: 'update', screen: '画面 1', name: '精算の入力' }] });
  await call('layout_screen', { design: '旅費精算', screen: '精算の入力', mode: 'replace', layout: { columns: 2, rows: [
    [{ item: '行き先' }], [{ item: '出発日' }, { item: '帰着日' }], [{ item: '交通費' }, { item: '宿泊費' }], [{ item: '合計' }], [{ item: '領収書', span: 2 }],
    { align: 'right', parts: [{ type: 'button', label: '精算する', style: 'primary' }] },
  ] } });

  // 出張申請の画面（移る先の画面と画面設計ができてから並べる）
  await call('layout_screen', { design: '出張申請', screen: '一覧', mode: 'replace', layout: { columns: 2, rows: [
    [{ type: 'search' }],
    [{ type: 'table', label: '出張申請の一覧', tableKind: 'records', rows: 6, span: 2, props: { columns: ['申請者', '行き先', '出発日', '概算の金額', 'ステータス'] } }],
    { align: 'right', parts: [{ type: 'pager' }] },
    { align: 'left', parts: [{ type: 'button', label: '＋ 新規申請', style: 'primary', to: '新規申請' }, { type: 'link', label: '旅費精算へ', to: { design: '旅費精算', screen: '精算の入力' } }] },
  ] } });
  await call('layout_screen', { design: '出張申請', screen: '新規申請', mode: 'replace', layout: { columns: 2, rows: [
    [{ item: '申請者' }, { item: '社員番号' }], [{ item: '氏名' }, { item: '所属' }], [{ item: '行き先', sample: '大阪支店' }, { item: '交通手段' }],
    [{ item: '出発日' }, { item: '帰着日' }], [{ item: '概算の金額', sample: '32,000' }], [{ item: '目的', span: 2 }],
    { align: 'right', parts: [{ type: 'button', label: '申請する', style: 'primary', to: '詳細' }, { type: 'button', label: 'キャンセル', style: 'normal', to: '一覧' }] },
  ] } });
  await call('edit_callouts', { design: '出張申請', screen: '新規申請', ops: [
    { op: 'add', text: '10 万円を超えるときは、部長の承認も要る', target: await partId('出張申請', '新規申請', '概算の金額') },
  ] });

  // どのアプリにも入っていない画面設計（（アプリ未登録））
  await call('create_design', { name: '取引先マスタ', target: 'Salesforce', look: 'standard', description: '取引先の会社名と担当者' });
  await call('layout_screen', { design: '取引先マスタ', screen: '画面 1', layout: { columns: 2, rows: [
    [{ item: '会社名', type: 'text1' }, { item: '担当者', type: 'text1' }], [{ item: '電話番号', type: 'text1' }],
  ] } });
  await call('create_design', { name: '日報', target: 'kintone', description: '毎日の作業の記録' });
  await call('layout_screen', { design: '日報', screen: '画面 1', layout: { columns: 1, rows: [[{ item: '日付', type: 'date' }], [{ item: '作業の内容', type: 'text2' }]] } });

  // スイムレーン図
  await call('set_swimlane', { system: SYS, steps: [
    { key: 's', role: '申請者', kind: 'start', text: '出張が決まる' },
    { key: 'a', role: '申請者', kind: 'input', text: '出張申請を入力する', ref: { design: '出張申請', screen: '新規申請' } },
    { key: 'b', role: '上長', kind: 'decision', text: '申請を確かめる', ref: { design: '出張申請', screen: '承認', state: '承認待ち' } },
    { key: 'c', role: '申請者', kind: 'task', text: '出張に行く' },
    { key: 'd', role: '申請者', kind: 'input', text: '旅費の精算を入力する', ref: { design: '旅費精算', screen: '精算の入力' } },
    { key: 'e', role: '経理', kind: 'task', text: '精算を確かめて支払う' },
    { key: 'f', role: '経理', kind: 'end', text: '終わり' },
  ], edges: [
    { from: 's', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a', label: '差し戻し' }, { from: 'b', to: 'c', label: '承認' },
    { from: 'c', to: 'd' }, { from: 'd', to: 'e' }, { from: 'e', to: 'f' },
  ] });

  if (notes) {
    await call('update_notes', { system: SYS, ops: [
      { op: 'set_findings', text: '・今は紙の出張申請書に書き、上長の押印をもらってから出張している。\n・出張から戻ったら、旅費精算書に領収書を貼って経理へ出す。\n・申請書の欄: 申請者・社員番号・所属・行き先・交通手段・出発日・帰着日・概算の金額・目的。' },
      { op: 'add_decision', stage: 'read', text: '紙の出張申請書の欄を、そのままデータベースの項目にする', reason: '申請者が今の様式と同じ順で書けるため' },
      { op: 'add_decision', stage: 'flow', text: '概算の金額が 10 万円を超える出張は、部長の承認も要る', reason: '旅費規程の第 5 条のため' },
      { op: 'add_decision', stage: 'items', text: '氏名と所属は、社員番号から社員マスタをルックアップして入れる', reason: '申請者が毎回書かなくてよいため' },
      { op: 'add_question', stage: 'flow', text: '差し戻した申請を、申請者が取り下げられるか' },
      { op: 'add_question', stage: 'items', text: '日当を、申請のときに書くか、精算のときに書くか' },
    ] });
    const n = (await call('get_notes', { system: SYS })).result;
    const q = n.questions.find((x) => x.text.startsWith('差し戻した'));
    await call('update_notes', { system: SYS, ops: [{ op: 'answer_question', id: q.id, answer: '取り下げられる（ステータスを「取り下げ」にする）' }] });
    await call('set_stage', { system: SYS, stage: 'read', state: 'done' });
    await call('set_stage', { system: SYS, stage: 'flow', state: 'done' });
    await call('set_stage', { system: SYS, stage: 'items', state: 'review' });
  }
  if (materials) {
    const rows = [
      { id: 'm-1', name: '出張申請書（今の様式）.xlsx', kind: 'excel', size: 49152, file: 'm-1.xlsx', memo: '今の紙の様式' },
      { id: 'm-2', name: '旅費規程.pdf', kind: 'pdf', size: 1258291, file: 'm-2.pdf', memo: '日当の決まりは第 5 条' },
      { id: 'm-3', name: '今の出張申請の流れ.html', kind: 'bdm', size: 231424, file: 'm-3.html', memo: '総務が描いた今の流れ' },
    ];
    await T(([name, rows]) => {
      const t = window.__test__;
      const y = t.store.state.systems.find((s) => s.name === name);
      const added = t.actions.addMaterials(y.id, rows.map(({ memo, ...r }) => r));
      added.forEach((m, i) => { if (rows[i].memo) t.actions.setMaterialMemo(y.id, m.id, rows[i].memo); });
    }, [SYS, rows]);
  }
}

// 画面設計を開く（画面の名前を書けば、その画面を開く）。拡大縮小の倍率 zoom を書けば、その倍率にして左上へ送る
async function openDesignAt(name, screen, { zoom } = {}) {
  await T(([n, s]) => {
    const t = window.__test__;
    const d = t.store.state.designs.find((x) => x.name === n);
    t.openDesign(d.id);
    if (s) t.openScreen(d.screens.find((x) => x.name === s).id);
  }, [name, screen || null]);
  await sleep(250);
  if (zoom) await setZoom(zoom);
}
async function setZoom(z) {
  for (let i = 0; i < 30; i++) {
    const cur = await T(() => window.__test__.ui.zoom);
    if (Math.abs(cur - z) < 0.01) break;
    await T((c) => window.__test__.runCommand(c), cur > z ? 'zoomOut' : 'zoomIn');
  }
  await T(() => { const w = document.querySelector('#canvas-wrap'); if (w) { w.scrollLeft = 0; w.scrollTop = 0; } });
  await sleep(200);
}
// 真ん中の欄（#canvas-wrap）を、要素の左上が欄の左上から gap の所に来るように送る
async function scrollCanvasTo(sel, gap = 16) {
  await T(([q, g]) => {
    const w = document.querySelector('#canvas-wrap'), el = document.querySelector(q);
    const wr = w.getBoundingClientRect(), r = el.getBoundingClientRect();
    w.scrollLeft += r.left - wr.left - g; w.scrollTop += r.top - wr.top - g;
  }, [sel, gap]);
  await sleep(150);
}
// 左のアイコンの列のボタン（編集の画面は #ed-rail、アプリ・システム・業務フロー図の画面は #sys-rail）
const edRail = (action) => `#ed-rail [data-action="${action}"]`;
const sysRail = (panel) => `#sys-rail button[data-panel="${panel}"]`;
// ツールバーのメニュー（［編集 ▾］など）を開く。開いたメニューは FOLD_POP
const FOLD_POP = '.rgroup.open > .fold-pop';
const openFold = async (key) => { await click(`#toolbar .fold-btn[data-fold="${key}"]`); await sleep(200); };
// 要素を、それを含む欄（中で送れる箱）の中だけで送り、上から gap の所に出す（ページ全体は送らない）
async function scrollInBox(sel, text, gap = 4) {
  await T(([q, tx, g]) => {
    const find = () => [...document.querySelectorAll(q)].filter((x) => !tx || x.textContent.includes(tx))[0];
    const fold = find().closest('details[data-fold-key]:not([open])'); // 閉じている設定の区分（v2.2.0）は、開いてから撮る
    if (fold) fold.querySelector('summary').click();
    const el = find();
    let c = el.parentElement;
    while (c && !(c.scrollHeight > c.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(c).overflowY))) c = c.parentElement;
    if (c) c.scrollTop += el.getBoundingClientRect().top - c.getBoundingClientRect().top - g;
    document.documentElement.scrollTop = 0; document.body.scrollTop = 0;
  }, [sel, text || null, gap]);
  await sleep(150);
}
// 真ん中の欄を、いくつかの要素をまとめた範囲の左上が欄の左上から gap の所に来るように送る
async function scrollCanvasToAll(sels, gap = 16) {
  await T(([qs, g]) => {
    const w = document.querySelector('#canvas-wrap'), wr = w.getBoundingClientRect();
    const rs = qs.map((q) => document.querySelector(q).getBoundingClientRect());
    w.scrollLeft += Math.min(...rs.map((r) => r.left)) - wr.left - g; w.scrollTop += Math.min(...rs.map((r) => r.top)) - wr.top - g;
  }, [sels, gap]);
  await sleep(150);
}
// 窓を高くして撮る（右のパネルが窓の高さで切れないように）。撮ったら元の高さに戻す
async function shotTall(name, opts, h = 1500) {
  await B.setSize(VW, h);
  await sleep(250);
  await shot(name, opts);
  await B.setSize(VW, VH);
  await sleep(200);
}
// マウスを窓の右下の端へ置き、フォーカスを外す（カードの「…」やボタンの色が、マウスを置いた形で写らないように）
const rest = async () => { await page.mouse.move(VW - 2, VH - 2); await T(() => { if (document.activeElement) document.activeElement.blur(); }); await sleep(100); };
// ページ全体を上へ戻す
const pageTop = () => T(() => { document.documentElement.scrollTop = 0; });
const run = (cmd) => T((c) => window.__test__.runCommand(c), cmd);
// 窓（showDialog）を開く。窓が閉じるまで待たない
const openDlg = async (fnName, arg) => { await T(([f, a]) => { window.__test__[f](a); }, [fnName, arg]); await sleep(300); };
// 窓を閉じる（キャンセル）
const closeDlg = async () => { await T(() => { const b = document.querySelector('.modal [data-dlg="cancel"]'); if (b) b.click(); }); await sleep(200); };
async function toastGone() { await page.waitForFunction(() => { const t = document.querySelector('#toast'); return !t || t.hidden; }, null, { timeout: 10000 }).catch(() => {}); }
const waitToast = toastGone;

// 画面設計の改訂履歴から、AI の自動の行（AI が直す前の状態）を外す（見本を AI の道具で組んだ跡を、改訂履歴の章に写さない）。元に戻すの履歴も消す
async function dropAiRows() {
  await T(() => {
    const t = window.__test__;
    t.store.commit((s) => { s.designs.forEach((d) => { d.revisions = d.revisions.filter((r) => r.kind !== 'ai'); }); });
    t.store.clearHistory();
  });
  await sleep(150);
}
// 撮影のために一時フォルダへ書く HTML。同時に動かしても重ならないように、名前にプロセスの番号を入れ、終わりに削除する
const tempHtmls = new Set();
function tempHtml(name) {
  const file = path.join(os.tmpdir(), `mim-manual-${name}-${process.pid}.html`);
  tempHtmls.add(file);
  return file;
}
// 単体で開いて編集できる HTML を、デスクトップ版の窓口を置かない新しいページで開く（ベンダーがブラウザで開いた形）
async function openStandalone(design) {
  const html = await T((n) => { const t = window.__test__; const d = t.store.state.designs.find((x) => x.name === n); return t.buildStandaloneHtml(d, t.store.state); }, design);
  const file = tempHtml('standalone');
  fs.writeFileSync(file, html);
  await page.close();
  page = await B.newPage();
  page.on('pageerror', (e) => { console.error('ページの失敗:', e.message); });
  await B.setSize(VW, VH);
  await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  await sleep(600);
  await ev(pageHelpers);
}

// 印刷用の文書（PDF の中身）のページを、別のページで開いて撮る。pages は撮るページの番号（0 から。負の数は後ろから）と名前の組
async function shootDocPages(html, list) {
  const file = tempHtml('doc');
  fs.writeFileSync(file, html);
  const ctx = page.context ? page.context() : null;
  const p2 = ctx ? await ctx.newPage() : await B.browser.newPage();
  if (!ctx) await p2.setViewport({ width: VW, height: VH, deviceScaleFactor: DSF });
  await p2.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  await sleep(300);
  for (const [i, name] of list) {
    const els = await p2.$$('body > *');
    // 'screen' は、画面の入った最後のページ（設定一覧を次のページへ分けた画面では、最後のページが設定一覧になるため。q138）
    // 縦に長い画面を何ページかに分割したとき（見出しの末尾が「（2/3）」など）は、その画面の最初のページを撮る（v1.05 段階 D）
    let el = typeof i === 'number' ? els[i < 0 ? els.length + i : i] : null;
    if (i === 'screen') {
      for (const e of els) {
        if (!(await e.$('.xp-zone'))) continue;
        const head = await e.$eval('.pg-head h2', (h) => h.textContent).catch(() => '');
        if (!/（([2-9]|\d{2,})\/\d+）$/.test(head)) el = e;
      }
    }
    const out = path.join(OUT, name + '.png');
    await el.screenshot({ path: out });
    const bb = await el.boundingBox();
    manifest[name] = { file: name + '.png', w: Math.round(bb.width), h: Math.round(bb.height), dsf: DSF };
    console.log(`  ${name}.png  ${manifest[name].w}×${manifest[name].h}`);
  }
  await p2.close();
}

// 7.5 アプリ画面遷移図・7.6 アプリ関連図（v2.0.0 #v2-3）。7 章の最後に撮る（前に撮る画像の中身を変えないため）。
// このアプリに入っていない画面設計（日報）のボックスを出すため、旅費精算から日報へのリンクと、日報の社員番号のルックアップ（社員マスタから引く）を足す。
// 社員マスタの一覧から詳細へのリンクも足す（2 つの画面を縦に並べ、図の幅を欄に収めるため）。
// ほかの章の画像を変えないよう、見本（sampleAll）ではなく、この場面だけで足す
async function appDiagrams(yid) {
  await call('layout_screen', { design: '社員マスタ', screen: '一覧', mode: 'append', layout: { columns: 2, rows: [
    { align: 'left', parts: [{ type: 'link', label: '詳細を開く', to: '詳細' }] },
  ] } });
  await call('layout_screen', { design: '旅費精算', screen: '精算の入力', mode: 'append', layout: { columns: 2, rows: [
    { align: 'left', parts: [{ type: 'link', label: '日報を書く', to: { design: '日報', screen: '画面 1' } }] },
  ] } });
  await call('edit_items', { design: '日報', ops: [{ op: 'add', name: '社員番号', type: 'text1' }] });
  await call('edit_items', { design: '日報', ops: [
    { op: 'lookup', item: '社員番号', lookup: { design: '社員マスタ', key: '社員番号', copies: [{ from: '氏名', to: '氏名', create: true }] } },
  ] });
  await clearAiMarks();
  await T(() => { window.__test__.aiView.warn = null; });
  await T((id) => window.__test__.openSystem(id, { panel: 'overview' }), yid);
  await sleep(300);
  // アプリ画面遷移図（最初の縦向き）。入口を押すと、図の幅に合わせた倍率（50% より小さくしない）で開くので、図全体が写るように「全体を表示」を押す
  await click(sysRail('appflow'));
  await sleep(500);
  await run('zoomFit');
  await sleep(300);
  await rest();
  const [apply, travel] = [await designId('出張申請'), await designId('旅費精算')];
  await shot('sys_appflow', { anno: [
    { box: sysRail('appflow'), n: 1, pad: 0, at: 'tr' },
    { box: `#sys-map .af-frame[data-design="${apply}"]`, n: 2, pad: 2, at: 'bl' }, // 左上に置くと枠の見出しの字に、左の辺の真ん中に置くと新規申請のボックスに重なる
    // 線は枠で囲むと、枠が線の文字と承認・精算の入力の字に重なるので、番号だけを線の下の区間の真ん中に置く
    { badge: 3, at: { sel: `#sys-map .mw-line[data-wire^="s:${apply}/"][data-wire*="|s:${travel}/"]`, at: 'b' } },
    { box: '#sys-map .mnode.ext', n: 4, pad: 3, at: 'tr' },
    { box: { sel: '#sys-view .mz-group button', text: '向き' }, n: 5, pad: 2 },
    { box: ['#sys-mode-select', '#sys-mode-hand'], n: 6, pad: 1, at: 'b', bdy: 8 },
    { box: ['#toolbar [data-action="zoom-out"]', '#sys-zoom-fit'], n: 7, pad: 1, at: 'b', bdy: 8 },
  ] });
  // アプリ関連図
  await click(sysRail('appmap'));
  await sleep(500);
  await rest();
  await shot('sys_appmap', { anno: [
    { box: sysRail('appmap'), n: 1, pad: 0, at: 'tr' },
    { box: { sel: '#sys-map .mnode', text: 'このアプリに入っていない画面設計' }, n: 2, pad: 3, at: 'tr' },
  ] });
}

// お知らせ（AI の変更のお知らせなど）を隠す（撮る画像に写さない）
const hideToast = () => T(() => { const t = document.querySelector('#toast'); if (t) t.hidden = true; });

// 7.13 システムの画面・7.14 アプリ相関図（v2.0.0 #v2-4）の見本。kintone に、出張管理のほかにアプリを 2 つ追加し、
// アプリどうしの受け渡し（社員名簿の社員番号で出張を申請し、精算の金額を支払管理へ渡す）を、アプリ相関図に描く。
// レーンはアプリの並びの順なので、上から 社員名簿 → 出張管理 → 支払管理 になるよう、社員名簿を見本（sampleAll）より先に作る。
// ほかの章の画像を変えないよう、見本ではなく、この場面だけで足す
async function relationSample() {
  await call('create_system', { name: '社員名簿', target: 'kintone', description: '社員の番号・氏名・所属を登録するアプリ。' });
  await sampleAll({ notes: false, materials: false });
  await call('add_to_system', { system: '社員名簿', design: '社員マスタ' });
  await call('create_system', { name: '支払管理', target: 'kintone', description: '経理が、社員への支払を登録するアプリ。' });
  await call('create_design', { name: '支払', target: 'kintone', look: 'standard', description: '社員への支払', system: '支払管理' });
  await call('edit_screen', { design: '支払', ops: [{ op: 'update', screen: '画面 1', name: '一覧' }] });
  await call('set_app_relation', {
    target: 'kintone', description: '出張の申請から旅費の支払までを、3 つのアプリで行う。社員名簿の社員番号で出張を申請し、精算の金額を支払管理へ渡す。',
    steps: [
      { key: 'a', role: '社員名簿', kind: 'input', text: '社員を登録する', ref: { design: '社員マスタ', screen: '詳細' } },
      { key: 'b', role: SYS, kind: 'input', text: '出張を申請する', ref: { design: '出張申請', screen: '新規申請' } },
      { key: 'c', role: SYS, kind: 'decision', text: '申請を承認する', ref: { design: '出張申請', screen: '承認', state: '承認待ち' } },
      { key: 'd', role: SYS, kind: 'input', text: '旅費を精算する', ref: { design: '旅費精算', screen: '精算の入力' } },
      { key: 'e', role: '支払管理', kind: 'input', text: '支払を登録する', ref: { design: '支払', screen: '一覧' } },
      { key: 'f', role: '支払管理', kind: 'end', text: '振り込む' },
    ],
    edges: [
      { from: 'a', to: 'b', label: '社員番号' }, { from: 'b', to: 'c' }, { from: 'c', to: 'b', label: '差し戻し' }, { from: 'c', to: 'd', label: '承認' },
      { from: 'd', to: 'e', label: '精算の金額' }, { from: 'e', to: 'f' },
    ],
  });
  await clearAiMarks();
  await T(() => { window.__test__.aiView.warn = null; });
  await sleep(150);
}

// 第 8 章 業務フロー図（v2.0.0 #v2-5）の MPD の見本。架空の業務「出張の申請から精算まで」（試験の見本 test/fixtures/materials/bdm-trip-state.json。読むだけ）。
// 第 2 版は、取り込み直しの確認のウィンドウの数が出るように、工程の名前の変更（出張を申請する → 出張の申請書を書く）・削除（出張精算書）・追加（旅費を振り込む）をした物
// （tools/shoot-business-flow.js と同じ変更）。案は本物の bdm-swimlane.js で作り、資料の窓口の身代わり（seedPage の o.bizPlans）に渡す
function bizPlans() {
  const { bdmPlan } = require(path.join(ROOT, 'bdm-swimlane.js'));
  const trip = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'materials', 'bdm-trip-state.json'), 'utf8'));
  const v1 = { ...trip, diagramName: '出張の申請から精算まで' };
  const v2 = JSON.parse(JSON.stringify(v1));
  v2.nodes.find((x) => x.id === 'e5').text = '出張の申請書を書く';
  v2.nodes = v2.nodes.filter((x) => x.id !== 'e10');
  v2.edges = v2.edges.filter((e) => e.to !== 'e10');
  v2.nodes.push({ id: 'e30', type: 'rect', lid: 'e3', x: 500, y: 540, w: 120, h: 37, text: '旅費を振り込む' });
  v2.edges.push({ id: 'e31', from: 'e9', to: 'e30', label: '' });
  v2.uid = 31;
  return { 'm-1.html': bdmPlan(v1), 'm-2.html': bdmPlan(v2) };
}
// 業務フロー図の見本: 見本（sampleAll）に、Salesforce のアプリ「経費管理」（画面設計「支払」）を追加し、
// 最初の画面の［追加・取り込み ▾］の「MPD から業務フロー図を追加する」で業務フロー図を作り、工程のリンク先を AI のツールで付ける（人が右のパネルで選ぶのと同じ中身）。
// kintone の出張管理と Salesforce の経費管理にまたがる業務の流れにする。ほかの章の画像を変えないよう、見本ではなく、この場面だけで足す
async function bizSample() {
  await sampleAll({ notes: false, materials: false });
  await call('create_system', { name: '経費管理', target: 'Salesforce', description: '経理が、社員への支払を登録するアプリ。' });
  await call('create_design', { name: '支払', target: 'Salesforce', look: 'standard', description: '社員への支払', system: '経費管理' });
  await call('edit_screen', { design: '支払', ops: [{ op: 'update', screen: '画面 1', name: '支払の登録' }] });
  await call('layout_screen', { design: '支払', screen: '支払の登録', layout: { columns: 2, rows: [
    [{ item: '支払先', type: 'text1' }, { item: '金額', type: 'number' }], [{ item: '支払日', type: 'date' }],
  ] } });
  await clearAiMarks();
  await T(() => { window.__mpdQueue.push('出張の申請から精算まで.html'); });
  await click('[data-action="home-add-menu"]');
  await click('.home-add-pop [data-action="add-biz"]');
  await page.waitForFunction(() => window.__test__.ui.view === 'system');
  const flow = await T(() => window.__test__.ui.systemId);
  await call('set_business_flow', { flow, links: [
    { step: '出張を申請する', ref: { app: SYS, design: '出張申請', screen: '新規申請', state: '申請' } },
    { step: '出張申請システムに入力', ref: { app: SYS, design: '出張申請', screen: '一覧' } },
    { step: '上長が承認する', ref: { app: SYS, design: '出張申請', screen: '承認', state: '承認待ち' } },
    { step: '概算払いを処理する', ref: { app: '経費管理', design: '支払', screen: '支払の登録' } },
    { step: '出張精算書', ref: { app: SYS, design: '旅費精算' } },
  ] });
  // AI のツールで付けた跡（紫のバー・履歴の「AI が変更する前の状態」の行）を写さない
  await T((id) => {
    const t = window.__test__;
    t.store.commit((s) => { const f = s.bizFlows.find((x) => x.id === id); f.revisions = f.revisions.filter((r) => r.kind !== 'ai'); });
    t.store.clearHistory();
    t.aiView.band = null; t.aiView.warn = null;
  }, flow);
  await clearAiMarks();
  await hideToast();
  return flow;
}
// 業務フロー図の工程を、文字で探して選ぶ
const selectBizStep = (text) => T((tx) => {
  const t = window.__test__;
  const f = t.findBizFlow(t.store.state, t.ui.systemId);
  t.selectStep(f.swimlane.steps.find((w) => w.text === tx).id);
}, text);

// ============================================================
//  章ごとの撮影
// ============================================================
// 「データの保存先」の章の見本。v2.2.2 で作った、ネットワークの共有フォルダの中の「モックイメージメーカー」フォルダを保存先にした形。
// v2.2.3 から、AI の出力はデータの保存先の直下のアプリごとのフォルダに置く（ai.dir は保存先そのもの）。v2.2.2 の「AI の出力」フォルダ（ai.inbox）が、
// 自動で整理されずに残っている状態（ほかのパソコンが同じ保存先を使っていた時など）にして、［出力ファイルを整理する…］を押せるようにする
function dataFolderSample() {
  const MB = 1024 * 1024;
  const parent = ['', '', 'server', 'share', '共有データ'].join('\\');
  const dir = parent + '\\モックイメージメーカー';
  const inbox = 'AI の出力';
  const folder = 'kintone_出張管理';
  const move = (from, to, latest) => ({ from: `${inbox}\\${from}`, to: `${folder}\\${latest ? '' : '旧版\\'}${to}`, latest });
  const info = {
    ok: true, dir, isDefault: false, network: true, defaultDir: '%APPDATA%\\MockImageMaker\\data',
    designsBytes: 3.4 * MB, materials: { files: 24, bytes: 18 * MB }, total: { files: 41, bytes: 40.6 * MB }, aiLeft: null,
    ai: { dir, files: 16, bytes: 19.2 * MB, custom: false, unreachable: false, missing: false, loose: 8, inbox: `${dir}\\${inbox}`, old: { files: 9, bytes: 11.4 * MB } },
    up: { show: true, ok: true, reason: '', target: parent },
  };
  const files = [ // 古い順。画面には、新しい順で表示される
    move('出張申請.pdf', '出張申請_20261201-103000.pdf', false),
    move('出張申請 (2).pdf', '出張申請_20261208-141500.pdf', false),
    move('出張申請 (3).pdf', '出張申請.pdf', true),
    move('出張管理_アプリ設計書.pdf', '出張管理_アプリ設計書.pdf', true),
  ];
  const plan = {
    ok: true, root: dir, inbox: info.ai.inbox,
    merges: [{ folder: 'kintone_経費精算', files: 6 }],
    folders: [{ folder, files }, { folder: 'kintone_システム全体', files: [{ from: `${inbox}\\kintone_操作確認.html`, to: 'kintone_システム全体\\kintone_操作確認.html', latest: true }] }],
    left: [{ name: '打合せメモ.txt', reason: '名前が一致する画面設計・アプリ・システムが、今のデータにないため、判別できません' },
      { name: '申請.pdf', reason: '同じ名前の別の画面設計かアプリの出力の可能性があり、判別できません' }],
  };
  const old = (name, day, size) => ({ name: `${name[0]}_202612${day}-103000.${name[1]}`, size: size * MB, mtimeMs: new Date(2026, 11, Number(day), 10, 30).getTime() });
  const oldPlan = { ok: true, root: dir, folders: [
    { folder, files: [old(['出張申請', 'pdf'], '08', 1.2), old(['出張申請', 'pdf'], '01', 1.1), old(['出張管理_アプリ設計書', 'pdf'], '01', 2.3)], others: 1 },
    { folder: 'kintone_経費精算', files: ['09', '08', '07', '04', '03', '02'].map((d) => old(['経費精算', 'html'], d, 1.1)), others: 0 },
  ] };
  return { info, plan, oldPlan };
}

const CHAPTERS = {
  // 2 章 最初の画面（v2.0.0 #v2-2: システム → アプリ → 画面設計 の一覧）
  async home() {
    await open();
    await sampleAll();
    await clearAiMarks();
    await rest();
    // 番号は、上の帯のボタンの字と、行の数の字に重ならない所に置く
    await shot('home_overview', { anno: [
      { box: '#save-state', n: 1, pad: 3, at: 'r', bdx: 12 },
      { box: '.brandbar label.search', n: 2, pad: 1, at: 'b', bdy: 8 },
      { box: '.home-seg', n: 3, pad: 1, at: 'b', bdy: 8 },
      { box: '[data-action="home-add-menu"]', n: 4, pad: 1, at: 'b', bdy: 8 },
      { box: '.brandbar [data-action="new"]', n: 5, pad: 1, at: 'b', bdy: 8 },
      { box: ['.sys-list', '#app .ui-search:not(.brandbar *)'], n: 6, pad: -4, at: 'br', bdx: -20, bdy: -60 },
      { box: '.sys-block .sys-head', n: 7, at: 'tl' },
      { box: { sel: '.sys-block .card', i: 0 }, n: 8, at: 'b' },
      { box: '#home-trash', n: 9, pad: 0, at: 'r', bdx: -20 },
    ] });
    // 2.2 左の一覧: 全体検索・システムの見出し・システムの名前（押すとシステムの画面）・アプリの行・（アプリ未登録）の行。
    // 業務フロー図の段は、業務フロー図がないので出ない（段は第 8 章の bf_home で撮る）。番号は行の右の外に置く（行の数の字に重ねない）
    await shot('home_list', { clip: ['#app .ui-search:not(.brandbar *)', { sel: '.sys-list .sys-item.lone', i: 1 }], pad: 14, anno: [
      { box: '#app .ui-search:not(.brandbar *)', n: 1, pad: 1, at: 'r', bdx: 16 },
      { box: { sel: '.sys-list .sys-sec', i: 0 }, n: 2, pad: 0, at: 'r', bdx: 16 },
      { box: { sel: '.sys-list .sys-sec button.nm', i: 0 }, n: 3, pad: 2, at: 'r', bdx: 14 },
      { box: { sel: '.sys-list .sys-item:not(.lone)', i: 0 }, n: 4, pad: 0, at: 'r', bdx: 16 },
      { box: { sel: '.sys-list .sys-item.lone', i: 0 }, n: 5, pad: 0, at: 'r', bdx: 16 },
    ] });
    // 2.1 ［追加・取り込み ▾］のメニュー
    await click('[data-action="home-add-menu"]');
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await shot('home_add', { clip: ['[data-action="home-add-menu"]', '.home-add-pop'], pad: 10 });
    await page.keyboard.press('Escape');
    await rest();
    await shot('home_card', { clip: { sel: '.sys-block .card', i: 0 }, anno: [{ box: { sel: '.sys-block .card .card-more', i: 0 }, n: 1, at: 'tr', pad: 2 }] });
    // カードの「…」のメニュー
    await click({ sel: '.sys-block .card .card-more', i: 0 });
    await shot('home_cardmenu', { clip: [{ sel: '.sys-block .card', i: 0 }, '.card-menu'], pad: 12 });
    await page.keyboard.press('Escape');
    await rest();
    // 2.3 アプリの「…」のメニューと、「システムを変更する…」のウィンドウ
    await click('.sys-block [data-action="sys-menu"]');
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await shot('home_appmenu', { clip: ['.sys-block .sys-head', '.sys-pop'], pad: 10 });
    await click('.sys-pop [data-action="sys-target"]');
    await sleep(300);
    await shot('home_apptarget', { clip: '.modal', pad: 12 });
    await closeDlg();
    await rest();
    // 2.3 新しいシステムのウィンドウ（名前の見本の値と同じ名前を書いたところ）
    await run('newTarget');
    await sleep(300);
    await page.keyboard.type('Power Apps');
    await shot('home_newsys', { clip: '.modal', pad: 12 });
    await closeDlg();
    // ごみ箱（日報を移してから開く）
    await T(() => { const t = window.__test__; t.actions.trashDesign(t.store.state.designs.find((d) => d.name === '日報').id); t.goHome(); });
    await sleep(200);
    await toastGone();
    await click('#home-trash .trash-toggle');
    await T(() => { const el = document.querySelector('#home-trash'); el.scrollIntoView({ block: 'end' }); });
    await sleep(200);
    await shot('home_trash', { clip: '#home-trash', pad: 10 });
    // 関連図
    await T(() => { window.__test__.goHome(); window.scrollTo(0, 0); document.querySelectorAll('*').forEach((el) => { if (el.scrollTop) el.scrollTop = 0; }); });
    await sleep(150);
    await click('[data-action="home-map"]');
    await sleep(400);
    await rest();
    await shot('home_map');
    await click('[data-action="home-cards"]');
    // 2.8 全体検索（「申請」を検索したところ）
    await run('globalSearch');
    await sleep(300);
    await page.keyboard.type('申請');
    await sleep(200);
    await shot('home_search', { clip: '.modal', pad: 12, anno: [
      { box: '#gs-input', n: 1, pad: 4, at: 'tr', bdx: -16 },
      { box: { sel: '#gs-list .gs-row', i: 0 }, n: 2, pad: 0, at: 'b' },
      { box: { sel: '#gs-list .gs-kind', i: 1 }, n: 3, pad: 2, at: 'l', bdx: -12 },
    ] });
    await closeDlg();
  },
  // 2.2 新しい画面設計を作る
  async newdesign() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await rest();
    await shot('new_step1', { clip: ['.home-seg', '.brandbar [data-action="new"]'], pad: 8,
      anno: [{ box: '.brandbar [data-action="new"]', n: 1, at: 'b', pad: 2, bdy: 12 }] });
    await click('.brandbar [data-action="new"]');
    await sleep(200);
    await page.keyboard.type('備品貸出');
    await shot('new_step2', { clip: '.modal', pad: 12, anno: [
      { box: '.modal input[name="name"]', n: 1, at: 'l', pad: 3 },
      { box: { sel: '.modal .btn', text: '画面設計を作って開く' }, n: 2, at: 'l', pad: 3 },
    ] });
    await click({ sel: '.modal .btn', text: '画面設計を作って開く' });
    await page.waitForFunction(() => window.__test__.ui.view === 'editor');
    await sleep(300);
    await rest();
    await shot('new_step3', { anno: [{ box: '.choose-tpl', n: 1, pad: 4, at: 'l' }] });
    // 白紙の画面の［ひな形を選ぶ］から開くウィンドウ（v2.2.2 の K24）。ひな形「一覧」を選んだところ
    await click('.choose-tpl');
    await sleep(300);
    await click('.modal .tpl[data-tpl="list"]');
    await shotTall('new_template', { clip: '.modal', pad: 12, anno: [
      { box: '.modal .tpl[data-tpl="list"]', n: 1, pad: 2, at: 'tl' },
      { box: '.modal [data-dlg="ok"]', n: 2, pad: 3, at: 'l' },
    ] }, 1100);
    await closeDlg();
  },
  // 3 章 画面設計を描く
  async editor() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await openDesignAt('出張申請', '新規申請', { zoom: 0.5 });
    await scrollCanvasToAll(['#stage .screen', '#stage .callout'], 20);
    await shot('ed_overview', { anno: [
      { box: '.brandbar', n: 1, pad: -3, at: 'l', bdx: 440 },
      { box: '#toolbar', n: 2, pad: -3, at: 'l', bdx: 912 },
      { box: '#ed-rail', n: 3, pad: -3, at: 'b', bdy: -30 },
      { box: '#stage .screen', n: 4 },
      { box: '#stage .callout', n: 5 },
      { box: '#side-panel', n: 6, pad: -3, at: 'l' },
      { box: ['#screen-list', '#tb-next'], n: 7, pad: 0, at: 't' },
    ] });
    // 3.1 上の帯
    await shot('ed_topbar', { clip: '.brandbar', pad: 6, anno: [
      { box: '#save-state', n: 1, pad: 3, at: 'r', bdx: 12 },
      { box: '.brandbar [data-action="global-search"]', n: 2, pad: 1, at: 'l', bdx: -12 },
      { box: '#ais-toggle', n: 3, pad: 1, at: 'l', bdx: -12 },
    ] });
    // 部品の設定の一覧表
    await setZoom(0.8);
    await scrollCanvasTo('#stage .ptable', 24);
    await shot('ed_ptable', { clip: '#stage .ptable', pad: 8 });

    // 3.2 アイテムを置く: 左の［アイテム］でアイテム一覧を開き、「テキスト（1行）」を画面へドラッグする
    await run('zoomFit');
    await sleep(200);
    await click(edRail('toggle-item-list'));
    await sleep(250);
    await scrollInBox('#side-box .pal-group', '基本', 4);
    // 置く先: 右の列の「概算の金額」の行（空いている所）
    const travel = await partId('出張申請', '新規申請', '帰着日');
    const target = { sel: `#stage .part[data-part-id="${travel}"]`, at: 'l', dx: 12, dy: 64 };
    await shot('ed_place1', { anno: [
      { box: edRail('toggle-item-list'), n: 1, pad: 0, at: 'tr' },
      { box: '.pal-btn[data-type="text1"]', n: 2, pad: 2 },
      { arrow: [{ sel: '.pal-btn[data-type="text1"]', at: 'r' }, target] },
      { cursor: target },
    ] });
    const [fx, fy] = await move('.pal-btn[data-type="text1"]');
    const [tx, ty] = await pt(target);
    await page.mouse.down();
    await page.mouse.move(fx + 20, fy, { steps: 4 });
    await page.mouse.move(tx, ty, { steps: 12 });
    await page.mouse.up();
    await sleep(300);
    await rest();
    await shot('ed_place2', { anno: [{ box: '#stage .part.sel', n: 1 }, { box: '#side-settings', n: 2, pad: -4, at: 'l' }] });
    await run('undo');
    await sleep(200);
    // 3.2 アイテム検索（「日付」を入力したところ）。アイテム一覧が閉じていれば開く
    if (await T(() => document.querySelector('#pal-panel').hidden)) await click(edRail('toggle-item-list'));
    await click('#pal-search');
    await page.keyboard.type('日付');
    await sleep(200);
    await shot('ed_itemsearch', { clip: ['#pal-panel label:has(#pal-search)', '#pal-pin', { sel: '#side-box .pal-btn', i: 0 }], pad: 14, anno: [
      { box: '#pal-panel label:has(#pal-search)', n: 1, pad: 1, at: 'b' },
      { box: '#pal-pin', n: 2, pad: 1, at: 'l', bdx: -12 },
      { box: { sel: '#side-box .pal-btn', i: 0 }, n: 3, pad: 2, at: 'r', bdx: 12 },
    ] });
    await page.keyboard.press('Escape');
    await click(edRail('toggle-item-list'));
    await sleep(200);

    // 3.3 配置補助線: 「概算の金額」を、「帰着日」の左端とそろう位置までドラッグしたところ（放さずに撮る）
    const [money0, back0] = [`#stage .part[data-part-id="${await partId('出張申請', '新規申請', '概算の金額')}"]`, `#stage .part[data-part-id="${travel}"]`];
    const [mb, bb] = [await box(money0), await box(back0)];
    const [gx, gy] = await move({ sel: money0, at: 'c' });
    await page.mouse.down();
    await page.mouse.move(gx + 40, gy + 6, { steps: 4 });
    await page.mouse.move(gx + (bb.x - mb.x) + 2, gy + 22, { steps: 12 });
    await sleep(150);
    await shot('ed_guides', { clip: [back0, money0, { c: [bb.x - 40, bb.y - 20, bb.w + 220, bb.h + 130] }], pad: 24, anno: [
      { badge: 1, at: { sel: money0, at: 'bl', dy: 30 } }, // 補助線の上（線と同じ赤い枠では囲まない）
      { box: money0, n: 2, pad: 6, at: 'r' },
    ] });
    await page.mouse.up();
    await run('undo');
    await run('deselectPart');
    await sleep(200);

    // 3.3 右クリックメニュー
    const ids = [];
    for (const l of ['行き先', '出発日', '概算の金額']) ids.push(await partId('出張申請', '新規申請', l));
    const [rx, ry] = await move({ sel: `#stage .part[data-part-id="${ids[0]}"]`, at: 'c' });
    await page.mouse.click(rx, ry, { button: 'right' });
    await sleep(200);
    await shot('ed_context', { clip: [`#stage .part[data-part-id="${ids[0]}"]`, '#ctx-menu-root .ctx-menu'], pad: 14 });
    await page.keyboard.press('Escape');
    await run('deselectPart');

    // 3.3 選ぶ・揃える: 3 つを Ctrl を押しながら選び、［配置 ▾］のメニューを開く
    await click({ sel: `#stage .part[data-part-id="${ids[0]}"]`, at: 'c' });
    await page.keyboard.down('Control');
    await click({ sel: `#stage .part[data-part-id="${ids[1]}"]`, at: 'c' });
    await click({ sel: `#stage .part[data-part-id="${ids[2]}"]`, at: 'c' });
    await page.keyboard.up('Control');
    await openFold('align');
    await shot('ed_align', { anno: [
      { box: '.fold-btn[data-fold="align"]', n: 1, pad: 1, at: 't' },
      { box: FOLD_POP, n: 2, pad: 2, at: 'bl' },
    ] });
    await page.keyboard.press('Escape');
    // 3.4 設定一括変更: 選んだ 3 つの右のパネル（必須の値が違うので「複数の値」と出る）
    await shotTall('ed_bulk', { clip: '#side-settings [data-fold-key="multiSettings"]', pad: 4, anno: [
      { box: { sel: '#side-settings [data-bulk-note]', i: 0 }, n: 1, pad: 2, at: 'r', bdx: -12 },
    ] });
    // 3.3 の［編集 ▾］のメニュー（ツールバーの左から［項目 ▾］までを切り抜く）
    await openFold('edit');
    await shot('ed_edit', { clip: ['#tb-home', '.fold-btn[data-fold="items"]', FOLD_POP], pad: 8, anno: [
      { box: '.fold-btn[data-fold="edit"]', n: 1, pad: 1, at: 't' },
      { box: FOLD_POP, n: 2, pad: 2, at: 'r' },
    ] });
    await page.keyboard.press('Escape');
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await run('deselectPart');

    // 3.4 部品の設定: 「行き先」を選んだときの右の欄
    await T((id) => window.__test__.selectPart(id), ids[0]);
    await sleep(200);
    await shotTall('ed_settings', { clip: '#side-settings > *', pad: 12 });
    // 3.4 設定の折りたたみ: 閉じた区分と開いた区分の見出し
    const fold = (key) => `#side-settings [data-fold-key^="${key}"]`; // 種類の欄の名前は「type:種類」
    await shotTall('ed_fold', { clip: [fold('valueMove'), fold('type'), fold('kintone')], pad: 14, anno: [
      { box: `${fold('type')} > summary`, n: 1, pad: 1, at: 'l', bdx: -14 },
      { box: `${fold('kintone')} > summary`, n: 2, pad: 1, at: 'l', bdx: -14 },
      { box: `${fold('kintone')} > summary .fv`, n: 3, pad: 2, at: 'b', bdy: 6 },
    ] });
    await run('deselectPart');

    // 3.5 データベースの項目の一覧表
    await run('openItems');
    await sleep(300);
    await rest();
    await shot('ed_items', { anno: [
      { box: edRail('open-items'), n: 1, pad: 0, at: 'tr' },
      { box: { sel: '#db-view button', text: '項目を追加する' }, n: 2, pad: 2, at: 'b', bdy: 8 }, // v2.2.2 の K10 で、見出しの下の行の左端に移った
      { box: { sel: '#db-view button', text: 'ほかの画面設計から項目を取り込む' }, n: 3, pad: 2, at: 'b', bdy: 8 }, // 右に置くと、説明文の先頭の文字に重なる
    ] });
    // 3.6 ルックアップ: 項目の一覧表で「社員番号」を選んだときの右の欄
    await T(() => { const t = window.__test__; const d = t.currentDesign(); t.selectItem(d.items.find((i) => i.name === '社員番号').id); });
    await sleep(250);
    await shotTall('ed_lookup_set', { clip: '#side-settings > *', pad: 12 });
    // 画面の上のルックアップの印
    await openDesignAt('出張申請', '新規申請', { zoom: 1 });
    await scrollCanvasTo('#stage .screen', 8);
    const [a1, a2] = [await partId('出張申請', '新規申請', '社員番号'), await partId('出張申請', '新規申請', '所属')];
    await scrollCanvasTo(`#stage .part[data-part-id="${a1}"]`, 24);
    await shot('ed_lookup_parts', { clip: [`#stage .part[data-part-id="${a1}"]`, `#stage .part[data-part-id="${a2}"]`], pad: 12 });

    // 3.6 ほかのモックから項目を取り込む窓（旅費精算から開き、出張申請を選ぶ）
    await openDesignAt('旅費精算', '精算の入力');
    await run('importItems');
    await sleep(300);
    await T(() => { const b = [...document.querySelectorAll('.modal button, .modal [role="option"], .modal li')].find((x) => x.textContent.includes('出張申請')); if (b) b.click(); });
    await sleep(250);
    await shot('ed_import', { clip: '.modal', pad: 12 });
    await closeDlg();

    // 3.7 表: 一覧の画面のレコード一覧を選んだときの右の欄
    await openDesignAt('出張申請', '一覧');
    await T(async () => {
      const t = window.__test__; const sc = t.currentScreen();
      t.selectPart(sc.parts.find((p) => p.type === 'table').id);
    });
    await sleep(250);
    await shotTall('ed_table', { clip: '#side-settings > *', pad: 12 });
    await run('deselectPart');

    // 3.8 吹き出し
    await openDesignAt('出張申請', '新規申請', { zoom: 0.5 });
    const money = await partId('出張申請', '新規申請', '概算の金額');
    await scrollCanvasToAll([`#stage .part[data-part-id="${money}"]`, '#stage .callout'], 24);
    await shot('ed_callout', { clip: [`#stage .part[data-part-id="${money}"]`, '#stage .callout'], pad: 24 });
  },

  // 4 章 複数の画面と移り方
  // 3.10 見た目を変える（出張申請を Salesforce・kintone の見た目にして撮る）
  async looks() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await call('update_design', { design: '出張申請', look: 'salesforce', bandTabs: ['ホーム', '出張申請', '旅費精算', 'レポート'] });
    await openDesignAt('出張申請', '新規申請');
    await scrollInBox('#side-settings .field', '見た目', 8);
    await shot('look_panel', { anno: [
      { box: { sel: '#side-settings .field', text: '見た目' }, n: 1, pad: 2, at: 'tr' },
      { box: { sel: '#side-settings .field', text: 'ヘッダーのタブ' }, n: 2, pad: 2, at: 'tr' },
      { box: '#stage .screen-band', n: 3 },
    ] });
    await call('update_design', { design: '出張申請', look: 'kintone' });
    await setZoom(0.6);
    await scrollCanvasTo('#stage .screen', 16);
    await shot('look_kt', { clip: '#stage .screen', pad: 4 });
    // 表示の形: Salesforce の見た目の詳細の画面
    await call('update_design', { design: '出張申請', look: 'salesforce' });
    await call('edit_screen', { design: '出張申請', ops: [{ op: 'update', screen: '詳細', itemView: 'show' }] });
    await openDesignAt('出張申請', '詳細');
    await scrollInBox('#side-settings .field', '項目の表示', 8);
    await shot('look_show', { anno: [
      { box: { sel: '#side-settings .field', text: '項目の表示' }, n: 1, pad: 2, at: 'tr' },
      { box: '#stage .screen', n: 2 },
    ] });
  },
  // 3.5 kintone のフィールドの欄・4.3 進み具合の矢印の分かれる終わり（第 13 段階）
  async kintone() {
    await open();
    await sampleAll({ notes: false, materials: false });
    // 出張申請（作る先 kintone）の「申請者」を作成者（自動で入る）にし、「行き先」にフィールドコードを書く
    await call('edit_items', { design: '出張申請', ops: [
      { op: 'update', item: '申請者', kintone: { type: 'CREATOR' } },
      { op: 'update', item: '行き先', kintone: { code: 'destination' } },
    ] });
    // ステータスに「却下」を足し、承認待ちから分かれる終わりにする。承認の画面の進み具合の矢印の見本は却下
    await call('edit_process', { design: '出張申請', ops: [
      { op: 'set_states', states: ['申請', '承認待ち', '承認済み', '精算済み', '却下'] },
      { op: 'add_action', name: '却下する', from: '承認待ち', to: '却下', role: '上長' },
    ] });
    const steps = await T(() => {
      const d = window.__test__.store.state.designs.find((x) => x.name === '出張申請');
      return d.screens.find((x) => x.name === '承認').parts.find((p) => p.type === 'steps').id;
    });
    await call('edit_parts', { design: '出張申請', screen: '承認', ops: [{ op: 'update', part: steps, current: '却下' }] });
    await clearAiMarks();
    await openDesignAt('出張申請', '新規申請');
    const who = await partId('出張申請', '新規申請', '申請者');
    await T((id) => window.__test__.selectPart(id), who);
    await sleep(250);
    await scrollInBox('#side-settings .pf-sep', 'kintone のフィールド', 32);
    await shot('ed_kintone', { anno: [
      { box: `#stage .part[data-part-id="${who}"]`, n: 1, pad: 2 },
      { box: { sel: '#side-settings .field', text: 'kintone の種類' }, n: 2, pad: 2, at: 'tr' },
      { box: { sel: '#side-settings .field', text: 'フィールドコード' }, n: 3, pad: 2, at: 'tr' },
    ] });
    await run('deselectPart');
    await openDesignAt('出張申請', '承認', { zoom: 0.8 });
    await scrollCanvasTo(`#stage .part[data-part-id="${steps}"]`, 24);
    await shot('sc_steps_branch', { clip: `#stage .part[data-part-id="${steps}"]`, pad: 24 }); // 左の外の赤い番号も入れる
  },
  // 3.11 レコードの画面を描く（第 14 段階）: ひな形「顧客の詳細」の画面と、グループ枠・レコードの見出し・並べて表示の設定、ツリー
  async crm() {
    await open();
    await call('create_design', { name: '顧客管理', target: 'Salesforce', look: 'salesforce', description: '取引先の会社の情報と、担当者・商談・問い合わせ' });
    await call('add_screen', { design: '顧客管理', template: 'crmDetail', name: '顧客の詳細' });
    await call('edit_screen', { design: '顧客管理', ops: [{ op: 'delete', screen: '画面 1' }] });
    // ツリー（一覧画面用）は、別の画面に 1 つだけ置いて撮る
    await call('add_screen', { design: '顧客管理', template: 'blank', name: '契約書の一覧' });
    await call('layout_screen', { design: '顧客管理', screen: '契約書の一覧', layout: { columns: 4, rows: [[{ type: 'tree' }]] } });
    await clearAiMarks();
    const ids = await T(() => {
      const d = window.__test__.store.state.designs.find((x) => x.name === '顧客管理');
      const of = (name, type) => d.screens.find((s) => s.name === name).parts.find((p) => p.type === type).id;
      return { head: of('顧客の詳細', 'recordHead'), frame: of('顧客の詳細', 'frame'), act: of('顧客の詳細', 'activity'), tiles: of('顧客の詳細', 'table'), tree: of('契約書の一覧', 'tree') };
    });
    const part = (id) => `#stage .part[data-part-id="${id}"]`;
    await openDesignAt('顧客管理', '顧客の詳細');
    await shot('rec_page', { anno: [
      { box: part(ids.head), n: 1 },
      { box: part(ids.frame), n: 2 },
      { box: part(ids.act), n: 3 },
      { box: part(ids.tiles), n: 4, at: 'tr' },
    ] });
    for (const [name, id] of [['rec_frame_set', ids.frame], ['rec_head_set', ids.head]]) {
      await T((x) => window.__test__.selectPart(x), id);
      await sleep(250);
      await shotTall(name, { clip: '#side-settings > *', pad: 12 });
    }
    // 並べて表示の設定は、右のパネルの「表の名前」から「アイコンの色」までを切り取る（パネル全体は縦に長いため）
    await T((x) => window.__test__.selectPart(x), ids.tiles);
    await sleep(250);
    await shotTall('rec_tiles_set', { clip: [{ sel: '#side-settings .field', text: '表の名前' }, { sel: '#side-settings .field', text: 'アイコンの色' }], pad: 12 });
    await run('deselectPart');
    await openDesignAt('顧客管理', '契約書の一覧', { zoom: 1 });
    await scrollCanvasTo(part(ids.tree), 56);
    await shot('rec_tree', { clip: [part(ids.tree), part(ids.tree) + ' .pno-out'], pad: 16 }); // 左の外の上の赤い番号も入れる
  },
  // 3.12 かんばんとダッシュボードを描く（第 15 段階）: ひな形「商談のかんばん」「ホームのダッシュボード」の画面と、かんばんの設定、カレンダー（月・週）、メールの作成欄
  async dash() {
    await open();
    await call('create_design', { name: '営業管理', target: 'Salesforce', look: 'salesforce', description: '架空の会社の商談の管理' });
    await call('add_screen', { design: '営業管理', template: 'crmKanban', name: '商談のかんばん' });
    await call('add_screen', { design: '営業管理', template: 'crmHome', name: 'ホーム' });
    await call('edit_screen', { design: '営業管理', ops: [{ op: 'delete', screen: '画面 1' }] });
    // カレンダーとメールの作成欄は、別の画面に置いて撮る
    await call('add_screen', { design: '営業管理', template: 'blank', name: '訪問の予定' });
    await call('layout_screen', { design: '営業管理', screen: '訪問の予定', layout: { columns: 1, rows: [
      [{ type: 'calendar', label: '訪問の予定' }], [{ type: 'calendar', label: '訪問の予定（週）', props: { mode: 'week' } }],
    ] } });
    await call('add_screen', { design: '営業管理', template: 'blank', name: 'メール' });
    await call('layout_screen', { design: '営業管理', screen: 'メール', layout: { columns: 1, rows: [[{ type: 'mail' }]] } });
    await clearAiMarks();
    const ids = await T(() => {
      const d = window.__test__.store.state.designs.find((x) => x.name === '営業管理');
      const parts = (name) => d.screens.find((s) => s.name === name).parts;
      const graph = (chart) => parts('ホーム').find((p) => p.type === 'graph' && p.props.chart === chart).id;
      const [month, week] = parts('訪問の予定');
      return { kanban: parts('商談のかんばん').find((p) => p.type === 'table').id, metric: graph('metric'), gauge: graph('gauge'), funnel: graph('funnel'), stacked: graph('stacked'),
        month: month.id, week: week.id, mail: parts('メール')[0].id };
    });
    const part = (id) => `#stage .part[data-part-id="${id}"]`;
    await openDesignAt('営業管理', '商談のかんばん');
    await shot('dash_kanban', { anno: [
      { box: { sel: `${part(ids.kanban)} .pkb-h`, i: 0 }, n: 1 },
      { box: { sel: `${part(ids.kanban)} .pkb-card`, i: 0 }, n: 2, at: 'r' },
    ] });
    await T((x) => window.__test__.selectPart(x), ids.kanban);
    await sleep(250);
    await shotTall('dash_kanban_set', { clip: [{ sel: '#side-settings .field', text: '表示のしかた' }, { sel: '#side-settings .field', text: '列ごとに合計する項目' }], pad: 12 });
    await run('deselectPart');
    await openDesignAt('営業管理', 'ホーム');
    await shot('dash_home', { anno: [
      { box: part(ids.metric), n: 1 },
      { box: part(ids.gauge), n: 2 },
      { box: part(ids.funnel), n: 3 },
      { box: part(ids.stacked), n: 4, at: 'tr' },
    ] });
    await openDesignAt('営業管理', '訪問の予定', { zoom: 0.8 });
    for (const [name, id] of [['dash_cal_month', ids.month], ['dash_cal_week', ids.week]]) {
      await scrollCanvasTo(part(id), 24);
      await shot(name, { clip: part(id), pad: 16 });
    }
    await openDesignAt('営業管理', 'メール', { zoom: 0.8 });
    await scrollCanvasTo(part(ids.mail), 24);
    await shot('dash_mail', { clip: part(ids.mail), pad: 16 });
  },
  // 3.13 小さなウィンドウとお客さまポータルを描く（第 16 段階）: ひな形「承認申請のウィンドウ」「お客さまポータルのトップ」「AI のチャットのウィンドウ」の画面と、
  // 右のパネルの「下に重ねる画面」「ヘッダーの形」の欄
  async portal() {
    await open();
    await call('create_design', { name: '問い合わせ管理', target: 'Salesforce', look: 'salesforce', description: '架空の会社の、お客さまからの問い合わせの管理' });
    await call('add_screen', { design: '問い合わせ管理', template: 'crmCase', name: '問い合わせの詳細' });
    await call('edit_screen', { design: '問い合わせ管理', ops: [{ op: 'delete', screen: '画面 1' }] });
    await call('add_screen', { design: '問い合わせ管理', template: 'winApproval', after: '問い合わせの詳細' });
    await call('create_design', { name: 'サポートサイト', target: 'Claude で作るアプリ', look: 'standard', description: '架空の会社の、お客さま向けのサポートサイト' });
    await call('add_screen', { design: 'サポートサイト', template: 'portalTop' });
    await call('edit_screen', { design: 'サポートサイト', ops: [{ op: 'delete', screen: '画面 1' }] });
    await call('update_design', { design: 'サポートサイト', portal: { menu: ['ホーム', 'よくある質問', '修理の申し込み', 'お問い合わせ'] } });
    await call('add_screen', { design: 'サポートサイト', template: 'winChat', after: 'ホーム' });
    await clearAiMarks();
    const ids = await T(() => {
      const d = window.__test__.store.state.designs.find((x) => x.name === 'サポートサイト');
      const top = d.screens.find((s) => s.name === 'ホーム').parts;
      const of = (type) => top.find((p) => p.type === type).id;
      return { hero: of('hero'), tiles: of('tileMenu'), faq: of('articles') };
    });
    const part = (id) => `#stage .part[data-part-id="${id}"]`;
    // 小さなウィンドウ（承認申請。真ん中）と、右のパネルの「下に重ねる画面」
    await openDesignAt('問い合わせ管理', '承認申請');
    await scrollInBox('#side-settings .field', '下に重ねる画面', 8);
    await shot('win_page', { anno: [
      { box: '#stage .sc-under', n: 1 },
      { box: '#stage .sc-win-h', n: 2, pad: 2 },
      { box: '#stage .sc-win-f', n: 3, pad: 2, at: 'b' },
      // 「機器の種類」の欄の説明にも「下に重ねる画面」が入るので、選択肢の文字まで続けて探す。番号は欄の見出しに重ならないよう右上に置く
      { box: { sel: '#side-settings .field', text: '下に重ねる画面なし' }, n: 4, pad: 2, at: 'tr' },
      { box: { sel: '#side-settings .field', text: 'ウィンドウの位置真ん中' }, n: 5, pad: 2, at: 'tr' },
    ] });
    // お客さまポータルのトップと、右のパネルの「ヘッダーの形」
    await openDesignAt('サポートサイト', 'ホーム');
    await shot('portal_page', { anno: [
      { box: '#stage .screen-band', n: 1 },
      { box: part(ids.hero), n: 2, at: 'tr' },
      { box: part(ids.tiles), n: 3, at: 'tr' },
      { box: part(ids.faq), n: 4, at: 'tr' },
    ] });
    // 「見た目」の欄の説明にも「ヘッダーの形」が入るので、選択肢の文字まで続けて探す
    await shotTall('portal_set', { clip: [{ sel: '#side-settings .field', text: 'ヘッダーの形アプリ' }, { sel: '#side-settings .field', text: '右上のボタン' }], pad: 12 });
    // AI のチャットのウィンドウ（右下）
    await openDesignAt('サポートサイト', 'AI のアシスタント');
    await shot('portal_chat', { clip: '#stage .screen', pad: 4 });
  },
  async screens() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await openDesignAt('出張申請', '新規申請');
    // 画面を足す窓
    await click('.sl-add');
    await sleep(300);
    await shotTall('sc_add', { clip: '.modal', pad: 12 }, 1100); // ひな形が 9 つになり、窓の高さ 800 には入らなかった（第 14 段階）。第 15 段階で 11 個になり、小さな絵を縮めた。第 16 段階で 14 個になり、ウィンドウを広げて 5 つずつ並べた
    await closeDlg();
    // 画面の一覧の「…」のメニュー
    await move({ sel: '#screen-list .sl-item', i: 1 });
    await click({ sel: '#screen-list .sl-more', i: 1 });
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await sleep(200);
    await shot('sc_menu', { clip: [{ sel: '#screen-list .sl-item', i: 0 }, { sel: '#screen-list .sl-item', i: 2 }, '.screen-menu'], pad: 10 });
    await page.keyboard.press('Escape');
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await page.mouse.move(VW - 4, VH - 4);
    // 4.2 の下の横並びと、右端の画面の移動
    await pageTop();
    await shot('sc_pager', { clip: ['#screen-list', '#tb-next'], pad: 14, anno: [
      { box: { sel: '#screen-list .sl-item', i: 1 }, n: 1, pad: 1, at: 't' },
      { box: '.sl-add', n: 2, pad: 2, at: 't' },
      { box: '#tb-page', n: 3, pad: 2, at: 't', bdy: -8 },
      { box: '#tb-next', n: 4, pad: 0, at: 'b', bdy: 8 },
    ] });
    // ステータスの移り方
    await run('openProcess');
    await sleep(400);
    await pageTop();
    await shot('sc_process', { anno: [
      { box: edRail('open-process'), n: 1, pad: 0, at: 'tr' },
      { box: '#db-view', n: 2, pad: -4, bdx: 16, bdy: 16 },
      { box: '#side-settings', n: 3, pad: -4, at: 'tr', bdx: -16, bdy: 16 },
      { box: '#db-view [data-action="open-app-swimlane"]', n: 4, pad: 2, at: 'r', bdx: 12 }, // v2.2.2 の K21
    ] });
    // 画面の移り方
    await run('openFlow');
    await sleep(400);
    // つながっていない画面（承認）は、図の右に 1 列で並ぶ（v1.05・q189）。図全体が写るように［全体］を押し、図の見出しと凡例が写るように真ん中の欄をいちばん上へ戻す
    await run('zoomFit');
    await T(() => { const v = document.querySelector('#db-view'); if (v) v.scrollTop = 0; });
    await sleep(300);
    await pageTop();
    await shot('sc_flow', { anno: [{ box: edRail('open-flow'), n: 1, pad: 0, at: 'tr' }] });
    // 画面遷移図の縦向き（v1.05 段階 B・q185）。倍率を 100% に戻してから撮り、撮った後は図の向きを横向きに戻す
    await run('zoomReset');
    await sleep(200);
    await click('[data-action="flow-vertical"]');
    await sleep(400);
    await pageTop();
    await shot('sc_flow_vertical', { anno: [{ box: ['[data-action="flow-horizontal"]', '[data-action="flow-vertical"]'], n: 1, pad: 2 }] });
    await click('[data-action="flow-horizontal"]');
    await sleep(200);
    // 4.5 移動先表示（v2.0.0 の #v2-1）: ボタンの左上の札と、ツールバーの［移動先］
    // 倍率 100% で、2 つの札（この画面設計の画面・ほかの画面設計の画面）が真ん中の欄の左上に来るように送る
    await openDesignAt('出張申請', '一覧', { zoom: 1 });
    await scrollCanvasTo('#stage .mv-badge', 120);
    await shot('sc_move_badge', { anno: [
      { box: '#tb-move-targets', n: 1, pad: 2 },
      { box: { sel: '#stage .mv-badge', i: 0 }, n: 2, pad: 2, at: 'l', bdx: -40 },
      { box: { sel: '#stage .mv-badge', i: 1 }, n: 3, pad: 2, at: 'r', bdx: 40 },
    ] });
    // 4.6 操作確認モード（v2.0.0 の #v2-1）: 画面「一覧」で始め、［＋ 新規申請］を押して画面「新規申請」に切り替わる
    await openDesignAt('出張申請', '一覧');
    await click('#tb-walk');
    await sleep(400);
    await shot('sc_walk', { anno: [
      { box: '#wk-band .wk-mark', n: 1, pad: 2, at: 'b', bdy: 8 },
      { box: { sel: '#wk-stage .part', text: '＋ 新規申請' }, n: 2, pad: 2, at: 'tr' },
      { box: '#wk-band .wk-end', n: 3, pad: 2, at: 'b', bdy: 8 },
    ] });
    await click({ sel: '#wk-stage .part', text: '＋ 新規申請' });
    await sleep(400);
    await shot('sc_walk_next', { anno: [{ box: '#wk-band [data-walk="back"]', n: 1, pad: 2, at: 'b', bdy: 8 }] });
    await page.keyboard.press('Escape');
    await sleep(300);
    // 4.7 画面設計点検（v2.2.0）: 画面に置いていない項目「日当」を追加してから点検し、1 行目を押してその場所を開く
    await call('edit_items', { design: '出張申請', ops: [{ op: 'add', name: '日当', type: 'number', props: { unit: '円' } }] });
    await clearAiMarks();
    // v2.3.1（B4）: ひな形のボタンは移動先が自動で入るため、点検の見本として「キャンセル」の移動先を外す（撮った後に戻す）
    const ckMove = await T(() => {
      const t = window.__test__; const d = t.store.state.designs.find((x) => x.name === '出張申請'); const sc = d.screens.find((x) => x.name === '新規申請');
      const p = sc.parts.find((x) => x.type === 'button' && x.label === 'キャンセル');
      const keep = JSON.parse(JSON.stringify(p.props));
      t.actions.updatePart(d.id, sc.id, p.id, { props: { ...keep, to: '', screenId: '', designId: '' } });
      return { d: d.id, s: sc.id, p: p.id, props: keep };
    });
    await openDesignAt('出張申請', '新規申請');
    await click('#tb-check');
    await sleep(300);
    await rest();
    await shot('sc_check', { anno: [
      { box: '#tb-check', n: 1, pad: 1, at: 'l', bdx: -12 },
      { box: { sel: '#side-check .ck-row', i: 0 }, n: 2, pad: 1, at: 'l' },
      { box: { sel: '#side-check .ck-group h4', i: 1 }, n: 3, pad: 2, at: 'r', bdx: -14 },
      { box: '#side-check .ck-x', n: 4, pad: 1, at: 'l', bdx: -12 },
    ] });
    await click({ sel: '#side-check .ck-row', i: 0 });
    await sleep(300);
    await rest();
    await shot('sc_check_back', { anno: [
      { box: '#stage .part.sel', n: 1, at: 'b', bdy: 8 },
      { box: '#ck-back', n: 2, pad: 1, at: 'l' },
      { box: '#ck-next', n: 3, pad: 1, at: 'b', bdy: 8 },
    ] });
    await T((k) => window.__test__.actions.updatePart(k.d, k.s, k.p, { props: k.props }), ckMove);
  },

  // 5 章 改訂履歴
  async revisions() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await dropAiRows();
    const did = await designId('出張申請');
    await openDesignAt('出張申請', '新規申請');
    // ツールバーの［改訂履歴 ▾］のメニュー
    await click('#tb-rev-arrow');
    await sleep(200);
    await shot('rv_menu', { clip: ['#tb-check', '#tb-walk', '#rev-menu-root > *'], pad: 10 });
    await page.keyboard.press('Escape');
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    // 第 1 版を残し、項目を 1 つ足して変える
    const rev1 = await T((id) => window.__test__.actions.addRevision(id, { note: '最初の版。ベンダーに見積もりを依頼した。', day: '2026-10-01' }), did);
    await call('edit_items', { design: '出張申請', ops: [{ op: 'add', name: '日当', type: 'number', props: { unit: '円' }, memo: '旅費規程の第 5 条で決まる' }] });
    await call('layout_screen', { design: '出張申請', screen: '新規申請', mode: 'append', layout: { columns: 2, rows: [[{ item: '日当' }]] } });
    await clearAiMarks();
    await dropAiRows();
    await openDesignAt('出張申請', '新規申請');
    // 改訂する窓
    await openDlg('openAddRevisionDialog');
    await page.keyboard.type('日当の欄を追加した。');
    await shot('rv_add', { clip: '.modal', pad: 12, anno: [
      { box: '.modal [name="rv-note"]', n: 1, at: 'l', pad: 3 },
      { box: '.modal .rv-cg', n: 2, at: 'tr', pad: 2 },
    ] });
    await click('.modal [data-dlg="ok"]');
    await sleep(300);
    await toastGone();
    // 改訂履歴の窓
    await openDlg('openRevisionsDialog');
    await shot('rv_list', { clip: '.modal', pad: 12 });
    await closeDlg();
    // 前の版を見る（黄色い帯）
    await T((id) => window.__test__.startViewRevision(id), rev1);
    await sleep(300);
    await hideToast();
    await shot('rv_view', { anno: [{ box: '#rv-band', n: 1, pad: 0, at: 'b', bdx: -120, bdy: 4 }] });
    await T(() => window.__test__.leaveViewing());
    await sleep(200);
    // PDF の違いの印（第 1 版と比べる）
    const doc = await T(([id, r]) => {
      const t = window.__test__; const d = t.store.state.designs.find((x) => x.id === id);
      const sc = d.screens.find((x) => x.name === '新規申請');
      return t.exportDocument(d, t.store.state, { ...t.exportOpts, cover: false, map: false, items: false, process: false, flow: false, screenIds: [sc.id], diffRevId: r }).html;
    }, [did, rev1]);
    await shootDocPages(doc, [['screen', 'rv_diffpage']]);
  },

  // 6 章 出力と受け渡し
  async export() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await dropAiRows();
    const did = await designId('出張申請');
    await openDesignAt('出張申請', '新規申請');
    await shot('ex_button', { clip: ['#tb-check', '#tb-walk'], pad: 12, anno: [{ box: '#toolbar [data-action="export"]', n: 1, pad: 1, at: 'b', bdy: 12 }] });
    await run('exportDialog');
    await sleep(300);
    await shot('ex_pdf', { clip: '.modal', pad: 12 });
    await click('.modal [data-xkind="html"]');
    await shot('ex_html', { clip: '.modal', pad: 12 });
    await click('.modal [data-xkind="png"]');
    await shot('ex_png', { clip: '.modal', pad: 12 });
    await closeDlg();
    // 取り込む: 出力した HTML（ベンダーが直したもの）と、アプリの中の今の中身が違うときの確かめの窓
    const html = await T((id) => { const t = window.__test__; const d = t.store.state.designs.find((x) => x.id === id); return t.buildStandaloneHtml(d, t.store.state); }, did);
    await call('edit_items', { design: '出張申請', ops: [{ op: 'add', name: '日当', type: 'number', props: { unit: '円' } }] });
    await clearAiMarks();
    await T((h) => { window.__test__.importHtmlText(h); }, html);
    await sleep(400);
    await shot('ex_import', { clip: '.modal', pad: 12 });
    await closeDlg();
  },

  // 7 章 アプリ（v2.0.0 #v2-2 で、前の「システム」をアプリと呼ぶ。コードの名前〔newSystem・openSystem・sys-*〕は system のまま）
  async system() {
    await open();
    await sampleAll();
    await clearAiMarks();
    const yid = await systemId();
    // 新しいアプリのウィンドウ（作り方・システム・名前に番号）
    await run('newSystem');
    await sleep(300);
    await page.keyboard.type('備品管理');
    await shot('sys_new', { clip: '.modal', pad: 12, anno: [
      // 番号は欄の左の外に置く（欄の中の文字に重ねない）
      { box: '.modal .sys-kinds', n: 1, pad: 3, at: 'l', bdx: -13 },
      { box: '.modal .target-picker', n: 2, pad: 3, at: 'l', bdx: -13 },
      { box: '.modal input[name="name"]', n: 3, pad: 3, at: 'l', bdx: -13 },
    ] });
    await closeDlg();
    // 作り方の「CRM の見本」を選び、システムに Salesforce を選んだとき（第 17 段階。説明の欄に見本の説明が入り、見た目も Salesforce になる）。
    // 名前は先に書いておく（見本の名前「顧客管理システム」の「システム」を、用語の「システム」と取り違えないため）
    await run('newSystem');
    await sleep(300);
    await page.keyboard.type('顧客管理');
    await click('.modal [data-sys-kind="crm"]');
    await sleep(200);
    await T(() => { const sel = document.querySelector('.modal .target-select'); sel.value = 'b:salesforce'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await sleep(200);
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await shot('sys_sample', { clip: '.modal', pad: 12 });
    await closeDlg();
    // アプリの画面（概要）
    await T((id) => window.__test__.openSystem(id, { panel: 'overview' }), yid);
    await sleep(400);
    await shot('sys_overview', { anno: [
      { box: '#toolbar', n: 1, pad: -3, at: 'r', bdx: -200 },
      { box: '#sys-rail', n: 2, pad: -3, at: 'b', bdy: -30 },
      { box: '#sys-view .itable', n: 3, pad: 2 },
      { box: '#sys-list', n: 4, pad: -2, at: 'tr', bdx: -30 },
      { box: '#side-panel, #sys-side', n: 5, pad: -4, at: 'l' },
    ] });
    // 「＋ 画面設計を入れる ▾」のメニュー
    await click('#sys-list [data-action="sys-add-menu"]');
    await sleep(200);
    await T(() => { if (document.activeElement) document.activeElement.blur(); });
    await shot('sys_insert', { clip: ['#sys-list [data-action="sys-add-menu"]', '.sys-pop'], pad: 10 });
    await page.keyboard.press('Escape');
    await rest();
    // 役割
    await T(() => window.__test__.openSystemPanel('roles'));
    await sleep(300);
    await shot('sys_roles', { clip: '#sys-view > *', pad: 12 });
    // スイムレーン図（作業を選んだところ）
    await T(() => window.__test__.openSystemPanel('swimlane'));
    await sleep(300);
    await T(() => window.__test__.runCommand('zoomFit'));
    await sleep(300);
    const sid = await T((id) => window.__test__.store.state.systems.find((y) => y.id === id).swimlane.steps.find((x) => x.text === '申請を確かめる').id, yid);
    await T((id) => window.__test__.selectStep(id), sid);
    await sleep(300);
    await shot('sys_swim', { anno: [
      { box: '#toolbar', n: 1, pad: -3, at: 'r', bdx: -200 },
      { box: '#sys-swim', n: 2, pad: 2 },
      { box: '#sys-box', n: 3, pad: -4, at: 'tr', bdx: -16, bdy: 16 },
      { box: '#sys-side', n: 4, pad: -4, at: 'tr', bdx: -16, bdy: 16 },
    ] });
    await T(() => window.__test__.selectStep(null));
    // 資料
    await T(() => window.__test__.openSystemPanel('materials'));
    await sleep(300);
    await shot('sys_materials', { clip: '#sys-view > *', pad: 12 });
    // 設計ノート
    await T(() => window.__test__.openSystemPanel('notes'));
    await sleep(300);
    await shot('sys_notes');
    // 履歴
    await T(() => window.__test__.openSystemPanel('history'));
    await sleep(300);
    await shot('sys_history', { clip: '#sys-view > *', pad: 12 });
    // ツールバーの［出力 ▾］のメニュー
    await T(() => window.__test__.openSystemPanel('swimlane'));
    await sleep(300);
    await click('#toolbar [data-action="export"]');
    await sleep(200);
    await shot('sys_exportmenu', { clip: ['#toolbar [data-action="export"]', '.sys-pop'], pad: 10 });
    // アプリ設計書（PDF）のウィンドウ
    await click({ sel: '.sys-pop [role="menuitem"]', text: 'アプリ設計書' });
    await sleep(300);
    // 「出力するページ（アプリ）」のアプリ画面遷移図とアプリ関連図のチェック（v2.0.0 #v2-3）に番号を付ける
    await shot('sys_doc', { clip: '.modal', pad: 12, anno: [
      { box: ['.modal label.check:has(> [data-dpage="appFlow"])', '.modal label.check:has(> [data-dpage="appMap"])'], n: 1, pad: 3, at: 't', bdy: -8 }, // 右上に置くと「図」の字に、上の辺にそのまま置くと「移図」の字に重なる
    ] });
    await closeDlg();
    // MPD に出力（元にする MPD を選ぶ窓）
    await click('#toolbar [data-action="export"]');
    await sleep(200);
    await click('.sys-pop [data-action="sys-export-mpd"]');
    await sleep(300);
    await shot('sys_mpd', { clip: '.modal', pad: 12 });
    await closeDlg();
    await appDiagrams(yid);
  },

  // 7.13 システムの画面・7.14 アプリ相関図（v2.0.0 #v2-4）
  async relation() {
    await open();
    await relationSample();
    // システムの画面は、最初の画面の左の一覧で、システムの見出しの名前を押して開く
    await click('.sys-list .sys-sec[data-target="kintone"] button.nm');
    await sleep(400);
    // 概要
    await click(sysRail('overview'));
    await sleep(300);
    await hideToast();
    await rest();
    await shot('rel_overview', { anno: [
      { box: [sysRail('overview'), sysRail('history')], n: 1, pad: 0, at: 'br' },
      { box: '#sys-list .rel-app', n: 2, pad: 3, at: 't' },
      { box: '#sys-list .sys-add', n: 3, pad: 3, at: 't' },
      { box: '#sys-view .itable', n: 4, pad: 2 },
    ] });
    // アプリ相関図（図全体が写るように「全体を表示」を押す）
    await click(sysRail('swimlane'));
    await sleep(400);
    await run('zoomFit');
    await sleep(300);
    await hideToast();
    await rest();
    await shot('rel_diagram', { anno: [
      { box: '#toolbar', n: 1, pad: -3, at: 'r', bdx: -200 },
      { box: sysRail('swimlane'), n: 2, pad: 0, at: 'tr' },
      { box: '#sys-swim .swim-lab', n: 3, pad: 2, at: 'tl' }, // レーンの見出し（アプリの名前）を全部囲む
      { box: '#sys-box', n: 4, pad: -4, at: 'tr', bdx: -16, bdy: 16 },
      { box: '#sys-side', n: 5, pad: -4, at: 'tr', bdx: -16, bdy: 16 },
    ] });
    // 工程を選び、右のパネルのリンク先が全部見えるところまで送る
    await T(() => { const t = window.__test__; const o = t.findSwim(t.store.state, t.ui.systemId); t.selectStep(o.swimlane.steps.find((w) => w.text === '出張を申請する').id); });
    await sleep(300);
    await T(() => { const r = document.querySelector('#sys-side .sw-ref'); r.scrollIntoView({ block: 'end' }); document.querySelector('#sys-side').scrollTop += 16; document.documentElement.scrollTop = 0; });
    await sleep(200);
    await hideToast();
    await rest();
    await shot('rel_link', { anno: [
      { box: '#sys-swim #swim-rs', n: 1, pad: 4, at: 'tl' }, // 選んだ工程（大きさを変える 8 つの四角を囲む）
      { box: '#sys-side .sw-ref', n: 2, pad: 2, at: 'tl', bdx: -4 }, // 右上に置くと、見出しの字に重なる
      { box: '#sys-side [data-action="sys-ref-open"]', n: 3, pad: 3, at: 'r', bdx: 14 },
    ] });
    // リンク先を開いた編集の画面のツールバーの「システムへ戻る」
    await click('#sys-side [data-action="sys-ref-open"]');
    await sleep(500);
    await hideToast();
    await rest();
    await shot('rel_back', { clip: ['#tb-home', '.fold-btn[data-fold="items"]'], pad: 8, anno: [{ box: '#tb-home', n: 1, pad: 1, at: 'b', bdy: 10 }] });
    // 7.15 システム全体の操作確認（v2.1.0）: システムの画面に戻り、左のアイコンの列の［操作確認］
    await click('#tb-home');
    await sleep(400);
    await click(sysRail('walk'));
    await sleep(400);
    await hideToast();
    await rest();
    await shot('rel_walk', { anno: [
      { box: sysRail('walk'), n: 1, pad: 0, at: 'tr' },
      { box: '#sys-view [data-action="sys-walk-start"]', n: 2, pad: 3, at: 'l' }, // 上に置くと、v2.2.2 の K5 で追加した説明文に重なり、下に置くと、縮小画像の枠の線に重なる
      { box: '#sys-view [data-action="sys-walk-export"]', n: 3, pad: 3, at: 'tr' },
      { box: '#sys-view .rel-walk-thumb', n: 4, pad: 2, at: 'tl' },
    ] });
    // ［▶ 操作確認を始める］で kintone のポータルから始める
    await click('#sys-view [data-action="sys-walk-start"]');
    await sleep(500);
    await hideToast();
    await rest();
    await shot('walk_portal', { anno: [
      { box: '#wk-band [data-walk="home"]', n: 1, pad: 2, at: 'b', bdy: 8 },
      { box: '#wk-stage .wkk-c-space', n: 2, pad: 2, at: 'tl' }, // 右の列: スペース
      { box: '#wk-stage .wkk-c-app', n: 3, pad: 2, at: 'tl' }, // 右の列: アプリ
    ] });
    // 画面一覧（v2.1.0 段階 5）: 上の帯の［画面一覧］で右の欄を開き、最初の画面設計の画面を 1 つ表示してから撮る（✓ が 1 つ付く）
    await click('#wk-band [data-walk="list"]');
    await sleep(300);
    await click({ sel: '#wk-list .wl-screen', i: 0 });
    await sleep(400);
    await hideToast();
    await rest();
    await shot('walk_list', { anno: [
      { box: '#wk-band [data-walk="list"]', n: 1, pad: 2, at: 'b', bdy: 8 },
      { box: '#wk-list .wl-head', n: 2, pad: 2, at: 'l', bdx: -30 },
      { box: { sel: '#wk-list .wl-screen', i: 0 }, n: 3, pad: 1, at: 'l', bdx: -30 },
    ] });
    await page.keyboard.press('Escape');
    await sleep(300);
  },

  // 8 章 業務フロー図（v2.0.0 #v2-5）。MPD の窓口の身代わりを置いて撮る（ファイルは読まない・書かない）
  async bizflow() {
    await open({ bizPlans: bizPlans() });
    await bizSample();
    // 8.1 最初の画面の左の一覧の「業務」の段
    await T(() => window.__test__.goHome());
    await sleep(300);
    await hideToast();
    await rest();
    await shot('bf_home', { clip: ['#app .ui-search:not(.brandbar *)', '.sys-list .sys-sec-box.biz'], pad: 14, anno: [
      { box: '.sys-list .sys-sec-box.biz .sys-sec', n: 1, pad: 0, at: 'r', bdx: 16 },
      { box: '.sys-list .sys-item.biz', n: 2, pad: 0, at: 'r', bdx: 16 },
    ] });
    // 8.2 業務フロー図の画面（図の幅が収まるように［全体］を押す）
    await click('.sys-list .sys-item.biz');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    await sleep(400);
    await run('zoomFit');
    await sleep(300);
    await hideToast();
    await rest();
    await shot('bf_overview', { anno: [
      { box: ['#sys-biz-reimport', '#sys-biz-export'], n: 1, pad: 1, at: 'l', bdx: -10 },
      { box: [sysRail('overview'), sysRail('history')], n: 2, pad: 0, at: 'br' },
      { box: '#sys-list .biz-link', n: 3, pad: 3, at: 't' },
      { box: '#sys-swim', n: 4, pad: 2 },
      { box: '#sys-side', n: 5, pad: -4, at: 'tr', bdx: -16, bdy: 16 },
    ] });
    // 8.3 工程のリンク先（Salesforce の画面設計をリンク先にした工程を選び、右のパネルのリンク先と元にした MPD の工程が全部見えるところまで送る）
    await selectBizStep('概算払いを処理する');
    await sleep(300);
    await T(() => { const r = document.querySelector('#sys-side .biz-src'); r.scrollIntoView({ block: 'end' }); document.querySelector('#sys-side').scrollTop += 16; document.documentElement.scrollTop = 0; });
    await sleep(200);
    await hideToast();
    await rest();
    // 番号は、欄の見出しとボタンの字に重ならないよう、選択欄の枠は右上、2 つのボタンは外側の横、元にした MPD の工程は右上に置く
    await shot('bf_link', { anno: [
      { box: '#sys-swim #swim-rs', n: 1, pad: 4, at: 'tl' },
      { box: '#sys-side .biz-ref .field', n: 2, pad: 2, at: 'tr', bdx: -10 },
      { box: '#sys-side [data-action="sys-ref-open"]', n: 3, pad: 3, at: 'l', bdx: -6 },
      { box: '#sys-side [data-action="sys-biz-walk"]', n: 4, pad: 3, at: 'r', bdx: 10 },
      { box: '#sys-side .biz-src', n: 5, pad: 2, at: 'tr', bdx: -10 },
    ] });
    // 8.4 画面設計の側の「業務フロー図の工程」（工程「出張を申請する」のリンク先〔出張申請の新規申請〕を開き、右のパネルを送る）
    await selectBizStep('出張を申請する');
    await sleep(300);
    await click('#sys-side [data-action="sys-ref-open"]');
    await page.waitForFunction(() => window.__test__.ui.view === 'editor');
    await sleep(500);
    await T(() => { const el = document.querySelector('#side-settings .biz-uses'); el.scrollIntoView({ block: 'end' }); document.querySelector('#side-settings').scrollTop += 16; document.documentElement.scrollTop = 0; });
    await sleep(200);
    await hideToast();
    await rest();
    await shot('bf_uses', { anno: [
      { box: '#tb-home', n: 1, pad: 1, at: 'b', bdy: 10 },
      { box: '#side-settings .biz-uses', n: 2, pad: 2, at: 'tl', bdx: -4 },
    ] });
    // 8.5 元にした MPD（業務フロー図へ戻ってから開く）
    await click('#tb-home');
    await page.waitForFunction(() => window.__test__.ui.view === 'system');
    await sleep(300);
    await T(() => window.__test__.selectStep(null));
    await click(sysRail('source'));
    await sleep(300);
    await hideToast();
    await rest();
    await shot('bf_source', { clip: '#sys-view > *', pad: 12 });
    // 8.5 取り込み直しの確認のウィンドウ（第 2 版の MPD を選んだところ）
    await T(() => { window.__mpdQueue.push('出張の申請から精算まで_第2版.html'); });
    await click('#toolbar [data-action="sys-biz-reimport"]');
    await page.waitForSelector('#dialog-root .modal');
    await sleep(300);
    await rest();
    await shot('bf_reimport', { clip: '.modal', pad: 12 });
  },

  // 9 章 AI と連携
  async ai() {
    await open();
    await sampleAll({ notes: false, materials: false });
    // AI が作った画面設計のカード（紫の札）
    await T(() => window.__test__.goHome());
    await sleep(300);
    await shot('ai_cards', { clip: { sel: '.sys-block', i: 0 }, pad: 8 });
    await clearAiMarks();
    // AI がつながっている（紫の札）
    // 入口の版と場所も渡す（渡さないと、「AI と連携」のウィンドウに「古い版」「不明」と出る）。場所は、登録の文と同じ架空の場所
    const { env, command, args } = await T(async () => JSON.parse((await window.aiAPI.connectInfo()).json).mcpServers.mockimagemaker);
    if (!env || !command) throw new Error('登録の文から、入口の場所を読めません');
    await T((script) => window.__aiStatus({ clients: [{ session: 's1', client: 'claude-code', version: window.__test__.APP_VERSION, versionState: 'same', script }] }), args[0]);
    await sleep(200);
    await shot('ai_chip', { clip: '.brandbar', pad: 0 });
    // AI とつなぐ窓
    await B.setSize(VW, 1600);
    await run('aiConnect');
    await sleep(500);
    await shot('ai_connect', { clip: '.modal', pad: 12 });
    await B.setSize(VW, VH);
    await closeDlg();
    // 開いている画面設計を AI が直したとき（紫の帯と、光る枠）
    await openDesignAt('出張申請', '新規申請');
    await T(() => window.__test__.aiDispatch('edit_items', { design: '出張申請', ops: [{ op: 'update', item: '行き先', props: { maxLen: '100' } }] }, { session: 's1', client: 'claude-code' }));
    await sleep(500);
    await shot('ai_band', { anno: [{ box: '#ai-bands', n: 1, pad: 0, at: 'b', bdx: -120, bdy: 4 }] });
  },

  // 9.7 AI メモリ・9.8 AI サイドバー（v2.2.0）。窓口 aiSidebarAPI・aiMemoryAPI の身代わりで撮る（本物の Claude Code は起動しない。台本は tools/shoot-app-ai-memory.js と同じ形）。
  // Claude Code の変更はテスト用の窓口の aiDispatch で送り、main からの知らせ（進み具合・返事）は身代わりの window.__aisEmit で送る
  async aiside() {
    const ASK = '項目「宿泊先」（テキスト（1行））を追加して、いちばん下に置いて。これからは、数値の項目には単位を付けて';
    const SID = '11111111-2222-3333-4444-555555555555';
    const rule = (id, scope, text, more = {}) => ({
      id, scope, scopeLabel: MEMORY_SCOPES.find((s) => s.id === scope).label, text, origin: 'auto', createdAt: '2026-10-02T01:10:00.000Z', lastUsedAt: '2026-10-05T02:30:00.000Z',
      enabled: true, author: '設計 太郎', evidence: text, rev: 1, status: 'active', suspendedBy: null, ...more,
    });
    const rules = [
      rule('m1', 'item', 'これからは、数値の項目には単位を付けて'), // 自動の登録では、決まりのある一文の全体を、指示の原文のまま保存する
      rule('m2', 'screen', '登録する画面の入力欄は、2 列に並べる', { origin: 'manual', evidence: '', createdAt: '2026-10-01T05:00:00.000Z' }),
      rule('m3', 'text', '金額は税込で書く', { origin: 'manual', evidence: '', createdAt: '2026-10-01T05:00:00.000Z', author: '設計 花子' }),
      rule('m4', 'diagram', '画面遷移図は、左から右へ並べる', { enabled: false, status: 'disabled', createdAt: '2026-10-01T05:00:00.000Z', lastUsedAt: null }),
    ];
    const words = [{ id: 'w1', from: '行先', to: '行き先', origin: 'auto', createdAt: '2026-10-02T01:10:00.000Z', author: '設計 太郎', evidence: '' }];
    const ref = (m) => ({ id: m.id, scope: m.scope, scopeLabel: m.scopeLabel, text: m.text });
    const typeAsk = (v) => T((s) => {
      const area = document.querySelector('#ais-text');
      area.value = s;
      area.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
    const send = async () => { await T(() => document.querySelector('#ais-send').click()); await sleep(100); };
    const emit = (e) => T((x) => window.__aisEmit({ runId: window.__aisReq.runId, ...x }), e);
    const sideAi = async (tool, args) => {
      const r = await T((a) => window.__test__.aiDispatch(a[0], a[1], { session: 'side-1', client: 'claude-code', runId: window.__aisReq.runId }), [tool, args]);
      if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
    };
    const logTo = (sel) => T((q) => { const el = document.querySelector('#ais-log'); el.scrollTop = q ? el.scrollTop + document.querySelector(q).getBoundingClientRect().top - el.getBoundingClientRect().top - 12 : 0; }, sel);
    await open({ memory: { rules, words } });
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await dropAiRows();
    await openDesignAt('出張申請', '新規申請');
    await click('#ais-toggle');
    await sleep(300);
    // 開いた直後（会話の始まり）
    await rest();
    await shot('ai_side', { anno: [
      { box: '#ais-toggle', n: 1, pad: 1, at: 'l', bdx: -10 },
      { box: ['#side-tab-settings', '#side-tab-ai'], n: 2, pad: -2, at: 'l' },
      { box: ['.ais-target-cap', '#ais-target-btn'], n: 3, pad: 2, at: 'l', bdx: -10 },
      { box: '.ais-target-ops', n: 4, pad: 2, at: 'l', bdx: -14 },
      { box: '#ais-log', n: 5, pad: -3, at: 'l' },
      { box: '#ais-text', n: 6, pad: 2, at: 'r', bdx: -20 },
      { box: '#ais-mode', n: 7, pad: 2, at: 'r', bdx: 14 },
      { box: '#ais-send', n: 8, pad: 2, at: 'l', bdx: -14 },
    ] });
    // 対象の選び直し（アイテム「行き先」を選んだところ）
    await T((id) => window.__test__.selectPart(id), await partId('出張申請', '新規申請', '行き先'));
    await sleep(200);
    await click('#ais-target-btn');
    await sleep(200);
    await rest();
    await shot('ai_side_target', { clip: ['#side-panel .side-tabs', '#ais-target-row'], pad: 6, anno: [{ box: '#ais-target-btn', n: 1, pad: 2, at: 't', bdy: -8 }] });
    await page.keyboard.press('Escape');
    await run('deselectPart');
    // 作業中（進み具合と［作業を中止する］）
    await typeAsk(ASK);
    await send();
    await T(() => window.__aiStatus({ clients: [{ session: 'side-1', client: 'claude-code' }] }));
    await emit({ type: 'progress', text: '画面設計を読んでいます（get_design）' });
    await emit({ type: 'progress', text: '項目を変更しています（edit_items）' });
    await T(() => { window.__test__.aiSide.run.startedAt = Date.now() - 14000; });
    await sleep(1100);
    await rest();
    await shot('ai_side_run', { clip: '#side-panel', pad: 0, anno: [
      { box: '#ais-log .ais-run-head', n: 1, pad: 3, at: 'r', bdx: -14 },
      { box: '#ais-log .ais-steps', n: 2, pad: 3, at: 'br', bdx: -14 }, // 右の辺の真ん中に置くと、行の終わりの字に重なる
      { box: '#ais-stop', n: 3, pad: 2, at: 'l' },
    ] });
    // 作業の後（変更結果・指示への対応・紫の強調）
    await emit({ type: 'progress', text: 'アイテムを並べています（layout_screen）' });
    await sideAi('edit_items', { design: '出張申請', ops: [{ op: 'add', name: '宿泊先', type: 'text1' }] });
    await sideAi('layout_screen', { design: '出張申請', screen: '新規申請', mode: 'append', layout: { columns: 2, rows: [[{ item: '宿泊先' }]] } });
    await emit({ type: 'done', ok: true, text: '画面「新規申請」に、項目「宿泊先」（テキスト（1行））を追加し、いちばん下に置きました。', sessionId: SID,
      results: [
        { instruction: '項目「宿泊先」（テキスト（1行））を追加する', status: 'done', statusLabel: '対応済み', note: '' },
        { instruction: 'いちばん下に置く', status: 'done', statusLabel: '対応済み', note: '' },
      ],
      memory: { used: [ref(rules[1])], learned: [{ kind: 'rule', ...ref(rules[0]), evidence: 'これからは、数値の項目には単位を付けて', conflicts: [] }], notLearned: [] } });
    await T(() => window.__aiStatus({ clients: [] }));
    await hideToast();
    await sleep(700);
    await logTo('#ais-log .ais-card');
    await rest();
    await sleep(450); // 紫の枠がいちばん強く光るころ
    const added = await partId('出張申請', '新規申請', '宿泊先');
    await shot('ai_side_done', { anno: [
      { box: '#ai-bands', n: 1, pad: 0, at: 'b', bdx: -120, bdy: 4 },
      { box: [`#stage .part[data-part-id="${added}"]`, `#stage .part[data-part-id="${added}"] .ai-tag`], n: 2, pad: 8, at: 'tr' }, // 紫の枠と「AI が追加した」が見えるよう、赤い枠を離す
      { box: '#ais-log .ais-changes', n: 3, pad: 3, at: 'l' },
      { box: '#ais-log [data-action="ais-undo"]', n: 4, pad: 2, at: 'l', bdx: -12 },
      { box: '#ais-log [data-action="ais-fix"]', n: 5, pad: 2, at: 'r', bdx: 14 },
    ] });
    // 学習した内容と使ったメモリ
    await T(() => { const el = document.querySelector('#ais-log'); el.scrollTop = el.scrollHeight; });
    await sleep(200);
    await shot('ai_side_learned', { clip: '#ais-log', pad: 0 });
    // AI メモリのウィンドウ（決まり・語の置き換え）
    await run('openAiMemory');
    await page.waitForFunction(() => window.__test__.aiMem.data);
    await sleep(300);
    await shotTall('ai_memory', { clip: '.modal', pad: 12, anno: [
      { box: ['.modal [data-mem="tab"][data-tab="rules"]', '.modal [data-mem="tab"][data-tab="words"]'], n: 1, pad: 2, at: 't' },
      { box: '.modal [data-mem="add"]', n: 2, pad: 3, at: 'l' },
      { box: { sel: '#aim-list [role="switch"], #aim-list [data-mem="toggle"], #aim-list input[type="checkbox"]', i: 0 }, n: 3, pad: 4, at: 'l' },
    ] }, 1000);
    await click('.modal [data-mem="tab"][data-tab="words"]');
    await sleep(200);
    await rest();
    await shot('ai_memory_words', { clip: '.modal', pad: 12 });
    await closeDlg();
    // ログインの期限が切れた時（英文の前に、ログインし直す手順を表示する）。会話は画面設計ごとなので、別の画面設計で撮る
    await openDesignAt('社員マスタ', '一覧');
    await typeAsk('この画面の表に、列「役職」を追加して');
    await send();
    await emit({ type: 'done', ok: false, text: 'Failed to authenticate: OAuth session expired and could not be refreshed', sessionId: null });
    await sleep(150);
    await rest();
    await shot('ai_side_login', { clip: ['#side-panel .side-tabs', '#ais-log'], pad: 0, anno: [
      { box: '#ais-log .ais-login', n: 1, pad: 2, at: 'br', bdx: -16, bdy: -12 }, // 最後の行の右の空いた所に置く
    ] });
    // Claude Code が見つからない時（窓口の返事を「見つからない」に変えて、［Claude Code を再確認する］と同じ命令で確かめ直す）
    await T(() => { window.aiSidebarAPI.status = async () => ({ found: false }); });
    await run('aiSideRecheck');
    await sleep(300);
    await rest();
    await shot('ai_side_none', { clip: ['#side-panel .side-tabs', '#ais-state'], pad: 0, anno: [
      { box: ['#ais-state .ais-chip', '#ais-state .ais-desc'], n: 1, pad: 2, at: 'tr', bdx: -14, bdy: 14 },
      { box: '#ais-state [data-action="ai-side-recheck"]', n: 2, pad: 3, at: 'r', bdx: 14 },
    ] });
  },

  // 11.5 データの保存先のウィンドウ（v2.2.2）。main の窓口は身代わりで、保存先の場所は架空のもの。ファイルは読まない・動かさない
  async datafolder() {
    await open();
    await sampleAll();
    await clearAiMarks();
    await T((s) => {
      window.dataLocationAPI = { info: async () => s.info, organizePlan: async () => s.plan, oldPlan: async () => s.oldPlan, onProgress() {} };
    }, dataFolderSample());
    await run('dataLocation');
    await page.waitForSelector('.modal .dl-buttons');
    await rest();
    await shot('data_folder', { clip: '.modal', pad: 12, anno: [
      { box: '.modal [data-dl-organize]', n: 2, pad: 2, at: 'l', bdx: -10 },
      { box: '.modal [data-dl-up]', n: 1, pad: 2, at: 'r', bdx: 14 },
      { box: '.modal [data-dl-old]', n: 3, pad: 2, at: 'r', bdx: 14 },
    ] });
    await click('.modal [data-dl-organize]');
    await page.waitForSelector('.modal .dl-list summary');
    await click({ sel: '.modal .dl-list summary', text: 'kintone_出張管理' });
    await rest();
    // 区分の見出しは、開いたフォルダの表だけにある（アプリごとのフォルダの表には区分がない）
    await shot('data_organize', { clip: '.modal', pad: 12, anno: [
      { box: { sel: '.modal .dl-list summary', text: 'アプリごとのフォルダ' }, n: 1, pad: 0, at: 'r', bdx: -20 },
      { box: { sel: '.modal .dl-list summary', text: 'kintone_出張管理' }, n: 2, pad: 0, at: 'r', bdx: -20 },
      { box: { sel: '.modal .dl-files th.dl-kind', i: 0 }, n: 3, pad: 0, at: 'l', bdx: -10 },
      { box: { sel: '.modal .dl-list summary', text: '動かさずに残すファイル' }, n: 4, pad: 0, at: 'r', bdx: -20 },
    ] });
    await closeDlg();
    await run('dataLocation');
    await page.waitForSelector('.modal [data-dl-old]');
    await click('.modal [data-dl-old]');
    await page.waitForSelector('.modal [data-old-all]');
    await click({ sel: '.modal .dl-list summary', text: 'kintone_出張管理' });
    await click('.modal [data-old-folder="kintone_出張管理"]');
    await rest();
    await shot('data_old', { clip: '.modal', pad: 12, anno: [
      { box: '.modal .dl-all', n: 1, pad: 0, at: 'r', bdx: -20 },
      { box: { sel: '.modal .dl-list summary', text: 'kintone_出張管理' }, n: 2, pad: 0, at: 'r', bdx: -20 },
      { box: '.modal #dl-old-count', n: 3, pad: 2, at: 'r', bdx: -20 },
    ] });
    await closeDlg();
  },

  // 10 章 ベンダーの方へ
  async vendor() {
    await open();
    await sampleAll({ notes: false, materials: false });
    await clearAiMarks();
    await dropAiRows();
    const did = await designId('出張申請');
    await T((id) => window.__test__.actions.addRevision(id, { note: '最初の版。', day: '2026-10-01' }), did);
    // PDF の表紙と画面のページ
    const doc = await T((id) => {
      const t = window.__test__; const d = t.store.state.designs.find((x) => x.id === id);
      const sc = d.screens.find((x) => x.name === '新規申請');
      return t.exportDocument(d, t.store.state, { ...t.exportOpts, map: false, items: false, process: false, flow: false, screenIds: [sc.id] }).html;
    }, did);
    await shootDocPages(doc, [[0, 'vd_pdf_cover'], ['screen', 'vd_pdf_screen']]);
    // 単体で開いた HTML（ブラウザ）
    await openStandalone('出張申請');
    await rest();
    await shot('vd_html', { anno: [
      { box: '#sa-bar', n: 1, pad: 0, at: 'b', bdx: -200, bdy: 4 },
      { box: { sel: '#sa-bar button', text: 'HTML を保存する' }, n: 2, pad: 3, at: 'l' },
      { box: '#tb-pdf', n: 3, pad: 2, at: 'b', bdy: 12 }, // ボタンの文字「出力する」に重ならないように、下へ離す
    ] });
    // 単体で開いた HTML の PDF だけの出力のウィンドウ（2026-11-16 の q186 案A。9.2）
    await click('#tb-pdf');
    await page.waitForSelector('.modal [data-xbox="pdf"]');
    await sleep(300);
    await shot('vd_html_pdf', { clip: '.modal', pad: 12, anno: [
      { box: '.modal .xp-print-note', n: 1, pad: 3, at: 'l', bdx: -14 }, // 左の辺の上に置くと、2 行目の頭の文字に重なる
      { box: '.modal [data-dlg="ok"]', n: 2, pad: 3, at: 'l' },
    ] });
    await closeDlg();
  },
};

// ブラウザを起こす（ほかの台本から使うときも、これを最初に呼ぶ）
async function start() {
  B = await launch();
  return B;
}

// 記録を書く直前に今の _manifest.json を読み直して足す（章を分けて同時に動かした時に、もう 1 本の記録を消さないため）。
// 画像のファイルがない記録は外す（使わなくなった画像を削除した後に、記録だけが残らないように）
function saveManifest() {
  const saved = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
  const all = { ...saved, ...manifest };
  const names = Object.keys(all).sort().filter((k) => fs.existsSync(path.join(OUT, all[k].file)));
  fs.writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(names.map((k) => [k, all[k]])), null, 1) + '\n');
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const want = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const names = want.length ? want : Object.keys(CHAPTERS);
  for (const n of names) if (!CHAPTERS[n]) throw new Error('知らない章の名前: ' + n + '（' + Object.keys(CHAPTERS).join('・') + '）');
  await start();
  console.log(`ブラウザ: ${B.kind}・窓 ${VW}×${VH}・${DSF} 倍`);
  try {
    for (const n of names) {
      console.log(`[${n}]`);
      await CHAPTERS[n]();
    }
  } finally {
    saveManifest();
    await B.browser.close();
    tempHtmls.forEach((f) => fs.rmSync(f, { force: true }));
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { start, open, call, clearAiMarks, shot, ev, click, move, sleep, sampleAll, openDesignAt, setZoom, CHAPTERS, page: () => page, browser: () => B };
