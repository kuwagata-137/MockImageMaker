'use strict';
// v2.1.0 の受入修正: 移動先の欄（監査役の A1・A4・B7。v2.1.0_開発計画.md の 14 章の「移動先の欄」）と、検査役の A6・B1〜B5、監査役の B3・C2 の試験。
// ユーザーの指示（原文）「実際にそのシステムを操作する時のUXを再現することを目標にしてください。」「操作は設定されているすべての画面に遷移する前提で設計しなければいけない。」
// 欄はデータに直接書いて作る（右のパネルと AI のツールは別の開発役が作る）。画面設計の名前は架空の業務（申請管理・内訳）だけを使う。
// 筋書き S1〜S3・S6（計画の 14 章の最後）を、この見本で通す。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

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
const button = (id, label, y, props = {}) => ({ id, type: 'button', ...at(40, y, 160, 40), label, props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '', ...props } });
const toScreen = (screenId, designId = '') => ({ to: 'screen', designId, screenId });
const ref = (screenId, designId = '') => ({ designId, screenId });
const records = (id, label, y, samples, props = {}, kind = 'records') => ({
  id, type: 'table', tableKind: kind, ...at(40, y, 600, 160), label,
  props: { columns: [{ id: 'c1', ref: { itemId: '', name: '種類' } }], ...props }, view: { rows: samples.length, samples: { c1: samples }, widths: {} },
});
const STATES = [{ id: 't1', name: '申請前' }, { id: 't2', name: '課長承認待ち' }, { id: 't3', name: '部長承認待ち' }, { id: 't4', name: '完了' }];
const ACTIONS = [
  { id: 'a1', name: '申請する', from: 't1', to: 't2', role: '申請者', cond: '' },
  { id: 'a2', name: '承認する', from: 't2', to: 't3', role: '課長', cond: '' },
  { id: 'a3', name: '承認する', from: 't3', to: 't4', role: '部長', cond: '', after: ref('s-list') },
];
const status = { id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', props: { states: STATES, actions: ACTIONS }, lookup: null, link: null };

// 申請管理（kintone）: 一覧（ツリー・［新規申請］〔ツリーで選んだ種類で分かれる〕・レコード一覧・タイル）→ 交通費の入力（ドロップダウン・ラジオボタン・［申請する］・［次へ］）・
// 出張費の入力（［キャンセル］は前の画面に戻る）→ 申請内容の確認（詳細。進捗バー・［承認する］・タブ・関連レコード一覧〔行は内訳の一覧へ〕・［削除］）→ 削除の確認（小さなウィンドウ）。
// たどり着けない画面: 申請の詳細（旧）（2 つ目の詳細）・古い画面（移動先なし）・古い完了（古い画面からだけ）・印刷（説明文に名前だけ）。
// 内訳: 内訳の一覧（行の種類で分かれる rowTo）→ 内訳の詳細・宿泊の内訳の詳細
function sampleState() {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      design('d-req', '申請管理', [
        screen('s-list', '申請の一覧', [
          { id: 'p-tree', type: 'tree', ...at(40, 120, 240, 160), label: '', props: { lines: '交通費\n出張費\n備品購入', current: '', folder: true } },
          button('b-new', '新規申請', 300, { routes: [{ when: '交通費', ...ref('s-in1') }, { when: '出張費', ...ref('s-in2') }] }),
          records('p-rec', '申請の一覧', 360, ['交通費', '出張費']),
          { id: 'p-tile', type: 'tileMenu', ...at(40, 560, 1200, 120), label: '', props: { tiles: '交通費の入力, 日帰りの交通費\n出張費の入力, 宿泊を含む出張', tileTargets: [ref('s-in1'), null] } },
        ]),
        screen('s-in1', '交通費の入力', [
          { id: 'p-dd', type: 'dropdown', ...at(40, 120, 320, 64), label: '宿泊の有無', required: false, props: { options: ['日帰り', '宿泊'], initial: '' } },
          { id: 'p-rad', type: 'radio', ...at(40, 200, 320, 64), label: '急ぎ', required: false, props: { options: ['通常', '至急'], initial: '通常', dir: 'h' } },
          button('b-apply', '申請する', 300, toScreen('s-det')),
          button('b-next', '次へ', 360, { to: 'back', routes: [{ when: '宿泊', ...ref('s-stay') }, { when: '金額が 10 万円以上', ...ref('s-big') }] }),
        ]),
        screen('s-in2', '出張費の入力', [button('b-cancel', 'キャンセル', 300, { to: 'back' })]),
        screen('s-det', '申請内容の確認', [
          { id: 'p-steps', type: 'steps', ...at(40, 100, 900, 40), itemId: 'i-st', view: { current: 't1' } },
          button('b-ok', '承認する', 150),
          { id: 'p-tabs', type: 'tabs', ...at(40, 200, 480, 40), label: '', props: { tabs: ['基本情報', '明細', '履歴'], current: '基本情報', tabTargets: [null, ref('s-meisai'), null] } },
          records('p-rel', '内訳', 260, ['交通', '宿泊'], { db: { designId: 'd-sub', name: '内訳' }, rowTo: ref('s-sublist', 'd-sub') }, 'related'),
          button('b-del', '削除', 440, toScreen('s-delwin')),
        ], { itemView: 'show' }),
        screen('s-meisai', '明細', [{ id: 'p-desc', type: 'desc', ...at(40, 120, 400, 48), label: '「印刷」画面から帳票を出力します。', props: {} }]),
        screen('s-delwin', '削除の確認', [], { overlay: { under: 's-det', pos: 'center', foot: false }, itemView: 'show' }),
        screen('s-stay', '宿泊の手配', []),
        screen('s-big', '高額の申請', []),
        screen('s-det2', '申請の詳細（旧）', []),
        screen('s-lost', '古い画面', [button('b-old', '完了へ', 120, toScreen('s-orph'))]),
        screen('s-orph', '古い完了', []),
        screen('s-text', '印刷', []),
      ], { items: [status] }),
      design('d-sub', '内訳', [
        screen('s-sublist', '内訳の一覧', [
          records('p-split', '内訳の一覧', 120, ['交通', '宿泊', '雑費'], { rowTo: [{ when: '交通', ...ref('s-subdet') }, { when: '宿泊', ...ref('s-subdet2') }] }),
        ]),
        screen('s-subdet', '内訳の詳細', []),
        screen('s-subdet2', '宿泊の内訳の詳細', []),
      ]),
    ],
  });
}

async function boot(t, screenId = 's-list', designId = 'd-req') {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign(designId);
  api.openScreen(screenId);
  api.runCommand('startWalkthrough');
  return { app: a, api };
}
const part = (a, id) => $(a, `#wk-stage .part[data-part-id="${id}"]`);
const press = (a, id) => click(part(a, id));
const here = (api) => api.walkState().screenId;
const message = (a) => ($(a, '#wk-msg').hidden ? '' : $(a, '#wk-msg').textContent);
const dialogTitle = (a) => ($(a, '#dialog-root h2') || {}).textContent || '';
const dialogRows = (a) => $$(a, '#dialog-root .wk-pick').map((el) => el.textContent);
const moveList = (moves) => plain(moves.map((m) => [m.via, m.to ? `${m.to.designId}/${m.to.screenId}` : null]));

test('押して移れる先の一覧（walkMovesOf）: 移動先・移動先の欄・ステータスの操作の after・帯（［＋］・アプリの名前・鉛筆）を、手で書いた一覧のとおりに返す（検査役の A6）', async (t) => {
  const { api } = await boot(t);
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const s = (dd, id) => dd.screens.find((x) => x.id === id);
  const R = d('d-req');
  assert.deepEqual(moveList(api.walkMovesOf(R, s(R, 's-det'), 'kintone')), [
    ['to', 'd-req/s-delwin'], ['after', 'd-req/s-list'], ['tab', 'd-req/s-meisai'], ['row', 'd-sub/s-sublist'],
    ['list', 'd-req/s-list'], ['add', 'd-req/s-in1'], ['edit', null],
  ]);
  assert.deepEqual(moveList(api.walkMovesOf(R, s(R, 's-list'), 'kintone')), [
    ['route', 'd-req/s-in1'], ['route', 'd-req/s-in2'], ['tile', 'd-req/s-in1'], ['row', 'd-req/s-det'], ['list', 'd-req/s-list'], ['add', 'd-req/s-in1'],
  ]);
  assert.deepEqual(moveList(api.walkMovesOf(R, s(R, 's-in1'), 'kintone')), [
    ['to', 'd-req/s-det'], ['back', null], ['route', 'd-req/s-stay'], ['route', 'd-req/s-big'], ['list', 'd-req/s-list'], ['add', 'd-req/s-in1'],
  ], '［次へ］の「前の画面に戻る」は画面へ移らない（to は null）');
  assert.deepEqual(moveList(api.walkMovesOf(R, s(R, 's-delwin'), 'kintone')), [['close', 'd-req/s-det']], '小さなウィンドウは ✕ だけ（帯を描かない）');
  const S = d('d-sub');
  assert.deepEqual(moveList(api.walkMovesOf(S, s(S, 's-sublist'), 'kintone')), [
    ['row', 'd-sub/s-subdet'], ['row', 'd-sub/s-subdet2'], ['list', 'd-sub/s-sublist'], ['add', null],
  ], 'rowTo の並びは、ルートごとに数える');
  // 見た目が標準の画面設計にも、システムの帯を描く（開発役 B と同じ規則）。スマホの画面・帯のない画面には描かない
  assert.equal(api.walkBandLook({ look: 'standard' }, { showHeader: true, device: 'pc' }, 'kintone'), 'kintone');
  assert.equal(api.walkBandLook({ look: 'standard' }, { showHeader: true, device: 'phone' }, 'kintone'), '');
  assert.equal(api.walkBandLook({ look: 'kintone' }, { showHeader: false, device: 'pc' }, 'kintone'), '');
});

test('S1 申請の種類で分かれる: ツリーで種類を選ぶ →［新規申請］→ 選んだ種類の入力画面 →［申請する］→ 課長承認待ちになり、次の作業者を知らせる', async (t) => {
  const { app, api } = await boot(t);
  const rows = () => $$(app, '#wk-stage .part[data-part-id="p-tree"] .ptr-row');
  assert.ok(rows().every((r) => r.classList.contains('wk-go')), 'ツリーの行は押せる');
  click(rows()[1]);
  assert.equal(here(api), 's-list', 'lineTargets のない行は、選んだ表示にするだけ');
  assert.ok(rows()[1].classList.contains('on'), '押した行を選んだ表示にする');
  press(app, 'b-new');
  assert.equal(here(api), 's-in2', '選んだ行「出張費」と同じ when のルートへ移る');
  api.runCommand('walkBack');
  assert.ok(rows()[1].classList.contains('on'), '戻った時も、選んだ行のまま');
  click(rows()[0]);
  press(app, 'b-new');
  assert.equal(here(api), 's-in1');
  press(app, 'b-apply');
  assert.equal(here(api), 's-det', '［申請する］の移動先へ移る');
  assert.equal(message(app), 'ステータスが「課長承認待ち」になりました。次の作業者: 課長');
});

test('S2 承認の流れ: 詳細 →［承認する］（課長）→ 部長承認待ち →［承認する］（最後の承認）→ 完了 → 操作の after で指定した一覧の画面へ移る', async (t) => {
  const { app, api } = await boot(t, 's-in1');
  press(app, 'b-apply');
  assert.equal(here(api), 's-det');
  press(app, 'b-ok');
  assert.equal(here(api), 's-det', 'after も移動先もない操作は、同じ画面に留まる');
  assert.equal(message(app), 'ステータスが「部長承認待ち」になりました。次の作業者: 部長');
  press(app, 'b-ok');
  assert.equal(here(api), 's-list', 'after の画面へ移る');
  assert.equal(message(app), 'ステータスが「完了」になりました。');
  api.runCommand('walkBack');
  assert.equal(here(api), 's-det');
  assert.equal($(app, '#wk-stage .psteps span.on').textContent, '部長承認待ち', '［← 戻る］でステータスも戻る');
});

test('S3 内訳: 一覧 → 行 → 詳細（名前「〇〇確認」）→ 関連レコード一覧の行 → 内訳の一覧 → 行 → 内訳の詳細。タブ → 別の画面', async (t) => {
  const { app, api } = await boot(t);
  click($(app, '#wk-stage .part[data-part-id="p-rec"] tr.wk-row'));
  assert.equal(here(api), 's-det', '名前に「確認」がある画面は詳細（rowTo のないレコード一覧の行移動先）');
  const tabs = () => $$(app, '#wk-stage .part[data-part-id="p-tabs"] .ptabs span');
  click(tabs()[2]);
  assert.equal(here(api), 's-det', 'タブ移動先のないタブは、表示だけを変える');
  assert.equal(tabs()[2].className.includes('on'), true);
  click(tabs()[1]);
  assert.equal(here(api), 's-meisai', 'タブ移動先のあるタブは、その画面へ移る');
  api.runCommand('walkBack');
  click($(app, '#wk-stage .part[data-part-id="p-rel"] tr.wk-row'));
  assert.deepEqual(plain(api.walkAtOf()), { designId: 'd-sub', screenId: 's-sublist' }, 'rowTo の画面へ移る（関連先の詳細ではない）');
  const rows = $$(app, '#wk-stage .part[data-part-id="p-split"] tr.wk-row');
  assert.equal(rows.length, 3);
  click(rows[1]);
  assert.equal(here(api), 's-subdet2', '列の値「宿泊」と同じ when のルートへ移る');
  api.runCommand('walkBack');
  click($$(app, '#wk-stage .part[data-part-id="p-split"] tr.wk-row')[2]);
  assert.equal(dialogTitle(app), 'どの条件で進みますか', '合うルートがない行は、ウィンドウで選ぶ');
  assert.deepEqual(dialogRows(app), ['交通移動先: 内訳の詳細', '宿泊移動先: 宿泊の内訳の詳細']);
  click($(app, '#dialog-root [data-dlg="ok"]'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(here(api), 's-subdet', '最初の行（選んだ条件）のルートへ移る');
});

test('ドロップダウン・ラジオボタンの値を選ぶと表示が変わり、選んだ値でルートを選ぶ。合わない時はウィンドウ（「（指定なし）」は前の画面に戻る）', async (t) => {
  const { app, api } = await boot(t, 's-in1');
  const saved = JSON.stringify(api.store.state.designs);
  const box = () => $(app, '#wk-stage .part[data-part-id="p-dd"] .pbox');
  // 押す前: 選んだ値がなく、ラジオボタンの初期値「通常」は when に合わない → ウィンドウ
  press(app, 'b-next');
  assert.equal(dialogTitle(app), 'どの条件で進みますか');
  assert.deepEqual(dialogRows(app), ['宿泊移動先: 宿泊の手配', '金額が 10 万円以上移動先: 高額の申請', '（指定なし）移動先: 前の画面']);
  assert.deepEqual($$(app, '#dialog-root .modal-actions button').map((b) => b.textContent), ['移動', 'キャンセル'], '肯定のボタンを左');
  $$(app, '#dialog-root input[name="wk-route"]')[1].checked = true;
  click($(app, '#dialog-root [data-dlg="ok"]'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(here(api), 's-big', '画面で選べない条件（金額）も、ウィンドウで選んで進む');
  api.runCommand('walkBack');
  // ドロップダウン: 押すと選択肢の一覧を開き、選ぶと値を表示する
  click(box());
  assert.deepEqual($$(app, '#wk-stage .wk-dd .wk-dd-opt').map((el) => el.textContent), ['日帰り', '宿泊']);
  click($$(app, '#wk-stage .wk-dd .wk-dd-opt')[1]);
  assert.equal($(app, '#wk-stage .wk-dd'), null, '選ぶと一覧を閉じる');
  assert.equal(box().querySelector('.pval').textContent, '宿泊');
  // ラジオボタン: 押した選択肢に印
  click($$(app, '#wk-stage .part[data-part-id="p-rad"] .popt')[1]);
  assert.deepEqual($$(app, '#wk-stage .part[data-part-id="p-rad"] .pmark').map((m) => m.classList.contains('on')), [false, true]);
  press(app, 'b-next');
  assert.equal(here(api), 's-stay', '選んだ値「宿泊」と同じ when のルートへ移る');
  assert.equal(JSON.stringify(api.store.state.designs), saved, '保存データは変えない');
});

test('「前の画面に戻る」のボタンは［← 戻る］と同じ。前の画面がない時は留まって知らせる。Esc は開いた選択肢の一覧を先に閉じる', async (t) => {
  const { app, api } = await boot(t, 's-in2');
  press(app, 'b-cancel');
  assert.equal(here(api), 's-in2');
  assert.equal(message(app), '前の画面がありません');
  assert.ok(part(app, 'b-cancel').classList.contains('wk-go'), '押せる印');
  api.walkGoTo({ designId: 'd-req', screenId: 's-in1' });
  click($(app, '#wk-stage .part[data-part-id="p-dd"] .pbox'));
  const esc = () => app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  esc();
  assert.equal($(app, '#wk-stage .wk-dd'), null, 'Esc で選択肢の一覧を閉じる');
  assert.ok(api.walkState(), '操作確認モードは続く');
  api.walkGoTo({ designId: 'd-req', screenId: 's-in2' });
  press(app, 'b-cancel');
  assert.equal(here(api), 's-in1', '前の画面に戻る');
  esc();
  assert.equal(api.walkState(), null, '何も開いていない時は、Esc で終わる');
});

test('タイル: tileTargets のあるタイルだけ押せて、その画面へ移る', async (t) => {
  const { app, api } = await boot(t);
  const tiles = $$(app, '#wk-stage .part[data-part-id="p-tile"] .ptm');
  assert.deepEqual(tiles.map((el) => el.classList.contains('wk-go')), [true, false]);
  click(tiles[0]);
  assert.equal(here(api), 's-in1');
});

test('たどり着けない画面と理由（画面一覧・check_walkthrough）。移動先の欄も全部たどる', async (t) => {
  const { app, api } = await boot(t);
  const scope = api.walkScope(api.store.state, 'kintone');
  const reach = api.walkReach(scope);
  const lost = plain(api.store.state.designs.flatMap((d) => d.screens.filter((s) => !reach.has(api.walkScreenKey(d.id, s.id))).map((s) => s.id)));
  assert.deepEqual(lost, ['s-det2', 's-lost', 's-orph', 's-text'], 'ルート・行・タブ・タイル・after・✕ でたどれる画面は、たどり着ける');
  const why = api.walkLostReasons(api.store.state, scope, reach);
  const reason = (id) => why.get(api.walkScreenKey('d-req', id));
  assert.equal(reason('s-det2'), '画面種別が詳細の画面がほかにもあり、製品の標準の移り方では、最初の画面「申請内容の確認」へ移ります');
  assert.equal(reason('s-lost'), 'どの画面からも移動先が付いていません');
  assert.equal(reason('s-orph'), '移動先を付けた画面「古い画面」にも、ホーム画面からたどり着けません');
  assert.equal(reason('s-text'), '説明文（画面「明細」の「「印刷」画面から帳票を出力します。」）に、この画面の名前がありますが、移動先が付いていません');
  api.runCommand('walkList');
  const lostRow = $(app, '#wk-list [data-wl-screen="s-lost"]');
  assert.equal(lostRow.querySelector('.wl-why').textContent, 'どの画面からも移動先が付いていません', '画面一覧に理由を表示する');
  const r = await api.aiDispatch('check_walkthrough', { target: 'kintone' });
  const res = r && r.result !== undefined ? r.result : r;
  assert.deepEqual(res.unreachable.map((u) => [u.screen.id, u.reason]).find((x) => x[0] === 's-lost'), ['s-lost', 'どの画面からも移動先が付いていません']);
});

test('画面遷移図の線: 移動先の欄の線を描き、文字は when・タブ名・行の名前・操作の名前。「前の画面に戻る」の線は描かない', async (t) => {
  const { api } = await boot(t);
  const m = api.flowModel(api.store.state, api.store.state.designs[0]);
  const edge = (from, to) => m.edges.find((e) => e.from === from && e.to === to);
  assert.deepEqual(plain(edge('s:s-list', 's:s-in2').labels), ['出張費'], 'ルートの線（when）');
  assert.deepEqual(plain(edge('s:s-det', 's:s-meisai').labels), ['明細'], 'タブの線（タブ名）');
  assert.deepEqual(plain(edge('s:s-det', 's:s-list').labels), ['承認する'], '操作の after の線（操作の名前）');
  assert.ok(edge('s:s-det', 'x:d-sub/s-sublist'), 'rowTo の線（ほかの画面設計へ）');
  assert.equal(m.edges.some((e) => e.from === 's:s-in2'), false, '「前の画面に戻る」の線は描かない');
  // get_flow の incoming: 移動先の欄から移ってくるものは、アイテムの種類と欄の種類 via を書く
  const r = await api.aiDispatch('get_flow', { design: 'd-sub' });
  const res = r && r.result !== undefined ? r.result : r;
  assert.deepEqual(plain(res.incoming.find((x) => x.screenId === 's-det')), {
    design: '申請管理', designId: 'd-req', screen: '申請内容の確認', screenId: 's-det', part: { type: 'table', label: '内訳（行）', via: 'row' },
    to: '内訳の一覧', toScreenId: 's-sublist',
  });
});

test('テーブル（項目を指す表）の rowTo は、項目の props から読む', async (t) => {
  const { api } = await boot(t);
  const d = { id: 'dx', items: [{ id: 'it', type: 'table', props: { columns: [], rowTo: { designId: '', screenId: 's2' } } }], screens: [] };
  const s = { id: 's1', name: '明細の入力', showHeader: false, parts: [{ id: 'p', type: 'table', tableKind: 'subtable', itemId: 'it', label: '明細', props: {} }] };
  assert.deepEqual(moveList(api.walkMovesOf(d, s, 'kintone')), [['row', 'dx/s2']]);
});

test('画面種別: 小さなウィンドウは「確認」と「値だけ表示」の規則から外す。1 つの画面設計に詳細の画面が 2 つあってよい', async (t) => {
  const { api } = await boot(t);
  const win = { overlay: { under: 's-x', pos: 'center' } };
  assert.equal(api.screenKindOf({ name: '削除の確認', ...win }), 'other');
  assert.equal(api.screenKindOf({ name: '登録', itemView: 'show', ...win }), 'add', '値だけ表示でも、小さなウィンドウは詳細にしない');
  assert.equal(api.screenKindOf({ name: 'メモ', itemView: 'show', ...win }), 'other');
  assert.equal(api.screenKindOf({ name: '申請内容の確認' }), 'detail', '小さなウィンドウでない画面は今までどおり');
  const R = api.store.state.designs[0];
  assert.deepEqual(plain(R.screens.filter((s) => api.screenKindOf(s) === 'detail').map((s) => s.id)), ['s-det', 's-det2']);
});

test('B1・B2: 同じ場所へ移る操作でステータスも変わらない時は戻り先を積まない。小さなウィンドウの ✕ は前の画面に戻る（前の画面がない時は下の画面）', async (t) => {
  const { app, api } = await boot(t, 's-det');
  const trail = () => api.walkState().trail.length;
  api.walkGoTo({ designId: 'd-req', screenId: 's-det' });
  assert.equal(trail(), 0, '同じ場所へ移っても積まない');
  press(app, 'b-del');
  assert.equal(here(api), 's-delwin');
  const x = $(app, '#wk-stage .sc-win .sc-win-x');
  assert.ok(x.classList.contains('wk-go'));
  click(x);
  assert.equal(here(api), 's-det', '✕ で前の画面に戻る');
  assert.equal(trail(), 0);
  api.runCommand('endWalkthrough');
  api.openScreen('s-delwin');
  api.runCommand('startWalkthrough');
  click($(app, '#wk-stage .sc-win .sc-win-x'));
  assert.equal(here(api), 's-det', '前の画面がない時は、ウィンドウの下に重ねた画面へ移る');
});

test('B4・B5: 画面の欄にフォーカス。押せる所は Tab で移れ（tabindex 0）、Enter と Space で押せる', async (t) => {
  const { app, api } = await boot(t);
  assert.equal(app.document.activeElement, $(app, '#wk-stage'), '始めた時は画面の欄');
  assert.equal($(app, '#wk-stage').getAttribute('tabindex'), '-1');
  const tile = $$(app, '#wk-stage .part[data-part-id="p-tile"] .ptm')[0];
  assert.equal(tile.tabIndex, 0);
  tile.focus();
  app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(here(api), 's-in1', 'Enter で押す');
  assert.equal(app.document.activeElement, $(app, '#wk-stage'), '画面を移った時も画面の欄');
  const opt = $$(app, '#wk-stage .part[data-part-id="p-rad"] .popt')[1];
  opt.focus();
  app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  assert.deepEqual($$(app, '#wk-stage .part[data-part-id="p-rad"] .pmark').map((m) => m.classList.contains('on')), [false, true], 'Space で押す');
});

test('S6 戻る: ブラウザの戻る・Alt＋←・マウスの戻るボタンで［← 戻る］と同じ。ステータスとスクロールの位置も戻る（監査役の B3・C2）', async (t) => {
  const { app, api } = await boot(t, 's-in1');
  const stage = $(app, '#wk-stage');
  let top = 0; // jsdom はスクロールしないので、位置を覚えるだけの代わりを置く
  Object.defineProperty(stage, 'scrollTop', { get: () => top, set: (v) => { top = v; }, configurable: true });
  const len0 = app.window.history.length;
  top = 240;
  press(app, 'b-apply');
  assert.equal(here(api), 's-det');
  assert.equal(top, 0, '移った先は上から');
  assert.equal(app.window.history.length, len0 + 1, '移るたびにブラウザの履歴を積む');
  app.window.history.back();
  await waitFor(() => here(api) === 's-in1', { label: 'ブラウザの戻る' });
  assert.equal(top, 240, '戻った時は元のスクロールの位置');
  assert.equal(api.walkState().status['d-req'], undefined, 'ステータスも戻る（押す前は見本の値）');
  press(app, 'b-apply');
  app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }));
  assert.equal(here(api), 's-in1', 'Alt＋←');
  press(app, 'b-apply');
  $(app, '#walk-root').dispatchEvent(new app.window.MouseEvent('mouseup', { button: 3, bubbles: true }));
  assert.equal(here(api), 's-in1', 'マウスの戻るボタン');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(here(api), 's-in1', '［← 戻る］で合わせたブラウザの履歴の動きでは、もう 1 つ戻らない');
  // ［← 戻る］の直後（ブラウザの履歴を戻し終わる前）に移っても、履歴の位置がずれず、ブラウザの戻るは 1 つだけ戻る
  press(app, 'b-apply');
  api.runCommand('walkBack');
  press(app, 'b-apply');
  assert.equal(here(api), 's-det');
  await new Promise((r) => setTimeout(r, 20)); // ［← 戻る］で戻したブラウザの履歴が落ち着くのを待つ（人が次を押すまでの間）
  app.window.history.back();
  await waitFor(() => here(api) === 's-in1', { label: 'ブラウザの戻る（2 回目）' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(here(api), 's-in1');
  assert.equal(api.walkState().trail.length, 0);
});

test('ダッシュボード: 画面種別がホームの画面にだけレコード一覧がある画面設計は、check_walkthrough の noDetail に挙げない。行を押すと帯の下で知らせる', async (t) => {
  const sf = (id, name, screens) => ({ ...design(id, name, screens), target: 'salesforce', look: 'salesforce' });
  const state = plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      sf('d-dash', '営業ダッシュボード', [screen('s-dash', 'ダッシュボード', [records('p-rep', '今月の商談', 120, ['新店舗の空調設備', '倉庫の照明工事'])], { kind: 'home' })]),
      sf('d-opp', '商談', [screen('s-opp', '商談の一覧', [records('p-opp', '商談の一覧', 120, ['新店舗の空調設備'])])]),
    ],
  });
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) } });
  t.after(() => a.close());
  const api = await a.api();
  const r = await api.aiDispatch('check_walkthrough', { target: 'salesforce' });
  const res = r && r.result !== undefined ? r.result : r;
  assert.deepEqual(plain(res.noDetail.map((x) => x.id)), ['d-opp'], 'ホームの画面の表（ダッシュボード）は数えない。一覧の画面のレコード一覧は今どおり数える');
  // ホームの画面の表の行を押すと、移動先がないことを帯の下で知らせる（押して何も起きない所を作らない）
  api.openDesign('d-dash');
  api.openScreen('s-dash');
  api.runCommand('startWalkthrough');
  click($(a, '#wk-stage .part[data-part-id="p-rep"] .wk-row'));
  assert.equal(here(api), 's-dash');
  assert.match(message(a), /画面設計「営業ダッシュボード」には、画面種別が詳細の画面がありません/);
});

test('N3 キーボードで値を選ぶ: ドロップダウンは Enter で一覧を開くと選択肢にフォーカスが移り、↑↓ で移って Enter で選び、Esc で閉じると欄に戻る。ラジオボタン・ツリーの行も、選んだ後にフォーカスが残る', async (t) => {
  const { app, api } = await boot(t, 's-in1');
  const keydown = (key) => app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key, bubbles: true }));
  const active = () => app.document.activeElement;
  const box = () => $(app, '#wk-stage .part[data-part-id="p-dd"] [data-wpick="dd"]');
  const opts = () => $$(app, '#wk-stage .wk-dd-opt');
  box().focus();
  keydown('Enter');
  assert.equal(opts().length, 2, 'Enter で選択肢の一覧を開く');
  assert.equal(active(), opts()[0], '今の値がない時は、最初の選択肢にフォーカス');
  assert.equal($(app, '#wk-stage .wk-dd').getAttribute('role'), 'listbox');
  assert.deepEqual(opts().map((o) => [o.getAttribute('role'), o.getAttribute('tabindex')]), [['option', '-1'], ['option', '-1']]);
  keydown('ArrowDown');
  assert.equal(active().dataset.v, '宿泊', '↓ で次の選択肢へ');
  keydown('ArrowDown');
  assert.equal(active().dataset.v, '宿泊', '最後の選択肢では動かない');
  keydown('ArrowUp');
  assert.equal(active().dataset.v, '日帰り', '↑ で前の選択肢へ');
  keydown('ArrowDown');
  keydown('Enter');
  assert.equal(opts().length, 0, '選ぶと一覧を閉じる');
  assert.equal($(app, '#wk-stage .part[data-part-id="p-dd"] .pval').textContent, '宿泊', '選んだ値を表示する');
  assert.equal(active(), box(), '選んだ後は、ドロップダウンの欄にフォーカスを戻す');
  // もう一度開くと、今の値の選択肢にフォーカス。Esc で閉じると欄に戻る（操作確認は終わらない）
  keydown(' ');
  assert.equal(active().dataset.v, '宿泊', '今の値の選択肢にフォーカス');
  keydown('Escape');
  assert.equal(opts().length, 0);
  assert.ok(api.walkState(), 'Esc は一覧を閉じるだけ');
  assert.equal(active(), box(), '閉じた後は、ドロップダウンの欄');
  // ラジオボタン: Space で選んだ後も、同じ選択肢にフォーカスが残る（Tab で次へ移れる）
  $$(app, '#wk-stage .part[data-part-id="p-rad"] .popt')[1].focus();
  keydown(' ');
  assert.equal(active().dataset.v, '至急');
  assert.equal(active().tabIndex, 0);
  // ツリーの行（申請の一覧）: Enter で選んだ後も、同じ行にフォーカスが残る
  const b = await boot(t);
  const line = $$(b.app, '#wk-stage .part[data-part-id="p-tree"] [data-wpick="line"]').find((x) => x.dataset.path.endsWith('出張費'));
  line.focus();
  b.app.document.dispatchEvent(new b.app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const now = b.app.document.activeElement;
  assert.equal(now.dataset.path, line.dataset.path, 'ツリーの行を選んだ後も、同じ行にフォーカス');
  assert.ok(now.closest('#wk-stage') && now !== line, '描き直した後の同じ行');
});
