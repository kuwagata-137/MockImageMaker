'use strict';
// v2.1.0 の受入修正（監査役の残りの指摘 B1・B2・C4・C6。v2.1.0_開発計画.md の 14 章）: 操作確認モードの入力欄・保存の後の通知・
// 検索欄・画面の下の空白・作った見本の値。見本は tools/system-walk-sample-real.js（架空の業務）。
// test/walk-scenarios-input.test.js（試験役の筋書き）が確かめていない所を確かめる

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { SAMPLE, settle, click, norm, walker } = require('./walk-scenario-walker');

// 見本のデータを直してから起動し、target の操作確認モードを始める
async function bootWith(t, target, edit) {
  const st = SAMPLE.buildRealState();
  edit(st);
  const a = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  api.startSystemWalk(target);
  return walker(a, api);
}
const today = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };

// 取引先台帳（kintone）の会社名・電話番号の見本の値を消し、詳細の画面に見本の値のない日付の項目「登録日」を追加する
function blankPartner(st) {
  const d = st.designs.find((x) => x.id === 'd-partner');
  const list = d.screens.find((s) => s.id === 's-pt-list').parts.find((p) => p.type === 'table');
  list.view.samples['c-pt-company'] = [];
  list.view.samples['c-pt-tel'] = ['', '', ''];
  const detail = d.screens.find((s) => s.id === 's-pt-detail');
  detail.parts.filter((p) => p.type === 'text1').slice(1).forEach((p) => { p.sample = ''; });
  d.items.push({ id: 'i-pt-day', name: '登録日', type: 'date', required: false, memo: '', props: { initial: 'none', initialDate: '' } });
  const base = detail.parts.find((p) => p.type === 'text1');
  detail.parts.push({ ...base, id: 'p-pt-day', type: 'date', itemId: 'i-pt-day', label: '登録日', y: 400, w: 200, sample: '' });
}

test('C6: 見本の値がない列と項目に、項目名と種類から作った架空の見本の値を表示する（会社名・電話番号・日付は今日）。保存データは変えない', async (t) => {
  const w = await bootWith(t, 'kintone', blankPartner);
  w.press('アプリ', '取引先台帳');
  const rows = w.shownRows('取引先の一覧');
  assert.deepEqual(rows, ['📄C-001株式会社サンプル000-0000-0000', '📄C-002サンプル商事株式会社000-0000-0000', '📄C-003有限会社サンプル工業000-0000-0000']);
  w.press('行', ['取引先の一覧', 1]);
  assert.equal(w.here(), '取引先台帳／取引先確認');
  assert.equal(w.fieldText('会社名'), '株式会社サンプル');
  assert.equal(w.fieldText('電話番号'), '000-0000-0000');
  assert.equal(w.fieldText('登録日').replace('📅', ''), today(), '日付は今日');
  const d = w.api.store.state.designs.find((x) => x.id === 'd-partner');
  assert.equal(d.screens.find((s) => s.id === 's-pt-detail').parts.find((p) => p.id === 'p-pt-day').sample, '', '保存データの見本の値は空のまま');
});

test('C4: 画面の中身の下に大きな空白がある時は、中身の下端の下に余白 32 を残して画面を終える（保存データの画面の高さは変えない）', async (t) => {
  const w = await bootWith(t, 'kintone', () => {});
  w.press('アプリ', '取引先台帳');
  const d = w.api.store.state.designs.find((x) => x.id === 'd-partner');
  const s = d.screens.find((x) => x.id === 's-pt-list');
  const bottom = Math.max(...s.parts.map((p) => p.y + p.h));
  const scr = w.stage().querySelector('.wk-fit .screen');
  assert.equal(scr.style.height, `${bottom + 32}px`);
  assert.equal(s.height, 800, '保存データの画面の高さは 800 のまま');
});

test('B1: 追加の画面に入れた値は、編集の画面にも表示する。［保存］で編集の画面の値を詳細と一覧の行に反映し、操作確認を終えると消える', async (t) => {
  const w = await bootWith(t, 'kintone', () => {});
  w.press('アプリ', '取引先台帳');
  w.press('レコードを追加する');
  await w.typeInto('項目', '会社名', 'テスト建設');
  w.press('製品のボタン', '保存');
  await settle();
  assert.match(w.notices(), /レコードを保存しました。/, 'kintone は画面の上の緑の帯');
  assert.ok(w.stage().querySelector('.wk-save-toast.kt'), 'kintone の形の通知');
  w.press('レコードを編集する');
  await settle();
  assert.equal(w.here(), '取引先台帳／取引先の編集');
  assert.equal(w.fieldText('会社名'), 'テスト建設', '編集の画面は保存した値');
  assert.equal(w.fieldText('取引先コード'), '', '追加したレコードで入力しなかった項目は空（ほかのレコードの見本の値を出さない）');
  await w.typeInto('項目', '会社名', 'テスト建設（改）');
  w.press('製品のボタン', '保存');
  await settle();
  assert.equal(w.fieldText('会社名'), 'テスト建設（改）');
  assert.deepEqual([...w.stage().querySelectorAll('.wkk-cr')].map((el) => norm(el.textContent)).pop(), 'レコード: テスト建設（改）', 'パンくずのレコードの名前');
  w.press('製品のボタン', '（すべて）');
  await settle();
  assert.equal(w.shownRows('取引先の一覧')[0], '📄 テスト建設（改）', '追加したレコードを先頭の行に表示する（入れていない列は空白）');
  assert.equal(w.shownRows('取引先の一覧').length, 4);
  const listPart = w.api.store.state.designs.find((x) => x.id === 'd-partner').screens.find((s) => s.id === 's-pt-list').parts.find((p) => p.type === 'table');
  assert.ok(parseFloat(w.target('項目', '取引先の一覧').style.height) > listPart.h, '表を 1 行分高くし、元の 3 行を隠さない');
  w.restart('kintone');
  w.press('アプリ', '取引先台帳');
  assert.equal(w.shownRows('取引先の一覧').length, 3, '操作確認を終えると、入れた値は消える');
});

test('B1: 検索欄が空のまま［検索］を押すと通知し、合う行がない時は「データがありません。」の行を表示する。空にして［検索］ですべての行に戻す', async (t) => {
  const w = await bootWith(t, 'kintone', () => {});
  w.press('アプリ', '取引先台帳');
  w.press('検索のボタン');
  assert.equal(w.msg(), '検索欄が空のため、すべての行を表示しています。');
  await w.typeInto('検索欄', null, '該当なし');
  w.press('検索のボタン');
  await settle();
  assert.deepEqual(w.shownRows('取引先の一覧'), ['データがありません。']);
  const input = w.target('検索欄').querySelector('input');
  assert.equal(input.value, '該当なし', '描き直しても、検索欄の文字は残る');
  await w.typeInto('検索欄', null, '');
  w.press('検索のボタン');
  await settle();
  assert.equal(w.shownRows('取引先の一覧').length, 3);
  await w.key('Escape', w.target('検索欄').querySelector('input'));
  assert.ok(w.api.walkState(), '入力欄で Esc を押しても、操作確認を終えない（フォーカスを外すだけ）');
});

test('B2: Salesforce の一覧の［新規］の見出しの行（自分の［新規］のボタンがある画面設計には描かない）と、［保存 & 新規］（入れた値を消した追加の画面と、緑の通知）', async (t) => {
  const w = await bootWith(t, 'salesforce', () => {});
  for (const s of [['3×3 の点'], ['クイックビューのアプリ', '営業'], ['ナビゲーションバー', '商談']]) await w.step(s);
  assert.equal(w.stage().querySelector('.wsf-std'), null, '商談の一覧には自分の［新規］のボタンがあるので、見出しの行を描かない');
  w.pressNav('取引先');
  await settle();
  const std = w.stage().querySelector('.wsf-std');
  assert.ok(std, '取引先の一覧に見出しの行');
  assert.equal(norm(std.textContent), '☰取引先取引先一覧新規');
  w.press('製品のボタン', '新規');
  await settle();
  await w.typeInto('項目', '取引先名', 'テスト建設');
  w.press('製品のボタン', '保存 & 新規');
  await settle();
  assert.equal(w.here(), '取引先／取引先の新規作成');
  assert.equal(w.fieldText('取引先名'), '', '［保存 & 新規］の後の追加の画面は空');
  assert.match(w.notices(), /取引先「テスト建設」が作成されました。/);
  assert.ok(w.stage().querySelector('.wk-save-toast.sf'), 'Salesforce の形の通知（緑のトースト）');
  w.press('製品のボタン', 'キャンセル');
  await settle();
  assert.equal(w.shownRows('取引先の一覧')[0], '📄テスト建設', '一覧の先頭の行（入れていない列は空白）');
});

// 再検査の N1・N2 のうち、試験役の筋書き（test/walk-scenarios-records.test.js）が確かめていない所: 一覧のステータスの列と、編集の画面を開き直した時の値
test('N1: 一覧のステータスの列は、行のレコードごとのステータス（行から開いた詳細の画面は、行のステータスの列の値から始め、アクションで進めると一覧の行にも表示する）', async (t) => {
  const w = await bootWith(t, 'kintone', (st) => {
    const d = st.designs.find((x) => x.id === 'd-preq');
    const list = d.screens.find((s) => s.id === 's-pr-list').parts.find((p) => p.type === 'table');
    list.props.columns.push({ id: 'c-pr-st', ref: { itemId: 'i-pr-st', name: 'ステータス' } });
    list.view.samples['c-pr-st'] = ['課長承認待ち', '課長承認待ち', '申請前'];
  });
  w.press('アプリ', '取引先登録申請');
  w.press('行', ['登録申請の一覧', 3]);
  await settle();
  assert.deepEqual([w.fieldText('会社名'), w.stepOn()], ['架空物産', '申請前'], '3 行目の詳細の画面は、行のステータスの列の値');
  w.press('リンク', '一覧に戻る');
  w.press('行', ['登録申請の一覧', 1]);
  await settle();
  await w.act('承認する');
  assert.equal(w.stepOn(), '部長承認待ち');
  w.press('リンク', '一覧に戻る');
  await settle();
  assert.deepEqual(w.shownRows('登録申請の一覧').map((r) => r.replace(/^.*(東京都|大阪府|愛知県)/, '')), ['部長承認待ち', '課長承認待ち', '申請前'], '進めたのは 1 行目のレコードだけ');
});

test('N2: 編集の画面は、開くたびに今開いているレコードの値で始める（保存しないで戻った時の入力した値は残さない）', async (t) => {
  const w = await bootWith(t, 'kintone', () => {});
  w.press('アプリ', '取引先台帳');
  w.press('行', ['取引先の一覧', 2]);
  await settle();
  w.press('レコードを編集する');
  await settle();
  await w.typeInto('項目', '会社名', '保存しない会社');
  w.press('戻る');
  w.press('レコードを編集する');
  await settle();
  assert.equal(w.here(), '取引先台帳／取引先の編集');
  assert.equal(w.fieldText('会社名'), '見本工業', '保存しなかった値は残さない');
});
