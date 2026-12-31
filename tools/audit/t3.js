// T3: 新しい画面設計に、一覧・追加・詳細の 3 画面を作る
// 開始: 最初の画面（データなし）。完了: 画面設計「顧客管理」に、ひな形の一覧・入力・詳細の 3 画面がある（画面種別は 一覧・追加・詳細）。
// 使い方: node t3.js   （MIM_CHROME_PROFILE を自分のフォルダに向ける）
// 手順 A = 画面に表示されている操作だけ（ひな形を押す → ［ひな形を適用する］）。手順 B = ひな形のダブルクリック（画面に表示されていない操作）を使う。
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

async function one(browser, dbl) {
  const page = await lib.openPage(browser, null);
  const R = lib.recorder(page, dbl ? 'T3_ダブルクリック' : 'T3');
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  const pick = async (tpl, name, okLabel) => {
    if (dbl) await R.click(`.modal .tpl[data-tpl="${tpl}"]`, `ひな形「${name}」をダブルクリックする`, { count: 2 });
    else {
      await R.click(`.modal .tpl[data-tpl="${tpl}"]`, `ひな形「${name}」を押して選ぶ`);
      await R.click('.modal [data-dlg="ok"]', `［${okLabel}］を押す`);
    }
    await lib.wait(300);
    if (await T(() => !!document.querySelector('.modal'))) throw new Error('ウィンドウが閉じない');
  };
  if (!dbl) await R.shot('T3_00_開始.png');
  await R.click('[data-action="new"]', '最初の画面の［新しい画面設計］を押す');
  await R.type('顧客管理', 'ウィンドウ「新しい画面設計」の名前の欄（フォーカスがある）に入力する');
  await R.click('.modal [data-dlg="ok"]', '［画面設計を作って開く］を押す');
  await lib.wait(300);
  await R.click('[data-action="choose-template"]', '白紙の画面の中央の［ひな形を選ぶ］を押す');
  await lib.wait(300);
  if (!dbl) await R.shot('T3_01_ひな形を選ぶ.png');
  await pick('list', '一覧', 'ひな形を適用する');
  for (const [tpl, name] of [['input', '入力'], ['detail', '詳細']]) {
    await R.click('.sl-add', '下の画面の一覧の［＋ 画面を追加する］を押す');
    await lib.wait(300);
    if (!dbl && tpl === 'input') await R.shot('T3_02_画面を追加する.png');
    await pick(tpl, name, '画面を追加する');
  }
  if (!dbl) await R.shot('T3_03_完了.png');
  const end = await T(() => { const d = window.__test__.currentDesign(); return { screens: d.screens.map((s) => ({ name: s.name, kind: s.kind, parts: s.parts.length })), items: d.items.map((i) => i.name), tos: d.screens.flatMap((s) => s.parts.filter((p) => p.props && 'to' in p.props).map((p) => [s.name, p.label, p.props.to, p.props.screenId])) }; });
  const ok = end.screens.length === 3 && end.screens.map((s) => s.kind).join() === 'list,add,detail' && end.screens.every((s) => s.parts >= 5);
  console.log(ok ? 'OK' : 'NG', 'T3 完了の状態', JSON.stringify(end));
  R.save({ ok, end });
  if (!dbl) fs.writeFileSync(path.join(lib.OUT, 'state-after-T3.json'), await T(() => localStorage.getItem('mockimagemaker.v1')));
  await page.close();
  return R;
}
async function run(browser) { await one(browser, false); await one(browser, true); }
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
