'use strict';
// v2.1.0 の受入検査の筋書きの追加（v2.1.0_開発計画.md の 14 章の「監査役の残りの指摘の扱い」の B1 入力と B2 の残り）を、架空の業務の見本で確かめる。
//   4. 入力: 追加の画面で文字を入れる →［保存］→ 詳細の画面と一覧に、入れた値を表示する。［← 戻る］で戻っても値が残る。一覧の検索欄に文字を入れて［検索］→ 合う行だけ
//   5. Salesforce: リストビューの［新規］・レコードの［編集］・新規作成と編集の画面の［キャンセル］［保存］と、［保存］の後の通知
// 試験役の判断: 文字の入れ方は、文字を入れる欄（input・textarea・contenteditable）の値を変えて input と change を起こす形にした（欄がない時は、
// アイテムの箱を押してから探し直す。walker の typeInto）。入れた値の表示は、項目のアイテムの文字（欄があれば、その値）に入れた値があるかで確かめる。
// 通知は、帯の下の通知と、画面の中のトースト（role="status" か、クラス名に toast）のどちらでもよいとした

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootSample, settle } = require('./walk-scenario-walker');

test('追加 4 入力（kintone）: 追加の画面で文字を入れて［保存］すると、詳細の画面に入れた値を表示する。［← 戻る］で追加の画面に戻っても値が残り、一覧には入れた値の行がある', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先台帳');
  w.press('レコードを追加する');
  assert.equal(w.here(), '取引先台帳／取引先の登録');
  await w.typeInto('項目', '取引先コード', 'C-900');
  await w.typeInto('項目', '会社名', 'テスト建設');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.here(), '取引先台帳／取引先確認', '［保存］で詳細の画面');
  assert.match(w.fieldText('会社名'), /テスト建設/, '詳細の画面の会社名');
  assert.match(w.fieldText('取引先コード'), /C-900/, '詳細の画面の取引先コード');
  w.press('戻る');
  assert.equal(w.here(), '取引先台帳／取引先の登録');
  assert.match(w.fieldText('会社名'), /テスト建設/, '［← 戻る］で戻った追加の画面に、入れた値が残る');
  w.press('戻る');
  assert.equal(w.here(), '取引先台帳／取引先一覧');
  const rows = w.shownRows('取引先の一覧') || [];
  assert.ok(rows.some((r) => r.includes('テスト建設') && r.includes('C-900')), `一覧に、入れた値の行がある（行: ${rows.join(' / ')}）`);
});

test('追加 4 入力（kintone）: 一覧の検索欄に文字を入れて［検索］を押すと、その文字を含む行だけを表示する', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先台帳');
  assert.equal((w.shownRows('取引先の一覧') || []).length, 3, '検索する前は 3 行');
  await w.typeInto('検索欄', null, '見本');
  w.press('検索のボタン');
  await settle();
  assert.equal(w.here(), '取引先台帳／取引先一覧', '検索しても、画面は移らない');
  const rows = w.shownRows('取引先の一覧') || [];
  assert.deepEqual(rows.map((r) => r.includes('見本工業')), [true], `見本工業の行だけ（行: ${rows.join(' / ')}）`);
});

test('追加 5 Salesforce: リストビューの［新規］で新規作成の画面。文字を入れて［保存］すると、詳細の画面へ移り、保存した（作成した）ことを知らせる', async (t) => {
  const w = await bootSample(t, 'salesforce');
  for (const s of [['3×3 の点'], ['クイックビューのアプリ', '営業'], ['ナビゲーションバー', '取引先']]) await w.step(s);
  assert.equal(w.here(), '取引先／取引先一覧');
  w.press('製品のボタン', '新規');
  await settle();
  assert.equal(w.here(), '取引先／取引先の新規作成', 'リストビューの［新規］');
  w.press('製品のボタン', 'キャンセル');
  await settle();
  assert.equal(w.here(), '取引先／取引先一覧', '新規作成の画面の［キャンセル］は前の画面');
  w.press('製品のボタン', '新規');
  await settle();
  await w.typeInto('項目', '取引先名', 'テスト建設');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.here(), '取引先／取引先の詳細', '新規作成の画面の［保存］は詳細の画面');
  assert.match(w.notices(), /保存|作成/, '［保存］の後の通知');
  assert.match(w.fieldText('取引先名'), /テスト建設/, '詳細の画面に、入れた値');
});

test('追加 5 Salesforce: レコードの［編集］で編集の画面。［保存］で詳細の画面に戻り、保存したことを知らせる。［キャンセル］は前の画面', async (t) => {
  const w = await bootSample(t, 'salesforce');
  for (const s of [['3×3 の点'], ['クイックビューのアプリ', '営業'], ['ナビゲーションバー', '取引先'], ['行', ['取引先の一覧', 1]]]) await w.step(s);
  assert.equal(w.here(), '取引先／取引先の詳細');
  w.press('製品のボタン', '編集');
  await settle();
  assert.equal(w.here(), '取引先／取引先の編集', 'レコードの［編集］');
  w.press('製品のボタン', 'キャンセル');
  await settle();
  assert.equal(w.here(), '取引先／取引先の詳細', '編集の画面の［キャンセル］は前の画面');
  w.press('製品のボタン', '編集');
  await settle();
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.here(), '取引先／取引先の詳細', '編集の画面の［保存］は詳細の画面');
  assert.match(w.notices(), /保存/, '［保存］の後の通知');
});
