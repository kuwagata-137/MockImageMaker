'use strict';
// v2.1.0 の受入検査の筋書きの追加（v2.1.0_開発計画.md の 14 章の「追加（2026-12-15。別セッションが…）」）を、架空の業務の見本
// （tools/system-walk-sample-real-kintone-branches.js）で、押す所を 1 つずつ押して確かめる。期待値は計画の文言から手で書く。
//   1. 行移動先（条件別）（props.rowTo の並び [{ when, designId, screenId }]）: 合う行は移り、合わない行はウィンドウで選ぶ。テーブルは項目の props
//   2. タイルの tileTargets: タイルを押すと、その画面へ移る
//   3. routes の when が操作する人・条件の言葉: 合うルートがないので、ウィンドウで条件を選んで進む

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootSample, settle } = require('./walk-scenario-walker');

// 開いているウィンドウの行の、条件の文字（「移動先: …」の前）
const pickRows = (w) => [...w.doc.querySelectorAll('#dialog-root label')].map((l) => {
  const s = l.querySelector('span');
  return (s ? s.textContent : l.textContent).trim();
});
async function pressRow(w, table, n) {
  w.press('行', [table, n]);
  await settle();
}

test('追加 1 行移動先（条件別）（レコード一覧）: 欄「届の種類」の値と同じ when のルートへ移る。合うルートがない行は、ルートの when を並べたウィンドウで選ぶ', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '工事管理');
  w.press('アプリ', '工事届');
  assert.equal(w.here(), '工事届／届一覧');
  await pressRow(w, '届の一覧', 1);
  assert.equal(w.doc.querySelector('#dialog-root .modal'), null, '合う行では、ウィンドウを開かない');
  assert.equal(w.here(), '工事届／着工届確認', '着工届の行');
  w.press('戻る');
  await pressRow(w, '届の一覧', 2);
  assert.equal(w.here(), '工事届／完了届確認', '完了届の行');
  w.press('戻る');
  await pressRow(w, '届の一覧', 3);
  assert.ok(w.doc.querySelector('#dialog-root .modal'), '変更届の行（合うルートがない）では、ウィンドウを開く');
  assert.deepEqual(pickRows(w), ['着工届', '完了届']);
  await w.closeDialog();
  assert.equal(w.here(), '工事届／届一覧', 'ウィンドウを［キャンセル］で閉じると、移らない');
  await pressRow(w, '届の一覧', 3);
  await w.choose('完了届');
  assert.equal(w.here(), '工事届／完了届確認', 'ウィンドウで選んだルートへ移る');
});

test('追加 1 行移動先（条件別）（テーブル）: 項目の props.rowTo の並びで、欄「書類の種類」の値と同じ when のルートへ移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '工事届');
  await pressRow(w, '届の一覧', 1);
  assert.equal(w.here(), '工事届／着工届確認');
  await pressRow(w, '添付書類', 1);
  assert.equal(w.here(), '工事届／図面の表示', '図面の行');
  w.press('戻る');
  await pressRow(w, '添付書類', 2);
  assert.equal(w.here(), '工事届／写真の表示', '写真の行');
  w.press('リンク', '届に戻る');
  assert.equal(w.here(), '工事届／着工届確認', '「前の画面に戻る」のリンク');
  await pressRow(w, '添付書類', 3);
  assert.deepEqual(pickRows(w), ['図面', '写真'], '報告書の行（合うルートがない）は、ウィンドウで選ぶ');
  await w.choose('写真');
  assert.equal(w.here(), '工事届／写真の表示');
});

test('追加 2 タイル: タイルを押すと、props.tileTargets の画面（ほかの画面設計の画面を含む）へ移る。タイル移動先のないタイルでは移らない', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '総務');
  w.press('アプリ', '総務の窓口');
  assert.equal(w.here(), '総務の窓口／窓口メニュー');
  for (const [tile, want] of [['備品の貸出', '備品台帳／備品一覧'], ['会議室の予約', '会議室予約／予約一覧'], ['名刺の申し込み', '総務の窓口／名刺の申し込み']]) {
    w.press('タイル', tile);
    await settle();
    assert.equal(w.here(), want, `タイル「${tile}」`);
    w.press('戻る');
    assert.equal(w.here(), '総務の窓口／窓口メニュー', `タイル「${tile}」から［← 戻る］`);
  }
  w.press('タイル', 'よくある質問');
  await settle();
  assert.equal(w.here(), '総務の窓口／窓口メニュー', 'タイル移動先のないタイル');
});

test('追加 3 条件の言葉のルート: 経費の入力の［次へ］は、金額の条件を並べたウィンドウで選んで進む', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '経費精算');
  w.press('レコードを追加する');
  assert.equal(w.here(), '経費精算／経費の入力');
  w.press('ボタン', '次へ');
  await settle();
  assert.ok(w.doc.querySelector('#dialog-root .modal'), '画面で選ぶ値ではない条件なので、ウィンドウを開く');
  assert.deepEqual(pickRows(w), ['50 万円以上', '50 万円未満'], '条件の行（移動先 props.to がないので「（指定なし）」はない）');
  await w.choose('50 万円以上');
  assert.equal(w.here(), '経費精算／役員会への付議');
  w.press('戻る');
  w.press('ボタン', '次へ');
  await settle();
  await w.choose('50 万円未満');
  assert.equal(w.here(), '経費精算／経費確認');
});

test('追加 3 操作する人のルート: 経費確認の［閉じる］は、操作する人を並べたウィンドウで選んで進む。［キャンセル］では移らない', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '経費精算');
  await pressRow(w, '経費の一覧', 1);
  assert.equal(w.here(), '経費精算／経費確認');
  w.press('ボタン', '閉じる');
  await settle();
  assert.deepEqual(pickRows(w), ['申請者', '経理担当者']);
  await w.closeDialog();
  assert.equal(w.here(), '経費精算／経費確認', '［キャンセル］では移らない');
  w.press('ボタン', '閉じる');
  await settle();
  await w.choose('経理担当者');
  assert.equal(w.here(), '経費精算／支払処理');
  w.press('戻る');
  w.press('ボタン', '閉じる');
  await settle();
  await w.choose('申請者');
  assert.equal(w.here(), '経費精算／経費一覧');
});
