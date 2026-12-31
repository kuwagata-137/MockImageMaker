// 日本語の変換（CDP の Input.imeSetComposition）を使った入力の確認（v2.3.1 の A4・B1・A10）。
// 非表示の Chrome で、名前の欄と Esc を、変換中の入力で確かめる。実際の IME（人の操作）の確認の代わりにはならない。
// 使い方: node tools/audit/ime.js
'use strict';
const lib = require('./lib');
const { wait } = lib;

const startState = () => ({
  schemaVersion: 1, settings: { customTargets: [] },
  designs: [{ id: 'd-ime', name: '備品購入申請', target: 'kintone', look: 'kintone', description: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', trashedAt: null, revisions: [],
    screens: [{ id: 's-ime', name: '申請の入力', device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] }] }],
});

(async () => {
  const browser = await lib.launch();
  const out = [];
  const check = (ok, what, got) => { out.push(`${ok ? 'OK' : 'NG'} ${what}${ok ? '' : ' ' + JSON.stringify(got)}`); if (!ok) process.exitCode = 1; };
  try {
    const page = await lib.openPage(browser, startState());
    const T = (fn, ...a) => page.evaluate(fn, ...a);
    const cdp = await page.createCDPSession();
    const compose = async (kana, kanji) => {
      await cdp.send('Input.imeSetComposition', { text: kana, selectionStart: kana.length, selectionEnd: kana.length });
      await wait(150);
      await cdp.send('Input.imeSetComposition', { text: kanji, selectionStart: kanji.length, selectionEnd: kanji.length });
      await wait(150);
    };
    const commit = async (kanji) => { await cdp.send('Input.insertText', { text: kanji }); await wait(150); };
    const field = () => T(() => { const e = document.activeElement; return { pf: e.dataset.pf, value: e.value, s: e.selectionStart, e: e.selectionEnd }; });
    const part = (i) => T((n) => { const p = window.__test__.currentScreen().parts[n]; const d = window.__test__.currentDesign(); const it = p && p.itemId && (d.items || []).find((x) => x.id === p.itemId); return p ? { label: it ? it.name : p.label, type: p.type } : null; }, i);
    await T(() => window.__test__.openDesign('d-ime'));
    await wait(300);

    // A4・B1: 置いた後、名前の欄を 1 回押して、変換で入力する
    await page.click('[data-action="toggle-item-list"]');
    await wait(300);
    await page.click('#palette [data-type="text1"], .pal-btn[data-type="text1"], [data-add-type="text1"]').catch(async () => {
      const h = await page.evaluateHandle(() => [...document.querySelectorAll('#palette button, .pal button')].find((b) => /テキスト/.test(b.textContent) && /1行/.test(b.textContent)));
      await h.asElement().click();
    });
    await wait(300);
    const sel = '#side-settings [data-pf="label"]';
    await page.click(sel);
    await wait(150);
    const f0 = await field();
    check(f0.pf === 'label' && f0.s === 0 && f0.e === f0.value.length, 'A4: 名前の欄を 1 回押すと、最初の値の全部が選ばれる', f0);
    await compose('けんめい', '件名');
    const mid = await field();
    check(mid.value === '件名', 'A4: 変換中の文字が、最初の値を置き換える', mid);
    await commit('件名');
    const f1 = await field();
    check(f1.value === '件名', 'A4: 変換を確定すると、欄は「件名」になる', f1);
    await page.keyboard.press('Enter');
    await wait(200);
    const p1 = await part(0);
    check(p1 && p1.label === '件名', 'A4: Enter で、画面設計に「件名」が反映される', p1);

    // A10: 変換中の Esc は、欄の文字を戻さない。確定した後の Esc は、入力の前の値に戻す
    await page.click(sel);
    await wait(150);
    await page.keyboard.press('End');
    await compose('ついか', '追加');
    // 変換中の Esc（isComposing）。CDP では、keyCode 229 の keydown として送る
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await wait(150);
    const f2 = await field();
    check(f2.pf === 'label' && f2.value.startsWith('件名') && f2.value !== '', 'A10: 変換中のキー（keyCode 229）では、欄の文字を入力の前の値に戻さない', f2);
    await commit('追加');
    const f3 = await field();
    check(f3.value === '件名追加', 'A10: 変換を確定すると、欄は「件名追加」になる', f3);
    await page.keyboard.press('Escape');
    await wait(200);
    const f4 = await field();
    check(f4.pf === 'label' && f4.value === '件名', 'A10: 確定した後の Esc で、欄は入力の前の値「件名」に戻る', f4);
    await page.keyboard.press('Tab');
    await wait(200);
    const p2 = await part(0);
    check(p2 && p2.label === '件名', 'A10: 欄を離れても、画面設計は「件名」のまま', p2);

    console.log(out.join('\n'));
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
