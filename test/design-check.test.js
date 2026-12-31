'use strict';
// v2.2.0 段階 4: 画面設計点検（ツールバーの［点検］と、AI のツール check_design）のテスト。
// 見える位置へ動かすこと・ツールバーのはみ出しは、jsdom では測れないので tools/shoot-app-search.js で確かめる。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { screen, item, ipart, design, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const part = (id, type, label, props = {}) => ({ id, type, x: 40, y: 400, w: 120, h: 40, no: null, label, labelPos: 'top', sample: '', placeholder: '', props });
const move = (props = {}) => ({ style: 'primary', action: '', to: '', designId: '', screenId: '', url: '', ...props });
// 点検で見つかる所: ボタン 1・リンク 1（通知文のあるボタンと、移動先のあるボタンは数えない）・画面に置いていない項目 1・名前のない項目 2（最初の名前のままの項目を含む）
function checkState() {
  return {
    schemaVersion: 2, settings: { customTargets: [], mapPos: {} },
    designs: [design('d1', '備品申請', 'claude', {
      items: [item('i1', '品名', 'text1'), item('i2', '数量', 'number'), item('i3', '', 'text1'), item('i4', '項目名', 'date')],
      screens: [
        screen('s1', '一覧', [part('b1', 'button', '新規', move({ to: 'screen', screenId: 's2' }))]),
        screen('s2', '承認', [ipart('p1', 32, 64, 1, 'i1'), ipart('p3', 32, 164, 5, 'i3'), ipart('p4', 32, 264, 6, 'i4', 'date'),
          part('b2', 'button', '差し戻す', move()), part('b3', 'button', '印刷する', move({ notice: '印刷しました。' })), part('l1', 'link', '規程を見る', move())]),
      ],
    }), design('d2', '問題なし', 'claude')],
  };
}
const sidebarAPI = () => ({ status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} });
async function boot(t, { state = checkState(), sidebar = true, open = 'd1', ...opts } = {}) {
  const app = bootApp({ ...(opts.html ? {} : { localStorage: { [STORAGE_KEY]: JSON.stringify(state) } }), ...(sidebar ? { aiSidebarAPI: sidebarAPI() } : {}), ...opts });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (s) => app.document.querySelector(s);
  const $$ = (s) => [...app.document.querySelectorAll(s)];
  const click = (s) => { const el = typeof s === 'string' ? $(s) : s; assert.ok(el, `${s} がない`); el.click(); };
  // [種類の見出し, 件数, [行の場所]]
  const groups = () => $$('#side-check .ck-group').map((g) => [g.querySelector('h4 span').textContent, g.querySelector('h4 .n').textContent, [...g.querySelectorAll('.ck-row b')].map((b) => b.textContent)]);
  const row = (text) => $$('#side-check .ck-row').find((r) => r.querySelector('b').textContent === text);
  const tabs = () => $$('#side-panel .side-tab').filter((b) => !b.hidden).map((b) => `${b.textContent.replace('完了', '')}${b.classList.contains('on') ? '*' : ''}`);
  if (open) T.openDesign(open);
  await tick();
  return { app, T, $, $$, click, groups, row, tabs };
}
const LISTED = [
  ['移動先のないボタン・リンク', '2', ['承認 ＞ 差し戻す', '承認 ＞ 規程を見る']],
  ['画面に置いていない項目', '1', ['数量']],
  ['名前のない項目', '2', ['承認 ＞ 5 テキスト（1行）', '承認 ＞ 6 日付']],
  ['設定が途中の項目とアイテム', '0', []], // v2.3.1 の A7 で追加した種類
];

test('［点検］で、点検結果を種類ごとに右のパネルに表示する。もう一度押すと閉じる', async (t) => {
  const { T, $, click, groups, tabs } = await boot(t);
  assert.deepEqual(tabs(), ['設定*', 'AI に指示する']);
  click('#tb-check');
  assert.equal($('#side-check .ck-title').textContent, '点検結果 5 件');
  assert.deepEqual(groups(), LISTED);
  assert.deepEqual(tabs(), ['設定', '点検*', 'AI に指示する']);
  assert.equal($('#side-settings').hidden, true);
  assert.equal($('#tb-check').classList.contains('on'), true);
  click('#tb-check');
  assert.deepEqual(tabs(), ['設定*', 'AI に指示する']);
  assert.equal($('#side-settings').hidden, false);
  assert.equal($('#side-check').hidden, true);
  assert.equal(T.ui.check, null);
});

test('行を押すと、その画面を開いてアイテムを選び、［設定］に変わって「点検結果へ戻る（残り N 件）」を表示する。直した行は一覧から消える', async (t) => {
  const { T, $, click, groups, row, tabs } = await boot(t);
  click('#tb-check');
  click(row('承認 ＞ 差し戻す'));
  assert.deepEqual([T.ui.screenId, T.ui.partId], ['s2', 'b2']);
  assert.deepEqual(tabs(), ['設定*', '点検', 'AI に指示する']);
  assert.equal($('#side-settings').hidden, false);
  assert.equal($('#side-check [data-action="show-check-tab"]').textContent, '点検結果へ戻る（残り 5 件）');
  const back = $('#side-check [data-action="show-check-tab"]');
  T.actions.updatePart('d1', 's2', 'b2', { props: { to: 'screen', screenId: 's1' } });
  assert.equal(back.textContent, '点検結果へ戻る（残り 4 件）');
  assert.equal($('#side-check [data-action="show-check-tab"]'), back, 'ボタンを作り直さない（入力欄を離れた時の保存で、押したボタンが消えないように）');
  click(back);
  assert.deepEqual(groups()[0], ['移動先のないボタン・リンク', '1', ['承認 ＞ 規程を見る']]);
  // 通知文を入力した所も、一覧から消える（行の案内のとおり）
  assert.match(row('承認 ＞ 規程を見る').textContent, /画面を移らない時は、通知文を入力すると一覧から消えます/);
  T.actions.updatePart('d1', 's2', 'l1', { props: { notice: '規程を開きました。' } });
  assert.deepEqual(groups()[0], ['移動先のないボタン・リンク', '0', []]);
});

test('画面に置いていない項目の行は、データベースの項目を開いてその項目を選ぶ。画面に置くと一覧から消える', async (t) => {
  const { T, $, click, groups, row } = await boot(t);
  click('#tb-check');
  click(row('数量'));
  assert.deepEqual([T.ui.panel, T.ui.itemId], ['items', 'i2']);
  assert.ok($('#db-view tr.sel'));
  assert.equal($('#side-check [data-action="show-check-tab"]').textContent, '点検結果へ戻る（残り 5 件）');
  click('[data-action="show-check-tab"]');
  T.openScreen('s1');
  T.actions.addItemPart('d1', 's1', 'i2', { x: 32, y: 64 });
  assert.deepEqual(groups()[1], ['画面に置いていない項目', '0', []]);
});

test('名前のない項目の行は、置いた画面のアイテムを選ぶ。最初の名前「項目名」のままの項目も数える', async (t) => {
  const { T, click, groups, row } = await boot(t);
  click('#tb-check');
  click(row('承認 ＞ 6 日付'));
  assert.deepEqual([T.ui.screenId, T.ui.partId], ['s2', 'p4']);
  T.actions.updateItem('d1', 'i4', { label: '希望日' });
  click('[data-action="show-check-tab"]');
  assert.deepEqual(groups()[2], ['名前のない項目', '1', ['承認 ＞ 5 テキスト（1行）']]);
});

test('0 件の時は、問題がないことと、点検した種類を表示する', async (t) => {
  const { T, $, click } = await boot(t, { open: 'd2' });
  click('#tb-check');
  assert.equal($('#side-check .ck-title').textContent, '点検結果 0 件');
  assert.match($('#side-check .ck-ok').textContent, /問題は見つかりませんでした/);
  assert.deepEqual([...$('#side-check').querySelectorAll('.ck-ok li')].map((e) => e.textContent), ['移動先のないボタン・リンク', '画面に置いていない項目', '名前のない項目', '設定が途中の項目とアイテム']);
  T.openDesign('d1');
  assert.equal(T.ui.check, null, 'ほかの画面設計を開くと、点検を終える');
});

test('タブの関係: 一覧の表示中にアイテムを選んでも変えず、ダブルクリックで［設定］に変える。［AI に指示する］とは切り替える', async (t) => {
  const { app, T, $, click, tabs } = await boot(t);
  click('#side-tab-ai');
  click('#tb-check');
  assert.deepEqual(tabs(), ['設定', '点検*', 'AI に指示する'], 'AI の表示中に押すと、点検に変わる');
  assert.equal($('#ai-side').hidden, true);
  T.openScreen('s2');
  T.selectPart('b2');
  assert.deepEqual(tabs(), ['設定', '点検*', 'AI に指示する']);
  $('#stage .part[data-part-id="b2"]').dispatchEvent(new app.window.MouseEvent('dblclick', { bubbles: true }));
  assert.deepEqual(tabs(), ['設定*', '点検', 'AI に指示する']);
  click('#side-tab-ai');
  assert.deepEqual(tabs(), ['設定', '点検', 'AI に指示する*']);
  assert.equal($('#side-check').hidden, true);
  click('#side-tab-check');
  assert.deepEqual(tabs(), ['設定', '点検*', 'AI に指示する']);
  click('#side-tab-settings');
  assert.deepEqual(tabs(), ['設定*', '点検', 'AI に指示する']);
  click('#side-check [data-action="end-check"]');
  assert.deepEqual(tabs(), ['設定*', 'AI に指示する']);
  await new Promise((r) => setTimeout(r, 100)); // AI サイドバーの状態の読み取りが終わってから、ページを閉じる
});

test('設定のない画面遷移図でも、点検結果の一覧を表示する', async (t) => {
  const { T, $, click, tabs } = await boot(t);
  T.runCommand('openFlow');
  assert.equal($('#side-panel').hidden, true);
  click('#tb-check');
  assert.equal($('#side-panel').hidden, false);
  assert.deepEqual(tabs(), ['点検*', 'AI に指示する']);
});

test('ブラウザと出力した HTML（AI サイドバーのない時）でも使える。出力した HTML では、入っていない画面設計への移動先を、見つからない所に数えない', async (t) => {
  const st = checkState();
  st.designs[0].screens[1].parts.push(part('b9', 'button', '問題なしへ', move({ to: 'screen', designId: 'd2', screenId: 's-d2' })));
  // ルックアップ元の画面設計も HTML に入らないので、「見つかりません」の行にしない（監査の指摘）
  st.designs[1].items = [item('k1', '取引先コード', 'text1')];
  st.designs[1].screens = [{ ...screen('s-d2', '取引先の詳細', [ipart('q1', 32, 64, 1, 'k1')]), kind: 'detail' }];
  st.designs[0].items.push({ ...item('i9', '取引先', 'text1'), lookup: { db: { designId: 'd2', name: '問題なし' }, key: { itemId: 'k1', name: '取引先コード' }, copies: [] } });
  st.designs[0].screens.push({ ...screen('s3', '詳細', [ipart('p9', 32, 64, 1, 'i9')]), kind: 'detail' });
  const out = [];
  const a = await boot(t, { state: st, sidebar: false, exportAPI: { saveHtml: async (p) => { out.push(p); return { ok: true, path: 'a.html' }; } } });
  assert.deepEqual(a.tabs(), ['設定']);
  a.click('#tb-check');
  assert.deepEqual(a.groups(), LISTED);
  assert.deepEqual(a.tabs(), ['設定', '点検*']);
  a.click(a.row('承認 ＞ 差し戻す'));
  assert.deepEqual(a.tabs(), ['設定*', '点検']);
  a.click('[data-action="end-check"]');
  assert.deepEqual(a.tabs(), ['設定']);
  const done = a.T.openExportDialog('d1');
  await tick();
  a.$('[data-xkind="html"]').click();
  a.$('[data-dlg="ok"]').click();
  await tick();
  await done;
  const v = await boot(t, { html: out.pop().html, url: 'https://localhost/vendor/a.html', sidebar: false, open: null });
  v.click('#tb-check');
  assert.deepEqual(v.groups(), LISTED);
  assert.match(v.$('#side-check').textContent, /ほかの画面設計への移動先とルックアップ元は、この HTML では点検しません/);
});

test('前の版を見ている間も点検できる（見ている版の中身を点検し、そのことを表示する）', async (t) => {
  const { T, $, click, groups } = await boot(t);
  T.actions.addRevision('d1', { version: '第1版', note: '' });
  T.actions.updatePart('d1', 's2', 'b2', { props: { to: 'screen', screenId: 's1' } });
  T.startViewRevision(T.currentDesign().revisions.at(-1).id);
  assert.equal($('#tb-check').disabled, false);
  click('#tb-check');
  assert.deepEqual(groups(), LISTED);
  assert.match($('#side-check').textContent, /見ている前の版の点検結果です/);
  T.leaveViewing();
  assert.equal(groups()[0][1], '1');
});

test('ヘッダーの同じ問題が 2 つ以上の画面にある時は、1 行にまとめて画面の数を書く', async (t) => {
  const st = checkState();
  st.designs[0].target = 'kintone';
  st.designs[0].look = 'kintone';
  st.designs[0].screens = [screen('s1', '一覧', [], { kind: 'list' }), screen('s2', '詳細', [], { kind: 'detail' })];
  const { T, groups, click } = await boot(t, { state: st });
  click('#tb-check');
  const moves = groups()[0][2];
  assert.equal(moves.filter((x) => /レコードを追加する/.test(x)).length, 1, JSON.stringify(moves));
  const r = plain(T.designCheckRows(T.store.state, T.currentDesign())).find((x) => /レコードを追加する/.test(x.title));
  assert.equal(r.more, 1);
});

test('AI のツール check_design: 画面の点検結果と同じ中身を返す。読み取り専用', async (t) => {
  const { T } = await boot(t);
  const before = JSON.stringify(T.store.state);
  const r = plain(await T.aiDispatch('check_design', { design: '備品申請' }, { session: 's', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(r.result.design, { id: 'd1', name: '備品申請' });
  assert.deepEqual(r.result.summary, { total: 5, deadEnds: 2, unplacedItems: 1, unnamedItems: 2, incomplete: 0 });
  assert.deepEqual(r.result.deadEnds[0], { screen: { id: 's2', name: '承認' }, item: { id: 'b2', type: 'button', label: '差し戻す' }, reason: 'このボタンには移動先がありません', todo: '移動先を選びます。画面を移らない時は、通知文を入力すると一覧から消えます。' });
  assert.deepEqual(r.result.unplacedItems.map((x) => [x.id, x.name, x.type]), [['i2', '数量', 'number']]);
  assert.deepEqual(r.result.unnamedItems.map((x) => [x.id, x.name, x.screen && x.screen.name]), [['i3', '', '承認'], ['i4', '項目名', '承認']]);
  assert.equal(r.result.nextCursor, null);
  assert.equal(JSON.stringify(T.store.state), before);
  const rows = plain(T.designCheckRows(T.store.state, T.currentDesign()));
  assert.equal(rows.length, r.result.summary.total);
  assert.equal(T.AI_TOOLS.check_design.write, false);
});

test('タブ・タイル・ツリーの行は、案内のとおり移動先に今の画面を選ぶと、点検結果から消える', async (t) => {
  const state = checkState();
  state.designs[0].screens = [screen('s1', '台帳', [
    part('tb', 'tabs', '', { tabs: ['基本', '添付'], current: '基本' }),
    part('tm', 'tileMenu', '', { tiles: '申請' }),
    part('tr', 'tree', '', { lines: '本社\n工場', current: '本社' }),
  ])];
  const { app, T, $, click, row } = await boot(t, { state });
  const change = (sel, value) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.value = value; el.dispatchEvent(new app.window.Event('change', { bubbles: true })); };
  click('#tb-check');
  for (const [name, kind, pick] of [
    ['台帳 ＞ 添付', 'タブ', () => change('#side-settings select[data-mt="tab"][data-i="1"][data-f="screen"]', 's1')],
    ['台帳 ＞ 申請', 'タイル', () => change('#side-settings select[data-mt="tile"][data-i="0"][data-f="screen"]', 's1')],
    ['台帳 ＞ 工場', '行', () => { change('#side-settings select[data-mt="line-add"]', '工場'); change('#side-settings select[data-mt="line"][data-key="工場"][data-f="screen"]', 's1'); }],
  ]) {
    assert.ok(row(name), `${name} の行がない: ${plain(T.designCheckRows(T.store.state, T.currentDesign())).map((r) => r.title)}`);
    assert.match(row(name).textContent, new RegExp(`${kind}移動先を選びます。画面を移らない時は、この画面を選ぶと一覧から消えます。`));
    click(row(name));
    pick();
    click('#ck-back');
    assert.equal(row(name), undefined, `${name} の行が残っている`);
  }
});

// ── 監査の指摘（段階 4）──
test('設定の区分を閉じていても、行を押すと、直す欄を表示してフォーカスを移す。区分の開閉の記録は変えない', async (t) => {
  const { app, T, $, click, row } = await boot(t);
  const at = () => { const e = app.document.activeElement; return e.dataset.pf || e.dataset.mt || e.id; };
  T.openScreen('s2');
  T.selectPart('b2');
  const folds = () => app.document.querySelectorAll('#side-settings details[data-fold-key]');
  [...folds()].map((f) => f.dataset.foldKey).forEach((k) => { if ($(`#side-settings [data-fold-key="${k}"]`).open) T.runCommand('toggleSettingFold', k); });
  T.selectPart('p4');
  [...folds()].map((f) => f.dataset.foldKey).forEach((k) => { if ($(`#side-settings [data-fold-key="${k}"]`).open) T.runCommand('toggleSettingFold', k); });
  const prefs = JSON.stringify(T.panelPrefs.folds);
  click('#tb-check');
  click(row('承認 ＞ 差し戻す'));
  assert.equal(at(), 'props.to');
  assert.equal(app.document.activeElement.closest('details').open, true);
  click('#ck-back');
  click(row('承認 ＞ 6 日付'));
  assert.equal(at(), 'label');
  assert.equal(app.document.activeElement.closest('details').open, true);
  assert.equal(JSON.stringify(T.panelPrefs.folds), prefs);
});

test('タブ・タイル・ツリーの行を押すと、漏れているその行の移動先の欄へ移る', async (t) => {
  const state = checkState();
  state.designs[0].screens = [screen('s1', '台帳', [
    part('tb', 'tabs', '', { tabs: ['基本', '添付', '履歴'], current: '基本', tabTargets: [null, { designId: '', screenId: 's1' }, null] }),
    part('tm', 'tileMenu', '', { tiles: '申請\n承認', tileTargets: [{ designId: '', screenId: 's1' }, null] }),
    part('tr', 'tree', '', { lines: '本社\n工場\n倉庫', current: '本社', lineTargets: { 工場: { designId: '', screenId: 's1' } } }),
  ])];
  const { app, T, click, row } = await boot(t, { state });
  click('#tb-check');
  const before = JSON.stringify(T.store.state);
  for (const [name, mt, key] of [['台帳 ＞ 履歴', 'tab', '2'], ['台帳 ＞ 承認', 'tile', '1'], ['台帳 ＞ 倉庫', 'line', '倉庫']]) {
    click(row(name));
    const el = app.document.activeElement;
    assert.deepEqual([el.dataset.mt, el.dataset.i || el.dataset.key, el.dataset.f], [mt, key, 'screen'], name);
    assert.equal(JSON.stringify(T.store.state), before, '行を開いただけでは、変更しない');
    el.value = 's1';
    el.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    click('#ck-back');
    assert.equal(row(name), undefined, `${name} の行が残っている`);
    T.store.undo();
  }
});

test('［次の結果を開く］で、一覧へ戻らずに次の行を開く。直して行が消えた時は、次の行を飛ばさない。最後の次は先頭に戻る', async (t) => {
  const { T, $, click } = await boot(t);
  click('#tb-check');
  click('#side-check .ck-row');
  assert.equal(T.ui.partId, 'b2');
  click('#ck-next');
  assert.equal(T.ui.partId, 'l1', '直さなかった時は、1 つ後の行');
  T.actions.updatePart('d1', 's2', 'l1', { props: { notice: '開きました。' } });
  click('#ck-next');
  assert.deepEqual([T.ui.panel, T.ui.itemId], ['items', 'i2'], '直した行が消えた時は、同じ位置に来た行');
  click('#ck-next');
  assert.equal(T.ui.partId, 'p3');
  click('#ck-next');
  assert.equal(T.ui.partId, 'p4');
  click('#ck-next');
  assert.equal(T.ui.partId, 'b2');
  assert.equal($('#ck-back').textContent, '点検結果へ戻る（残り 4 件）');
  ['i3', 'i4'].forEach((id) => T.actions.updateItem('d1', id, { label: `名前 ${id}` }));
  T.actions.addItemPart('d1', 's1', 'i2', { x: 32, y: 64 });
  assert.equal($('#ck-next').disabled, true, '残りが、開いている行だけの時は押せない');
});

test('画面種別が原因の行は、画面種別の変更を先に書き、画面種別を判定できない画面の名前を表示する。check_design も同じ', async (t) => {
  const st = checkState();
  Object.assign(st.designs[0], { target: 'kintone', look: 'kintone', screens: [screen('s1', '予約の一覧', []), screen('s2', '申込フォーム', []), screen('s3', '会場の案内', [], { kind: 'other' })] });
  const { T, click, $ } = await boot(t, { state: st });
  click('#tb-check');
  const rows = plain(T.designCheckRows(T.store.state, T.currentDesign())).filter((r) => r.kind === 'move');
  const add = rows.find((r) => /レコードを追加する/.test(r.title));
  assert.equal(add.todo, '追加か編集の役割の画面が既にある時は、その画面の画面種別を「追加」か「編集」に変えます。ない時は、追加の画面か編集の画面を追加します。画面種別を判定できない画面: 「申込フォーム」');
  assert.match($('#side-check').textContent, /画面種別を判定できない画面: 「申込フォーム」/);
  const r = plain(await T.aiDispatch('check_design', { design: 'd1' }, { session: 's', client: 'claude-code' }));
  assert.ok(r.result.deadEnds.some((x) => x.todo === add.todo), JSON.stringify(r.result.deadEnds));
  T.actions.updateScreen('d1', 's2', { kind: 'add' });
  assert.equal(plain(T.designCheckRows(T.store.state, T.currentDesign())).some((x) => /レコードを追加する/.test(x.title)), false);
});

test('「URL を書く」で URL が空欄の時は、URL の空欄と書き、URL の欄へ移る', async (t) => {
  const st = checkState();
  st.designs[0].screens[1].parts.find((p) => p.id === 'b2').props.to = 'url';
  const { app, click, row } = await boot(t, { state: st });
  click('#tb-check');
  assert.match(row('承認 ＞ 差し戻す').textContent, /URL が空欄です。URL を入力します。/);
  assert.doesNotMatch(row('承認 ＞ 差し戻す').textContent, /移動先を選びます/);
  click(row('承認 ＞ 差し戻す'));
  assert.equal(app.document.activeElement.dataset.pf, 'props.url');
});

test('［点検］をキーで押した時は、一覧の先頭の行へフォーカスを移す。マウスで押した時は移さない。行の吹き出しに名前の全文を表示する', async (t) => {
  const { app, $, click } = await boot(t);
  const press = (detail) => $('#tb-check').dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  press(1);
  assert.equal(app.document.activeElement.closest('.ck-row'), null);
  press(1);
  press(0);
  assert.equal(app.document.activeElement, $('#side-check .ck-row'));
  assert.equal($('#side-check .ck-row').title, '承認 ＞ 差し戻す\nこのボタンには移動先がありません');
  click('[data-action="end-check"]');
});
