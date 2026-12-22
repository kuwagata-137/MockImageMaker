'use strict';
// v2.1.0 の受入検査の筋書きの追加 6（v2.1.0_開発計画.md の 14 章の B3〜B5 のキーの部分）: キーボードだけで操作確認を進められること。
//   始めた時にフォーカスが画面の欄（#wk-stage）にあり、Space で操作確認が終わらない。Esc は開いているメニューを先に閉じる（2 回目の Esc で終わる）。
//   Tab で押せる所に移り（押せる所が Tab の順に入る）、Enter で押せる。
// 試験役の判断: jsdom は Tab でフォーカスを動かさないため、Tab は「押せる所が Tab の順に入るか（tabIndex が 0 以上）」で確かめる。
// 実際に Tab を押して移る所は、撮影の台本（.devdata/scenarios/shoot-scenarios.js の「追加6」）で、Chrome で確かめる

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootSample, bootWalkHtml, settle } = require('./walk-scenario-walker');

const focusName = (w) => {
  const el = w.doc.activeElement;
  return el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}` : '（なし）';
};

for (const [target, boot] of [['kintone', bootSample], ['salesforce', bootSample], ['kintone の操作確認用 HTML', bootWalkHtml]]) {
  test(`追加 6 キー（${target}）: 始めた時のフォーカスは画面の欄。Space を押しても、操作確認は終わらない`, async (t) => {
    const w = await boot(t, target.replace(/ .*/, ''));
    assert.equal(focusName(w), 'div#wk-stage', '始めた時のフォーカス');
    await w.key(' ');
    assert.ok(w.api.walkState(), 'Space で操作確認が終わらない');
    assert.notEqual(w.here(), '（操作確認モードではない）');
  });
}

test('追加 6 キー（kintone）: Esc は、開いているメニュー（サイドメニュー・選択肢の一覧）を先に閉じ、メニューがない時に操作確認を終える', async (t) => {
  const w = await bootSample(t, 'kintone');
  const menuBtn = w.doc.querySelector('#wk-stage .wkk-head [data-wgo="menu"]');
  assert.ok(menuBtn, '共通ヘッダーの［サイドメニュー］');
  menuBtn.click();
  await settle();
  assert.ok(w.doc.querySelector('#wk-stage .wkk-menu'), 'サイドメニューを開いた');
  await w.key('Escape');
  assert.equal(w.doc.querySelector('#wk-stage .wkk-menu'), null, '1 回目の Esc でサイドメニューを閉じる');
  assert.ok(w.api.walkState(), '1 回目の Esc では終わらない');
  w.press('アプリ', '各種申請');
  w.press('ツリーの行', '看板設置申請');
  w.press('ボタン', '新規申請');
  assert.equal(w.here(), '各種申請／看板設置申請の入力');
  w.press('ドロップダウン', '設置場所');
  await settle();
  assert.ok(w.api.walkState().dd, '選択肢の一覧を開いた');
  await w.key('Escape');
  assert.ok(w.api.walkState() && !w.api.walkState().dd, 'Esc で選択肢の一覧を閉じ、操作確認は続く');
  await w.key('Escape');
  assert.equal(w.api.walkState(), null, 'メニューがない時の Esc で操作確認を終える');
});

test('追加 6 キー（Salesforce）: Esc は、クイックビューと「さらに表示」のメニューを先に閉じる', async (t) => {
  const w = await bootSample(t, 'salesforce');
  w.press('3×3 の点');
  await settle();
  assert.ok(w.doc.querySelector('#wk-stage .wsf-quick'), 'クイックビューを開いた');
  await w.key('Escape');
  assert.equal(w.doc.querySelector('#wk-stage .wsf-quick'), null, 'Esc でクイックビューを閉じる');
  assert.ok(w.api.walkState(), '操作確認は続く');
  w.press('3×3 の点');
  w.press('クイックビューのアプリ', '総合管理');
  await settle();
  w.press('さらに表示');
  await settle();
  assert.ok(w.doc.querySelector('#wk-stage .wsf-more-menu'), '「さらに表示」のメニューを開いた');
  await w.key('Escape');
  assert.equal(w.doc.querySelector('#wk-stage .wsf-more-menu'), null, 'Esc で「さらに表示」のメニューを閉じる');
  assert.ok(w.api.walkState(), '操作確認は続く');
});

test('追加 6 キー: 押せる所は Tab の順に入り、フォーカスを置いて Enter を押すと、押した時と同じく移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  const notTabbable = (root) => [...root.querySelectorAll('#wk-stage .wk-go')].filter((el) => el.tabIndex < 0 && !el.closest('.wk-hide'))
    .map((el) => el.textContent.replace(/\s+/g, ' ').trim().slice(0, 20));
  assert.deepEqual(notTabbable(w.doc), [], 'ポータルの押せる所');
  const row = w.target('アプリ', '部署予算');
  await w.key('Enter', row);
  assert.equal(w.here(), '部署予算／予算一覧', 'アプリの行で Enter');
  w.press('行', ['予算の一覧', 1]);
  assert.deepEqual(notTabbable(w.doc), [], '予算確認の押せる所（タブ・テーブルの行・リンク）');
  await w.key('Enter', w.target('タブ', '執行状況'));
  assert.equal(w.here(), '部署予算／執行状況', 'タブで Enter');
  w.press('戻る');
  await w.key('Enter', w.target('行', ['内訳', 2]));
  assert.equal(w.here(), '部署予算／内訳一覧', 'テーブルの行で Enter');
});

// ── 再検査の N3: キーボードだけで S1 を通す（検査役の改善の提案 3）──
// 試験役の判断: jsdom は Tab でフォーカスを動かさず、キーで文字も入れないため、ここでは「押す所が Tab の順に入る（tabIndex が 0 以上）」ことを確かめてから、
// その所にフォーカスを置いて Enter・矢印キーを押す。文字は欄に入れる（typeInto）。実際に Tab と文字のキーだけで進む確認は、撮影の台本の「追加7」で行う
test('再検査 N3 キーボードだけで S1: ツリーの行 →［新規申請］→ ドロップダウンを矢印キーと Enter で選ぶ → 入力 →［申請する］→ ウィンドウを Enter で確定', async (t) => {
  const w = await bootSample(t, 'kintone');
  const tabbable = (el, what) => {
    const f = el && (el.closest('[tabindex], button, input, a') || el);
    assert.ok(f && f.tabIndex >= 0, `${what}は Tab の順に入る`);
    return f;
  };
  await w.key('Enter', tabbable(w.target('アプリ', '各種申請'), 'ポータルの［アプリ］の行'));
  assert.equal(w.here(), '各種申請／申請一覧');
  await w.key('Enter', tabbable(w.target('ツリーの行', '看板設置申請'), 'ツリーの行'));
  assert.deepEqual([w.here(), w.treeOn()], ['各種申請／申請一覧', '看板設置申請'], 'Enter でツリーの行を選ぶ');
  await w.key('Enter', tabbable(w.target('ボタン', '新規申請'), 'ボタン［新規申請］'));
  assert.equal(w.here(), '各種申請／看板設置申請の入力');
  await w.key('Enter', tabbable(w.target('ドロップダウン', '設置場所'), 'ドロップダウン'));
  assert.ok(w.api.walkState().dd, 'Enter で選択肢の一覧を開く');
  const options = ['店舗の壁面', '道路沿いの土地'];
  assert.ok(options.includes(w.focusText()), `開いた時に、選択肢へフォーカスを移す（フォーカス「${w.focusText()}」）`);
  for (let n = 0; n < 3 && w.focusText() !== '道路沿いの土地'; n++) await w.key('ArrowDown');
  assert.equal(w.focusText(), '道路沿いの土地', '↓ で次の選択肢へ');
  await w.key('Enter');
  assert.ok(!w.api.walkState().dd, 'Enter で選んで、一覧を閉じる');
  assert.match(w.fieldText('設置場所'), /道路沿いの土地/, '選んだ値を表示する');
  const title = w.target('項目', '件名').querySelector('input');
  assert.ok(title && title.tabIndex >= 0, '件名の欄は Tab の順に入る');
  await w.typeInto('項目', '件名', '駅前店の看板');
  await w.key('Enter', tabbable(w.target('ボタン', '申請する'), 'ボタン［申請する］'));
  assert.ok(w.doc.querySelector('#dialog-root .modal'), '条件を選ぶウィンドウを開く');
  await w.key('Enter');
  assert.deepEqual([w.here(), w.stepOn()], ['各種申請／申請内容確認', '課長承認待ち'], 'ウィンドウを Enter で確定（初めに選んでいる条件「課長がいる」）');
});
