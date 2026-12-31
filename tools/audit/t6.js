// T6: 改訂して、PDF と HTML を出力する
// 開始: 画面設計「顧客管理」（ひな形の一覧・入力・詳細の 3 画面。改訂履歴なし。data/T5_state.json）の編集の画面。
// 完了: 第 1 版（改訂内容「初版を作成した」）が改訂履歴にあり、PDF（既定の設定: A4 横・全部の画面）と HTML の 2 つのファイルを保存している。
// 使い方: node t6.js
// 非表示の Chrome では、出力の窓口（window.exportAPI）を身代わりに置き換えるため、OS の保存のウィンドウは表示されない。
// デスクトップ版では保存のウィンドウで［保存］を押すため、ファイルごとに 1 回を操作数に加える（lib.js の「追加した基準」）。
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib');
const { wait } = lib;
const DATA = path.join(lib.HERE, 'data', 'T5_state.json');

async function run(browser) {
  const page = await lib.openPage(browser, JSON.parse(fs.readFileSync(DATA, 'utf8')));
  const R = lib.recorder(page, 'T6');
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  const did = await T(() => window.__test__.store.state.designs[0].id);
  await T((id) => window.__test__.openDesign(id), did);
  await wait(300);
  await R.shot('T6_00_開始.png');
  await R.click('#tb-rev-arrow', 'ツールバーの［改訂履歴］を押して、メニューを開く');
  await wait(150);
  await R.shot('T6_01_改訂履歴のメニュー.png');
  await R.click('[data-action="add-revision"]', 'メニューの［改訂する］を押す');
  await wait(300);
  const f = await T(() => document.activeElement.name);
  if (f !== 'rv-note') throw new Error('改訂内容の欄にフォーカスがない ' + f);
  await R.type('初版を作成した', 'ウィンドウ「改訂する」の改訂内容の欄（フォーカスがある）に入力する');
  await R.shot('T6_02_改訂するウィンドウ.png');
  await R.click('.modal [data-dlg="ok"]', '［改訂する］を押す');
  await wait(400);
  const waits = [];
  const out = async (kind, label) => {
    await R.click('#toolbar [data-action="export"]', 'ツールバーの［出力］を押す');
    await wait(400);
    const def = await T(() => document.querySelector('.modal .xp-kind.on').dataset.xkind);
    if (kind === 'pdf') await R.shot('T6_03_出力のウィンドウ.png');
    console.log(`出力のウィンドウを開いた時に選ばれている形式（${label} の前）:`, def);
    if (def !== kind) await R.click(`.modal .xp-kind[data-xkind="${kind}"]`, `形式の［${label}］を押す`);
    const n = await T(() => window.__xp.length);
    const t0 = Date.now();
    await R.click('.modal [data-dlg="ok"]', '［画面設計を出力…］を押す');
    await page.waitForFunction((c) => window.__xp.length > c, { timeout: 60000 }, n);
    waits.push([label, Date.now() - t0]);
    R.extra('クリック', `（デスクトップ版）OS の保存のウィンドウで［保存］を押す（${label}。この台本では表示されない）`);
    await wait(500);
  };
  await out('pdf', 'PDF');
  await R.shot('T6_04_PDFを出力した後.png');
  await out('html', 'HTML');
  await R.shot('T6_05_完了.png');
  const end = await T(() => ({ xp: window.__xp, revs: window.__test__.currentDesign().revisions.filter((r) => r.kind !== 'ai' && r.kind !== 'auto').map((r) => r.note), modal: !!document.querySelector('.modal') }));
  const ok = JSON.stringify(end.xp.map((x) => x[0])) === '["pdf","html"]' && end.revs.includes('初版を作成した') && !end.modal;
  console.log(ok ? 'OK' : 'NG', 'T6 完了の状態', JSON.stringify(end), '待ち時間(ms)', JSON.stringify(waits));
  R.save({ ok, end, waits });
  await page.close();
  return R;
}
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
