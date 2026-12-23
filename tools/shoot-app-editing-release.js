// ドラッグの取り消しの確認（v2.2.0 段階 3 の再確認の指摘 3・5）。tools/shoot-app-editing-recheck.js から呼ぶ。
// マウスを放した操作がアプリに伝わらなかった時（ボタンを押していない動きが来る）・ウィンドウがフォーカスを失った時・Esc で、
// 全部の種類のドラッグが取り消され、保存データも表示も始める前に戻り、その後に動かしても付いてこないことを、本物のマウスで確かめる
'use strict';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (page, body) => page.evaluate(new Function(`const T = window.__test__; ${body}`));
const EDIT = "T.goHome(); T.openDesign('d1'); T.openScreen('s1'); T.runCommand('modeSelect'); T.selectPart(null);";
const SWIM = "T.openSystem('y1', { panel: 'swimlane' }); T.setSwimMode('select');";
const sel = (list) => `T.ui.sel = ${JSON.stringify(list)}; T.updateEditor();`;

// guide: マウスに付いて動く線があるモードで、ドラッグの間だけ描く印（取り消した後にないことを確かめる）
// { name, open: 開く処理, at: 押す所（セレクタ・関数）, dx, dy: 動かす量, pan: 見える所を送るだけ, down: 先に押しておくキー, esc: Esc で取り消せる }
const CASES = [
  { name: '画面設計のアイテムの移動', open: EDIT, at: '#stage .part[data-part-id="b2"]', dx: -90, dy: -60, esc: true },
  { name: 'アイテムの大きさの変更', open: `${EDIT} T.selectPart('b2');`, at: '#stage .part[data-part-id="b2"] [data-grip="e"]', dx: 60, dy: 0, esc: true },
  { name: '複数の移動', open: EDIT + sel([{ k: 'p', id: 'b1' }, { k: 'p', id: 'b2' }]), at: '#stage .part[data-part-id="b2"]', dx: -60, dy: -40, esc: true },
  { name: '複製', open: EDIT, at: '#stage .part[data-part-id="b2"]', dx: -90, dy: -60, down: 'Control', esc: true },
  { name: '囲んで選ぶ', open: EDIT, at: () => { const r = document.querySelector('#stage .screen').getBoundingClientRect(); return [r.right - 30, r.bottom - 20]; }, dx: -300, dy: -200, esc: true },
  { name: '吹き出しの移動', open: EDIT, at: '#stage .callout[data-callout-id="k1"]', dx: -60, dy: 60, esc: true },
  { name: '吹き出しの大きさの変更', open: EDIT + sel([{ k: 'c', id: 'k1' }]), at: '#stage .callout[data-callout-id="k1"] [data-grip="w"]', dx: -60, dy: 0, esc: true },
  { name: '吹き出しの線の先', open: EDIT + sel([{ k: 'c', id: 'k1' }]), at: '[data-co-handle="k1"]', dx: -80, dy: 120, esc: true },
  { name: '画面設計の高さの変更', open: EDIT, at: '[data-drag="resize"]', dx: 0, dy: -60, esc: true, before: "T.actions.updateScreen('d1', 's1', { height: 1000 }); T.updateEditor(); T.fitScreenView();" },
  { name: 'アイテム一覧からの配置', open: `${EDIT} if (document.querySelector('#pal-panel').hidden) T.togglePalette();`, at: '.pal-btn[data-type="number"]', dx: 420, dy: 40, esc: true },
  { name: '手のひらツール（画面設計）', open: `${EDIT} T.ui.zoom = 1.5; T.updateEditor(); T.runCommand('modeHand');`, at: '#canvas-wrap', dx: -80, dy: -60, pan: true },
  { name: '右のパネルの幅', open: EDIT, at: '#side-grip', dx: -50, dy: 0 },
  { name: '縮小画像の並べ替え', open: EDIT, at: '#screen-list .sl-item[data-id="s1"]', dx: 130, dy: 0 },
  { name: '項目一覧の並べ替え', open: `${EDIT} T.openItemsPanel();`, at: '#db-view [data-drag="item-sort"]', dx: 0, dy: 90 },
  { name: '関連図の箱', open: `${EDIT} T.runCommand('openMap');`, at: '#design-map .mnode', dx: 60, dy: 60 },
  { name: 'ステータスの流れの箱', open: `${EDIT} T.runCommand('openProcess');`, at: '#db-view .mnode', dx: 60, dy: 60 },
  { name: '画面遷移図の箱', open: `${EDIT} T.runCommand('openFlow');`, at: '#db-view .mnode', dx: 60, dy: 60 },
  { name: '手のひらツール（画面遷移図）', open: `${EDIT} T.runCommand('openFlow'); T.runCommand('modeHand');`, at: () => { const r = document.querySelector('#design-map').getBoundingClientRect(); return [r.right - 30, r.bottom - 30]; }, dx: -50, dy: -40, pan: true },
  { name: 'アプリ関連図の箱', open: "T.openSystem('y1', { panel: 'appmap' });", at: '#sys-map .mnode', dx: 60, dy: 60 },
  { name: 'アプリの画面設計の並べ替え', open: "T.openSystem('y1', { panel: 'overview' });", at: '#sys-list .sys-dcard', dx: 180, dy: 0 },
  { name: 'スイムレーン図の工程の移動', open: SWIM, at: '#sys-swim .mnode.sw[data-node="w:w2"]', dx: 70, dy: 30 },
  { name: 'スイムレーン図の工程の大きさ', open: `${SWIM} T.selectStep('w2');`, at: '#sys-swim .sw-rs[data-h="se"]', dx: 40, dy: 30 },
  { name: 'スイムレーン図の囲んで選ぶ', open: SWIM, at: () => { const r = document.querySelector('#sys-swim').getBoundingClientRect(); return [r.right - 60, r.bottom - 60]; }, dx: -300, dy: -200 },
  { name: 'スイムレーン図の手のひらツール', open: "T.openSystem('y1', { panel: 'swimlane' }); T.setSwimMode('hand');", at: () => { const r = document.querySelector('#sys-swim').getBoundingClientRect(); return [r.right - 60, r.bottom - 60]; }, dx: -60, dy: -40, pan: true },
  { name: 'スイムレーン図の工程の配置', open: SWIM, at: '#sys-box .pal-btn[data-kind]', dx: -500, dy: 60 },
  { name: 'スイムレーン図の矢印の端', open: `${SWIM} T.selectEdge('e2');`, at: '#sys-swim .sw-ends.sel .sw-end[data-end="to"]', dx: 60, dy: 40 },
  { name: 'スイムレーン図の矢印の区間', open: `${SWIM} T.selectEdge('e2');`, at: '#sys-swim .sw-segs.sel .sw-seg[data-i="1"]', dx: 30, dy: 30 },
  { name: 'スイムレーン図の矢印の文字', open: SWIM, at: '#sys-swim .sw-labhit', dx: 24, dy: 24 },
  { name: 'スイムレーン図のレーンの太さ', open: SWIM, at: '#sys-swim .sw-lanew, #sys-swim .swim-lanew', dx: 40, dy: 40 },
  { name: 'スイムレーン図のレーンの並べ替え', open: SWIM, at: '#sys-swim .swim-lab[data-role="l1"]', dx: 260, dy: 200 },
  { name: 'スイムレーン図のグループ枠', open: SWIM, at: '#sys-swim .sw-frame', dx: 40, dy: 40, corner: true },
  { name: 'スイムレーン図のグループ枠を描く', open: `${SWIM} T.runCommand('swimFrame');`, at: () => { const r = document.querySelector('#sys-swim').getBoundingClientRect(); return [r.right - 300, r.bottom - 200]; }, dx: 120, dy: 90, off: "T.runCommand('swimFrame');" },
  { name: 'スイムレーン図のスペース挿入', open: `${SWIM} T.runCommand('swimGapInsert');`, at: () => { const r = document.querySelector('#sys-swim').getBoundingClientRect(); return [r.x + 260, r.y + 200]; }, dx: 60, dy: 60, off: "T.runCommand('swimGapInsert');", guide: '#swim-gap text' },
];

// 見えている中身（マウスを重ねた時だけの印は除く）と、保存データ、body の印
const look = (page) => page.evaluate(() => {
  const app = document.querySelector('#app').cloneNode(true);
  app.querySelectorAll('#swim-plus, #rail-tip, .ui-tip, .save-state').forEach((e) => e.remove());
  const ghosts = document.querySelectorAll('body > .place-ghost, body > .swim-ghost').length;
  return { html: app.innerHTML, body: document.body.className.replace(/\b(file-over|sa-mode)\b/g, '').trim(), ghosts, data: JSON.stringify(window.__test__.store.state) };
});
const firstDiff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i >= a.length && i >= b.length ? '' : `${a.slice(Math.max(0, i - 60), i + 60)} ⇔ ${b.slice(Math.max(0, i - 60), i + 60)}`; };

async function begin(page, c) {
  await run(page, `const x = document.querySelector('[data-dlg="cancel"]'); if (x) x.click(); while (T.store.canUndo()) T.store.undo();`);
  if (c.before) await run(page, `T.openDesign('d1'); T.openScreen('s1'); ${c.before}`);
  await run(page, c.open);
  await wait(30);
  const at = typeof c.at === 'function' ? await page.evaluate(c.at) : await page.evaluate(([s, corner]) => {
    const e = document.querySelector(s);
    if (!e) return null;
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = e.getBoundingClientRect();
    return corner ? [r.x + 12, r.y + 6] : [r.x + r.width / 2, r.y + r.height / 2];
  }, [c.at, !!c.corner]);
  if (!at) return null;
  const data = (await look(page)).data;
  if (c.down) await page.keyboard.down(c.down);
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] + c.dx, at[1] + c.dy, { steps: 6 });
  await wait(30); // 次のコマで描くドラッグ
  return { at, data, during: await look(page), guide: !!c.guide && !!(await page.$(c.guide)) };
}

// how: 'lost'（放した操作が伝わらない）・'blur'（フォーカスを失う）・'esc'
async function cancelOnce(page, c, how) {
  const b = await begin(page, c);
  if (!b) return { name: c.name, ok: false, why: '押す所が見つからない' };
  const [x, y] = b.at;
  if (how === 'lost') {
    await page.evaluate(() => window.addEventListener('mouseup', (e) => e.stopImmediatePropagation(), { capture: true, once: true }));
    await page.mouse.up();
  }
  if (how === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  if (how === 'esc') await page.keyboard.press('Escape');
  if (c.down) await page.keyboard.up(c.down);
  await page.mouse.move(x + c.dx + 12, y + c.dy + 12, { steps: 2 });
  await wait(30);
  const a = await look(page);
  await page.mouse.move(x + c.dx - 30, y + c.dy - 30, { steps: 3 });
  await wait(30);
  const m = await look(page);
  if (how !== 'lost') await page.mouse.up();
  await wait(30);
  const end = await look(page);
  if (c.off) await run(page, c.off);
  const why = [];
  if (b.during.html === a.html && !b.during.body && !b.during.ghosts && !c.pan) why.push('ドラッグが始まっていない');
  if (end.data !== b.data) why.push('保存データが変わった');
  if (c.guide && (!b.guide || await page.$(c.guide))) why.push('ドラッグの間だけの印が出ない・残る');
  if (a.html !== m.html && !c.pan && !c.guide) why.push(`動きに付いてくる: ${firstDiff(a.html, m.html)}`);
  if (a.body || a.ghosts) why.push(`残り: ${a.body} ${a.ghosts}`);
  // 描き直した表示と同じか（途中の表示が残っていないか）
  if (!c.pan && !c.off) {
    const fresh = await page.evaluate(() => { const T = window.__test__; if (T.ui.view === 'system') T.renderSystem(); else T.updateEditor(); });
    void fresh;
    await wait(20);
    const f = await look(page);
    if (f.html !== end.html) why.push(`途中の表示が残る: ${firstDiff(end.html, f.html)}`);
  }
  return { name: c.name, ok: !why.length, why };
}

async function checkCancel(page, check, tag, only = null) {
  for (const [how, label] of [['lost', '放した操作が伝わらない時'], ['blur', 'フォーカスを失った時'], ['esc', 'Esc']]) {
    const list = CASES.filter((c) => (how !== 'esc' || c.esc) && (!only || only(c)));
    const out = [];
    for (const c of list) out.push(await cancelOnce(page, c, how));
    const bad = out.filter((r) => !r.ok);
    check(!bad.length, `${tag} ドラッグの取り消し（${label}）: ${list.length} 種類とも、始める前に戻り、動きに付いてこない`, bad.length ? { 不合格: bad.length, bad } : out.map((r) => r.name).join('・'));
  }
}
module.exports = { checkCancel, CASES };
