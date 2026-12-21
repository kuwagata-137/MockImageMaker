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

test('追加 2 タイル: タイルを押すと、props.tileTargets の画面（ほかの画面設計の画面を含む）へ移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('スペース', '総務');
  w.press('アプリ', '総務の窓口');
  assert.equal(w.here(), '総務の窓口／窓口メニュー');
  for (const [tile, want] of [['備品の貸出', '備品台帳／備品一覧'], ['会議室の予約', '会議室予約／予約一覧'], ['名刺の申し込み', '総務の窓口／名刺の申し込み'], ['よくある質問', '総務の窓口／よくある質問']]) {
    w.press('タイル', tile);
    await settle();
    assert.equal(w.here(), want, `タイル「${tile}」`);
    w.press('戻る');
    assert.equal(w.here(), '総務の窓口／窓口メニュー', `タイル「${tile}」から［← 戻る］`);
  }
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

// ── ステータスの操作の欄 button（v2.1.0 の受入修正）: 製品の kintone で、［申請する］を押すと JavaScript が承認経路区分に合う操作
// （「申請する（課長省略）」など）を実行する形と、［保存］で操作「登録する」を実行する形。見本は経費精算（同じ名前のボタンは画面にない）
test('操作の欄 button: 経費確認の［申請する］は、button が「申請する」の省略の操作もウィンドウに並べ、選んだ省略の経路のステータスになる', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '経費精算');
  await pressRow(w, '経費の一覧', 1);
  assert.equal(w.badge(), '申請前');
  const rows = await w.act('申請する', '課長省略');
  assert.deepEqual(rows, [
    '承認経路区分が「通常」次のステータス: 課長承認待ち',
    '申請する（課長省略）：承認経路区分が「課長省略」次のステータス: 部長承認待ち',
    '申請する（課長・部長省略）：承認経路区分が「課長・部長省略」次のステータス: 経理確認待ち',
  ], '名前の違う操作は、操作の名前と条件を並べる');
  assert.equal(w.badge(), '部長承認待ち', '課長承認待ちを飛ばす');
  assert.equal(w.msg(), 'ステータスが「部長承認待ち」になりました。');
  assert.deepEqual(w.shownButtons(['申請する']), [], '操作「申請する」と同じ文字のボタンなので、実行できる操作がない部長承認待ちでは隠す');
  w.press('戻る');
  assert.equal(w.badge(), '申請前', '［← 戻る］で、押す前のステータスに戻る');
});

test('操作の欄 button: 経費の入力で帯の［保存］を押すと、保存した後に button が「保存」の操作「登録する」を実行する（未登録 → 申請前）', async (t) => {
  const w = await bootSample(t, 'kintone');
  w.press('アプリ', '経費精算');
  w.press('レコードを追加する');
  await w.typeInto('項目', '件名', 'テストの出張費');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.here(), '経費精算／経費確認');
  assert.equal(w.fieldText('件名'), 'テストの出張費', '保存したレコードを開いている');
  assert.equal(w.badge(), '申請前', '最初のステータス（未登録）から「登録する」で進む');
  assert.equal(w.msg(), 'ステータスが「申請前」になりました。次の作業者: 申請者');
  await w.act('申請する', '課長・部長省略');
  assert.equal(w.badge(), '経理確認待ち');
});

test('ボタンの欄 noAction: 操作と同じ文字でも、noAction のボタンは操作を実行せず移動先へ移るだけ。開いた画面の同じ文字のボタンで操作を実行する', async (t) => {
  const { bootApp } = require('./harness');
  const { walker, SAMPLE } = require('./walk-scenario-walker');
  const boot = async (noAction) => {
    const st = SAMPLE.buildRealState();
    const list = st.designs.find((d) => d.id === 'd-expense').screens.find((s) => s.id === 's-ex-list');
    list.parts.push({ id: 'p-ex-l-apply', type: 'button', x: 1100, y: 40, w: 120, h: 40, no: null, label: '申請する',
      props: { style: 'primary', action: '', to: 'screen', designId: '', screenId: 's-ex-detail', url: '', ...(noAction ? { noAction: true } : {}) } });
    const a = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(st) } });
    t.after(() => a.close());
    const api = await a.api();
    api.startSystemWalk('kintone');
    const w = walker(a, api);
    w.press('アプリ', '経費精算');
    return w;
  };
  const w = await boot(true);
  w.press('ボタン', '申請する');
  await settle();
  assert.equal(w.doc.querySelector('#dialog-root .modal'), null, '操作を実行しないので、条件を選ぶウィンドウを開かない');
  assert.equal(w.here(), '経費精算／経費確認', '移動先へ移るだけ');
  assert.equal(w.badge(), '申請前', 'ステータスは変わらない');
  await w.act('申請する', '課長省略');
  assert.equal(w.badge(), '部長承認待ち', '開いた画面の［申請する］で操作を実行する');
  // noAction のないボタンは、今までどおり同じ文字の操作を実行する
  const w2 = await boot(false);
  w2.press('ボタン', '申請する');
  await settle();
  assert.ok(w2.doc.querySelector('#dialog-root .modal'), 'noAction のないボタンは操作を実行する（条件を選ぶウィンドウを開く）');
});

// ── ステータスの操作の欄 auto（v2.1.0 の受入修正）: 製品が自動で進める操作（ほかのアプリの操作や外部のシステム。製品の画面にボタンはない）
test('操作の欄 auto: 今のステータスに自動の操作がある時だけ、操作確認の帯に［⚡ 自動の操作「支払を確定する」を実行する］を表示し、押すとステータスが進んで実行後移動先へ移る', async (t) => {
  const w = await bootSample(t, 'kintone');
  const autoBtns = () => [...w.doc.querySelectorAll('#wk-band [data-walk="auto"]')].map((b) => b.textContent);
  w.press('アプリ', '経費精算');
  await pressRow(w, '経費の一覧', 1);
  assert.deepEqual(autoBtns(), [], '申請前には自動の操作がない');
  assert.equal(w.doc.querySelector('#wk-stage [data-walk="auto"]'), null, '画面設計の中には描かない');
  await w.act('申請する', '課長・部長省略');
  assert.equal(w.badge(), '経理確認待ち');
  assert.deepEqual(autoBtns(), ['⚡ 自動の操作「支払を確定する」を実行する']);
  w.doc.querySelector('#wk-band [data-walk="auto"]').click();
  await settle();
  assert.equal(w.here(), '経費精算／経費一覧', '実行後移動先（経費一覧）へ移る');
  assert.equal(w.msg(), 'ステータスが「支払済み」になりました。');
  w.press('戻る');
  assert.equal(w.here(), '経費精算／経費確認');
  assert.equal(w.badge(), '経理確認待ち', '［← 戻る］で、実行する前のステータスに戻る');
  const flow = w.api.flowModel(w.api.store.state, w.api.store.state.designs.find((d) => d.id === 'd-expense'));
  assert.ok(flow.edges.some((e) => e.from === 's:s-ex-detail' && e.to === 's:s-ex-list' && e.labels.includes('支払を確定する')), '画面遷移図に、自動の操作の線を引く');
});

// ── 実データの巡回の結果による直し（2026-12-17）──
// 見本（edit で直す）でアプリを起動し、kintone の操作確認を始める。check は check_walkthrough の結果
async function bootEdited(t, edit) {
  const { bootApp } = require('./harness');
  const { walker, SAMPLE } = require('./walk-scenario-walker');
  const st = SAMPLE.buildRealState();
  edit(st);
  const a = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  const check = JSON.parse(JSON.stringify((await api.aiDispatch('check_walkthrough', { target: 'kintone' })).result));
  api.startSystemWalk('kintone');
  return { w: walker(a, api), check };
}
const screenOf = (st, d, s) => st.designs.find((x) => x.id === d).screens.find((x) => x.id === s);

test('編集の画面の代わり: 編集の画面がない画面設計の鉛筆は、追加の画面を開き、今のレコードの値を表示して、保存するとそのレコードを書き換える', async (t) => {
  const { w, check } = await bootEdited(t, () => {});
  assert.equal(check.deadEnds.some((x) => x.design.name === '取引先登録申請'), false, 'check_walkthrough の deadEnds に数えない');
  w.press('アプリ', '取引先登録申請');
  await pressRow(w, '登録申請の一覧', w.rowIndex('登録申請の一覧', '見本工業'));
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  w.press('レコードを編集する');
  await settle();
  assert.equal(w.here(), '取引先登録申請／登録申請の入力', '画面種別が追加の画面を開く');
  assert.equal(w.fieldText('会社名'), '見本工業', '編集と同じく、今のレコードの値を表示する');
  await w.typeInto('項目', '会社名', '見本工業（変更）');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.here(), '取引先登録申請／登録申請確認');
  assert.equal(w.fieldText('会社名'), '見本工業（変更）');
  w.press('リンク', '一覧に戻る');
  await settle();
  assert.deepEqual(w.shownRows('登録申請の一覧').length, 3, '新しいレコードを追加しない（行は 3 行のまま）');
  assert.ok(w.rowIndex('登録申請の一覧', '見本工業（変更）') > 0, '開いたレコードの行を書き換える');
});

test('同じ画面への移動先: 今開いている画面を移動先に付けたボタンは、画面を表示し直してスクロールの位置を一番上に戻す。押しても移らない所に数えない', async (t) => {
  const { w, check } = await bootEdited(t, (st) => {
    screenOf(st, 'd-expense', 's-ex-list').parts.push({ id: 'p-ex-l-again', type: 'button', x: 1100, y: 40, w: 120, h: 40, no: null, label: '再表示',
      props: { style: 'normal', action: '', to: 'screen', designId: '', screenId: 's-ex-list', url: '' } });
  });
  assert.equal(check.deadEnds.some((x) => x.item && x.item.label === '再表示'), false, 'check_walkthrough の deadEnds に数えない');
  w.press('アプリ', '経費精算');
  const trail = w.api.walkState().trail.length;
  w.stage().scrollTop = 120;
  w.press('ボタン', '再表示');
  await settle();
  assert.equal(w.here(), '経費精算／経費一覧');
  assert.equal(w.api.walkState().trail.length, trail + 1, '表示し直した結果が分かるように、戻り先に積む');
  assert.equal(w.stage().scrollTop, 0, 'スクロールの位置を一番上に戻す');
});

test('表の合計の行: 値が「合計」の列がある行は押せる印を付けず、押しても何も起きない。行移動先（条件別）の分岐の欠けにも数えない', async (t) => {
  const { w, check } = await bootEdited(t, (st) => {
    const p = screenOf(st, 'd-notice', 's-nt-list').parts.find((x) => x.id === 'p-nt-table');
    p.view.rows = 4;
    p.view.samples['c-nt-no'].push('');
    p.view.samples['c-nt-kind'].push('合計');
    p.view.samples['c-nt-work'].push('3 件');
  });
  const gaps = check.branchGaps.filter((x) => x.item && x.item.label === '届の一覧').map((x) => x.values);
  assert.deepEqual(gaps, [['変更届']], '合計の行の値「合計」は、移動先のない値に入れない');
  w.press('スペース', '工事管理');
  w.press('アプリ', '工事届');
  const rows = [...w.doc.querySelectorAll('#wk-stage .part[data-part-id="p-nt-table"] tr')].filter((r) => !r.querySelector('th'));
  const total = rows.find((r) => r.textContent.includes('合計'));
  assert.ok(total && !total.classList.contains('wk-go'), '合計の行に押せる印を付けない');
  total.dispatchEvent(new w.window.MouseEvent('click', { bubbles: true }));
  await settle();
  assert.equal(w.doc.querySelector('#dialog-root .modal'), null, '進む条件を選ぶウィンドウを開かない');
  assert.equal(w.here(), '工事届／届一覧');
});
