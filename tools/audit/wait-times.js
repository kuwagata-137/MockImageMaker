// 待ち時間の計測: 画面の多い画面設計（110 画面・ボタン 約 3,500 個・線 約 2,900 本。test/flow-speed.test.js と同じ形の架空の顧客管理）で、
// 代表的な操作を本物のマウスで行い、押してから画面が描き直されるまでの時間を測る。3 秒以上を「待つ」と数える（operation-count.md の第 3 章）。
// 使い方: node wait-times.js
'use strict';
const lib = require('./lib');
const { wait } = lib;
const SCREENS = 110, MENU = 30;

async function run(browser) {
  const page = await lib.openPage(browser, null);
  const T = (fn, ...a) => page.evaluate(fn, ...a);
  await T(([SCREENS, MENU]) => {
    const A = window.__test__.actions.createDesign('顧客管理', 'kintone');
    const S = window.__test__.store;
    const first = S.state.designs.find((x) => x.id === A).screens[0].id;
    window.__test__.actions.addPart(A, first, 'button', { x: 40, y: 120 });
    S.commit((st) => {
      const d = st.designs.find((x) => x.id === A);
      const screen = JSON.parse(JSON.stringify(d.screens[0]));
      const button = screen.parts.find((p) => p.type === 'button');
      const link = (i, j, to, label) => ({ ...button, id: `p${i}_${j}`, x: 40 + (j % 8) * 150, y: 120 + Math.floor(j / 8) * 56, label, props: { ...button.props, to: 'screen', screenId: `s${to}` } });
      d.screens = Array.from({ length: SCREENS }, (_, i) => ({ ...screen, id: `s${i}`, name: `画面${i + 1}`,
        parts: [...Array.from({ length: MENU }, (__, j) => Math.floor((j * SCREENS) / MENU)).filter((to) => to !== i).map((to, j) => link(i, j, to, `メニュー${j + 1}`)),
          ...[i + 1, i + 3].filter((to) => to < SCREENS).map((to, j) => link(i, MENU + j, to, '詳細を開く'))] }));
    });
    window.__test__.goHome();
  }, [SCREENS, MENU]);
  await wait(1500);
  const R = lib.recorder(page, '待ち時間');
  const out = [];
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
  const time = async (label, fn) => { const t0 = Date.now(); await fn(); await settle(); const ms = Date.now() - t0; out.push([label, ms]); console.log(`${ms >= 3000 ? '待つ' : '    '} ${String(ms).padStart(6)} ms  ${label}`); await wait(1500); };
  await time('最初の画面のカードを押して、画面設計を開く', () => R.click('.card-open', 'カード'));
  await time('画面のボタン「メニュー1」を押して選ぶ', async () => { const h = await page.evaluateHandle(() => [...document.querySelectorAll('#stage .screen .part.pt-button .pbtn')].find((e) => e.innerText.trim() === 'メニュー1')); await R.click(h.asElement(), 'ボタン'); });
  await time('右のパネルのボタンの文字の欄に 1 文字入力する（入力から描き直しまで）', async () => { await R.click('#side-settings [data-pf="label"]', '欄'); await page.keyboard.type('あ'); });
  await time('入力が止まった後の保存（1.4 秒の待ちを含む）', async () => { await wait(1400); });
  await time('右のパネルの［移動先］の［画面］で、ほかの画面を選ぶ', () => R.select('#side-settings [data-pf="props.screenId"]', 's5', '画面'));
  await time('下の縮小画像の 2 番目の画面を押して切り替える', () => R.click('.sl-item[data-id="s1"]', '縮小画像'));
  await time('ツールバーの［元に戻す］を押す', () => R.click('#tb-undo', '元に戻す'));
  await time('ツールバーの［点検］を押す', () => R.click('#tb-check', '点検'));
  await time('点検を終了する（✕）', () => R.click('#side-check .ck-x', '✕'));
  await time('ツールバーの［出力］を押して、出力のウィンドウを開く', () => R.click('#toolbar [data-action="export"]', '出力'));
  await time('出力のウィンドウを Esc で閉じる', () => page.keyboard.press('Escape'));
  await time('ツールバーの［操作確認］を押す', () => R.click('#tb-walk', '操作確認'));
  await time('操作確認の画面でボタン「メニュー2」を押す', async () => { const h = await page.evaluateHandle(() => [...document.querySelectorAll('#walk-root .wk-page .part.pt-button .pbtn')].find((e) => e.getClientRects().length && e.innerText.trim() === 'メニュー2')); await R.click(h.asElement(), 'ボタン'); });
  await time('［操作確認を終了する］を押す', () => R.click('[data-walk="end"]', '終了'));
  await time('左の［データベースの項目］を押す', () => R.click('[data-action="open-items"]', '項目'));
  await time('左の［画面遷移図］を押す', () => R.click('[data-action="open-flow"]', '画面遷移図'));
  await time('左の［画面］を押して、画面に戻る', () => R.click('[data-action="open-screen"]', '画面'));
  await time('左の［画面遷移図］をもう一度押す（2 回目）', () => R.click('[data-action="open-flow"]', '画面遷移図'));
  await time('左の［画面］を押して、画面に戻る（2 回目）', () => R.click('[data-action="open-screen"]', '画面'));
  await time('画面のボタンを 1 個ドラッグして動かす', async () => { const h = await page.evaluateHandle(() => [...document.querySelectorAll('#stage .screen .part.pt-button .pbtn')].find((e) => e.innerText.trim() === 'メニュー3')); const c = await R.center(h.asElement()); await R.drag(c, [c[0] + 4, c[1] + 120], 'ドラッグ'); });
  await time('画面遷移図を開く（ボタンを動かした後・3 回目）', () => R.click('[data-action="open-flow"]', '画面遷移図'));
  await time('左の［画面］を押して、画面に戻る（3 回目）', () => R.click('[data-action="open-screen"]', '画面'));
  await time('［一覧へ戻る］を押す', () => R.click('#tb-home', '一覧へ戻る'));
  require('fs').writeFileSync(require('path').join(lib.OUT, '待ち時間.json'), JSON.stringify(out, null, 1));
  await page.close();
}
module.exports = run;
if (require.main === module) (async () => { const b = await lib.launch(); try { await run(b); } catch (e) { console.log('ERR', e.stack); process.exitCode = 1; } finally { await b.close(); } })();
