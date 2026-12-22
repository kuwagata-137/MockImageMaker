// アイテム一覧からの配置（v2.2.0 段階 3 の再確認の指摘 1・2）。tools/shoot-app-editing-recheck.js から呼ぶ。
// 一覧に隠れる左の列へまっすぐ置けること、取りやめ方、置いた後に一覧を縮めた帯、15 個を置く作業の操作数を、本物のマウスで確かめる
'use strict';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HOVER_MS = 260; // 帯が開く 0.15 秒より長く重ねる

const state = (page) => page.evaluate(() => {
  const shown = (s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; };
  const T = window.__test__;
  const p = T.currentScreen().parts.at(-1);
  return { n: T.currentScreen().parts.length, last: p && [p.type, p.x, p.y], list: shown('#pal-panel'), edge: shown('#pal-edge'), rest: document.querySelectorAll('.place-ghost, #align-guides, #align-tip').length };
});
const mid = async (page, sel) => { const b = await (await page.$(sel)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const pointOf = (page, x, y) => page.evaluate(([px, py]) => { const r = document.querySelector('#stage .screen').getBoundingClientRect(), z = window.__test__.ui.zoom; return [r.left + px * z + 8, r.top + py * z + 8]; }, [x, y]);

// 一覧の種類 type のボタンを押し、points へまっすぐ動かして放す
async function drag(page, type, points, { drop = true } = {}) {
  await page.$eval(`.pal-btn[data-type="${type}"]`, (b) => b.scrollIntoView({ block: 'nearest' }));
  const from = await mid(page, `.pal-btn[data-type="${type}"]`);
  await page.mouse.move(...from);
  await page.mouse.down();
  for (const p of points) await page.mouse.move(...(typeof p === 'function' ? p(from) : p), { steps: 8 });
  if (drop) { await page.mouse.up(); await wait(30); }
}
const openList = async (page) => { if (!(await state(page)).list) await page.click('[data-action="toggle-item-list"]'); };

// 指摘 1
async function checkStraight(page, check, shot, tag) {
  await openList(page);
  const s0 = await state(page);
  await drag(page, 'number', [await pointOf(page, 32, 600)], { drop: false });
  if (shot) await shot('一覧があった左の列へ置いている途中');
  await page.mouse.up();
  const s1 = await state(page);
  if (shot) await shot('左の列へ置いた直後の細い帯');
  check(s1.n === s0.n + 1 && s1.last.join() === 'number,32,600', `${tag} 配置: 一覧に隠れる左の列へ、まっすぐドラッグして置ける`, s1);
  const same = async (label, points, before) => {
    await openList(page);
    const a = await state(page);
    if (before) await before();
    await drag(page, 'number', points, { drop: false });
    if (label === 'Esc') await page.keyboard.press('Escape');
    await page.mouse.up();
    const b = await state(page);
    return { label, ok: b.n === a.n && b.list && !b.rest, n: b.n - a.n, list: b.list };
  };
  const rail = await mid(page, '#ed-rail [data-rail="items"]');
  const bar = await mid(page, '#toolbar [data-action="zoom-in"]');
  const side = await mid(page, '#side-settings');
  const top = await mid(page, '#ed-title');
  const out = [];
  out.push(await same('6 ドット', [([x, y]) => [x + 6, y]]), await same('20 ドット', [([x, y]) => [x + 16, y + 12]]));
  out.push(await same('Esc', [await pointOf(page, 32, 480)]));
  out.push(await same('左のアイコンの列', [rail]), await same('上の帯', [top]), await same('ツールバー', [bar]), await same('右のパネル', [side]));
  check(out.every((x) => x.ok), `${tag} 配置: 24 ドット以内と、Esc と、画面設計の外で放した時は取りやめ、一覧を元に戻す`, out);
  // 1 回離れてから、押した位置の近くへ戻した時は、影の見えている所に置ける
  await openList(page);
  const n0 = (await state(page)).n;
  await drag(page, 'number', [([x, y]) => [x + 200, y], ([x, y]) => [x + 10, y + 10]]);
  const near = await state(page);
  check(near.n === n0 + 1 && !near.rest, `${tag} 配置: 離れてから、押した位置の近くへ戻しても置ける`, near);
  await openList(page);
  await page.click('#pal-pin');
  const pin = [await same('固定した一覧の上', [([x, y]) => [x + 60, y + 120]]), await same('固定した一覧へ戻す', [([x, y]) => [x + 400, y], ([x, y]) => [x + 50, y + 100]])];
  const a = await state(page);
  await drag(page, 'number', [await pointOf(page, 32, 520)], { drop: false });
  const during = await state(page);
  await page.mouse.up();
  const b = await state(page);
  check(pin.every((x) => x.ok) && during.list && b.list && !b.edge && b.n === a.n + 1, `${tag} 配置: 固定した一覧は隠さず、一覧の上で放したら取りやめる。画面設計には置ける`, { pin, b });
  await page.click('#pal-pin');
  await page.evaluate(() => { const T = window.__test__; while (T.store.canUndo()) T.store.undo(); });
}

// 指摘 2。帯の開き方と消し方
async function checkEdge(page, check, shot, tag) {
  const T = (fn, ...args) => page.evaluate(fn, ...args);
  const fold = async () => {
    await T(() => window.__test__.selectPart(null));
    await openList(page);
    await drag(page, 'number', [await pointOf(page, 32, 600)]);
  };
  await fold();
  const s = await state(page);
  if (!s.edge) { check(false, `${tag} 帯: 置いたアイテムが一覧に隠れる時、一覧を帯に縮める`, s); return; }
  const g = await T(() => { const e = document.querySelector('#pal-edge'), r = e.getBoundingClientRect(), scr = document.querySelector('#stage .screen').getBoundingClientRect(); return { w: r.width, gap: scr.left - r.right, tip: e.title, label: e.getAttribute('aria-label') }; });
  check(!s.list && g.w >= 16 && g.w <= 24 && g.gap >= 0 && g.tip === 'アイテム一覧を開く', `${tag} 帯: 置いたアイテムが一覧に隠れる時、画面設計の左の余白に収まる帯に縮める`, g);
  const edge = await mid(page, '#pal-edge');
  const rail = await mid(page, '#ed-rail [data-rail="palette"]');
  const away = [edge[0] + 300, edge[1]];
  // 重ねた時間を画面の中で測る。パソコンの負荷で、開く時間（0.15 秒）の近くまで延びた時は、判定せずにやり直す
  await T(() => {
    const e = document.querySelector('#pal-edge');
    e.addEventListener('mouseenter', () => { window.__edgeIn = performance.now(); });
    e.addEventListener('mouseleave', () => { window.__edgeMs = performance.now() - window.__edgeIn; });
  });
  let pass = null;
  for (let i = 0; i < 5; i++) {
    await page.mouse.move(...away);
    await page.mouse.move(...edge);
    await wait(60);
    await page.mouse.move(...away);
    await wait(HOVER_MS);
    pass = { ...(await state(page)), ms: await T(() => Math.round(window.__edgeMs)) };
    if (pass.ms < 130) break;
    if (!pass.edge) await fold();
  }
  check(!pass.list && pass.edge && pass.ms < 130, `${tag} 帯: 0.06 秒の通りすがりでは開かない`, pass);
  const opened = [];
  for (const at of [edge, rail]) {
    await page.mouse.move(...at, { steps: 3 });
    await wait(HOVER_MS);
    const o = await state(page);
    await page.mouse.move(...away, { steps: 3 });
    await wait(HOVER_MS);
    const keep = await state(page);
    opened.push(o.list && !o.edge && keep.list);
    await T(() => window.__test__.store.undo());
    await fold();
  }
  check(opened.every(Boolean), `${tag} 帯: 帯か左の［アイテム］に重ねるだけで開き、マウスが離れても閉じない`, opened);
  // 重ねて開いた直後に、そのまま押しても閉じない（もう一度押すと閉じる）
  await page.mouse.move(...rail, { steps: 3 });
  await wait(HOVER_MS);
  await page.mouse.down(); await page.mouse.up();
  const c1 = await state(page);
  await page.mouse.down(); await page.mouse.up();
  const c2 = await state(page);
  check(c1.list && !c2.list && !c2.edge, `${tag} 帯: ［アイテム］に重ねて開いた直後の 1 回目の押しでは閉じず、次の押しで閉じる`, { c1, c2 });
  await page.mouse.move(...away);
  await fold();
  await page.mouse.click(...edge);
  const c3 = await state(page);
  check(c3.list, `${tag} 帯: 押しても開く`, c3);
  await fold();
  await page.mouse.move(...away);
  await page.keyboard.press('Escape');
  const e1 = [await state(page), await T(() => window.__test__.ui.sel.length)];
  await page.keyboard.press('Escape');
  const e2 = await state(page);
  check(e1[0].edge && e1[1] === 0 && !e2.edge && !e2.list, `${tag} 帯: Esc の 1 回目は選択を外し、2 回目で帯を消す`, { e1, e2 });
  await fold();
  const blank = await pointOf(page, 900, 700);
  await page.mouse.click(...blank);
  const p = await state(page);
  check(!p.edge && !p.list, `${tag} 帯: 画面設計の上を押すと消える`, p);
  // 入力欄にフォーカスがある時と、ドラッグの途中は開かない
  await fold();
  await page.focus('#side-settings [data-pf="label"]');
  await page.mouse.move(...edge, { steps: 3 });
  await wait(HOVER_MS);
  const f = await state(page);
  await T(() => document.activeElement.blur());
  await page.mouse.move(...(await mid(page, '#stage .part.sel')));
  await page.mouse.down();
  await page.mouse.move(...edge, { steps: 5 });
  await wait(HOVER_MS);
  const d = await state(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  check(!f.list && !d.list, `${tag} 帯: 入力欄にフォーカスがある時と、ほかのドラッグの途中は、重ねても開かない`, { f, d });
  await T(() => { const t = window.__test__; while (t.store.canUndo()) t.store.undo(); t.goHome(); t.openDesign('d1'); });
  const back = await state(page);
  check(!back.edge, `${tag} 帯: 画面設計を開き直すと残らない`, back);
}

// 15 個を置く作業（見出し 1・項目 12〔左右 2 列 × 6 行〕・ボタン 2）と、置いた後の設定（項目名の位置・必須・表示対象の一括変更）の操作数
const ITEMS = [['heading', 32, 56], ...[0, 1, 2, 3, 4, 5].flatMap((i) => [['text1', 32, 112 + i * 88], ['text1', 472, 112 + i * 88]]), ['button', 32, 680], ['button', 200, 680]];
async function countPlacing(page, check, shot, tag) {
  await page.evaluate(() => { const T = window.__test__; T.goHome(); T.openDesign('d1'); T.openScreen('s2'); });
  const ops = { 押す: 0, ドラッグ: 0, 重ねる: 0, 回り道: 0 };
  for (const [type, x, y] of ITEMS) {
    let s = await state(page);
    if (!s.list && s.edge) {
      await page.mouse.move(...(await mid(page, '#pal-edge')), { steps: 4 });
      await wait(HOVER_MS);
      ops.重ねる++;
      s = await state(page);
    }
    if (!s.list) { await page.click('[data-action="toggle-item-list"]'); ops.押す++; }
    const to = await pointOf(page, x, y);
    await drag(page, type, [to]);
    ops.ドラッグ++;
    if ((await state(page)).n === s.n) { await drag(page, type, [([fx, fy]) => [fx + 500, fy], to]); ops.回り道++; }
  }
  const done = await page.evaluate(() => window.__test__.currentScreen().parts.map((p) => [p.type, p.x, p.y]));
  const right = JSON.stringify(done) === JSON.stringify(ITEMS);
  if (shot) await shot('15 個を置いた後');
  const place = ops.押す + ops.ドラッグ + ops.回り道;
  check(right && place <= 16, `${tag} 15 個を置く操作: 押す・ドラッグの合計が 16 回（一覧を開く 1 回と、ドラッグ 15 回）で、位置も合う`, { 合計: place, ...ops, right });
  return ops;
}

module.exports = { checkStraight, checkEdge, countPlacing, state };
