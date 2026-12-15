'use strict';
// v2.1.0 の受入修正: 押して何も起きない所を作らない（v2.1.0_開発計画.md の 2 章の 3「押せそうな所を押して何も起きない所は作らない」）。
// test/walk-click-through.test.js は、押せる印（data-wgo・.wk-go）の付いた所だけを押す。この試験は、印の有無を見ずに、画面の押せそうな所
// （小さなウィンドウの ✕・検索欄・タブ・ツリーの行・選択肢・ボタン・リンクの文字・表の行・タイル）を全部押し、
// 移る・帯の下で知らせる・選んだ表示が変わる・ウィンドウが開く のどれかが起きることを確かめる。
// 見本は tools/system-walk-sample-real.js（架空の業務）。範囲の全部の画面を、画面一覧の行を押して開く。
// 試験役の判断: 今選んでいるタブ・ツリーの行・ラジオボタンの選択肢は、押しても何も変わらないのが製品と同じなので、押す所から除く。
// 隠したアクションのボタン（今のステータスから実行できない操作）と、小さなウィンドウの下に重ねた画面の中も除く。
// 試験役の判断: タイル移動先のないタイル（総務の窓口の「よくある質問」）も、押せそうな所に入れる（押して何も起きない所を作らない、という 2 章の 3 のため）

const test = require('node:test');
const assert = require('node:assert/strict');
const { SAMPLE, settle, click, norm, bootSample } = require('./walk-scenario-walker');

// 押せそうな所: [名前, セレクタ, 除く条件]
const PRESSABLE = [
  ['ウィンドウの ✕', '.sc-win-x'],
  ['検索欄', '.part.pt-search .psearch'],
  ['検索のボタン', '.part.pt-search .psearch b'],
  ['タブ', '.part.pt-tabs .ptabs span', (el) => el.classList.contains('on')],
  ['ツリーの行', '.part.pt-tree .ptr-row', (el) => el.classList.contains('on')],
  ['ツリーの開閉', '.part.pt-tree .ptr-tw', (el) => !norm(el.textContent)],
  ['ラジオボタンの選択肢', '.part.pt-radio .popt', (el) => !!el.querySelector('.pmark.on')],
  ['ドロップダウン', '.part.pt-dropdown .pbox'],
  ['ボタン', '.part.pt-button .pbtn'],
  ['リンクの文字', '.part.pt-link .plink'],
  ['表の行', '.part.pt-table tr', (el) => !!el.querySelector('th')],
  ['タイル', '.part.pt-tileMenu .ptm'],
];

// 今の画面の押せそうな所 [{ name, text, el }]
function pressables(w) {
  const stage = w.stage();
  return PRESSABLE.flatMap(([name, sel, skip]) => [...stage.querySelectorAll(sel)]
    .filter((el) => !el.closest('.wk-hide, .sc-under') && !(skip && skip(el)))
    .map((el) => ({ name, text: norm(el.textContent).slice(0, 24), el })));
}

// 見本の範囲の全部の画面 [{ id, sid, label }]（見本のデータから。アプリの判定は使わない）
function sampleScreens(target) {
  const st = SAMPLE.buildRealState();
  return SAMPLE.TARGET_DESIGNS[target].flatMap((id) => {
    const d = st.designs.find((x) => x.id === id);
    return d.screens.map((s) => ({ id: d.id, sid: s.id, label: `${d.name}／${s.name}` }));
  });
}

// 操作確認モードを始め直して、画面一覧の行を押して、その画面を開く（選んだ値やステータスが前の押した所から残らないように）
function openFresh(w, target, s) {
  w.restart(target);
  w.press('画面一覧');
  w.press('画面一覧の行', [s.id, s.sid]);
  w.press('画面一覧');
  assert.equal(w.here(), s.label, '画面一覧の行で、その画面を開く');
}

// i 番目の押せそうな所を押して、何かが起きたかを返す
async function pressAndSee(w, i) {
  const { api } = w;
  const before = { at: JSON.stringify(api.walkAtOf()), trail: api.walkState().trail.length, html: w.stage().innerHTML };
  const p = pressables(w)[i];
  click(p.el);
  await settle();
  const dialog = !!w.doc.querySelector('#dialog-root .modal');
  const moved = JSON.stringify(api.walkAtOf()) !== before.at || api.walkState().trail.length !== before.trail;
  const shown = { moved, told: w.msg() !== '', changed: w.stage().innerHTML !== before.html, dialog };
  if (dialog) await w.closeDialog();
  return { p, ok: Object.values(shown).some(Boolean) };
}

for (const target of ['kintone', 'salesforce']) {
  test(`押して何も起きない所がない（${target}）: 印の有無にかかわらず、全部の画面の押せそうな所を押すと、移る・知らせる・表示が変わる・ウィンドウが開くのどれかが起きる`, async (t) => {
    const w = await bootSample(t, target);
    const silent = [];
    let pressed = 0;
    for (const s of sampleScreens(target)) {
      openFresh(w, target, s);
      const n = pressables(w).length;
      for (let i = 0; i < n; i++) {
        openFresh(w, target, s);
        const r = await pressAndSee(w, i);
        pressed += 1;
        if (!r.ok) silent.push(`${s.label} の${r.p.name}「${r.p.text}」`);
      }
    }
    assert.ok(pressed > 50, `押した数 ${pressed}`);
    assert.deepEqual(silent, [], '押して何も起きない所');
  });
}
