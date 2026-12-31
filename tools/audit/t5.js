// T5: 3 画面の移動先を設定し、操作確認モードで通して確認する
// 開始: 画面設計「顧客管理」（ひな形の一覧・入力・詳細の 3 画面。T3 の完了の状態。data/T5_state.json）の編集の画面。画面「一覧」を開いている。
// 完了: 5 個のボタンに移動先（＋ 新規登録→入力、保存→詳細、キャンセル→一覧、編集→入力、削除→一覧）を設定し、
//       操作確認モードで 5 個のボタンを全部押して、移動先どおりに移ることと、画面一覧が「3／3」になることを確認し、操作確認を終了している。
// 使い方: node t5.js
// 手順 A = 画面のボタンを 1 個ずつ押して設定する。手順 B = ［点検］の結果の行から設定する。
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib');
const { wait } = lib;

const DATA = path.join(lib.HERE, 'data', 'T5_state.json');
// 画面・ボタンの文字・移動先の画面
const MOVES = [['一覧', '＋ 新規登録', '入力'], ['入力', '保存', '詳細'], ['入力', 'キャンセル', '一覧'], ['詳細', '編集', '入力'], ['詳細', '削除', '一覧']];

async function one(browser, viaCheck) {
  const page = await lib.openPage(browser, JSON.parse(fs.readFileSync(DATA, 'utf8')));
  const R = lib.recorder(page, viaCheck ? 'T5_点検から' : 'T5');
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  const main = !viaCheck;
  const did = await T(() => window.__test__.store.state.designs[0].id);
  await T((id) => window.__test__.openDesign(id), did);
  await wait(300);
  if (main) await R.shot('T5_00_開始.png');
  const sid = (name) => T((n) => window.__test__.currentDesign().screens.find((s) => s.name === n).id, name);
  const setTarget = async (toName, focusOnTo) => {
    const toSel = '#side-settings [data-pf="props.to"]';
    if (focusOnTo && (await T(() => document.activeElement.dataset.pf)) !== 'props.to') throw new Error('移動先の欄にフォーカスがない');
    await R.select(toSel, 'screen', '右のパネルの［移動先］で「画面」を選ぶ');
    await wait(120);
    await R.select('#side-settings [data-pf="props.screenId"]', await sid(toName), `その下に表示された［画面］で「${toName}の画面」を選ぶ`);
    await wait(120);
  };
  if (viaCheck) {
    await R.click('#tb-check', 'ツールバーの［点検］を押す');
    await wait(200);
    await R.click('.ck-row', '点検結果の 1 行目（一覧 ＞ ＋ 新規登録）を押す');
    for (let i = 0; i < MOVES.length; i += 1) {
      await wait(150);
      const label = await T(() => window.__test__.currentPart().label);
      if (label !== MOVES[i][1]) throw new Error(`行の順が違う: ${label}`);
      await setTarget(MOVES[i][2], true);
      if (i < MOVES.length - 1) await R.click('#ck-next', '［次の結果を開く］を押す');
    }
  } else {
    let now = '一覧';
    for (const [scr, label, toName] of MOVES) {
      if (scr !== now) { await R.click(`.sl-item[data-id="${await sid(scr)}"]`, `下の画面の一覧の「${scr}」を押して、画面を切り替える`); now = scr; await wait(250); }
      const h = await page.evaluateHandle((l) => [...document.querySelectorAll('#stage .screen .part.pt-button .pbtn')].find((e) => e.innerText.trim() === l), label);
      await R.click(h.asElement(), `画面のボタン「${label}」を押して選ぶ`);
      await wait(150);
      if (label === '＋ 新規登録') await R.shot('T5_01_ボタンを選んだ時の右のパネル.png');
      await setTarget(toName, false);
      if (label === '＋ 新規登録') await R.shot('T5_02_移動先を選んだ後.png');
    }
  }
  const set = await T(() => { const d = window.__test__.currentDesign(); const nm = (id) => (d.screens.find((s) => s.id === id) || {}).name; return d.screens.flatMap((s) => s.parts.filter((p) => p.type === 'button').map((p) => [s.name, p.label, nm(p.props.screenId)])); });
  if (JSON.stringify(set) !== JSON.stringify(MOVES)) throw new Error('移動先の設定が違う ' + JSON.stringify(set));
  // 操作確認
  await R.click('#tb-walk', 'ツールバーの［操作確認］を押す');
  await wait(600);
  if (main) await R.shot('T5_03_操作確認を開始した時.png');
  const where = () => T(() => { const b = document.querySelector('[data-walk="list"]'); const t = document.body.innerText.match(/画面設計「[^」]*」／ 画面「([^」]*)」/); return { screen: t && t[1], list: b && b.innerText.replace(/\s+/g, ' ') }; });
  const start = await where();
  console.log(R.ops.length, '操作確認の開始の画面', JSON.stringify(start));
  // 開始の画面から、5 個のボタンを全部通る順に押す
  const pressed = [];
  const press = async (label, expect) => {
    const h = await page.evaluateHandle((l) => [...document.querySelectorAll('#walk-root .wk-page .part.pt-button .pbtn')].find((e) => e.getClientRects().length && e.innerText.trim() === l), label);
    if (!h.asElement()) throw new Error('操作確認の画面にボタンがない: ' + label);
    await R.click(h.asElement(), `操作確認の画面で、ボタン「${label}」を押す`);
    await wait(350);
    const w = await where();
    pressed.push([label, w.screen, w.list]);
    if (w.screen !== expect) throw new Error(`「${label}」の移動先が違う: ${JSON.stringify(w)}`);
  };
  const order = { 詳細: [['編集', '入力'], ['保存', '詳細'], ['削除', '一覧'], ['＋ 新規登録', '入力'], ['キャンセル', '一覧']], 一覧: null }[start.screen];
  if (!order) throw new Error('開始の画面が想定と違う ' + JSON.stringify(start));
  for (const [label, expect] of order) await press(label, expect);
  if (main) await R.shot('T5_04_全部の画面を確認した後.png');
  const last = await where();
  await R.click('[data-walk="end"]', '上の帯の［操作確認を終了する］を押す');
  await wait(300);
  if (main) await R.shot('T5_05_完了.png');
  const ok = /3／3/.test(last.list) && pressed.length === 5 && !(await page.$('[data-walk="end"]'));
  console.log(ok ? 'OK' : 'NG', R.ops.length, 'T5 完了の状態', JSON.stringify({ set, pressed, last }));
  R.save({ ok, set, pressed, last });
  await page.close();
  return R;
}
async function run(browser) {
  if (!fs.existsSync(DATA)) { fs.mkdirSync(path.dirname(DATA), { recursive: true }); fs.copyFileSync(path.join(lib.OUT, 'state-after-T3.json'), DATA); }
  await one(browser, false); await one(browser, true);
}
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
