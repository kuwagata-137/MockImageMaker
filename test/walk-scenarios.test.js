'use strict';
// v2.1.0 の受入検査の筋書き（v2.1.0_開発計画.md の 14 章の S1〜S7）を、実際の画面設計の形を反映した見本（tools/system-walk-sample-real.js。架空の業務）で、
// 押す所を 1 つずつ押して通しで確かめる。ユーザーの目標（原文）「実際にそのシステムを操作する時のUXを再現することを目標にしてください。」
// 「操作確認は設定されているすべての画面に遷移する前提で設計しなければいけない。」
// 期待値（移った先の画面の名前・ステータス・帯の下の通知・タブ）は、すべて手で書く。たどり着けるかの判定（walkReach）などの実装の関数は使わない。
// 仕様から決められない所は「試験役の判断」と書いた。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootSample, bootWalkHtml } = require('./walk-scenario-walker');
const { KINTONE_PATHS, SALESFORCE_PATHS, TOTALS } = require('./walk-scenario-paths');

// ── S1 申請の種類で分かれる ──
test('S1 申請の種類で分かれる: ツリーで種類を選び［新規申請］で、選んだ種類の入力画面へ移る。［申請する］で「課長承認待ち」になり、次の作業者を知らせる', async (t) => {
  const w = await bootSample(t, 'kintone');
  assert.equal(w.here(), 'ポータル');
  w.press('アプリ', '各種申請');
  assert.equal(w.here(), '各種申請／申請一覧');
  w.press('ツリーの行', '看板設置申請');
  assert.equal(w.here(), '各種申請／申請一覧', 'ツリーの行を押しても移らない（行移動先のない行）');
  assert.equal(w.treeOn(), '看板設置申請', 'ツリーの行が選んだ表示になる');
  w.press('ボタン', '新規申請');
  assert.equal(w.here(), '各種申請／看板設置申請の入力');
  const rows = await w.act('申請する', '申請者の部署に課長がいる');
  assert.ok(rows.some((r) => r.includes('申請者の部署に課長がいない')), '条件の違う 2 つの操作を、ウィンドウに並べる');
  assert.equal(w.here(), '各種申請／申請内容確認', '［申請する］の移動先（申請内容確認）へ移る');
  assert.equal(w.stepOn(), '課長承認待ち');
  assert.equal(w.badge(), '課長承認待ち');
  assert.match(w.msg(), /ステータスが「課長承認待ち」になりました/);
  assert.match(w.msg(), /次の作業者: 課長/);
  assert.deepEqual(w.shownButtons(['申請する', '承認する']), ['承認する'], '課長承認待ちから実行できる操作のボタンだけを表示する');
});

test('S1 申請の種類で分かれる: 種類ごとのルート。ツリーで選んでいない時は、初めから選んでいる行（道路使用申請）のルート', async (t) => {
  const w = await bootSample(t, 'kintone');
  const want = [['道路使用申請', '各種申請／道路使用申請の入力'], ['看板設置申請', '各種申請／看板設置申請の入力'], ['備品購入申請', '各種申請／備品購入申請の入力']];
  for (const [kind, screen] of want) {
    w.goHome();
    w.press('アプリ', '各種申請');
    w.press('ツリーの行', kind);
    w.press('ボタン', '新規申請');
    assert.equal(w.here(), screen, `${kind}を選んで［新規申請］`);
  }
  w.restart('kintone'); // 選んだ行は、操作確認モードを始め直すまで残るため
  w.press('アプリ', '各種申請');
  w.press('ボタン', '新規申請');
  assert.equal(w.here(), '各種申請／道路使用申請の入力', '選んでいない時');
});

test('S1 申請の種類で分かれる: 合うルートがない時（ツリーで「申請の種類」の行を選んだ時）は、ルートを並べたウィンドウで選んで移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '各種申請');
  w.press('ツリーの行', '申請の種類');
  w.press('ボタン', '新規申請');
  assert.equal(w.here(), '各種申請／申請一覧', 'ウィンドウで選ぶまでは移らない');
  const rows = await w.choose('備品購入申請');
  for (const kind of ['道路使用申請', '看板設置申請', '備品購入申請']) assert.ok(rows.some((r) => r.includes(kind)), `ウィンドウに「${kind}」の行がある`);
  assert.equal(w.here(), '各種申請／備品購入申請の入力');
});

// ── S2 承認の流れ ──
test('S2 承認の流れ: 詳細の画面 →［承認する］（課長）→「部長承認待ち」→［承認する］（最後の承認）→ 承認済み → 操作の after の一覧の画面へ移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先登録申請');
  w.press('行', ['登録申請の一覧', 1]);
  assert.equal(w.here(), '取引先登録申請／登録申請確認', '名前が「〇〇確認」の詳細の画面へ移る');
  assert.equal(w.stepOn(), '課長承認待ち');
  assert.deepEqual(w.shownButtons(['申請する', '承認する']), ['承認する']);
  await w.act('承認する');
  assert.equal(w.here(), '取引先登録申請／登録申請確認', '課長の承認の後は、同じ画面に留まる');
  assert.equal(w.stepOn(), '部長承認待ち');
  assert.match(w.msg(), /ステータスが「部長承認待ち」になりました/);
  assert.match(w.msg(), /次の作業者: 部長/);
  assert.deepEqual(w.shownButtons(['申請する', '承認する']), ['承認する'], '部長の［承認する］');
  await w.act('承認する');
  assert.equal(w.here(), '取引先台帳／取引先一覧', '最後の承認の後は、操作の after の画面（ほかの画面設計の一覧の画面）へ移る');
  assert.match(w.msg(), /ステータスが「承認済み」になりました/, '試験役の判断: after で移った後も、新しいステータスを知らせる');
  assert.doesNotMatch(w.msg(), /次の作業者/, '最後のステータスでは、次の作業者を書かない');
});

test('S2 承認の流れ（S1 の続き）: 申請内容確認で課長と部長が［承認する］と、操作の after の画面（同じ画面設計の申請一覧）へ移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '各種申請');
  w.press('ボタン', '新規申請');
  await w.act('申請する', '申請者の部署に課長がいる');
  await w.act('承認する');
  assert.equal(w.here(), '各種申請／申請内容確認');
  assert.equal(w.stepOn(), '部長承認待ち');
  await w.act('承認する');
  assert.equal(w.here(), '各種申請／申請一覧');
  assert.match(w.msg(), /ステータスが「承認済み」になりました/);
});

test('S2 承認の流れ（課長がいない部署）: ［申請する］で条件「課長がいない」を選ぶと「部長承認待ち」になり、次の作業者は部長', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '各種申請');
  w.press('ボタン', '新規申請');
  await w.act('申請する', '申請者の部署に課長がいない');
  assert.equal(w.here(), '各種申請／申請内容確認');
  assert.equal(w.stepOn(), '部長承認待ち');
  assert.match(w.msg(), /次の作業者: 部長/);
});

// ── S3 内訳 ──
test('S3 内訳: 一覧 → 行 → 詳細（名前が「〇〇確認」）→ テーブルの行 → 内訳の一覧 → 行 → 内訳の詳細（1 つの画面設計に 2 種類のレコード）', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '経理');
  assert.equal(w.here(), 'スペース「経理」');
  w.press('アプリ', '部署予算');
  assert.equal(w.here(), '部署予算／予算一覧');
  w.press('行', ['予算の一覧', 2]);
  assert.equal(w.here(), '部署予算／予算確認', 'レコード一覧の行は、名前が「〇〇確認」の詳細の画面へ');
  w.press('行', ['内訳', 1]);
  assert.equal(w.here(), '部署予算／内訳一覧', 'テーブルの行は、行移動先（rowTo）の内訳一覧へ');
  w.press('行', ['内訳の一覧', 3]);
  assert.equal(w.here(), '部署予算／内訳確認', '内訳一覧の行は、予算確認ではなく内訳確認へ（rowTo）');
  w.press('戻る');
  w.press('戻る');
  assert.equal(w.here(), '部署予算／予算確認');
});

test('S3 内訳: タブ → 別の画面。タブ移動先のないタブは、選んだタブの表示だけを変える', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '経理');
  w.press('アプリ', '部署予算');
  w.press('行', ['予算の一覧', 1]);
  assert.equal(w.tabOn(), '予算');
  w.press('タブ', '添付ファイル');
  assert.equal(w.here(), '部署予算／予算確認', 'タブ移動先のないタブでは移らない');
  assert.equal(w.tabOn(), '添付ファイル');
  w.press('タブ', '執行状況');
  assert.equal(w.here(), '部署予算／執行状況');
  assert.equal(w.tabOn(), '執行状況');
  w.press('タブ', '予算');
  assert.equal(w.here(), '部署予算／予算確認', '執行状況の画面のタブ「予算」は予算確認へ');
  w.press('タブ', '内訳');
  assert.equal(w.here(), '部署予算／内訳一覧');
});

// ── S4 追加と保存 ──
test('S4 追加と保存（kintone の帯）: 一覧 →［＋］→ 追加の画面 →［保存］→ 詳細の画面。［キャンセル］→ 前の画面。編集の画面も同じ', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '取引先台帳');
  w.press('レコードを追加する');
  assert.equal(w.here(), '取引先台帳／取引先の登録');
  assert.ok(w.target('帯のボタン', 'キャンセル') && w.target('帯のボタン', '保存'), '追加の画面の帯は［キャンセル］［保存］（検査役の B3）');
  assert.equal(w.target('レコードを追加する'), null, '試験役の判断: 追加の画面の帯には［＋］を置かない（kintone の製品と同じ）');
  w.press('帯のボタン', '保存');
  assert.equal(w.here(), '取引先台帳／取引先確認', '［保存］は詳細の画面');
  w.press('戻る');
  assert.equal(w.here(), '取引先台帳／取引先の登録');
  w.press('帯のボタン', 'キャンセル');
  assert.equal(w.here(), '取引先台帳／取引先一覧', '［キャンセル］は前の画面');
  w.press('行', ['取引先の一覧', 1]);
  w.press('レコードを編集する');
  assert.equal(w.here(), '取引先台帳／取引先の編集');
  w.press('帯のボタン', 'キャンセル');
  assert.equal(w.here(), '取引先台帳／取引先確認', '編集の画面の［キャンセル］は前の画面');
  w.press('レコードを編集する');
  w.press('帯のボタン', '保存');
  assert.equal(w.here(), '取引先台帳／取引先確認', '編集の画面の［保存］は詳細の画面');
});

test('S4 追加と保存（見た目が標準の画面設計）: kintone のアプリの帯を描き、［＋］で追加の画面。画面の［保存］は詳細の画面、［キャンセル］（前の画面に戻る）は前の画面', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '総務');
  w.press('アプリ', '備品台帳');
  assert.equal(w.here(), '備品台帳／備品一覧');
  w.press('レコードを追加する'); // 検査役の A6: 見た目が標準の画面設計にも、kintone のアプリの帯を描く
  assert.equal(w.here(), '備品台帳／備品の登録');
  w.press('ボタン', '保存');
  assert.equal(w.here(), '備品台帳／備品確認');
  w.press('戻る');
  w.press('ボタン', 'キャンセル');
  assert.equal(w.here(), '備品台帳／備品一覧');
});

test('S4 小さなウィンドウ: 名前が「〇〇確認」でも、行移動先にしない。✕ と［キャンセル］（前の画面に戻る）で前の画面に戻る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '総務');
  w.press('アプリ', '備品台帳');
  w.press('行', ['備品の一覧', 1]);
  assert.equal(w.here(), '備品台帳／備品確認', '小さなウィンドウ「貸出内容の確認」ではなく、詳細の画面へ');
  w.press('戻る');
  w.press('ボタン', '貸出の申し込み');
  assert.equal(w.here(), '備品台帳／貸出内容の確認');
  w.press('ウィンドウの ✕');
  assert.equal(w.here(), '備品台帳／備品一覧', '✕ で前の画面に戻る（検査役の B2）');
  w.press('ボタン', '貸出の申し込み');
  w.press('ボタン', 'キャンセル');
  assert.equal(w.here(), '備品台帳／備品一覧', '［キャンセル］で前の画面に戻る');
  w.press('ボタン', '貸出の申し込み');
  w.press('ボタン', '申し込む');
  assert.equal(w.here(), '備品台帳／備品一覧');
});

test('S4 小さなウィンドウ: ウィンドウの後ろの画面は、その画面を開いていた時と同じ帯で描く', async (t) => {
  // 試験役の判断: 実際の製品では、ウィンドウの後ろに開いていた画面がそのまま見えるため。見た目が標準の画面設計でも、kintone のアプリの帯（検査役の A6）
  const w = await bootSample(t, 'kintone');
  const bandText = (sel) => { const el = w.stage().querySelector(sel); return el ? el.textContent.replace(/\s+/g, ' ').trim() : '（帯がない）'; };
  w.press('スペース', '総務');
  w.press('アプリ', '備品台帳');
  const listBand = bandText('.screen-band');
  w.press('ボタン', '貸出の申し込み');
  assert.equal(w.here(), '備品台帳／貸出内容の確認');
  assert.equal(bandText('.sc-under .screen-band'), listBand);
});

test('S4 スマホの画面: パソコンの帯と共通ヘッダーを描かず、機器の札を付ける。［キャンセル］（前の画面に戻る）で前の画面', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '会議室予約');
  w.press('レコードを追加する');
  assert.equal(w.here(), '会議室予約／予約の入力');
  assert.equal(w.stage().querySelector('.wkk-head, .wkk-band'), null, 'パソコンの帯と共通ヘッダーを描かない（検査役の B8）');
  assert.match(w.stage().textContent, /スマホ/, '機器の札（試験役の判断: 札の文字に「スマホ」を含む）');
  w.press('ボタン', 'キャンセル');
  assert.equal(w.here(), '会議室予約／予約一覧');
});

// ── S5 Salesforce のアプリの切り替え ──
test('S5 アプリの切り替え: 始めた時 → 既定のアプリの先頭の項目 → アプリケーションランチャー → 別のアプリ → そのアプリの先頭の項目。ほかのアプリの画面設計は一時タブ', async (t) => {
  const w = await bootSample(t, 'salesforce');
  assert.equal(w.here(), 'ホーム（アプリ「営業」）', '既定のアプリ（アプリの並びの最初の「営業」）');
  assert.equal(w.sfApp(), '営業');
  assert.deepEqual(w.sfTabs(), ['ホーム（選択）', '商談', '取引先'], 'ホームの画面を持つアプリは先頭にタブ「ホーム」。ホームの画面だけの画面設計はタブに並べない（検査役の B7）');
  assert.ok([...w.stage().querySelectorAll('.part .plabel-text')].some((el) => el.textContent.includes('今月の受注額')), 'ホームにダッシュボードの中身を表示する');
  w.press('3×3 の点');
  w.press('すべて表示');
  assert.equal(w.here(), 'アプリケーションランチャー');
  w.press('ランチャーのアプリ', 'サービス');
  assert.equal(w.here(), 'ケース／ケース一覧', 'ホームの画面を持たないアプリは、先頭の画面設計の一覧の画面から始める');
  assert.equal(w.sfApp(), 'サービス');
  assert.deepEqual(w.sfTabs(), ['ケース（選択）', 'ナレッジ'], 'タブ「ホーム」を置かない');
  w.press('3×3 の点');
  w.press('クイックビューのアプリ', '営業');
  assert.equal(w.here(), 'ホーム（アプリ「営業」）');
  w.pressNav('商談');
  w.press('行', ['商談の一覧', 1]);
  assert.equal(w.here(), '商談／商談の詳細');
  w.press('ボタン', 'ケースを見る');
  assert.equal(w.here(), 'ケース／ケース一覧');
  assert.equal(w.sfApp(), '営業', 'ほかのアプリの画面設計を開いても、アプリは変えない');
  assert.deepEqual(w.sfTabs(), ['ホーム', '商談', '取引先', '*ケース（選択）'], '末尾の一時タブ（「*」付き）で開く');
  w.press('3×3 の点');
  w.press('クイックビューのアプリ', 'サービス');
  assert.deepEqual(w.sfTabs(), ['ケース（選択）', 'ナレッジ']);
  w.press('3×3 の点');
  w.press('クイックビューのアプリ', '営業');
  assert.deepEqual(w.sfTabs(), ['ホーム（選択）', '商談', '取引先'], 'アプリを切り替えると、一時タブを消す');
});

test('S5 タブが多いアプリ: 収まらないタブは、末尾の「さらに表示」のメニューにまとめ、メニューから選ぶと、その画面設計の一覧の画面へ移る', async (t) => {
  const NAMES = ['契約書管理', '請求書発行', '入金消込', '見積書作成', '発注管理', '納品記録', '在庫管理', '製品マスタ', '価格表管理', 'キャンペーン管理', 'リード管理', '活動記録', '報告書作成'];
  const w = await bootSample(t, 'salesforce');
  w.press('3×3 の点');
  w.press('クイックビューのアプリ', '総合管理');
  assert.equal(w.here(), '契約書管理／契約書管理一覧', '先頭の項目');
  const shown = w.sfTabs().map((s) => s.replace('（選択）', ''));
  assert.ok(shown.length < NAMES.length, `タブに出すのは一部（${shown.length} 個）`);
  assert.ok(w.target('さらに表示'), '「さらに表示」がある（検査役の A7）');
  w.press('さらに表示');
  const inMenu = NAMES.filter((n) => !shown.includes(n));
  assert.deepEqual(inMenu.filter((n) => !w.target('メニューの項目', n)), [], 'タブに出ていない画面設計は、全部メニューにある');
  w.press('メニューの項目', '報告書作成');
  assert.equal(w.here(), '報告書作成／報告書作成一覧');
  assert.equal(w.sfApp(), '総合管理');
  assert.ok(!w.sfTabs().some((s) => s.startsWith('*')), 'アプリの画面設計なので、一時タブにしない');
});

// ── S6 戻る ──
async function approveTwice(w) {
  w.press('アプリ', '取引先登録申請');
  w.press('行', ['登録申請の一覧', 1]);
  await w.act('承認する');
  await w.act('承認する');
  assert.equal(w.here(), '取引先台帳／取引先一覧');
}

test('S6 戻る:［← 戻る］で、画面とステータスが押す前に戻る', async (t) => {
  const w = await bootSample(t, 'kintone');
  await approveTwice(w);
  w.press('戻る');
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  assert.equal(w.stepOn(), '部長承認待ち');
  w.press('戻る');
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  assert.equal(w.stepOn(), '課長承認待ち');
  w.press('戻る');
  assert.equal(w.here(), '取引先登録申請／登録申請一覧');
});

test('S6 戻る: ブラウザの戻る（履歴を戻る）でも、［← 戻る］と同じく画面とステータスが戻る', async (t) => {
  const w = await bootSample(t, 'kintone');
  await approveTwice(w);
  await w.browserBack();
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  assert.equal(w.stepOn(), '部長承認待ち');
  await w.browserBack();
  assert.equal(w.stepOn(), '課長承認待ち');
  await w.browserBack();
  assert.equal(w.here(), '取引先登録申請／登録申請一覧');
});

test('S6 戻る: ［← 戻る］とブラウザの戻るで、スクロールの位置も戻る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '経理');
  w.press('アプリ', '部署予算');
  const stage = w.stage();
  stage.scrollTop = 240;
  stage.scrollLeft = 16;
  w.press('行', ['予算の一覧', 2]);
  assert.equal(w.here(), '部署予算／予算確認');
  w.press('戻る');
  assert.equal(w.here(), '部署予算／予算一覧');
  assert.deepEqual([stage.scrollTop, stage.scrollLeft], [240, 16], '［← 戻る］');
  await w.settleHistory(); // ［← 戻る］で戻したブラウザの履歴が落ち着くのを待つ（人が次を押すまでの間）
  stage.scrollTop = 120;
  stage.scrollLeft = 0;
  w.press('行', ['予算の一覧', 1]);
  await w.browserBack();
  assert.equal(w.here(), '部署予算／予算一覧');
  assert.deepEqual([stage.scrollTop, stage.scrollLeft], [120, 0], 'ブラウザの戻る');
});

test('S6 戻る（操作確認用 HTML）: ブラウザの戻るで、画面とステータスが戻る', async (t) => {
  const w = await bootWalkHtml(t, 'kintone');
  assert.equal(w.here(), 'ポータル');
  w.press('アプリ', '取引先登録申請');
  w.press('行', ['登録申請の一覧', 1]);
  await w.act('承認する');
  assert.equal(w.stepOn(), '部長承認待ち');
  await w.browserBack();
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  assert.equal(w.stepOn(), '課長承認待ち');
  await w.browserBack();
  await w.browserBack();
  assert.equal(w.here(), 'ポータル');
});

// ── S7 全部の画面 ──
// 画面ごとの押す所の順は、手で書いた表（test/walk-scenario-paths.js）
for (const [target, paths] of [['kintone', KINTONE_PATHS], ['salesforce', SALESFORCE_PATHS]]) {
  const total = TOTALS[target];
  test(`S7 全部の画面（${target}）: 画面一覧の「つながっていない」が 0 件。画面ごとに、手で書いた押す所の順で押すと、その画面に着く`, async (t) => {
    const w = await bootSample(t, target);
    w.press('画面一覧');
    const lost = w.lostRows();
    w.press('画面一覧');
    const wrong = [];
    for (const [want, steps] of paths) {
      await w.closeDialog(); // 前の画面で開いたままのウィンドウ（押す所の順のとおりに進まなかった時）
      w.goHome();
      try {
        for (const s of steps) await w.step(s);
      } catch (e) {
        wrong.push(`${want}: ${e.message}`);
        continue;
      }
      if (w.here() !== want) wrong.push(`${want}: 着いた所は「${w.here()}」`);
    }
    await w.closeDialog();
    w.press('画面一覧');
    // 3 つをまとめて比べる（1 つが外れても、ほかの外れも報告に出すため）
    assert.deepEqual({ lost, wrong, head: w.listHead() }, { lost: [], wrong: [], head: `確認済み ${total}／${total}` },
      'lost:「つながっていない」の画面、wrong: 押す所の順のとおりに着かなかった画面、head: 画面一覧の見出し（手で書いた表で、範囲の画面を全部表示した）');
  });

  test(`S7 全部の画面（${target}）: AI の check_walkthrough も、たどり着けない画面が 0 件で、範囲の画面の数が手で書いた表と同じ`, async (t) => {
    const w = await bootSample(t);
    const res = JSON.parse(JSON.stringify(await w.api.aiDispatch('check_walkthrough', { target }, { session: 's-1', client: 'claude-code' })));
    assert.equal(res.ok, true, JSON.stringify(res.error || ''));
    const r = res.result;
    const lost = (r.unreachable || []).map((u) => `${u.design.name}／${u.screen.name}（${u.reason}）`);
    assert.deepEqual({ screens: r.screens, lost }, { screens: total, lost: [] });
  });
}

// ── 範囲の外のシステムの画面へ移るボタン（検査役の B6）──
test('範囲の外のシステムの画面へ移るボタン: アプリでも操作確認用 HTML でも移らずに、移る先の画面の名前を書いて知らせる', async (t) => {
  for (const w of [await bootSample(t, 'kintone'), await bootWalkHtml(t, 'kintone')]) {
    w.press('アプリ', '取引先台帳');
    w.press('行', ['取引先の一覧', 1]);
    w.press('ボタン', 'Salesforce の取引先を見る');
    assert.equal(w.here(), '取引先台帳／取引先確認', '移らない');
    // 試験役の判断: 文はアプリと HTML で違ってよい（入っていない理由が違うため）。どちらも移る先の画面の名前を書く
    assert.match(w.msg(), /取引先一覧/, '帯の下で、移る先の画面の名前を書いて知らせる');
  }
});
