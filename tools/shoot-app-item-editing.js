// v2.2.2 の、項目の追加・アイテム・表・グラフ・日付の欄の改修（K6・K7・K9・K10・K14・K19・K20・K22・K31・K40）の確認。
// tools/shoot-app.js の --only=item-editing から動かす。位置と幅を、headless のブラウザの中のマウスとキーで確かめて OK / NG を出し、画像を撮る
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const E = require('./shoot-app-editing');

const { check, openPage, editingSample, boxOf, centerOf } = E.parts;
const SIZES = [[1264, 735], [1024, 600], [800, 600]];

// K10・K31・K9・K19: 項目一覧の［＋ 項目を追加する ▾］
async function checkAddItemMenu(page, snap, tag, [w, h]) {
  await page.evaluate(() => window.__test__.runCommand('openItems'));
  const opener = '#db-view [data-action="add-item-menu"]';
  const first = await boxOf(page, opener);
  await page.mouse.click(...centerOf(first));
  const m = await boxOf(page, '#db-view .add-item-pop');
  await snap('K10_項目追加メニュー');
  check(Math.abs(m.x - first.x) <= 1 && Math.abs(m.y - (first.y + first.height + 4)) <= 1, `${tag} K10: メニューは、ボタンの直下に左をそろえて開く`, { first, m });
  check(m.x + m.width <= w && m.y + m.height <= h, `${tag} K10: メニューは、ウィンドウの中に収まる`, { m, w, h });
  const at = () => page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(), b = document.querySelector('.add-item-pop').getBoundingClientRect(); return [document.activeElement.dataset.type, r.top >= b.top - 1 && r.bottom <= b.bottom + 1]; });
  await page.keyboard.press('ArrowUp');
  const last = await at();
  const end = await page.evaluate(() => [...document.querySelectorAll('.add-item-pop button')].at(-1).dataset.type);
  check(last[0] === end && last[1], `${tag} K31: ↑ で最後の行へ移り、その行が見える`, last);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const second = await at();
  await snap('K31_矢印キーで選択');
  await page.keyboard.press('Enter');
  const added = await page.evaluate(() => ({ type: window.__test__.currentDesign().items.at(-1).type, sel: String(getSelection()), field: document.activeElement.dataset.pf, all: document.activeElement.selectionEnd === document.activeElement.value.length && document.activeElement.selectionStart === 0 }));
  await snap('K9_追加した直後');
  check(added.type === second[0], `${tag} K31: Enter で、選んだ種類の項目を追加する`, { added, second });
  check(added.field === 'label' && added.all, `${tag} K9: 項目名の欄の全部の文字を選択している`, added);
  await page.keyboard.type('連絡先');
  await page.keyboard.press('Enter');
  const title = await page.evaluate(() => document.querySelector('#side-settings .panel-title').textContent);
  await snap('K19_名前を変えた後の見出し');
  check(title.includes('連絡先'), `${tag} K19: 見出しも新しい名前になる`, title);
  // 項目を 30 個まで増やしても、ボタンの位置が動かない
  const places = [];
  for (let i = 0; i < 20; i++) {
    await page.mouse.click(first.x + 20, first.y + 10);
    await page.click('#db-view .add-item-pop [data-type="text1"]');
    const b = await boxOf(page, opener);
    places.push(`${b.x},${b.y}`);
  }
  await snap('K10_項目を増やした後');
  check(places.every((p) => p === `${first.x},${first.y}`), `${tag} K10: 項目を 20 個追加しても、ボタンの位置が動かない`, [first, places.at(-1)]);
  await page.focus(opener);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  check(await page.evaluate((sel) => document.activeElement === document.querySelector(sel) && !document.querySelector('.add-item-pop'), opener), `${tag} K31: Esc で閉じて、ボタンへ戻る`);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  check(await page.evaluate(() => !document.querySelector('.add-item-pop') && document.activeElement.dataset.action === 'import-items'), `${tag} K31: Tab で閉じて、次のボタンへ移る`);
}

// アイテム検索の欄に text を入力する（アイテム一覧を開いてから）
async function searchItem(page, text) {
  await page.evaluate(() => { const T = window.__test__; if (document.querySelector('#pal-panel').hidden) T.togglePalette(); });
  await page.evaluate((v) => { const el = document.querySelector('#pal-search'); el.value = v; el.dispatchEvent(new InputEvent('input', { bubbles: true })); }, text);
}
// 画面設計の中の (x, y) までドラッグして置く
async function dragItem(page, sel, x, y) {
  const scr = await boxOf(page, '#stage .screen');
  const zoom = await page.evaluate(() => window.__test__.ui.zoom);
  await page.mouse.move(...centerOf(await boxOf(page, sel)));
  await page.mouse.down();
  await page.mouse.move(scr.x + x * zoom, scr.y + y * zoom, { steps: 10 });
  await page.mouse.up();
}

// K6: アイテム検索の言葉と同じ種類の表
async function checkTableKind(page, snap, tag) {
  for (const [text, want] of [['レコード一覧', 'records,'], ['関連レコード', 'related,'], ['かんばん', 'records,kanban'], ['明細', 'subtable,']]) {
    await searchItem(page, text);
    await dragItem(page, '#side-box .pal-btn[data-type="table"]', 600, 500);
    const p = await page.evaluate(() => { const q = window.__test__.currentPart(); return q && [q.type === 'table' && q.tableKind, (q.props && q.props.display) || ''].join(); });
    check(p === want, `${tag} K6: 「${text}」で検索してドラッグした表の種類`, p);
    await snap(`K6_${text}を置いた後`);
    await page.evaluate(() => window.__test__.store.undo());
    const left = await page.evaluate(() => [window.__test__.store.canUndo(), window.__test__.currentDesign().items.length]);
    check(left[0] === false && left[1] === 8, `${tag} K6: 1 回で元に戻る`, left);
  }
}

// K7: 幅に収まらない列の数。画面の画像で、右端に見える列と、右のパネルの数が合うことを見る
async function checkHiddenColumns(page, snap, tag) {
  const ids = await page.evaluate(() => {
    const T = window.__test__, d = T.currentDesign(), sc = T.currentScreen();
    const names = ['番号', '顧客名', '担当者', '電話番号', '都道府県', '市区町村', '番地', '建物名', '取引開始日', '備考（社内用）'];
    T.store.commit((s) => { s.designs.find((x) => x.id === d.id).screens[0].parts = []; });
    const items = names.map((label) => { const id = T.actions.addItem(d.id, 'text1'); T.actions.updateItem(d.id, id, { label }); return id; });
    const add = (kind, y) => { const id = T.actions.addPart(d.id, sc.id, 'table', { x: 40, y }); if (kind !== 'subtable') T.actions.setTableKind(d.id, sc.id, id, kind); return id; };
    const records = add('records', 100), sub = add('subtable', 340);
    const columns = items.map((itemId, i) => ({ id: 'c' + i, ref: { itemId, name: names[i] } }));
    T.actions.updatePart(d.id, sc.id, records, { props: { columns }, view: { rows: 3, samples: { c1: ['株式会社みほん商事 東日本営業本部'], c4: ['東京都'] }, widths: { c1: 180, c7: 120 } } });
    T.actions.updatePart(d.id, sc.id, sub, { props: { columns: names.slice(0, 5).map((name, i) => ({ id: 'e' + i, name, type: 'text1' })) } });
    return { records, sub };
  });
  const look = (id) => page.evaluate((pid) => {
    const T = window.__test__;
    T.selectPart(pid);
    const wrap = document.querySelector(`#stage .part[data-part-id="${pid}"] .ptbl-wrap`);
    // 描いた画面で、見出しの文字の始まりが見えているかを、列ごとに調べる
    const right = wrap.getBoundingClientRect().right;
    const outside = [...wrap.querySelectorAll('th')].filter((th) => th.getBoundingClientRect().left > right - 3 * T.ui.zoom).length;
    return { note: document.querySelector('#tb-hidden-cols').textContent, outside };
  }, id);
  const rec = await look(ids.records);
  await snap('K7_レコード一覧の表示されない列');
  check(rec.outside > 0 && rec.note.includes(`右の ${rec.outside} 列は、画面設計と出力では表示されません。`), `${tag} K7: レコード一覧の、見えない列の数`, rec);
  const sub = await look(ids.sub);
  await snap('K7_テーブル');
  check(sub.outside === 0 && sub.note === '', `${tag} K7: 全部の列が見えるテーブルには書かない`, sub);
  await page.evaluate((id) => { const T = window.__test__; T.actions.movePart(T.currentDesign().id, T.currentScreen().id, id, { x: 40, y: 340, w: 240, h: 168 }); }, ids.sub);
  const slim = await look(ids.sub);
  await snap('K7_テーブルの幅を狭めた後');
  check(slim.outside > 0 && slim.note.includes(`右の ${slim.outside} 列は`), `${tag} K7: アイテムの幅を狭めたテーブル`, slim);
}

// K20: ［＋ 列を追加する］を、同じ位置で続けて押す
async function checkAddColumn(page, snap, tag) {
  const add = '#side-settings [data-action="tb-col-add"]';
  await page.evaluate(() => { const T = window.__test__; T.selectPart(T.actions.addPart(T.currentDesign().id, T.currentScreen().id, 'table', { x: 40, y: 500 })); });
  await page.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), add);
  const places = [await boxOf(page, add)];
  for (let i = 0; i < 6; i++) {
    const b = await boxOf(page, add);
    await page.mouse.click(...centerOf(b));
    const el = await page.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(), box = document.querySelector('#side-settings').getBoundingClientRect(); return { tb: e.dataset.tb, sel: String(getSelection()), seen: r.top >= box.top && r.bottom <= box.bottom, top: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e }; });
    if (i === 0) await snap('K20_列を 1 つ追加した後');
    check(el.tb === 'col.name' && el.sel === `列 ${4 + i}` && el.seen && el.top, `${tag} K20: ${i + 1} 回目に追加した列の名前を選択し、見えている`, el);
    places.push(await boxOf(page, add));
  }
  await snap('K20_列を続けて追加した後');
  const ys = places.map((p) => Math.round(p.y));
  // 新しい列が欄の下に収まらなくなった時だけ、ボタンがパネルの上の端へ 1 回移る
  check(ys.filter((y, i) => i && y !== ys[i - 1]).length <= 1, `${tag} K20: 続けて追加しても、ボタンの位置が動かない（下に収まらなくなった時の 1 回を除く）`, ys);
  await page.keyboard.type('備考');
  await page.keyboard.press('Enter');
  check(await page.evaluate(() => window.__test__.currentPart().props.columns.at(-1).name === '備考'), `${tag} K20: そのまま名前を入力できる`);
}

// K40: 日付を続けて置き、アイテム一覧の同じ位置に同じアイテムがあることを見る
async function checkPalettePosition(page, snap, tag) {
  await searchItem(page, '');
  await page.evaluate(() => { const b = document.querySelector('#side-box'); b.scrollTop = 120; });
  const sel = '#side-box .pal-btn[data-type="date"]';
  const look = async () => ({ y: Math.round((await boxOf(page, sel)).y), ...(await page.evaluate(() => { const b = document.querySelector('#side-box'); return { top: b.scrollTop, max: b.scrollHeight - b.clientHeight, rows: b.querySelectorAll('.pal-item').length }; })) });
  const seen = [await look()];
  await snap('K40_日付を置く前');
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(...centerOf(await boxOf(page, sel)));
    await searchItem(page, ''); // 置いたアイテムを隠さないように一覧がたたまれた時は、開き直す
    seen.push(await look());
  }
  await snap('K40_日付を続けて置いた後');
  check(seen[3].rows === seen[0].rows + 3 && seen.every((x) => x.y === seen[0].y), `${tag} K40: 続けて置いても、日付のボタンの位置が変わらない`, seen);
}

// K14: グラフのサンプル値の説明
async function checkGraphNotes(page, snap, tag) {
  await page.evaluate(() => {
    const T = window.__test__, d = T.currentDesign(), sc = T.currentScreen();
    const id = T.actions.addPart(d.id, sc.id, 'graph', { x: 40, y: 500 });
    T.actions.updatePart(d.id, sc.id, id, { props: { chart: 'bar', samples: '4月, 5\n5月, -3\n6月, △3\n合計' } });
    T.selectPart(id);
    document.querySelector('#graph-sample-notes').scrollIntoView({ block: 'center' });
  });
  await snap('K14_描かない値の説明');
  const notes = await page.evaluate(() => { const e = document.querySelector('#graph-sample-notes'); return { n: e.children.length, over: e.scrollWidth > e.clientWidth }; });
  check(notes.n === 3 && !notes.over, `${tag} K14: 説明が 3 行あり、幅に収まる`, notes);
}

// K22: 操作確認モードの日付と日時の欄（印はブラウザの 1 つだけ）
async function checkWalkDate(page, snap, tag) {
  await page.evaluate(() => {
    const T = window.__test__, d = T.currentDesign(), sc = T.currentScreen();
    const id = T.actions.addPart(d.id, sc.id, 'datetime', { x: 40, y: 520 });
    T.actions.updatePart(d.id, sc.id, id, { label: '受付日時' });
    T.selectPart(null);
  });
  await snap('K22_編集の画面');
  await page.evaluate(() => window.__test__.runCommand('startWalkthrough'));
  const seen = await page.evaluate(() => [...document.querySelectorAll('#walk-root .wk-in[type=date], #walk-root .wk-in[type=datetime-local]')].map((e) => {
    e.value = e.type === 'date' ? '2026-12-28' : '2026-12-28T09:30';
    return { type: e.type, marks: e.closest('.pbox').querySelectorAll('.pr').length, cut: e.scrollWidth > e.clientWidth };
  }));
  await snap('K22_操作確認モード');
  check(seen.length === 2 && seen.every((x) => x.marks === 0 && !x.cut), `${tag} K22: 日付と日時の欄に、アプリの印を重ねない`, seen);
  await page.evaluate(() => window.__test__.endWalkthrough());
}

const SCENES = { K10: checkAddItemMenu, K6: checkTableKind, K7: checkHiddenColumns, K20: checkAddColumn, K40: checkPalettePosition, K14: checkGraphNotes, K22: checkWalkDate };

module.exports = async (browser, { ROOT, HTML_NAME, shot }) => {
  const url = pathToFileURL(path.join(ROOT, HTML_NAME)).href;
  const only = process.env.MIM_SCENES ? process.env.MIM_SCENES.split(',') : null; // 例 MIM_SCENES=K10,K6（省くと全部）
  for (const [w, h] of SIZES) {
    for (const scene of Object.keys(SCENES).filter((k) => !only || only.includes(k)).map((k) => SCENES[k])) {
      const page = await openPage(browser, url, w, h, editingSample());
      await scene(page, (name) => shot(page, `${name}_${w}x${h}`), `[${w}x${h}]`, [w, h]);
      await page.close();
    }
  }
};
