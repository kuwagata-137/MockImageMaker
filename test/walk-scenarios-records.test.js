'use strict';
// v2.1.0 の再検査の外れ N1・N2（v2.1.0_開発計画.md の 14 章の「再検査の結果」）を、筋書きの試験で確かめる（検査役の改善の提案 3）。
//   1. 2 行目・最後の行を押す: その行の値を、詳細の画面（と編集の画面）に表示する（kintone・Salesforce・行の移動先の欄のある表・関連レコード一覧）
//   2. 追加した後に前からある行を押す: 追加したレコードは、追加した行を押した時だけ表示する。前からある行は元の値。追加の画面は開くたびに空。［← 戻る］で戻った時は値が残る
//   3. 行ごとのステータス: 1 行目を承認しても、2 行目のステータスは変わらない
// 期待値は、見本の表のサンプル値（tools/system-walk-sample-real-*.js）から手で書く。
// 試験役の判断: 一覧で押した行と詳細の画面の項目は、項目名が同じものを照らし合わせる（関連レコード一覧の列は、関連先の画面設計の項目を指す）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootSample, settle } = require('./walk-scenario-walker');

// 表 table の n 行目を押して、着いた画面の項目の値を labels の順に返す。
// 試験役の判断: 数値の項目は、桁区切りと単位（円）を除いて比べる（見本の表のサンプル値には付けていないため）
const plain = (v) => (/^[\d,]+円$/.test(v) ? v.replace(/[,円]/g, '') : v);
async function openRow(w, table, n, labels) {
  w.press('行', [table, n]);
  await settle();
  return { here: w.here(), values: labels.map((l) => plain(w.fieldText(l))) };
}
const sf = async (w, steps) => { for (const s of steps) await w.step(s); };

test('N1 2 行目と最後の行（kintone）: 一覧の行を押すと、その行の値を詳細の画面と編集の画面に表示する', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先台帳');
  const labels = ['取引先コード', '会社名', '電話番号'];
  for (const [n, want] of [[2, ['C-002', '見本工業', '06-0000-0002']], [3, ['C-003', '架空物産', '052-000-0003']], [1, ['C-001', 'サンプル商事', '03-0000-0001']]]) {
    const r = await openRow(w, '取引先の一覧', n, labels);
    assert.deepEqual(r, { here: '取引先台帳／取引先確認', values: want }, `${n} 行目の詳細の画面`);
    w.press('レコードを編集する');
    await settle();
    assert.deepEqual({ here: w.here(), values: labels.map((l) => w.fieldText(l)) }, { here: '取引先台帳／取引先の編集', values: want }, `${n} 行目の編集の画面`);
    w.press('戻る');
    w.press('戻る');
  }
});

test('N1 2 行目と最後の行（行の移動先の欄のある表）: 内訳一覧の行を押すと、その行の値を内訳確認に表示する。予算一覧の行も同じ', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '経理');
  w.press('アプリ', '部署予算');
  assert.deepEqual(await openRow(w, '予算の一覧', 2, ['部署名', '予算額']), { here: '部署予算／予算確認', values: ['営業部', '8000000'] }, '予算一覧の 2 行目');
  w.press('行', ['内訳', 1]);
  await settle();
  assert.equal(w.here(), '部署予算／内訳一覧');
  for (const [n, want] of [[2, ['旅費', '1200000']], [3, ['通信費', '300000']]]) {
    assert.deepEqual(await openRow(w, '内訳の一覧', n, ['費目', '執行額']), { here: '部署予算／内訳確認', values: want }, `内訳一覧の ${n} 行目`);
    w.press('戻る');
  }
});

test('N1 2 行目と最後の行（Salesforce と関連レコード一覧）: 取引先の行と、取引先の詳細の関連リスト「商談」の行を押すと、その行の値を表示する', async (t) => {
  const w = await bootSample(t, 'salesforce');
  await sf(w, [['3×3 の点'], ['クイックビューのアプリ', '営業'], ['ナビゲーションバー', '取引先']]);
  assert.deepEqual(await openRow(w, '取引先の一覧', 2, ['取引先名', '電話']), { here: '取引先／取引先の詳細', values: ['見本工業', '06-0000-0002'] }, '取引先の 2 行目');
  w.press('製品のボタン', '編集');
  await settle();
  assert.deepEqual({ here: w.here(), value: w.fieldText('取引先名') }, { here: '取引先／取引先の編集', value: '見本工業' }, '2 行目の編集の画面');
  w.press('戻る');
  for (const [n, want] of [[2, ['倉庫の照明工事', '見積']], [3, ['事務所の改装', '交渉']]]) {
    assert.deepEqual(await openRow(w, '商談', n, ['商談名', 'フェーズ']), { here: '商談／商談の詳細', values: want }, `関連リスト「商談」の ${n} 行目`);
    w.press('戻る');
  }
  w.press('戻る');
  assert.deepEqual(await openRow(w, '取引先の一覧', 3, ['取引先名', '電話']), { here: '取引先／取引先の詳細', values: ['架空物産', '052-000-0003'] }, '取引先の最後の行');
});

test('N1・N2 追加した後に前からある行を押す（kintone）: 追加したレコードは追加した行だけ。前からある行は元の値。追加の画面は開き直すと空、［← 戻る］では値が残る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先台帳');
  w.press('レコードを追加する');
  await w.typeInto('項目', '取引先コード', 'C-900');
  await w.typeInto('項目', '会社名', 'テスト建設');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.fieldText('会社名'), 'テスト建設', '保存した後の詳細の画面');
  w.press('戻る');
  assert.equal(w.fieldText('会社名'), 'テスト建設', '［← 戻る］で戻った追加の画面には、値が残る');
  w.press('戻る');
  assert.equal(w.here(), '取引先台帳／取引先一覧');
  for (const name of ['サンプル商事', '見本工業', 'テスト建設', '架空物産']) {
    const n = w.rowIndex('取引先の一覧', name);
    assert.ok(n > 0, `一覧に「${name}」の行がある`);
    assert.deepEqual(await openRow(w, '取引先の一覧', n, ['会社名']), { here: '取引先台帳／取引先確認', values: [name] }, `「${name}」の行`);
    w.press('戻る');
  }
  w.press('レコードを追加する');
  await settle();
  assert.deepEqual(['取引先コード', '会社名'].map((l) => w.fieldText(l)), ['', ''], '追加の画面を開き直すと空');
});

test('N1・N2 追加した後に前からある行を押す（Salesforce）: 新規作成したレコードは、その行を押した時だけ表示する。新規作成の画面は開き直すと空', async (t) => {
  const w = await bootSample(t, 'salesforce');
  await sf(w, [['3×3 の点'], ['クイックビューのアプリ', '営業'], ['ナビゲーションバー', '取引先'], ['製品のボタン', '新規']]);
  await w.typeInto('項目', '取引先名', 'テスト建設');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.fieldText('取引先名'), 'テスト建設');
  w.pressNav('取引先');
  await settle();
  assert.equal(w.here(), '取引先／取引先一覧');
  for (const name of ['サンプル商事', 'テスト建設', '見本工業']) {
    const n = w.rowIndex('取引先の一覧', name);
    assert.ok(n > 0, `一覧に「${name}」の行がある`);
    assert.deepEqual(await openRow(w, '取引先の一覧', n, ['取引先名']), { here: '取引先／取引先の詳細', values: [name] }, `「${name}」の行`);
    w.press('戻る');
  }
  w.press('製品のボタン', '新規');
  await settle();
  assert.equal(w.fieldText('取引先名'), '', '新規作成の画面を開き直すと空');
});

test('N1 行ごとのステータス: 1 行目のレコードを承認しても、2 行目のレコードのステータスは見本のまま。1 行目に戻ると承認した後のステータス', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先登録申請');
  w.press('行', ['登録申請の一覧', 1]);
  await settle();
  assert.equal(w.stepOn(), '課長承認待ち');
  await w.act('承認する');
  assert.equal(w.stepOn(), '部長承認待ち', '1 行目を課長が承認した');
  w.press('リンク', '一覧に戻る');
  w.press('行', ['登録申請の一覧', 2]);
  await settle();
  assert.deepEqual([w.fieldText('会社名'), w.stepOn()], ['見本工業', '課長承認待ち'], '2 行目のステータスは変わらない');
  w.press('リンク', '一覧に戻る');
  w.press('行', ['登録申請の一覧', 1]);
  await settle();
  assert.deepEqual([w.fieldText('会社名'), w.stepOn()], ['サンプル商事', '部長承認待ち'], '1 行目は承認した後のステータス');
});

test('P1 追加したレコードのステータス: 追加の画面で保存したレコードは最初のステータス（申請前）で、最初のアクション［申請する］を実行できる', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先登録申請');
  w.press('レコードを追加する');
  await settle();
  assert.equal(w.here(), '取引先登録申請／登録申請の入力');
  await w.typeInto('項目', '会社名', 'テスト建設');
  w.press('ボタン', '保存');
  await settle();
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  assert.equal(w.fieldText('会社名'), 'テスト建設', '保存したレコードを開いている');
  assert.equal(w.stepOn(), '申請前', '画面の見本の値（課長承認待ち）ではなく、最初のステータス');
  assert.deepEqual(w.shownButtons(['申請する', '承認する']), ['申請する'], '最初のアクションのボタンだけを表示する');
  await w.act('申請する');
  assert.equal(w.stepOn(), '課長承認待ち', '［申請する］で次のステータスへ進む');
  assert.deepEqual(w.shownButtons(['申請する', '承認する']), ['承認する']);
  // 前からある行のレコードは、今までどおり見本の値（課長承認待ち）
  w.press('リンク', '一覧に戻る');
  w.press('行', ['登録申請の一覧', w.rowIndex('登録申請の一覧', '見本工業')]);
  await settle();
  assert.deepEqual([w.fieldText('会社名'), w.stepOn()], ['見本工業', '課長承認待ち']);
});
