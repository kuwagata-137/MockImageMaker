// 編集の画面の枠の、操作の途中と後の表示の確認（287〜293。v2.2.0 段階 2 の監査で見つかった動き）。tools/shoot-app-frame.js から呼ぶ。
// アイテム一覧からの配置の取りやめ・置いたアイテムと一覧の重なり・人が変えた倍率・帯を表示した時の倍率・長い名前・図のツールを、本物のマウスとキーで確かめて OK / NG を出す
'use strict';

const LONG_NAME = '全社共通の備品貸出と返却と棚卸しと修理依頼をまとめて管理するための業務アプリの画面設計（二〇二六年度の改訂案）';
const centerOf = (b) => [b.x + b.width / 2, b.y + b.height / 2];
const boxOf = async (page, sel) => (await page.$(sel)).boundingBox();

const listState = (page) => page.evaluate(() => {
  const list = document.querySelector('#pal-panel');
  return { parts: window.__test__.currentScreen().parts.length, list: !!list && list.getClientRects().length > 0, edge: document.querySelector('#pal-edge').getClientRects().length > 0,
    ghost: !!document.querySelector('.place-ghost'), guides: !!document.querySelector('#align-guides i'), zoom: window.__test__.ui.zoom };
});
const openList = async (page) => { if (!(await listState(page)).list) await page.click('[data-action="toggle-item-list"]'); };
// アイテム一覧のボタンを押し、points を順に通って放す
async function dragFromList(page, type, points) {
  await page.$eval(`.pal-btn[data-type="${type}"]`, (b) => b.scrollIntoView({ block: 'nearest' }));
  const [x, y] = centerOf(await boxOf(page, `.pal-btn[data-type="${type}"]`));
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const at of points([x, y])) await page.mouse.move(at[0], at[1], { steps: 5 });
}

// 押した位置から 24 ドットを超えずに放した時は置かない。固定した一覧へ戻して放した時・画面設計の外で放した時も置かない。離れてから近くへ戻した時は、影が見えている所に置く
async function checkPlaceCancel(page, shot, check) {
  await openList(page);
  let before = (await listState(page)).parts;
  // 前の確認で追加されたものを数えないように、比べる数を毎回合わせる
  const same = (s) => { const ok = s.parts === before && s.list && !s.ghost && !s.guides; before = s.parts; return ok; };
  await dragFromList(page, 'number', ([x, y]) => [[x + 6, y]]);
  const mid = await listState(page);
  check(mid.list && !mid.guides, '押した位置の近くで動かしている間は、一覧を隠さず、配置補助線も表示しない', mid);
  await page.mouse.up();
  const s1 = await listState(page);
  check(same(s1), '押した時に 6 ドットずれて放しても、アイテムを追加しない', s1);
  await dragFromList(page, 'number', ([x, y]) => [[x, y + 60], [x + 16, y - 12]]);
  await shot(page, '287_枠_押した位置の近くへ戻している途中');
  await page.mouse.up();
  const s2 = await listState(page);
  check(s2.parts === before + 1 && !s2.ghost && !s2.guides, '離れてから、押した位置の近くへ戻して放すと、影が見えている所に置く', s2);
  await page.evaluate(() => window.__test__.store.undo());
  await openList(page);
  const rail = await boxOf(page, '#ed-rail');
  await dragFromList(page, 'number', ([x, y]) => [[x + 300, y], [rail.x + 20, y + 200]]);
  await page.mouse.up();
  const s3 = await listState(page);
  check(same(s3), '画面設計の外（左のアイコンの列）で放すと取りやめ、一覧を元の表示に戻す', s3);
  await page.click('#pal-pin');
  await dragFromList(page, 'number', ([x, y]) => [[x + 400, y], [x, y]]);
  await page.mouse.up();
  const s4 = await listState(page);
  check(same(s4), '固定した一覧へ戻して放すと取りやめる', s4);
  await page.click('#pal-pin');
}

// 置いたアイテムが一覧と重なる時は一覧を細い帯に縮め、重ならない時は開いたままにする
async function checkPlacedVisible(page, shot, check) {
  const drop = async (at) => {
    await openList(page);
    await dragFromList(page, 'number', ([x, y]) => [[x + 400, y], at]);
    await page.mouse.up();
    return listState(page);
  };
  const n = (await listState(page)).parts;
  const scr = await boxOf(page, '#stage .screen');
  const right = await drop([scr.x + scr.width - 240, scr.y + scr.height - 150]);
  check(right.parts === n + 1 && right.list, '一覧と重ならない所に置いた時は、続けて置けるように一覧を開いておく', right);
  const left = await drop([scr.x + 30, scr.y + scr.height - 80]);
  check(left.parts === n + 2 && !left.list && left.edge, '置いたアイテムが一覧と重なる時は、一覧を細い帯に縮める', left);
  await shot(page, '288_枠_左の列に置いた直後');
  await openList(page);
  const callouts = () => page.evaluate(() => window.__test__.currentScreen().callouts.length);
  const c0 = await callouts();
  await dragFromList(page, 'callout', ([x, y]) => [[x + 400, y], [scr.x + 60, scr.y + scr.height - 200]]);
  await page.mouse.up();
  check((await callouts()) === c0 + 1 && (await listState(page)).edge, '置いた吹き出しが一覧と重なる時も、一覧を細い帯に縮める', { before: c0, after: await callouts() });
}

// 人が倍率を変えた後は、一覧の固定と右のパネルの幅で合わせ直さない。［全体］を押すと、自動で合わせる状態に戻す
async function checkZoomKept(page, check) {
  const zoom = async () => (await listState(page)).zoom;
  const pin = async () => { await openList(page); await page.click('#pal-pin'); };
  const width = (w) => page.evaluate((v) => window.__test__.setSideWidth(v), w);
  await page.click('#tb-zoom-fit');
  const fit = await zoom();
  await page.click('[data-action="zoom-in"]');
  const mine = await zoom();
  await pin();
  const pinned = await zoom();
  await width(400);
  const wide = await zoom();
  check(mine > fit && pinned === mine && wide === mine, '［＋］で変えた倍率は、一覧を固定しても、右のパネルの幅を変えても、そのままにする', { fit, mine, pinned, wide });
  await page.click('#tb-zoom-fit');
  const narrow = await zoom();
  await page.click('#pal-pin');
  await width(320);
  check(narrow < fit && (await zoom()) === fit, '［全体］を押した後は、固定と幅の変更で合わせ直す', { narrow, back: await zoom() });
  await page.click('#tb-zoom-fit');
}

// 紫の帯・黄色い帯を表示した時も、画面設計の下端が見える。人が変えた倍率は変えない
async function checkBands(page, shot, check) {
  const seen = () => page.evaluate(() => {
    const [wrap, scr] = ['#canvas-wrap', '#stage .screen'].map((s) => document.querySelector(s).getBoundingClientRect());
    return { ok: scr.top >= wrap.top && scr.bottom <= wrap.bottom, zoom: window.__test__.ui.zoom, bottom: Math.round(scr.bottom - wrap.bottom) };
  });
  const aiEdit = (label) => page.evaluate(async (text) => {
    const T = window.__test__;
    const r = await T.aiDispatch('edit_callouts', { design: 'd1', screen: T.currentScreen().name, ops: [{ op: 'add', text }] }, { session: 'frame', client: 'claude-code' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
  }, label);
  if ((await listState(page)).list) await page.click('[data-action="toggle-item-list"]');
  await page.click('#tb-zoom-fit');
  const s0 = await seen();
  await aiEdit('AI が追加した吹き出し');
  const ai = await seen();
  check(!!(await page.$('#ai-band')) && ai.ok, '紫の帯を表示した時も、画面設計の下端が見える', ai);
  await shot(page, '289_枠_紫の帯を表示した時');
  await page.click('[data-action="ai-band-close"]');
  const closed = await seen();
  check(closed.ok && closed.zoom === s0.zoom, '帯を閉じると、元の倍率に戻る', closed);
  await page.click('[data-action="zoom-out"]');
  const mine = await seen();
  await aiEdit('AI が追加した 2 つ目の吹き出し');
  check((await seen()).zoom === mine.zoom, '人が倍率を変えた後は、帯を表示しても倍率を変えない', { zoom: mine.zoom });
  await page.click('[data-action="ai-band-close"]');
  await page.click('#tb-zoom-fit');
  await page.evaluate(() => { const T = window.__test__; T.startViewRevision(T.actions.addRevision('d1', { note: '第 1 版' })); });
  const old = await seen();
  check(old.ok, '前の版を見ている間の黄色い帯でも、画面設計の下端が見える', old);
  await shot(page, '290_枠_前の版の帯を表示した時');
  await page.click('[data-action="rev-stop-view"]');
}

// 上の帯の長い名前。名前だけを省略表示にし、システムの名前（kintone）・保存状態表示・検索の欄と重ならない
async function checkLongName(page, shot, check, width) {
  const measure = () => page.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
    const [title, name, target, save, search, right] = ['#ed-title', '#ed-title b', '#ed-title small', '.ui-top .save-state', '.ui-top .ui-search', '.ui-top-r'].map(r);
    const el = document.querySelector('#ed-title b');
    const order = [title, save, search, right].filter(Boolean);
    return { cut: el.scrollWidth > el.clientWidth, name: Math.round(name.width), target: !!target && target.right <= title.right + 1 && target.width > 40,
      apart: order.every((b, i) => !i || b.left >= order[i - 1].right - 0.5), tip: document.querySelector('#ed-title').title, search: search && Math.round(search.width) };
  });
  const before = await page.evaluate(() => window.__test__.currentDesign().name);
  await page.evaluate((name) => window.__test__.actions.renameDesign('d1', name), LONG_NAME);
  const m = await measure();
  check(m.apart && m.target && m.tip.includes(LONG_NAME), `長い名前（幅 ${width}）: 「（kintone）」を省略せず、ほかの欄と重ならず、吹き出しに全文を表示する`, m);
  await shot(page, `291_枠_長い名前_${width}`);
  await page.evaluate((name) => window.__test__.actions.renameDesign('d1', name), before);
}

// キーだけで操作した時のフォーカス
async function checkKeyFocus(page, check) {
  const focus = () => page.evaluate(() => { const e = document.activeElement; return e.id || e.dataset.action || e.tagName; });
  const press = async (sel, key) => { await page.focus(sel); await page.keyboard.press(key); };
  await press('[data-action="toggle-item-list"]', 'Enter');
  check((await focus()) === 'pal-search', '［アイテム］をキーで開くと、検索の欄へ移る', await focus());
  await page.keyboard.press('Escape');
  check((await focus()) === 'toggle-item-list' && !(await listState(page)).list, '検索の欄の Esc で一覧を閉じ、［アイテム］へ戻す', await focus());
  for (const [sel, name] of [['#toolbar .fold-btn[data-fold="edit"]', '編集'], ['#tb-rev-arrow', '改訂履歴']]) {
    await press(sel, 'Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    const back = await page.evaluate((s) => document.activeElement === document.querySelector(s) && document.activeElement.getAttribute('aria-expanded') === 'false', sel);
    check(back, `［${name}］のメニューを Esc で閉じると、開いたボタンへ戻す`, await focus());
  }
}

// 図の上の行と、ツールバーの［全体］の刻み
async function checkDiagramTools(page, shot, check) {
  const head = () => page.evaluate(() => [...document.querySelectorAll('.map-head button')].map((b) => b.dataset.action));
  await page.click('[data-action="open-map"]');
  const map = await head();
  check(map.join() === 'map-reset', '編集の画面の関連図の上の行は、［ボックスを自動で並べ直す］だけにする', map);
  await shot(page, '292_枠_関連図の上の行');
  await page.evaluate(() => window.__test__.aiDispatch('edit_process', { design: 'd1', ops: [{ op: 'set_states', states: ['申請', '承認済み', '完了'] }] }, { session: 'frame', client: 'claude-code' })); // ステータスの流れを描くため
  for (const view of ['open-map', 'open-process', 'open-flow']) {
    await page.click(`[data-action="${view}"]`);
    // 図を中央の欄より大きくする（見本の図は小さく、100% で収まるため）
    await page.evaluate(() => { const box = document.querySelector('#design-map'); box.querySelector('.map-inner').style.width = `${Math.round(box.clientWidth / 0.63)}px`; });
    await page.click('#tb-zoom-fit');
    const z = await page.evaluate(() => window.__test__.ui.mapZoom);
    check(z < 1 && Math.abs(z * 20 - Math.round(z * 20)) < 1e-9, `［全体］の倍率は 5% 刻み（${view}）`, z);
  }
  await page.click('[data-action="open-screen"]');
}
async function checkHomeMapTools(page, shot, check) {
  await page.evaluate(() => window.__test__.goHome());
  await page.click('[data-action="home-map"]');
  const m = await page.evaluate(() => [...document.querySelectorAll('.map-head .mz-group button')].map((b) => [b.dataset.action, b.textContent.trim(), !!b.querySelector('svg.ui-ic')]));
  check(m.map((x) => x[0]).join() === 'mode-select,mode-hand,zoom-out,zoom-reset,zoom-in,zoom-fit' && m.map((x) => x[1]).filter((t) => !/^\d+%$/.test(t)).join() === '選択,手のひら,,,全体'
    && m.every((x) => x[2] || x[0] === 'zoom-reset'), '最初の画面の関連図のツールは、編集の画面と同じ名前と線画のアイコンにする', m);
  await shot(page, '293_枠_最初の画面の関連図のツール');
}

module.exports = { checkPlaceCancel, checkPlacedVisible, checkZoomKept, checkBands, checkLongName, checkKeyFocus, checkDiagramTools, checkHomeMapTools };
