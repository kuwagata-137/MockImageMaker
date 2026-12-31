// T2: 設定漏れ 10 個を直す
// 開始: 画面設計「備品貸出管理」（画面 6・項目 30・設定漏れ 10）の編集の画面。完了: 画面設計点検の一覧が「点検結果 0 件」。
// データ: data/T2_state.json（tools/shoot-app-check-fix.js の lendDesign と同じ内容を保存したもの。v2.2.0 段階 4 の監査と同じ形）
// 設定漏れ 10 個: 移動先のないボタン・リンク 5（使い方を見る・CSV を出力する・下書きを保存する・差し戻す・返却を登録する）、
//   移動先のないタブ 1（修理の履歴）、画面に置いていない項目 2（廃棄予定日・保険証券番号）、名前のない項目 2（返却の登録の項目・申請の詳細の項目）
// 使い方: node t2.js
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib');
const { wait } = lib;

const DATA = path.join(lib.HERE, 'data', 'T2_state.json');
function startState() {
  if (!fs.existsSync(DATA)) {
    const { lendDesign } = require(path.join(lib.ROOT, 'tools', 'shoot-app-check-fix.js'));
    fs.mkdirSync(path.dirname(DATA), { recursive: true });
    fs.writeFileSync(DATA, JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [lendDesign()] }, null, 1));
  }
  return JSON.parse(fs.readFileSync(DATA, 'utf8'));
}
// 直し方: ボタンとリンクは移動先の画面、タブは移動先の画面、置いていない項目は削除、名前のない項目は名前
const TARGETS = { l1: ['s6', '点検の記録'], b2: ['s6', '点検の記録'], b4: ['s1', '備品の一覧'], b8: ['s2', '貸出の申請'], b9: ['s1', '備品の一覧'] };
const NAMES = { pe1: '清掃の記録', pe2: '耐用年数' };

async function run(browser) {
  const page = await lib.openPage(browser, startState());
  const R = lib.recorder(page, 'T2');
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  await T(() => window.__test__.openDesign('d-lend'));
  await wait(300);
  await R.shot('T2_00_開始.png');
  await R.click('#tb-check', 'ツールバーの［点検］を押す');
  await wait(200);
  await R.shot('T2_01_点検結果の一覧.png');
  const total = (await page.$$('.ck-row')).length;
  const title0 = await page.$eval('.ck-title', (e) => e.textContent);
  await R.click('.ck-row', '点検結果の 1 行目を押して、その場所を開く');
  const seen = [];
  for (let i = 0; i < total; i += 1) {
    await wait(120);
    const at = await T(() => { const { partId, itemId, panel } = window.__test__.ui; return panel === 'items' ? itemId : partId; });
    const f = await T(() => { const e = document.activeElement; return { pf: e.dataset.pf, mt: e.dataset.mt, id: e.id, tag: e.tagName, value: e.value, s: e.selectionStart, e: e.selectionEnd }; });
    seen.push([at, f.pf || f.mt || f.id || f.tag]);
    const focused = async () => (await page.evaluateHandle(() => document.activeElement)).asElement();
    if (TARGETS[at]) {
      await R.select(await focused(), 'screen', `右のパネルの［移動先］（フォーカスがある）で「画面」を選ぶ`);
      await R.select('#side-settings [data-pf="props.screenId"]', TARGETS[at][0], `その下に表示された［画面］で「${TARGETS[at][1]}の画面」を選ぶ`);
    } else if (at === 't1') {
      await R.select(await focused(), 's5', 'タブ「修理の履歴」の移動先（フォーカスがある）で「返却の登録の画面」を選ぶ');
      await R.shot('T2_02_タブの行を開いて直した後.png');
    } else if (at === 'iu1' || at === 'iu2') {
      await R.click('#db-view tr.sel .del-x', '項目一覧の選ばれた行の右の ✕ を押して、置いていない項目を削除する');
      await wait(150);
      if (await page.$('.modal [data-dlg="ok"]')) { if (at === 'iu1') await R.shot('T2_03_項目の削除の確認.png'); await R.click('.modal [data-dlg="ok"]', '確認のウィンドウの肯定のボタンを押す'); }
    } else if (NAMES[at]) {
      if (!(f.pf === 'label' && f.s === 0 && f.e === f.value.length)) throw new Error('項目名の欄が選ばれていない ' + JSON.stringify(f));
      await R.type(NAMES[at], '項目名の欄（フォーカスがあり、最初の値が選ばれている）に入力する');
    } else throw new Error('知らない行 ' + at);
    if (i < total - 1) await R.click('#ck-next', '右のパネルの上の［次の結果を開く］を押す');
  }
  await R.click('#ck-back', '［点検結果へ戻る］を押して、一覧に戻る');
  await wait(200);
  await R.shot('T2_04_完了.png');
  const end = await T(() => ({ title: document.querySelector('.ck-title').textContent, tabs: window.__test__.currentDesign().screens[5].parts.find((p) => p.id === 't1').props.tabTargets.map((x) => x && x.screenId) }));
  const ok = total === 10 && end.title === '点検結果 0 件';
  console.log(ok ? 'OK' : 'NG', 'T2 完了の状態', JSON.stringify({ title0, total, end, seen }));
  R.save({ ok, title0, total, end, seen });
  await page.close();
  return R;
}
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
