'use strict';
// v2.3.1 の A6・C11: 使用できないボタンとメニューの行に、使用できない理由が表示されなかった（吹き出しが、使用できる時と同じ文だった）。
// 使用できない間は、吹き出し（title）を、使用できない理由と、使用する方法の文に替える。使用できる時は、元の文に戻す。
// 使用できない操作を灰色で残す決定（K30）は変えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  const sid = api.currentScreen().id;
  const tip = (sel) => { const b = $(sel); return [b.disabled, b.title]; };
  return { app, api, $, id, sid, tip };
}
const WALK = '開いている画面を、実際の業務アプリのように押して確かめます。移動先のあるボタンとリンクの文字を押すと、その画面に切り替わります。Esc で操作確認を終了します';
const off = (name) => `${name}を開いている間は、使用できません。左の［画面］を押すと、使用できます。`;

test('図と項目一覧を開いている間の［操作確認］［移動先］: 吹き出しを、使用できない理由と使用する方法に替える。画面に戻ると、元の文に戻す', async (t) => {
  const { api, tip } = await boot(t);
  assert.deepEqual(tip('#tb-walk'), [false, WALK]);
  const move = tip('#tb-move-targets')[1];
  api.runCommand('openFlow');
  assert.deepEqual(tip('#tb-walk'), [true, off('画面遷移図')]);
  assert.deepEqual(tip('#tb-move-targets'), [true, off('画面遷移図')]);
  api.runCommand('openMap');
  assert.deepEqual(tip('#tb-walk'), [true, off('関連図')]);
  api.runCommand('openProcess');
  assert.deepEqual(tip('#tb-walk'), [true, off('ステータスの流れ')]);
  assert.equal(tip('#tb-mode-hand')[0], false, '図を開いている間も使用できるボタンは、そのまま');
  api.runCommand('openItems');
  assert.deepEqual(tip('#tb-walk'), [true, off('データベースの項目')]);
  assert.deepEqual(tip('#tb-mode-hand'), [true, off('データベースの項目')]);
  assert.deepEqual(tip('#zoom-label'), [true, off('データベースの項目')]);
  api.runCommand('openScreenPanel');
  assert.deepEqual(tip('#tb-walk'), [false, WALK]);
  assert.deepEqual(tip('#tb-move-targets'), [false, move]);
});

test('［配置］のメニュー: 選んだ数が足りない間は「2 個以上選ぶと、使用できます。」（等間隔は 3 個以上）。足りると、元の文に戻す', async (t) => {
  const { api, id, sid, tip } = await boot(t);
  const ids = [40, 240, 440].map((x) => api.actions.addPart(id, sid, 'button', { x, y: 120 }));
  api.selectPart(ids[0]);
  assert.deepEqual(tip('[data-align-cmd="alignLeft"]'), [true, '2 個以上選ぶと、使用できます。']);
  assert.deepEqual(tip('[data-align-cmd^="distribute"]'), [true, '3 個以上選ぶと、使用できます。']);
  api.runCommand('selectAll');
  assert.deepEqual(tip('[data-align-cmd="alignLeft"]'), [false, '選んだものを揃えます（最初に選んだものに合わせる）']);
  assert.equal(tip('[data-align-cmd^="distribute"]')[0], false);
  api.runCommand('openFlow');
  assert.deepEqual(tip('[data-align-cmd="alignLeft"]'), [true, off('画面遷移図')]);
});

test('［編集］［画面］のメニューと、元に戻す・やり直す: 使用できない行に理由を表示する', async (t) => {
  const { api, id, sid, tip } = await boot(t);
  assert.deepEqual(tip('#tb-copy'), [true, 'アイテムか吹き出しを選ぶと、使用できます。']);
  assert.deepEqual(tip('#tb-del'), [true, 'アイテムか吹き出しを選ぶと、使用できます。']);
  assert.deepEqual(tip('#tb-paste'), [true, 'アイテムか吹き出しをコピーすると、使用できます。']);
  assert.deepEqual(tip('#tb-renumber'), [true, '番号の付いたアイテムを置くと、使用できます。']);
  assert.deepEqual(tip('#tb-del-screen'), [true, '最後の 1 つの画面は削除できません。']);
  assert.deepEqual(tip('#tb-redo'), [true, 'やり直す操作は、ありません。']);
  const pid = api.actions.addPart(id, sid, 'button', { x: 40, y: 120 });
  api.selectPart(pid);
  assert.deepEqual(tip('#tb-copy'), [false, '選んだアイテムと吹き出しをコピーします（Ctrl+C）']);
  assert.equal(tip('#tb-undo')[0], false);
  assert.equal(tip('#tb-renumber')[0], false);
  api.runCommand('undo');
  assert.deepEqual(tip('#tb-redo'), [false, 'やり直す: 取り消した操作をやり直します（Ctrl+Y）']);
});

test('画面の「…」のメニュー: 画面が 1 つの時の「前へ移動する」「後ろへ移動する」に、理由を表示する。2 つ以上の時は、端の画面の理由', async (t) => {
  const { app, api, $, id } = await boot(t);
  const menu = () => {
    $('.sl-more').click();
    const rows = Object.fromEntries([...app.document.querySelectorAll('.screen-menu button')].map((b) => [b.dataset.action, [b.disabled, b.title]]));
    $('.sl-more').click();
    return rows;
  };
  let rows = menu();
  assert.deepEqual(rows['screen-up'], [true, '画面が 1 つだけのため、移動できません。']);
  assert.deepEqual(rows['screen-down'], [true, '画面が 1 つだけのため、移動できません。']);
  assert.deepEqual(rows['screen-del'], [true, '最後の 1 つの画面は削除できません。']);
  api.actions.addScreen(id, 'blank');
  rows = menu(); // 最初の画面の「…」
  assert.deepEqual(rows['screen-up'], [true, '最初の画面のため、前へ移動できません。']);
  assert.deepEqual(rows['screen-down'], [false, '']);
  assert.deepEqual(rows['screen-del'], [false, '']);
});
