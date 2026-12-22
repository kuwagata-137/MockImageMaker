// 点検結果の行から設定漏れを直す操作・入力中の文字の保存・全体検索のマウス操作の場面（v2.2.0 段階 4 の監査の指摘）。tools/shoot-app-search.js から動かす。
// 本物のマウスとキーで操作し、設定漏れ 10 個を直す操作の数を数える（プルダウンの選択は、開く・選ぶの 2 回。文字の入力は 1 回）。変換中の入力は CDP で送る。
// 見本は、段階 4 の監査と同じ形の、架空の備品貸出管理（画面 6・項目 30・設定漏れ 10）。
'use strict';

const move = (props = {}) => ({ style: 'primary', action: '', to: '', designId: '', screenId: '', url: '', ...props });
const to = (screenId) => move({ to: 'screen', screenId });
const part = (id, type, x, y, label, props = {}, extra = {}) => ({ id, type, x, y, w: 176, h: 40, no: null, label, labelPos: 'top', sample: '', placeholder: '', required: false, memo: '', props, ...extra });
const item = (id, name, type = 'text1') => ({ id, name, type, required: false, memo: '', props: type === 'text1' ? { maxLen: '', initial: '' } : {}, lookup: null, link: null });
const field = (id, it, no, x, y) => ({ id, type: it.type, itemId: it.id, x, y, w: 300, h: 64, no, labelPos: 'top' });
const scr = (id, name, parts, extra = {}) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', callouts: [], parts, ...extra });
const design = (id, name, target, items, screens) => ({ id, name, target, description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, revisions: [], mapPos: {}, items, screens });
const NAMES = ['備品番号', '備品名', '分類', 'メーカー', '型番', '購入日', '購入金額', '保管場所', '貸出状態', '申請者', '申請日', '貸出開始日', '返却予定日', '利用目的', '利用場所', '承認者', '承認日', '承認コメント', '返却日', '返却時の状態', '破損の有無', '修理依頼日', '修理費用', '点検担当者', '点検日', '備考'];
function lendDesign() {
  const items = NAMES.map((n, i) => item(`i${i}`, n, /日$/.test(n) ? 'date' : /金額|費用/.test(n) ? 'number' : 'text1'));
  const [e1, e2] = [item('ie1', ''), item('ie2', '項目名')];
  items.push(item('iu1', '廃棄予定日', 'date'), item('iu2', '保険証券番号'), e1, e2);
  const F = (from, end) => items.slice(from, end).map((it, k) => field(`p${from + k}`, it, k + 1, 32 + (k % 3) * 320, 128 + Math.floor(k / 3) * 88));
  return design('d-lend', '備品貸出管理', 'claude', items, [
    scr('s1', '備品の一覧', [part('b1', 'button', 1000, 72, '新規申請', to('s2')), part('l1', 'link', 32, 72, '使い方を見る', move()), part('b2', 'button', 800, 72, 'CSV を出力する', move()), ...F(0, 3)]),
    scr('s2', '貸出の申請', [...F(9, 15), part('b3', 'button', 32, 680, '申請する', to('s3')), part('b4', 'button', 240, 680, '下書きを保存する', move())]),
    scr('s3', '申請の詳細', [...F(3, 9), field('pe2', e2, 7, 32, 400), part('b5', 'button', 32, 680, '承認の画面へ', to('s4'))]),
    scr('s4', '申請の承認', [...F(15, 18), part('b7', 'button', 32, 680, '承認する', to('s1')), part('b8', 'button', 240, 680, '差し戻す', move())]),
    scr('s5', '返却の登録', [...F(18, 23), field('pe1', e1, 6, 32, 400), part('b9', 'button', 32, 680, '返却を登録する', move())]),
    scr('s6', '点検の記録', [...F(23, 26), part('t1', 'tabs', 32, 400, 'タブ', { tabs: ['記録', '写真', '修理の履歴'], current: '記録', tabTargets: [null, { designId: '', screenId: 's1' }, null] }, { w: 600 }), part('b10', 'button', 32, 680, '記録する', to('s1'))]),
  ]);
}
// 画面種別が原因の行・URL の空欄・長い名前
const kindDesign = () => design('d-kind', '会議室の予約', 'kintone', [item('ik', '利用目的')], [
  scr('k1', '予約の一覧', [part('kb', 'button', 800, 80, '社外の人が利用する時の手続きと、鍵の受け渡しの方法と、飲食の可否と、駐車場の利用の申し込みの方法と、機材の貸し出しの条件を、総務の担当者に電話で確認してから申し込むための案内の一覧を別のウィンドウで表示するボタン', move(), { w: 400 }), part('ku', 'button', 800, 160, '利用規程を開く', move({ to: 'url' }))]),
  scr('k2', '申込フォーム', [field('kp', { id: 'ik', type: 'text1' }, 1, 32, 80)]),
]);

const active = (page) => page.evaluate(() => ({ ...document.activeElement.dataset, id: document.activeElement.id, value: document.activeElement.value }));
const savedOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mockimagemaker.v1')).designs.find((d) => d.id === 'd-lend').description);
const saveText = (page) => page.$eval('#save-state', (e) => e.textContent.trim());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 設定漏れ 10 個を、一覧に戻らずに直す。行を開いた時にフォーカスのある欄を使う
async function fixTen(page, snap, check, w) {
  await page.evaluate(() => window.__test__.openDesign('d-lend'));
  let ops = 0;
  const click = async (sel) => { await page.click(sel); ops += 1; };
  const pick = async (value, sel = null) => { const h = sel ? await page.$(sel) : (await page.evaluateHandle(() => document.activeElement)).asElement(); await h.select(value); ops += 2; };
  await click('#tb-check');
  const total = (await page.$$('.ck-row')).length;
  await click('.ck-row');
  const seen = [];
  const TARGETS = { l1: 's6', b2: 's6', b4: 's1', b8: 's2', b9: 's1' };
  for (let i = 0; i < total; i += 1) {
    const at = await page.evaluate(() => { const { partId, itemId, panel } = window.__test__.ui; return panel === 'items' ? itemId : partId; });
    const f = await active(page);
    seen.push([at, f.pf || f.mt || f.id, f.i || '']);
    if (TARGETS[at]) { await pick('screen'); await pick(TARGETS[at], '#side-settings [data-pf="props.screenId"]'); }
    else if (at === 't1') { await pick('s5'); await snap('点検の指摘_タブの行を開いて直した後'); }
    else if (at === 'iu1' || at === 'iu2') { await click('#db-view tr.sel .del-x'); await wait(100); const ok = await page.$('.modal [data-dlg="ok"]'); if (ok) { await ok.click(); ops += 1; } }
    else { await page.keyboard.type(at === 'pe1' ? '清掃の記録' : '耐用年数'); ops += 1; }
    if (i < total - 1) await click('#ck-next');
  }
  await click('#ck-back');
  const end = await page.evaluate(() => ({ title: document.querySelector('.ck-title').textContent, tabs: window.__test__.currentDesign().screens[5].parts.find((p) => p.id === 't1').props.tabTargets.map((x) => x && x.screenId) }));
  check(total === 10 && end.title === '点検結果 0 件' && JSON.stringify(end.tabs) === '[null,"s1","s5"]', `${w}: 設定漏れ 10 個を、一覧に戻らずに全部直せる（タブは、漏れているタブだけを直す）`, { ops, ...end, seen });
  check(ops <= 42, `${w}: 設定漏れ 10 個を直す操作の数が、v2.1.0 の 42 回以下`, ops);
}

// 区分を全部閉じてから行を押しても、直す欄が見えて、フォーカスがある
async function checkClosedFolds(page, snap, check, w) {
  const folds = await page.evaluate(() => {
    const T = window.__test__;
    T.runCommand('endCheck');
    T.store.commit((s) => { const d = s.designs.find((x) => x.id === 'd-lend'); d.screens[0].parts.find((p) => p.id === 'l1').props.to = ''; d.items.find((x) => x.id === 'ie2').name = '項目名'; });
    [['s1', 'l1'], ['s3', 'pe2']].forEach(([s, p]) => { T.openScreen(s); T.selectPart(p); [...document.querySelectorAll('#side-settings details[open]')].map((f) => f.dataset.foldKey).forEach((k) => T.runCommand('toggleSettingFold', k)); });
    return JSON.stringify(T.panelPrefs.folds);
  });
  await page.click('#tb-check');
  const look = async (name) => { const list = await page.$$('.ck-row'); await list[(await page.$$eval('.ck-row b', (l) => l.map((e) => e.textContent))).findIndex((x) => x.includes(name))].click(); return page.evaluate(() => { const e = document.activeElement, [r, b] = [e, document.querySelector('#side-settings')].map((x) => x.getBoundingClientRect()); return { pf: e.dataset.pf, shown: e.checkVisibility() && r.top >= b.top && r.bottom <= b.bottom, page: [scrollY, document.documentElement.scrollTop, document.querySelector('.ui-top').getBoundingClientRect().top] }; }); };
  const link = await look('使い方を見る');
  await snap('点検の指摘_閉じた区分の行を開いた後');
  await page.click('#ck-back');
  const name = await look('テキスト');
  const after = await page.evaluate(() => JSON.stringify(window.__test__.panelPrefs.folds));
  check(link.pf === 'props.to' && link.shown && name.pf === 'label' && name.shown && after === folds && link.page.every((v) => v === 0), `${w}: 区分を閉じていても、行を押すと、直す欄が見えてフォーカスがある。開閉の記録は変わらない`, { link, name });
}

// 画面種別が原因の行・URL の空欄・長い名前の行の表示と、キーで押した時のフォーカス
async function checkRowTexts(page, snap, check, w) {
  await page.evaluate(() => { window.__test__.runCommand('endCheck'); window.__test__.openDesign('d-kind'); document.querySelector('#tb-check').focus(); });
  await page.keyboard.press('Enter');
  const m = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.ck-row')];
    const long = rows.find((r) => r.textContent.includes('社外の人'));
    return { first: document.activeElement === rows[0], lines: Math.round(long.querySelector('b').getBoundingClientRect().height / parseFloat(getComputedStyle(long.querySelector('b')).lineHeight || 20)), high: long.offsetHeight, title: long.title.includes('別のウィンドウで表示するボタン'), texts: rows.map((r) => r.innerText.replace(/\n+/g, ' / ').slice(-130)) };
  });
  await snap('点検の指摘_画面種別とURLと長い名前の行');
  check(m.first, `${w}: ［点検］をキーで押すと、一覧の先頭の行へフォーカスが移る`);
  check(m.high <= 130 && m.title, `${w}: 長い名前は 2 行で省略し、吹き出しに全文がある`, { high: m.high, lines: m.lines });
  check(m.texts.some((x) => /既にある時は、その画面の画面種別を.*判定できない画面: 「申込フォーム」/.test(x)) && m.texts.some((x) => x.includes('URL が空欄です。 / URL を入力します。')), `${w}: 画面種別と URL の空欄の行の文`, m.texts);
}

// 入力中の文字の保存。欄を離れずに待つ・変換中に待つ・AI の変更と重なる
async function checkTyping(page, snap, check, w) {
  await page.evaluate(() => { const T = window.__test__; T.goHome(); T.openDesign('d-lend'); T.actions.updateDesignInfo('d-lend', { description: '' }); const d = document.querySelector('#side-settings [data-field="design-desc"]').closest('details'); if (d && !d.open) T.runCommand('toggleSettingFold', d.dataset.foldKey); });
  const undo = await page.evaluate(() => window.__test__.store.undoStack.length);
  const desc = '#side-settings [data-field="design-desc"]';
  await page.click(desc);
  await page.keyboard.type('備品の貸出を記録する。');
  const typing = await saveText(page);
  await snap('保存状態表示_入力中');
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');
  await wait(1400);
  const cursor = () => page.evaluate(() => { const e = document.activeElement; return [e.dataset.field, e.selectionStart, e.selectionEnd, window.__test__.store.undoStack.length]; });
  const first = { typing, after: await saveText(page), saved: await savedOf(page), at: await cursor() };
  check(typing === '入力中' && /^保存済み/.test(first.after) && first.saved === '備品の貸出を記録する。' && JSON.stringify(first.at) === JSON.stringify(['design-desc', 7, 7, undo]), `${w}: 入力が止まると、欄を離れずに保存する。カーソルの位置と履歴は変わらない`, first);
  // 変換中に 1.4 秒待っても、変換を続けられる
  const cdp = await page.createCDPSession();
  await cdp.send('Input.imeSetComposition', { text: 'へんきゃく', selectionStart: 5, selectionEnd: 5 });
  await wait(1400);
  const mid = { saved: await savedOf(page), text: await saveText(page), ime: await page.evaluate(() => window.__test__.imeComposing()) };
  await cdp.send('Input.imeSetComposition', { text: '返却', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '返却' });
  await wait(1400);
  const done = { value: (await active(page)).value, saved: await savedOf(page), text: await saveText(page) };
  check(mid.saved === '備品の貸出を記録する。' && mid.text === '入力中' && mid.ime && done.value === '備品の貸出を記返却録する。' && done.saved === done.value && /^保存済み/.test(done.text), `${w}: 変換中は保存せず、変換も途切れない。確定してから保存する`, { mid, done });
  // 本物の Ctrl+Z は、今までと同じく欄の中の文字だけを戻す
  await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
  const z = { value: (await active(page)).value, undo: (await cursor())[3] };
  check(z.value !== done.value && z.undo === undo, `${w}: 保存した後の Ctrl+Z は、欄の中の文字を戻す（画面設計の履歴は使わない）`, z);
  // 点検結果の描き直しと、AI の変更（同じ画面設計）と重なる
  await page.click(desc);
  await page.keyboard.type('追記');
  const typed = (await active(page)).value;
  const ai = await page.evaluate(() => window.__test__.aiDispatch('edit_items', { design: 'd-lend', ops: [{ op: 'add', name: '管理部署', type: 'text1' }] }, { session: 's', client: 'claude-code' }).then((r) => r.ok));
  await page.keyboard.type('の続き');
  await wait(1400);
  const last = { ok: ai, at: await active(page), saved: await savedOf(page) };
  check(ai && last.at.field === 'design-desc' && last.at.value.length === typed.length + 3 && last.saved === last.at.value, `${w}: 入力中に AI が同じ画面設計を変更しても、文字と入力の続きが残る`, { typed, ...last });
}

// スイムレーン図の図の上の文字の欄に入力中に、AI の変更と Ctrl＋ホイールの拡大が重なっても、続けて入力できる
async function checkTypingOnFigure(page, snap, check, w) {
  const id = await page.evaluate(() => {
    const T = window.__test__;
    const y = T.store.state.systems.find((x) => x.swimlane.steps.length);
    T.openSystem(y.id, { panel: 'swimlane' });
    T.openSwimEditor('step', y.swimlane.steps[0].id);
    return y.id;
  });
  const count = () => page.evaluate((x) => window.__test__.store.state.systems.find((y) => y.id === x).swimlane.steps.length, id);
  const before = await count();
  await page.keyboard.type('申請書を');
  const ok = await page.evaluate((x) => window.__test__.aiDispatch('update_system', { system: x, description: '出張の申請から精算まで' }, { session: 's', client: 'claude-code' }).then((r) => r.ok), id);
  await page.keyboard.type('確認すると');
  await page.keyboard.press('Backspace');
  const zoomOf = () => page.$eval('#sys-swim .swim-inner', (e) => Math.round(e.getBoundingClientRect().width));
  const width = await zoomOf();
  const box = await (await page.$('#sys-swim')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down('Control'); await page.mouse.wheel({ deltaY: -100 }); await page.keyboard.up('Control');
  await wait(200);
  const zoomed = await zoomOf() !== width;
  await page.keyboard.type('。');
  const typed = await page.evaluate(() => (document.activeElement.matches('.swim-edit') ? document.activeElement.value : null));
  await wait(1400);
  const saved = await page.evaluate((x) => JSON.parse(localStorage.getItem('mockimagemaker.v1')).systems.find((y) => y.id === x).swimlane.steps[0].text, id);
  check(ok && zoomed && typed === '申請書を確認する。' && saved === typed && await count() === before, `${w}: 図の上の文字の欄に入力中に、AI の変更と Ctrl＋ホイールの拡大が重なっても、続けて入力でき、工程は消えない`, { typed, saved, zoomed });
  await page.keyboard.press('Escape');
}

// 全体検索のマウス操作: 検索欄のクリック・行のクリック・業務フロー図の行
async function checkSearchMouse(page, snap, check, w) {
  await page.evaluate(() => { window.__test__.goHome(); window.__test__.openDesign('d-lend'); });
  await page.click('.ui-search');
  const opened = (await active(page)).id;
  await page.keyboard.type('返却 登録');
  await snap('全体検索_語を2つ入力した結果');
  const rows = await page.$$eval('.gs-row b', (l) => l.map((e) => e.textContent));
  const clickRow = async (name) => { const list = await page.$$eval('.gs-row', (l) => l.map((e) => e.innerText)); const i = list.findIndex((x) => x.includes(name)); if (i < 0) return false; const b = await (await page.$$('.gs-row'))[i].boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForFunction(() => !document.querySelector('#gs-input')); return true; };
  await clickRow('返却を登録する');
  const part1 = await page.evaluate(() => window.__test__.ui.partId);
  check(opened === 'gs-input' && rows.includes('返却を登録する') && part1 === 'b9', `${w}: 検索欄をマウスで押して開き、行をマウスで押すと、そのアイテムを選ぶ`, { rows, part1 });
  const flow = await page.evaluate(() => window.__test__.store.state.bizFlows[0]);
  await page.click('.ui-search');
  await page.keyboard.type(flow.name);
  const kind = await page.$eval('.gs-row .gs-kind', (e) => e.textContent);
  await clickRow(flow.name);
  const at = await page.evaluate(() => ({ view: window.__test__.ui.view, id: window.__test__.ui.systemId, title: document.querySelector('#sys-title').textContent }));
  check(kind === '業務フロー図' && at.view === 'system' && at.id === flow.id, `${w}: 業務フロー図の行をマウスで押すと、その業務フロー図を開く`, { kind, ...at });
  await page.evaluate(() => window.__test__.goHome());
  await page.click('.home-side .ui-search');
  await page.keyboard.type('返却');
  const heads = await page.$$eval('.gs-head', (l) => l.map((e) => e.textContent));
  await snap('全体検索_最初の画面からの結果');
  check(heads.every((h) => !h.includes('ほかの')) && heads.some((h) => h.startsWith('画面設計')), `${w}: 最初の画面では、見出しを「画面設計」にする`, heads);
  await page.keyboard.press('Escape');
}

// 行を開いた後の帯の 3 つのボタンが、右のパネルの幅 320 と 400、残り 10 件と 100 件以上のどちらでも全部見えて、文字が 1 行に収まる
async function checkBackBar(page, snap, check, w) {
  const open = (count) => page.evaluate((n) => {
    const T = window.__test__;
    if (T.ui.view === 'editor') T.goHome();
    T.store.commit((st) => {
      const d = st.designs.find((x) => x.id === 'd-kind');
      d.items = [];
      d.screens = [{ ...d.screens[0], height: 2400, parts: Array.from({ length: n }, (_, i) => ({ ...d.screens[0].parts[0], id: `m${i}`, label: `案内 ${i + 1}`, w: 90, x: 24 + (i % 10) * 100, y: 80 + Math.floor(i / 10) * 60, props: { ...d.screens[0].parts[0].props, to: '' } })) }];
    });
    T.openDesign('d-kind');
  }, count);
  for (const [count, width] of [[9, 320], [9, 400], [123, 320], [123, 400]]) {
    await open(count);
    await page.evaluate((v) => window.__test__.setSideWidth(v), width);
    await page.click('#tb-check');
    const rows = (await page.$$('.ck-row')).length; // 画面種別の漏れの行も入る
    await page.click('.ck-row');
    const m = await page.evaluate(() => {
      const box = document.querySelector('#side-check'), b = box.getBoundingClientRect(), panel = document.querySelector('#side-panel').getBoundingClientRect();
      const one = (e) => {
        const r = e.getBoundingClientRect();
        const t = document.createRange(); t.selectNodeContents(e); const x = t.getBoundingClientRect();
        const hit = [r.left + 2, r.right - 2].every((px) => e.contains(document.elementFromPoint(px, r.top + r.height / 2)));
        return { left: Math.round(r.left - panel.left), right: Math.round(r.right - panel.left), high: r.height, text: Math.round(x.width), ok: hit && r.right <= b.right && r.left >= b.left && x.left >= r.left && x.right <= r.right && (e.matches('.ck-x') || x.height <= 24) };
      };
      return { panel: Math.round(panel.width), over: box.scrollWidth - box.clientWidth, high: box.offsetHeight, back: one(box.querySelector('#ck-back')), next: one(box.querySelector('#ck-next')), close: one(box.querySelector('.ck-x')), label: box.querySelector('#ck-back').textContent };
    });
    if (count === 123) await snap(`点検の指摘_戻るボタンの行_パネル幅${width}`);
    check(m.panel === width && m.over <= 0 && m.back.ok && m.next.ok && m.close.ok && rows >= count && m.label.includes(`残り ${rows} 件`), `${w}: 右のパネルの幅 ${width}・残り ${rows} 件で、［点検結果へ戻る］［次の結果を開く］✕ が全部見えて、文字が 1 行に収まる`, m);
    await page.click('#side-check .ck-x');
    check(await page.evaluate(() => window.__test__.ui.check === null), `${w}: 幅 ${width}・残り ${rows} 件で、✕ をマウスで押すと点検を終える`);
  }
  await page.evaluate(() => window.__test__.setSideWidth(320));
}

module.exports = { lendDesign, kindDesign, async run(page, snap, check, w) { for (const f of [fixTen, checkClosedFolds, checkRowTexts, checkTyping, checkTypingOnFigure, checkSearchMouse, checkBackBar]) await f(page, snap, check, w); } };
