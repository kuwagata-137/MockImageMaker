// T1: 15 個のアイテムを置いて設定する
// 開始: 画面設計「備品購入申請」（kintone の見た目・白紙の画面 1 つ）の編集の画面。
// 完了: 15 個のアイテムが決めた位置にあり、名前 15 個と必須 6 個が設定されている。
// 使い方: node t1.js   （MIM_CHROME_PROFILE を自分のフォルダに向ける）
// 手順 A = アイテム一覧を固定してから置く（最短）。手順 B = 固定しない（初めての人が通る手順）。
'use strict';
const lib = require('./lib');
const { wait } = lib;

// 種類・x・y・名前・必須。左の列（x=32）の 6 個が必須
const ROW = (i) => 112 + i * 88;
const ITEMS = [
  ['heading', 32, 88, '申請内容', false],
  ['text1', 32, ROW(0), '件名', true], ['dropdown', 472, ROW(0), '部署', false],
  ['date', 32, ROW(1), '申請日', true], ['date', 472, ROW(1), '希望納期', false],
  ['user', 32, ROW(2), '申請者', true], ['text1', 472, ROW(2), '購入先', false],
  ['text1', 32, ROW(3), '品名', true], ['number', 472, ROW(3), '単価', false],
  ['number', 32, ROW(4), '数量', true], ['calc', 472, ROW(4), '金額', false],
  ['text2', 32, ROW(5), '購入理由', true], ['file', 472, ROW(5), '見積書', false],
  ['button', 32, 696, '申請する', false], ['button', 200, 696, 'キャンセル', false],
];
const TYPE_NAMES = { heading: '見出し', text1: 'テキスト（1行）', dropdown: 'ドロップダウン', date: '日付', user: 'ユーザー選択', number: '数値', calc: '自動計算', text2: 'テキスト（複数行）', file: '添付ファイル', button: 'ボタン' };
const HOVER_MS = 260;

const startState = () => ({
  schemaVersion: 1, settings: { customTargets: [] },
  designs: [{ id: 'd-t1', name: '備品購入申請', target: 'kintone', look: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, revisions: [],
    screens: [{ id: 's-t1', name: '申請の入力', device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] }] }],
});

async function one(browser, pin) {
  const page = await lib.openPage(browser, startState());
  const R = lib.recorder(page, pin ? 'T1' : 'T1_固定しない');
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  const tag = pin ? 'T1' : 'T1固定しない';
  await T(() => window.__test__.openDesign('d-t1'));
  await wait(300);
  if (pin) await R.shot('T1_00_開始.png');
  const shown = (s) => T((sel) => { const e = document.querySelector(sel); return !!e && e.getClientRects().length > 0; }, s);
  const pointOf = (x, y) => T(([px, py]) => { const r = document.querySelector('#stage .screen').getBoundingClientRect(), z = window.__test__.ui.zoom; return [r.left + px * z + 8, r.top + py * z + 8]; }, [x, y]);
  const count = () => T(() => window.__test__.currentScreen().parts.length);
  let hoverFail = 0;
  const name = async (label, what) => {
    // 置いた直後は、右のパネルにそのアイテムの設定が表示されている。フォーカスは名前の欄にない
    const sel = '#side-settings [data-pf="label"]';
    await R.click(sel, `右のパネルの${what}の欄をトリプルクリックして、最初の値を全部選ぶ（文字の上のドラッグでも同じ）`, { count: 3 });
    const st = await T(() => { const e = document.activeElement; return [e.dataset.pf, e.value, e.selectionStart, e.selectionEnd]; });
    if (st[0] !== 'label' || !(st[2] === 0 && st[3] === st[1].length)) throw new Error('名前の欄の文字を全部選べていない ' + JSON.stringify(st));
    await R.type(label, `${what}を入力する`);
  };
  await R.click('[data-action="toggle-item-list"]', '左の［アイテム］を押して、アイテム一覧を開く');
  if (pin) { await R.click('#pal-pin', 'アイテム一覧の右上のピンを押して、一覧を固定する'); await wait(300); await R.shot('T1_01_一覧を固定した後.png'); }
  console.log(tag, '倍率', await T(() => window.__test__.ui.zoom));
  for (const [type, x, y, label] of ITEMS) {
    if (!(await shown('#pal-panel'))) {
      if (await shown('#pal-edge')) {
        // 細い帯にマウスを重ねる（操作数に数えない）。入力欄にフォーカスがある間は開かない
        const [ex, ey] = await R.center('#pal-edge');
        await page.mouse.move(ex + 300, ey); await page.mouse.move(ex, ey, { steps: 4 });
        await wait(HOVER_MS);
        if (!(await shown('#pal-panel'))) { hoverFail += 1; if (!pin && hoverFail === 2) await R.shot('B2_帯に重ねても一覧が開かない.png'); }
      }
      if (!(await shown('#pal-panel'))) await R.click('[data-action="toggle-item-list"]', '一覧が閉じているので、左の［アイテム］を押して開き直す（帯に重ねても、名前の欄にフォーカスがあるため開かない）');
    }
    const n0 = await count();
    const from = await R.center(`.pal-btn[data-type="${type}"]`);
    if (!(await R.hit(`.pal-btn[data-type="${type}"]`))) throw new Error('一覧のボタンが隠れている ' + type);
    const to = await pointOf(x, y);
    await R.drag(from, to, `アイテム一覧の「${TYPE_NAMES[type]}」を、画面の (${x}, ${y}) へドラッグして置く`);
    if ((await count()) !== n0 + 1) throw new Error(`置けなかった ${type} ${x},${y}`);
    await name(label, type === 'heading' ? '見出しの文字' : type === 'button' ? 'ボタンの文字' : '項目名');
  }
  if (pin) await R.shot('T1_02_15個を置いて名前を付けた後.png');
  // 必須の 6 個（左の列）を、何もない所からのドラッグで囲んで選ぶ
  const a = await pointOf(8, ROW(0) - 8), b = await pointOf(448, ROW(5) + 136);
  await R.drag([a[0] - 8, a[1] - 8], [b[0] - 8, b[1] - 8], '左の列の 6 個を、画面の何もない所からドラッグして囲んで選ぶ');
  await wait(200);
  const selN = await T(() => window.__test__.ui.sel.length);
  if (selN !== 6) throw new Error('囲んで選んだ数が 6 でない: ' + selN);
  const fold = await T(() => { const c = document.querySelector('#side-settings [data-bulk="required"]'); const d = c && c.closest('details'); return { has: !!c, open: d ? d.open : null }; });
  if (!fold.open) await R.click('#side-settings details[data-fold-key="multiSettings"] > summary', '右のパネルの区分「設定をまとめて変更する」を開く');
  if (pin) await R.shot('T1_03_囲んで選んだ後.png');
  await R.click('#side-settings [data-bulk="required"]', '右のパネルの「設定をまとめて変更する」の［必須］をチェックする（6 個に適用）');
  await wait(200);
  if (pin) await R.shot('T1_04_完了.png');
  const end = await T(() => { const Tt = window.__test__, d = Tt.currentDesign(); return Tt.currentScreen().parts.map((p) => { const r = Tt.resolvePart(d, p); return [r.type, r.x, r.y, r.label, !!r.required]; }); });
  const ok = JSON.stringify(end) === JSON.stringify(ITEMS);
  console.log(ok ? 'OK' : 'NG', tag, '完了の状態', JSON.stringify(end));
  R.save({ ok, hoverFail, end });
  console.log(tag, '帯に重ねても一覧が開かなかった回数', hoverFail);
  await page.close();
  return R;
}
async function run(browser) { await one(browser, true); await one(browser, false); }
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
