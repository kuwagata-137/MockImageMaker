// T4: データベースの項目を 10 個追加し、ルックアップを 1 つ設定する
// 開始: 画面設計「備品購入申請」（項目 0 個・白紙の画面 1 つ）の編集の画面。同じデータに、画面設計「仕入先マスタ」（項目: 仕入先名・電話番号・担当者名）がある。
// 完了: 項目 10 個（名前と種類が下の表のとおり）があり、「仕入先」に、ルックアップ（仕入先マスタの「仕入先名」で検索・「電話番号」→「仕入先の電話番号」へコピー）が設定されている。
// 使い方: node t4.js
'use strict';
const lib = require('./lib');
const { wait } = lib;

const ITEMS = [['text1', '件名'], ['date', '申請日'], ['user', '申請者'], ['dropdown', '部署'], ['text1', '品名'], ['number', '数量'], ['number', '単価'], ['calc', '金額'], ['text1', '仕入先の電話番号'], ['text1', '仕入先']];
const TYPE_NAMES = { text1: 'テキスト（1行）', date: '日付', user: 'ユーザー選択', dropdown: 'ドロップダウン', number: '数値', calc: '自動計算' };
const item = (id, name) => ({ id, name, type: 'text1', required: false, memo: '', props: { maxLen: '', initial: '' }, lookup: null, link: null });
const scr = (id, name) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const design = (id, name, items, s) => ({ id, name, target: 'kintone', look: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, revisions: [], items, screens: [s] });
const startState = () => ({ schemaVersion: 1, settings: { customTargets: [] }, designs: [
  design('d-t4', '備品購入申請', [], scr('s-t4', '申請の入力')),
  design('d-shiire', '仕入先マスタ', [item('i-s1', '仕入先名'), item('i-s2', '電話番号'), item('i-s3', '担当者名')], scr('s-shiire', '仕入先の一覧')),
] });

async function run(browser) {
  const page = await lib.openPage(browser, startState());
  const R = lib.recorder(page, 'T4');
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  await T(() => window.__test__.openDesign('d-t4'));
  await wait(300);
  await R.shot('T4_00_開始.png');
  await R.click('[data-action="open-items"]', '左の［データベースの項目］を押して、項目一覧を開く');
  await wait(200);
  for (const [type, name] of ITEMS) {
    await R.click('#db-view [data-action="add-item-menu"]', '項目一覧の上の［＋ 項目を追加する ▾］を押して、種類のメニューを開く');
    if (name === '件名') await R.shot('T4_01_種類のメニュー.png');
    await R.click(`.add-item-pop [data-type="${type}"]`, `メニューの「${TYPE_NAMES[type]}」を押す`);
    await wait(120);
    const f = await T(() => { const e = document.activeElement; return [e.dataset.pf, e.value, e.selectionStart, e.selectionEnd]; });
    if (!(f[0] === 'label' && f[2] === 0 && f[3] === f[1].length)) throw new Error('追加の後に、項目名の欄が選ばれていない ' + JSON.stringify(f));
    await R.type(name, '右のパネルの項目名の欄（フォーカスがあり、最初の値が選ばれている）に入力する');
  }
  await R.shot('T4_02_10個を追加した後.png');
  // 最後に追加した「仕入先」が選ばれていて、右のパネルに設定が表示されている
  await R.click('#side-settings [data-lk="on"]', '右のパネルの［ほかのデータベースから引く（ルックアップ）］をチェックする');
  await wait(150);
  await R.select('#side-settings [data-lk="db"]', 'd:d-shiire', '［ルックアップ元のデータベース］で「仕入先マスタ（kintone）」を選ぶ');
  await wait(150);
  await R.select('#side-settings [data-lk="key"]', 'i-s1', '［検索に使う元の項目］で「仕入先名」を選ぶ');
  await R.click('#side-settings [data-action="lk-add"]', '［＋ コピーする項目を追加する］を押す');
  await wait(150);
  await R.select('#side-settings [data-lk="from"][data-i="0"]', 'i-s2', 'コピーの行の左（元の項目）で「電話番号」を選ぶ');
  const toId = await T(() => window.__test__.currentDesign().items.find((i) => i.name === '仕入先の電話番号').id);
  await R.select('#side-settings [data-lk="to"][data-i="0"]', toId, 'コピーの行の右（この画面設計の項目）で「仕入先の電話番号」を選ぶ');
  await wait(1400);
  await R.shot('T4_03_完了.png');
  const end = await T(() => { const d = window.__test__.currentDesign(); const lk = d.items.find((i) => i.name === '仕入先').lookup; return { items: d.items.map((i) => [i.type, i.name]), lookup: lk && { db: lk.db.designId, key: lk.key.itemId, copies: lk.copies.map((c) => [c.from.itemId, (d.items.find((i) => i.id === c.to.itemId) || {}).name]) }, out: document.querySelector('#pf-out').innerText }; });
  const ok = JSON.stringify(end.items) === JSON.stringify(ITEMS) && JSON.stringify(end.lookup) === JSON.stringify({ db: 'd-shiire', key: 'i-s1', copies: [['i-s2', '仕入先の電話番号']] });
  console.log(ok ? 'OK' : 'NG', 'T4 完了の状態', JSON.stringify(end));
  R.save({ ok, end });
  await page.close();
  return R;
}
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
