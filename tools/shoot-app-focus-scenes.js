// 欄を操作した後のフォーカスの場面（v2.2.0 段階 4 の再確認の指摘 中A・軽微B）。tools/shoot-app-focus.js から呼ぶ。
//  1. 点検の行を開き、右のパネルの［移動先］をキーで変え、続けて矢印キー・Delete を押す。画面設計か右のパネルの見出しをマウスで押した後は、矢印キーでアイテムが動く
//  2. ウィンドウの中の欄を 1 つずつ操作し、フォーカスがウィンドウの中に残る。閉じた後は、開いた欄へ戻る
//  3. 使えない名前の時の保存状態表示が、上の帯の幅が狭くても重ならない
'use strict';

const { lendDesign } = require('./shoot-app-check-fix');

const partOf = (page, id) => page.evaluate((x) => { const p = window.__test__.currentScreen().parts.find((q) => q.id === x); return p ? [p.x, p.y] : null; }, id);
const active = (page) => page.evaluate(() => { const e = document.activeElement; return e === document.body ? 'body' : e.dataset.pf || e.dataset.action || e.id || e.tagName; });
const press = async (page, keys) => { for (const k of keys) await page.keyboard.press(k); };

// 監査の証拠と同じ操作
async function checkRowThenKeys(page, check, { shot }) {
  await page.evaluate((d) => { const T = window.__test__; T.store.commit((s) => { s.designs.push(d); }); T.openDesign(d.id); }, lendDesign());
  await page.click('#tb-check');
  await page.click('.ck-row');
  const id = await page.evaluate(() => window.__test__.ui.partId);
  const at = await partOf(page, id);
  const first = await active(page);
  await press(page, ['ArrowDown']); // 選択欄の値が変わり、右のパネルを描き直す
  const second = await active(page);
  await press(page, ['ArrowDown', 'ArrowRight', 'ArrowDown', 'Delete']);
  const after = await partOf(page, id);
  await shot(page, '点検の指摘2_移動先をキーで変えた後');
  check(first === 'props.to' && second === first && JSON.stringify(after) === JSON.stringify(at), '点検の行から［移動先］をキーで変え、続けて矢印キー・Delete を押しても、フォーカスは同じ欄にあり、アイテムは動かない・消えない', { first, second, at, after });
  // 右のパネルの見出しをマウスで押した後と、画面設計のアイテムを押した後は、矢印キーで 8 ずつ動く
  await page.click('#side-settings summary');
  await press(page, ['ArrowRight']);
  const still = await partOf(page, id);
  await page.click(`#stage .part[data-part-id="${id}"]`);
  await press(page, ['ArrowRight']);
  const moved = await partOf(page, id);
  check(still[0] === at[0] + 8 && moved[0] === at[0] + 16 && await active(page) === 'body', '見出しと画面設計のアイテムをマウスで押した後は、矢印キーで 8 ずつ動く', { still, moved });
  // 文字の欄に入力中に画面設計のアイテムを押しても、右のパネルへフォーカスを戻さない
  await page.click('#side-settings [data-pf="label"]');
  await page.keyboard.type('あ');
  await page.click(`#stage .part[data-part-id="${id}"]`);
  await press(page, ['ArrowRight']);
  check((await partOf(page, id))[0] === at[0] + 24, '文字の欄に入力した後に画面設計のアイテムを押しても、矢印キーで 8 ずつ動く');
}

const DIALOGS = {
  新規作成: () => openNewDesignDialog({ systemId: window.__test__.store.state.systems[0].id }),
  システムの追加: () => openNewTargetDialog(),
  名前の変更: () => openRenameDialog(window.__test__.store.state.designs[0]),
  アプリの追加: () => openSystemDialog({ title: '確認用', okLabel: '作る', kinds: true, target: 'kintone' }),
  アプリのシステムの変更: () => openAppTargetDialog(window.__test__.store.state.systems[0]),
  画面設計の選択: () => openPickDesignsDialog(window.__test__.store.state.systems[0], 'copy'),
  アプリへの追加: () => openAddToSystemDialog(window.__test__.store.state.designs[0]),
  画面の追加: () => openAddScreenDialog(),
  項目の取り込み: () => openImportDialog(),
  改訂: () => openAddRevisionDialog(),
  改訂履歴: () => openRevisionsDialog(),
  画面設計の出力: () => openExportDialog(window.__test__.ui.designId),
  アプリ設計書の出力: () => openSystemDocDialog(window.__test__.store.state.systems[0].id),
  AIと連携: () => openAiConnectDialog(),
  AIメモリ: () => window.__test__.runCommand('openAiMemory'),
  データの保存先: () => window.__test__.runCommand('dataLocation'),
};
const FIELDS = 'select, input, textarea, button, summary, [tabindex="0"]';
// ウィンドウを開き、操作できる欄の数を返す（開かない時は -1）
async function openDialog(page, name) {
  await page.evaluate(() => {
    const T = window.__test__;
    for (let i = 0; i < 3 && document.querySelector('.modal'); i += 1) document.querySelector('.modal [data-dlg="cancel"]').click();
    T.store.state = structuredClone(window.__F.base);
    T.openDesign(T.store.state.systems[0].designIds[0]);
  });
  await page.evaluate(`void (${DIALOGS[name].toString()})()`);
  const open = await page.waitForSelector('.modal', { timeout: 3000 }).catch(() => null);
  if (!open) return -1;
  await new Promise((r) => setTimeout(r, 60));
  return page.evaluate((sel) => {
    const list = [...document.querySelectorAll(`.modal ${sel.split(', ').join(', .modal ')}`)].filter((e) => !e.disabled && e.tabIndex >= 0 && e.type !== 'file' && e.checkVisibility() && !e.closest('.modal-actions') && !(e.type === 'radio' && !e.checked));
    window.__D = list;
    return list.length;
  }, FIELDS);
}
async function checkDialogs(page, check, { operate }) {
  const lost = [];
  const skipped = [];
  let count = 0;
  for (const name of Object.keys(DIALOGS)) {
    const n = await openDialog(page, name);
    if (n < 0) { skipped.push(name); continue; }
    for (let i = 0; i < Math.min(n, 40); i += 1) {
      if (await openDialog(page, name) <= i) continue;
      const info = await page.evaluate((k) => {
        const e = window.__D[k];
        e.focus();
        return { on: document.activeElement === e, html: e.outerHTML.slice(0, 120), tag: e.tagName, type: e.type || '', options: e.tagName === 'SELECT' ? [e.selectedIndex, e.options.length] : null, text: e.matches('input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea') };
      }, i);
      if (!info.on) continue;
      await operate(page, info);
      await new Promise((r) => setTimeout(r, 40));
      count += 1;
      if (await page.evaluate(() => !!document.querySelector('.modal') && !document.querySelector('#dialog-root').contains(document.activeElement))) lost.push(`${name}: ${info.html}`);
    }
  }
  await openDialog(page, '名前の変更');
  await page.keyboard.press('Escape');
  check(!lost.length && !skipped.length, `ウィンドウの中の欄を操作しても、フォーカスがウィンドウの中に残る（ウィンドウ ${Object.keys(DIALOGS).length} 種類・欄 ${count} 個）`, { 外れ: lost.length, lost: lost.slice(0, 20), skipped });
}

async function checkRefusedName(page, check, { shot }) {
  await page.evaluate(() => window.__test__.openDesign(window.__test__.store.state.systems[0].designIds[0]));
  for (const width of [1584, 1264, 1000, 760]) {
    await page.setViewport({ width, height: 895 });
    await new Promise((r) => setTimeout(r, 100));
    await page.click('#stage .screen', { offset: { x: 3, y: 3 } }).catch(() => {});
    await page.evaluate(() => { const T = window.__test__; T.ui.sel = []; T.updateEditor(); const e = document.querySelector('#side-settings [data-field="screen-name"]'); e.focus(); e.select(); });
    await page.keyboard.press('Backspace');
    await new Promise((r) => setTimeout(r, 1200));
    const m = await page.evaluate(() => {
      const top = document.querySelector('.ui-top'), save = document.querySelector('#save-state');
      const boxes = [...top.querySelectorAll('.ui-top-l > *, .ui-top-r > *')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect()).filter((r) => r.width).sort((a, b) => a.left - b.left);
      return { text: save.textContent, title: save.title, steps: [...top.classList].filter((c) => c.startsWith('fit-')), overlap: boxes.some((r, i) => i && r.left < boxes[i - 1].right - 0.5), over: Math.round(Math.max(...boxes.map((r) => r.right)) - top.getBoundingClientRect().right) };
    });
    await shot(page, `保存状態表示_使えない名前_幅${width}`);
    check(m.text === '入力中（この名前は保存できません）' && m.title.startsWith('名前を空にはできません。') && !m.overlap && m.over <= 0, `幅 ${width}: 使えない名前の時の保存状態表示が、ほかの表示と重ならない`, m);
    await page.keyboard.press('Tab');
  }
}

module.exports = { checkRowThenKeys, checkDialogs, checkRefusedName };
