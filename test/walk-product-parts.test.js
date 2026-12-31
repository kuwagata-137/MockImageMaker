'use strict';
// v2.1.0 の 2 回目の受入検査の直し: 製品で押して移れる部位を、操作確認で押せるようにする。
// お客さまポータルのヘッダー（ロゴ・サイト名・メニュー・右上のボタン・検索）・kintone の一覧の切り替え・ルックアップの値・関連レコード一覧の［一覧で表示］・
// 表の列のボタン（ステータスの操作）・小さなウィンドウの ✕。押して移れる先の一覧（walkMovesOf）と check_walkthrough の deadEnds も同じ一覧で数える。
// ユーザーの指示（原文）「すべてのアプリのすべての分岐をつくれ」「本物操作してるのと同じで作れ」。画面設計の名前は架空の業務（会員サイト・工事管理・顧客）だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (a, sel) => a.document.querySelector(sel);
const $$ = (a, sel) => [...a.document.querySelectorAll(sel)];

const screen = (id, name, parts = [], extra = {}) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const design = (id, name, screens, extra = {}) => ({
  id, name, target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens, mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const at = (x, y, w, h) => ({ x, y, w, h, no: null });
const item = (id, name, type, extra = {}) => ({ id, name, type, required: false, memo: '', props: {}, lookup: null, link: null, ...extra });
const field = (id, itemId, y) => ({ id, type: 'text1', ...at(40, y, 320, 64), itemId, labelPos: 'top', sample: '', placeholder: '' });
const table = (id, label, kind, cols, samples, props = {}) => ({
  id, type: 'table', tableKind: kind, ...at(40, 400, 900, 200), label,
  props: { columns: cols.map(([cid, name]) => ({ id: cid, ref: { itemId: '', name } })), ...props },
  view: { rows: samples[0].length, samples: Object.fromEntries(cols.map(([cid], j) => [cid, samples[j]])), widths: {} },
});
const STATES = [{ id: 't1', name: '計画中' }, { id: 't2', name: '施工中' }, { id: 't3', name: '中止' }];
const ACTIONS = [{ id: 'a1', name: '着工する', from: 't1', to: 't2', role: '担当者', cond: '' }, { id: 'a2', name: '中止する', from: 't1', to: 't3', role: '担当者', cond: '' }];

// 会員サイト（お客さまポータル）: 会員ホーム・お知らせ一覧・お知らせの詳細（メニュー「お知らせ」）。メニュー「よくある質問」には画面がない
// 工事管理（kintone）: 工事の一覧・中止した工事の一覧（2 つの一覧）・工事の詳細（ルックアップ「顧客コード」「取引先コード」・関連レコード一覧）
// 顧客: 顧客の一覧・顧客の基本情報（顧客コードを置く）・顧客の取引履歴（取引先コードを置く）
function sampleState() {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      design('d-portal', '会員サイト', [
        screen('s-ph', '会員ホーム', [], { headerKind: 'portal', kind: 'home' }),
        screen('s-pn', 'お知らせ一覧', [], { headerKind: 'portal', portalMenu: 'お知らせ' }),
        screen('s-pd', 'お知らせの詳細', [], { headerKind: 'portal', portalMenu: 'お知らせ', kind: 'detail' }),
      ], { look: 'standard', portal: { site: '会員サイト', menu: ['お知らせ', 'よくある質問'], button: 'ログイン' } }),
      design('d-work', '工事管理', [
        screen('s-wl', '工事の一覧', [table('p-wl', '工事の一覧', 'records', [['c1', '工事名'], ['c2', 'ステータス'], ['c3', '操作'], ['c4', '取消']],
          [['道路補修', '橋の塗装'], ['計画中', '計画中'], ['［中止する］', '［中止する］'], ['［取り消す］', '［取り消す］']])], { kind: 'list' }),
        screen('s-wl2', '中止した工事の一覧', [], { kind: 'list' }),
        screen('s-wd', '工事の詳細', [field('p-bno', 'i-bno', 120), field('p-wno', 'i-wno', 200),
          table('p-rel', '関連する顧客', 'related', [['r1', '顧客コード']], [['B-1', 'B-2']], { db: { designId: 'd-budget', name: '顧客' } })], { kind: 'detail', itemView: 'show' }),
        screen('s-wa', '工事の登録', [], { kind: 'add' }),
      ], {
        items: [
          item('i-st', 'ステータス', 'status', { props: { states: STATES, actions: ACTIONS } }),
          item('i-bno', '顧客コード', 'text1', { lookup: { db: { designId: 'd-budget', name: '顧客' }, key: { itemId: 'b-bno', name: '顧客コード' }, copies: [] } }),
          item('i-wno', '取引先コード', 'text1', { lookup: { db: { designId: 'd-budget', name: '顧客' }, key: { itemId: 'b-wno', name: '取引先コード' }, copies: [] } }),
        ],
      }),
      design('d-budget', '顧客', [
        screen('s-bl', '顧客の一覧', [], { kind: 'list' }),
        screen('s-bd1', '顧客の基本情報', [field('q1', 'b-bno', 120)], { kind: 'detail', itemView: 'show' }),
        screen('s-bd2', '顧客の取引履歴', [field('q2', 'b-wno', 120)], { kind: 'detail', itemView: 'show' }),
      ], { items: [item('b-bno', '顧客コード', 'text1'), item('b-wno', '取引先コード', 'text1')] }),
    ],
  });
}

async function boot(t, designId, screenId) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign(designId);
  api.openScreen(screenId);
  api.runCommand('startWalkthrough');
  return { app: a, api };
}
const here = (api) => `${api.walkState().designId}/${api.walkState().screenId}`;
const message = (a) => ($(a, '#wk-msg').hidden ? '' : $(a, '#wk-msg').textContent);
const moveList = (moves) => plain(moves.map((m) => [m.via, m.to ? `${m.to.designId}/${m.to.screenId}` : null, m.label]));
const resOf = (r) => (r && r.result !== undefined ? r.result : r);
const designOf = (api, id) => api.store.state.designs.find((x) => x.id === id);
const screenOf = (api, d, id) => designOf(api, d).screens.find((x) => x.id === id);

test('お客さまポータルのヘッダー: ロゴとサイト名はホーム、メニューはそのメニューの画面、移る画面のないメニューと右上のボタンは知らせる', async (t) => {
  const { app, api } = await boot(t, 'd-portal', 's-pd');
  assert.deepEqual(moveList(api.walkMovesOf(designOf(api, 'd-portal'), screenOf(api, 'd-portal', 's-pd'), 'kintone')), [
    ['portal', 'd-portal/s-ph', 'ロゴ'], ['portal', 'd-portal/s-ph', '会員サイト'], ['portal', 'd-portal/s-pn', 'お知らせ'], ['portal', null, 'よくある質問'],
  ], 'メニュー「お知らせ」は、下線を付ける画面のうち詳細でない画面（お知らせ一覧）へ移る');
  const band = () => $(app, '#wk-stage .ptb');
  click(band().querySelector('.ptb-menu > i'));
  assert.equal(here(api), 'd-portal/s-pn');
  click(band().querySelector('.ptb-logo'));
  assert.equal(here(api), 'd-portal/s-ph');
  click(band().querySelectorAll('.ptb-menu > i')[1]);
  assert.equal(here(api), 'd-portal/s-ph', '画面のないメニューでは移らない');
  assert.match(message(app), /メニュー「よくある質問」の画面がありません/);
  click(band().querySelector('.ptb-btn'));
  assert.equal(message(app), 'この箇所は、この試作品には入っていません');
  click(band().querySelector('.ptb-search'));
  assert.equal(message(app), '検索は、この試作品には入っていません');
  const r = resOf(await api.aiDispatch('check_walkthrough', { target: 'kintone' }));
  assert.ok(r.deadEnds.some((x) => x.place === 'よくある質問' && /画面がありません/.test(x.reason)), 'check_walkthrough の deadEnds に、帯の所（place）として挙げる');
});

test('kintone の一覧の切り替え: 帯の一覧の名前 ▾ で、画面種別が一覧の画面を並べたメニューを開き、選ぶとその一覧へ移る', async (t) => {
  const { app, api } = await boot(t, 'd-work', 's-wl');
  assert.ok(moveList(api.walkMovesOf(designOf(api, 'd-work'), screenOf(api, 'd-work', 's-wl'), 'kintone')).some(([v, to]) => v === 'view' && to === 'd-work/s-wl2'));
  click($(app, '#wk-stage .wkk-view'));
  const rows = $$(app, '#wk-stage .wkk-views > span');
  assert.deepEqual(rows.map((x) => x.textContent), ['工事の一覧', '中止した工事の一覧']);
  click(rows[1]);
  assert.equal(here(api), 'd-work/s-wl2');
  assert.equal($(app, '#wk-stage .wkk-views'), null, '移るとメニューは閉じる');
});

test('Salesforce の一覧の切り替え: 一覧の画面が 2 つ以上ある時は、見出しの行の一覧の名前 ▾ で切り替える', async (t) => {
  const st = sampleState();
  st.designs.push(design('d-sf', '案件', [screen('s-sl', 'すべての案件', [], { kind: 'list' }), screen('s-sl2', '自分の案件', [], { kind: 'list' }), screen('s-sa', '案件の新規作成', [], { kind: 'add' })],
    { target: 'salesforce', look: 'salesforce' }));
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-sf');
  api.openScreen('s-sl');
  api.runCommand('startWalkthrough');
  assert.ok(moveList(api.walkMovesOf(designOf(api, 'd-sf'), screenOf(api, 'd-sf', 's-sl'), 'salesforce')).some(([v, to]) => v === 'view' && to === 'd-sf/s-sl2'));
  click($(a, '#wk-stage .wsf-std .wkk-view'));
  click($$(a, '#wk-stage .wkk-views > span')[1]);
  assert.equal(here(api), 'd-sf/s-sl2');
});

test('ルックアップの値:詳細の画面で値を押すと、検索に使う元の項目を置いたルックアップ元の詳細の画面へ移る。項目の移動先があれば、それへ移る', async (t) => {
  const { app, api } = await boot(t, 'd-work', 's-wd');
  const moves = moveList(api.walkMovesOf(designOf(api, 'd-work'), screenOf(api, 'd-work', 's-wd'), 'kintone'));
  assert.ok(moves.some(([v, to, l]) => v === 'lookup' && to === 'd-budget/s-bd1' && l === '顧客コード（値）'));
  assert.ok(moves.some(([v, to, l]) => v === 'lookup' && to === 'd-budget/s-bd2' && l === '取引先コード（値）'));
  click($(app, '#wk-stage .part[data-part-id="p-wno"]'));
  assert.equal(here(api), 'd-budget/s-bd2', '取引先コードは、顧客の取引履歴へ');
  // AI の edit_parts の to で、項目の移動先を書く（画面だけ）
  api.runCommand('endWalkthrough');
  const d = designOf(api, 'd-work');
  await api.aiDispatch('edit_parts', { design: d.id, screen: 's-wd', expect: d.updatedAt, ops: [{ op: 'update', part: 'p-bno', to: { design: '顧客', screen: '顧客の一覧' } }] });
  const got = resOf(await api.aiDispatch('get_screen', { design: 'd-work', screen: 's-wd' }));
  assert.equal(got.parts.find((x) => x.id === 'p-bno').to.screen, '顧客の一覧');
  const dd = designOf(api, 'd-work');
  assert.deepEqual(moveList(api.walkMovesOf(dd, dd.screens.find((x) => x.id === 's-wd'), 'kintone')).find(([, , l]) => l === '顧客コード（値）'), ['lookup', 'd-budget/s-bl', '顧客コード（値）']);
  const bad = await api.aiDispatch('edit_parts', { design: dd.id, screen: 's-wd', expect: dd.updatedAt, ops: [{ op: 'update', part: 'p-bno', to: { back: true } }] });
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /画面（または null）だけ/);
});

test('関連レコード一覧の［一覧で表示］は関連先の一覧へ移る。表の列のボタンは、行のレコードのステータスの操作を実行する', async (t) => {
  const { app, api } = await boot(t, 'd-work', 's-wd');
  const all = $(app, '#wk-stage .part[data-part-id="p-rel"] .wk-relall');
  assert.equal(all.textContent, '一覧で表示');
  click(all);
  assert.equal(here(api), 'd-budget/s-bl');
  api.walkGoTo({ designId: 'd-work', screenId: 's-wl' });
  const cells = () => $$(app, '#wk-stage .part[data-part-id="p-wl"] td.wk-act');
  assert.equal(cells().length, 2, '操作と同じ名前の列（操作）だけを、押せる列のボタンにする');
  click(cells()[1]);
  assert.match(message(app), /ステータスが「中止」になりました/);
  assert.equal(here(api), 'd-work/s-wl', '画面は移らない');
  const rows = $$(app, '#wk-stage .part[data-part-id="p-wl"] tr').filter((r) => !r.querySelector('th'));
  assert.deepEqual(rows.map((r) => r.querySelectorAll('td')[2].textContent.trim()), ['計画中', '中止'], '押した行のレコードだけが進む');
  click(cells()[1]);
  assert.match(message(app), /今のステータス「中止」では、操作「中止する」を実行できません/);
  const r = resOf(await api.aiDispatch('check_walkthrough', { target: 'kintone' }));
  assert.ok(r.deadEnds.some((x) => x.item && x.item.id === 'p-wl' && /列のボタン「取り消す」には、同じ名前のステータスの操作も、列ボタンの移動先・通知文もありません/.test(x.reason)), '同じ名前の操作も列ボタン（2026-12-17）もない列のボタンは deadEnds に数える');
});

test('小さなウィンドウの ✕: 見本のすべての小さなウィンドウの画面で押せる印があり、押すと前の画面（ない時は下に重ねた画面）へ移る', async (t) => {
  const st = sampleState();
  st.designs[1].screens.push(screen('s-win', '取消の確認', [], { overlay: { under: 's-wd', pos: 'center', foot: false } }),
    screen('s-chat', 'AI アシスタント', [], { overlay: { under: 's-wl', pos: 'bottomRight', foot: false } }));
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  for (const [win, under] of [['s-win', 's-wd'], ['s-chat', 's-wl']]) {
    api.openDesign('d-work');
    api.openScreen(win);
    api.runCommand('startWalkthrough');
    const x = $(a, '#wk-stage .sc-win .sc-win-x');
    assert.equal(x.dataset.wgo, 'winclose', `${win} の ✕ は押せる`);
    click(x);
    assert.equal(here(api), `d-work/${under}`);
    api.runCommand('endWalkthrough');
  }
});

// ── Salesforce のナビゲーションバーに追加するタブ（アプリの navTabs。2 回目の受入検査の直し）──
// 製品の標準のタブ（レポート・ダッシュボード）は、画面設計のタブではないため、アプリの設定でタブの名前と開く画面を書く
function navTabState() {
  const st = sampleState();
  st.designs.push(
    design('d-sf', '案件', [screen('s-sl', 'すべての案件', [], { kind: 'list' }), screen('s-sd', '案件の詳細', [], { kind: 'detail' })], { target: 'salesforce', look: 'salesforce' }),
    design('d-rep', 'レポート', [screen('s-rl', 'レポートの一覧', [], { kind: 'list' }), screen('s-rd', 'レポートの表示', [], { kind: 'detail' })], { target: 'salesforce', look: 'salesforce' }),
  );
  st.systems.push({ id: 'y-sales', name: '営業', target: 'salesforce', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds: ['d-sf'],
    roles: [], swimlane: { steps: [], edges: [] }, materials: [], revisions: [],
    navTabs: [{ name: 'レポート', designId: 'd-rep', screenId: 's-rl' }, { name: 'ダッシュボード', designId: '', screenId: '' }] });
  return st;
}
test('ナビゲーションバーに追加するタブ: 画面設計のタブの後ろに並び、押すと書いた画面へ移る。移動先のないタブは知らせ、deadEnds に数える', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(navTabState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const moves = moveList(api.walkMovesOf(designOf(api, 'd-sf'), screenOf(api, 'd-sf', 's-sl'), 'salesforce'));
  assert.deepEqual(moves.filter(([v]) => v === 'navtab'), [['navtab', 'd-rep/s-rl', 'タブ「レポート」'], ['navtab', null, 'タブ「ダッシュボード」']]);
  api.openDesign('d-sf');
  api.openScreen('s-sl');
  api.runCommand('startWalkthrough');
  const tabs = () => $$(a, '#wk-stage .sfb-tab');
  assert.deepEqual(tabs().map((x) => x.textContent), ['案件', 'レポート', 'ダッシュボード']);
  click(tabs()[1]);
  assert.equal(here(api), 'd-rep/s-rl');
  assert.deepEqual(tabs().map((x) => [x.textContent, x.classList.contains('on')]), [['案件', false], ['レポート', true], ['ダッシュボード', false]], 'タブの画面では、そのタブに下線を付け、一時タブを作らない');
  click(tabs()[2]);
  assert.equal(message(a), 'タブ「ダッシュボード」に移動先がありません');
  const r = resOf(await api.aiDispatch('check_walkthrough', { target: 'salesforce' }));
  assert.ok(r.deadEnds.some((x) => x.place === 'タブ「ダッシュボード」' && x.reason === 'タブ「ダッシュボード」に移動先がありません'));
  assert.ok(!r.unreachable.some((x) => x.screen.id === 's-rl'), 'タブの画面は、たどり着ける画面に数える');
  const pay = api.walkPayload(api.store.state, 'salesforce');
  assert.equal(pay.data.systems.find((x) => x.id === 'y-sales').navTabs.length, 2, '操作確認用 HTML にもタブを入れる');
});

test('ナビゲーションバーに追加するタブ: AI の update_system の navTabs で書き直し、get_system で読める。アプリの概要の欄でタブを追加・削除できる', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(navTabState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const y = () => api.store.state.systems.find((x) => x.id === 'y-sales');
  const w = await api.aiDispatch('update_system', { system: 'y-sales', expect: y().updatedAt, navTabs: [{ name: 'レポート', design: 'レポート', screen: 'レポートの表示' }] });
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.deepEqual(plain(y().navTabs), [{ name: 'レポート', designId: 'd-rep', screenId: 's-rd' }]);
  const g = resOf(await api.aiDispatch('get_system', { system: 'y-sales' }));
  assert.deepEqual(plain(g.navTabs), [{ name: 'レポート', design: { id: 'd-rep', name: 'レポート' }, screen: { id: 's-rd', name: 'レポートの表示' } }]);
  const bad = await api.aiDispatch('update_system', { system: 'y-sales', expect: y().updatedAt, navTabs: [{ name: 'X', design: 'レポート', screen: 'ない画面' }] });
  assert.equal(bad.ok, false);
  api.openSystem('y-sales');
  api.openSystemPanel('overview');
  click($(a, '[data-action="sys-tab-add"]'));
  assert.equal(y().navTabs.length, 2);
  click($$(a, '[data-action="sys-tab-del"]')[0]);
  assert.deepEqual(plain(y().navTabs), [{ name: '', designId: '', screenId: '' }]);
  const sel = $(a, '[data-sy="tab-design"]');
  sel.value = 'd-rep';
  sel.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  assert.deepEqual(plain(y().navTabs), [{ name: '', designId: 'd-rep', screenId: 's-rl' }], '画面設計を選ぶと、画面はその一覧の画面になる');
  await api.aiDispatch('update_system', { system: 'y-sales', expect: y().updatedAt, navTabs: null });
  assert.equal(y().navTabs, undefined, 'null で欄ごと消す');
});

test('ナビゲーションバーに追加するタブ: AI が変えたタブは「AI が変更する前の状態」の行から戻せる。タブのない古い写しに戻すと、タブなしになる', async (t) => {
  const st = navTabState();
  // タブの欄がない古い写し（説明だけが今と違う）
  st.systems[0].revisions = [{ id: 'r-old', kind: 'ai', date: OLD, note: '', snapshot: { name: '営業', description: '古い説明', target: 'salesforce', roles: [], swimlane: { steps: [], edges: [] }, designIds: ['d-sf'] } }];
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  const y = () => api.store.state.systems.find((x) => x.id === 'y-sales');
  const before = plain(y().navTabs);
  const w = await api.aiDispatch('update_system', { system: 'y-sales', expect: y().updatedAt, navTabs: [{ name: '分析', design: 'レポート', screen: 'レポートの表示' }] });
  assert.equal(w.ok, true, JSON.stringify(w));
  const row = y().revisions.filter((r) => r.kind === 'ai').pop();
  assert.notEqual(row.id, 'r-old', 'タブだけを変えても「AI が変更する前の状態」の行を残す');
  assert.ok(api.actions.restoreSystemRevision('y-sales', row.id));
  assert.deepEqual(plain(y().navTabs), before, 'AI が変える前のタブに戻る');
  assert.ok(api.actions.restoreSystemRevision('y-sales', 'r-old'));
  assert.equal(y().navTabs, undefined, 'タブの欄がない写しに戻すと、タブなし');
  assert.equal(y().description, '古い説明');
});

// kintone のスペースの関連リンク（アプリの spaceLinks。2 回目の受入検査の直し）
function spaceLinkState(withLinks = true) {
  const st = sampleState();
  st.systems.push({ id: 'y-work', name: '工事', target: 'kintone', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds: ['d-work'],
    roles: [], swimlane: { steps: [], edges: [] }, materials: [], revisions: [],
    ...(withLinks ? { spaceLinks: [{ name: '顧客の確認', designId: 'd-budget', screenId: 's-bd1' }, { name: '業務マニュアル', designId: '', screenId: '' }] } : {}) });
  return st;
}
test('スペースの関連リンク: スペースの画面に並び、押すと書いた画面へ移る。移動先のないリンクは通知し、deadEnds に数える', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(spaceLinkState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const moves = moveList(api.walkMovesOf(designOf(api, 'd-work'), screenOf(api, 'd-work', 's-wl'), 'kintone'));
  assert.deepEqual(moves.filter(([v]) => v === 'spacelink'), [['spacelink', 'd-budget/s-bd1', '関連リンク「顧客の確認」'], ['spacelink', null, '関連リンク「業務マニュアル」']]);
  api.openDesign('d-work');
  api.openScreen('s-wl');
  api.runCommand('startWalkthrough');
  click($(a, '#wk-stage [data-wgo="space"]'));
  const links = () => $$(a, '#wk-stage .wkk-c-link .wkk-row');
  assert.deepEqual(links().map((x) => x.textContent), ['顧客の確認', '業務マニュアル']);
  click(links()[1]);
  assert.equal(message(a), '関連リンク「業務マニュアル」に移動先がありません');
  click(links()[0]);
  assert.equal(here(api), 'd-budget/s-bd1');
  const r = resOf(await api.aiDispatch('check_walkthrough', { target: 'kintone' }));
  assert.ok(r.deadEnds.some((x) => x.place === '関連リンク「業務マニュアル」' && x.reason === '関連リンク「業務マニュアル」に移動先がありません'), JSON.stringify(r.deadEnds));
  const pay = api.walkPayload(api.store.state, 'kintone');
  assert.equal(pay.data.systems.find((x) => x.id === 'y-work').spaceLinks.length, 2, '操作確認用 HTML にも関連リンクを入れる');
});

test('スペースの関連リンク: 画面の id に「"」を含んでも、押すとその画面へ移る（押す所の印の data-sk を esc する）', async (t) => {
  const st = spaceLinkState();
  st.designs.find((x) => x.id === 'd-budget').screens.push(screen('q"1', '引用の画面', [], { kind: 'detail' }));
  st.systems[0].spaceLinks = [{ name: '引用', designId: 'd-budget', screenId: 'q"1' }];
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-work');
  api.openScreen('s-wl');
  api.runCommand('startWalkthrough');
  click($(a, '#wk-stage [data-wgo="space"]'));
  const link = $(a, '#wk-stage .wkk-c-link .wkk-row');
  assert.equal(link.dataset.sk, 'q"1');
  click(link);
  assert.equal(here(api), 'd-budget/q"1');
});

test('スペースの関連リンク: 書いていないアプリは今までどおりの見本の 1 行。AI の update_system の spaceLinks と、アプリの概要の欄で書ける。履歴の行から戻せる', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(spaceLinkState(false)) } });
  t.after(() => a.close());
  const api = await a.api();
  const y = () => api.store.state.systems.find((x) => x.id === 'y-work');
  api.openDesign('d-work');
  api.openScreen('s-wl');
  api.runCommand('startWalkthrough');
  click($(a, '#wk-stage [data-wgo="space"]'));
  assert.deepEqual($$(a, '#wk-stage .wkk-c-link .wkk-row').map((x) => [x.textContent, x.dataset.wgo]), [['業務マニュアル', 'none']]);
  api.runCommand('endWalkthrough');
  const w = await api.aiDispatch('update_system', { system: 'y-work', expect: y().updatedAt, spaceLinks: [{ name: '顧客', design: '顧客', screen: '顧客の一覧' }] });
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.deepEqual(plain(y().spaceLinks), [{ name: '顧客', designId: 'd-budget', screenId: 's-bl' }]);
  const g = resOf(await api.aiDispatch('get_system', { system: 'y-work' }));
  assert.deepEqual(plain(g.spaceLinks), [{ name: '顧客', design: { id: 'd-budget', name: '顧客' }, screen: { id: 's-bl', name: '顧客の一覧' } }]);
  assert.equal(g.navTabs, undefined);
  const row = y().revisions.filter((r) => r.kind === 'ai').pop();
  assert.ok(api.actions.restoreSystemRevision('y-work', row.id));
  assert.equal(y().spaceLinks, undefined, 'AI が変える前（関連リンクなし）に戻る');
  api.openSystem('y-work');
  api.openSystemPanel('overview');
  assert.equal($(a, '[data-action="sys-tab-add"]').dataset.list, 'spaceLinks', 'kintone のアプリでは関連リンクの欄');
  click($(a, '[data-action="sys-tab-add"]'));
  const sel = $(a, '[data-sy="tab-design"]');
  sel.value = 'd-budget';
  sel.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  assert.deepEqual(plain(y().spaceLinks), [{ name: '', designId: 'd-budget', screenId: 's-bl' }]);
  assert.equal(y().navTabs, undefined);
});

// 値移動先（ルックアップでない入力の項目の値を押した時の動き。2 回目の受入検査の直し）と、ラジオボタン・チェックボックスのサンプル値
function valueMoveState() {
  const st = sampleState();
  const work = st.designs.find((x) => x.id === 'd-work');
  work.items.push(
    item('i-kind', '区分', 'dropdown', { props: { options: ['法人', '個人'], initial: '', to: 'screen', designId: 'd-budget', screenId: 's-bd2' } }),
    item('i-send', '請求書送付', 'radio', { props: { options: ['送付する', '送付しない'], initial: '送付しない', dir: 'h', notice: '請求書を開きます（この試作品には入っていません）' } }),
    item('i-memo', '備考', 'text1', { props: { maxLen: '', initial: '', to: 'back' } }),
    item('i-tag', '分類', 'checkbox', { props: { options: ['急ぎ', '定例', '外注'], initial: ['定例'], dir: 'h' } }),
  );
  const sd = work.screens.find((x) => x.id === 's-wd');
  const right = { x: 960, w: 280 }; // 関連レコード一覧（y 400〜600）と重ならない右の列
  sd.parts.push({ ...field('p-kind', 'i-kind', 120), ...right, type: 'dropdown', sample: '法人' }, { ...field('p-send', 'i-send', 200), ...right, type: 'radio', sample: '送付する' },
    { ...field('p-memo', 'i-memo', 280), ...right, sample: '特になし' }, { ...field('p-tag', 'i-tag', 360), ...right, type: 'checkbox', sample: '急ぎ、外注' });
  work.screens.find((x) => x.id === 's-wa').parts.push({ ...field('p-kind2', 'i-kind', 120), type: 'dropdown', sample: '' });
  return st;
}
test('値移動先: 詳細の画面の値はリンクになり、押すと移動先へ移る・通知文を表示する・前の画面に戻る。追加の画面では押せない', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(valueMoveState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const moves = moveList(api.walkMovesOf(designOf(api, 'd-work'), screenOf(api, 'd-work', 's-wd'), 'kintone'));
  assert.deepEqual(moves.filter(([v, , l]) => ['区分（値）', '備考（値）'].includes(l)), [['value', 'd-budget/s-bd2', '区分（値）'], ['back', null, '備考（値）']]);
  assert.ok(!moveList(api.walkMovesOf(designOf(api, 'd-work'), screenOf(api, 'd-work', 's-wa'), 'kintone')).some(([v]) => v === 'value'), '追加の画面では押せない');
  assert.deepEqual(plain(api.walkLinksOf(designOf(api, 'd-work'), screenOf(api, 'd-work', 's-wd')).filter((l) => l.via === 'value').map((l) => [l.ref.screenId, l.label])),
    [['s-bd2', '区分（値）']], '画面遷移図の線にも使う');
  api.openDesign('d-work');
  api.openScreen('s-wd');
  api.runCommand('startWalkthrough');
  const part = (id) => $(a, `#wk-stage .part[data-part-id="${id}"]`);
  assert.equal(part('p-kind').dataset.wvalue, '1');
  assert.equal(part('p-kind').querySelector('[data-wpick]'), null, '値移動先のある値は、値を選ぶ印を付けない');
  assert.equal(part('p-tag').dataset.wvalue, undefined, '値移動先のない項目は押せない');
  click(part('p-send'));
  assert.match($(a, '#wk-stage .wk-save-toast').textContent, /請求書を開きます/, '通知文（ボタンの通知文と同じ表示）');
  assert.equal(here(api), 'd-work/s-wd', '通知文だけの時は移らない');
  click(part('p-kind').querySelector('.pval'));
  assert.equal(here(api), 'd-budget/s-bd2');
  api.runCommand('walkBack');
  assert.equal(here(api), 'd-work/s-wd');
  api.walkGoTo({ designId: 'd-work', screenId: 's-wl' });
  api.walkGoTo({ designId: 'd-work', screenId: 's-wd' });
  click(part('p-memo'));
  assert.equal(here(api), 'd-work/s-wl', '前の画面に戻る');
  api.walkGoTo({ designId: 'd-work', screenId: 's-wa' });
  assert.equal(part('p-kind2').dataset.wvalue, undefined, '追加の画面では押せない');
});

test('値移動先: AI の edit_parts の update の to と props の notice で書き、get_screen と設定一覧で読める。右のパネルに欄がある', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(valueMoveState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const d = () => designOf(api, 'd-work');
  const it = (id) => d().items.find((x) => x.id === id);
  const up = (ops) => api.aiDispatch('edit_parts', { design: 'd-work', screen: 's-wd', expect: d().updatedAt, ops });
  let w = await up([{ op: 'update', part: 'p-tag', to: { design: '顧客', screen: '顧客の一覧' }, props: { notice: '一覧を開きます' } }]);
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.deepEqual([it('i-tag').props.to, it('i-tag').props.designId, it('i-tag').props.screenId, it('i-tag').props.notice], ['screen', 'd-budget', 's-bl', '一覧を開きます']);
  w = await up([{ op: 'update', part: 'p-tag', to: { url: 'https://example.com' } }]);
  assert.equal(w.ok, false, 'URL は書けない');
  w = await up([{ op: 'update', part: 'p-memo', to: null, props: { notice: '' } }]);
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.equal(it('i-memo').props.to, '');
  const g = resOf(await api.aiDispatch('get_screen', { design: 'd-work', screen: 's-wd' }));
  const tag = g.parts.find((x) => x.id === 'p-tag');
  assert.deepEqual(plain([tag.to.screen, tag.notice]), ['顧客の一覧', '一覧を開きます']);
  assert.equal(g.parts.find((x) => x.id === 'p-memo').to, undefined);
  const sc = screenOf(api, 'd-work', 's-wd');
  assert.match(api.describePart(api.resolvePart(d(), sc.parts.find((x) => x.id === 'p-kind')), { design: d(), state: api.store.state }), /値移動先＝顧客 ／ 顧客の取引履歴の画面/);
  api.openDesign('d-work');
  api.openScreen('s-wd');
  api.selectPart('p-kind');
  const sel = $(a, '#side-settings [data-pf="props.to"]');
  assert.ok(sel, '右のパネルに値移動先の欄');
  assert.deepEqual([...sel.options].map((o) => o.value).filter((v) => !v.startsWith('screen:')), ['', 'back', 'screen'], 'URL は選べない（この画面設計の画面の選択肢〔v2.3.1 の B3〕は、除いて比べる）');
  assert.ok($(a, '#side-settings [data-pf="props.notice"]'));
});

test('ラジオボタン・チェックボックスのサンプル値: 画面と操作確認モードで、サンプル値を選んだ形で描く（ない時は初期値）', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(valueMoveState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const onText = (root, id) => [...root.querySelectorAll(`.part[data-part-id="${id}"] .popt`)].filter((o) => o.querySelector('.pmark.on')).map((o) => o.textContent);
  api.openDesign('d-work');
  api.openScreen('s-wd');
  const canvas = a.document.querySelector('#canvas, .canvas, #stage') || a.document;
  assert.deepEqual(onText(canvas, 'p-send'), ['送付する'], '画面設計の画面');
  assert.deepEqual(onText(canvas, 'p-tag'), ['急ぎ', '外注']);
  api.runCommand('startWalkthrough');
  assert.deepEqual(onText($(a, '#wk-stage'), 'p-send'), ['送付する'], '操作確認モード');
  assert.deepEqual(onText($(a, '#wk-stage'), 'p-tag'), ['急ぎ', '外注']);
  // 出力の HTML・PDF と get_screen_image も、同じ partFieldHtml で描く（撮影で確かめる）
});

// 行移動先の「前の画面に戻る」（2 回目の受入検査の直し。小さなウィンドウの一覧の行を押すと、開いた元の画面へ戻る形）
test('行移動先の前の画面に戻る（全行共通）: AI の rowTo { back: true } で書き、行を押すと前の画面に戻る。設定一覧と get_screen で読める', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const d = () => designOf(api, 'd-work');
  const tbl = () => screenOf(api, 'd-work', 's-wl').parts.find((x) => x.id === 'p-wl');
  const up = (rowTo) => api.aiDispatch('edit_parts', { design: 'd-work', screen: 's-wl', expect: d().updatedAt, ops: [{ op: 'update', part: 'p-wl', props: { rowTo } }] });
  assert.equal((await up({ back: true, screen: '工事の詳細' })).ok, false, 'back と screen は一緒に書けない');
  const w = await up({ back: true });
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.deepEqual(plain(tbl().props.rowTo), { designId: '', screenId: '', back: true });
  const g = resOf(await api.aiDispatch('get_screen', { design: 'd-work', screen: 's-wl' }));
  assert.deepEqual(plain(g.parts.find((x) => x.id === 'p-wl').rowTo), { back: true });
  assert.match(api.describePart(api.resolvePart(d(), tbl()), { design: d(), state: api.store.state }), /行移動先＝前の画面に戻る/);
  const moves = api.walkMovesOf(d(), screenOf(api, 'd-work', 's-wl'), 'kintone').filter((m) => m.part && m.part.id === 'p-wl');
  assert.deepEqual(plain(moves.filter((m) => ['row', 'back'].includes(m.via)).map((m) => [m.via, m.to, m.row])), [['back', null, true]], '製品の標準の移り方（詳細の画面）は数えない');
  const r = resOf(await api.aiDispatch('check_walkthrough', { target: 'kintone' }));
  assert.ok(!r.deadEnds.some((x) => x.item && x.item.id === 'p-wl' && /行/.test(x.item.label)), '前の画面に戻る行は deadEnds に数えない');
  api.openDesign('d-work');
  api.openScreen('s-wd');
  api.runCommand('startWalkthrough');
  api.walkGoTo({ designId: 'd-work', screenId: 's-wl' });
  const row = () => $$(a, '#wk-stage .part[data-part-id="p-wl"] tr').find((x) => !x.querySelector('th'));
  assert.equal(row().dataset.wgo, 'back');
  click(row());
  assert.equal(here(api), 'd-work/s-wd', '開いた元の画面に戻る');
});

test('行移動先の前の画面に戻る（条件別）: 列の値で、前の画面に戻る行と画面へ移る行を分ける。右のパネルで選べる', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const d = () => designOf(api, 'd-work');
  const tbl = () => screenOf(api, 'd-work', 's-wl').parts.find((x) => x.id === 'p-wl');
  const w = await api.aiDispatch('edit_parts', { design: 'd-work', screen: 's-wl', expect: d().updatedAt, ops: [{ op: 'update', part: 'p-wl',
    props: { rowTo: [{ when: '計画中', back: true }, { when: '施工中', screen: '工事の詳細' }] } }] });
  assert.equal(w.ok, true, JSON.stringify(w));
  const g = resOf(await api.aiDispatch('get_screen', { design: 'd-work', screen: 's-wl' }));
  assert.deepEqual(plain(g.parts.find((x) => x.id === 'p-wl').rowTo), [{ when: '計画中', back: true }, { when: '施工中', screen: '工事の詳細', screenId: 's-wd' }]);
  api.openDesign('d-work');
  api.openScreen('s-wd');
  api.runCommand('startWalkthrough');
  api.walkGoTo({ designId: 'd-work', screenId: 's-wl' });
  const row = $$(a, '#wk-stage .part[data-part-id="p-wl"] tr').find((x) => !x.querySelector('th'));
  assert.equal(row.dataset.wrow, 'p-wl');
  click(row); // ステータスの列の値「計画中」
  assert.equal(here(api), 'd-work/s-wd', '前の画面に戻る');
  api.runCommand('endWalkthrough');
  // 右のパネル: 条件別のカードの移動先の選択欄に「前の画面に戻る」があり、選ぶと画面設計と画面の欄を表示しない（v2.3.1 の B3 で、選択欄を 1 つにした）
  api.openScreen('s-wl');
  api.selectPart('p-wl');
  const cards = () => $$(a, '#side-settings select[data-mt="row-route"]:not([data-pair])');
  assert.equal(cards()[0].value, '__back__');
  assert.equal($$(a, '#side-settings select[data-mt="row-route"][data-i="0"][data-pair]').length, 0);
  const sel = cards()[1];
  sel.value = '__back__';
  sel.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  assert.deepEqual(plain(tbl().props.rowTo), [{ when: '計画中', designId: '', screenId: '', back: true }, { when: '施工中', designId: '', screenId: '', back: true }]);
  const one = $(a, '#side-settings input[data-mt="row-mode"][value="one"]');
  one.checked = true;
  one.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  assert.deepEqual(plain(tbl().props.rowTo), { designId: '', screenId: '', back: true }, '全行共通に戻すと、前の画面に戻る');
});
