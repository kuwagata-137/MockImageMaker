'use strict';
// v2.0.0 #v2-4: システムの画面とアプリ相関図（たたき台 2）のテスト。最初の画面のシステムの見出し名からシステムの画面を開く・左の一覧・
// レーンとアプリが合う（追加・名前の変更・ごみ箱・完全に削除・システムの変更）・工程を追加する・接続する・元に戻す操作・工程のリンク先・保存と読み直し・
// 履歴・AI の読み書き（get_app_relation・set_app_relation・get_view_image の target）。アプリのスイムレーン図の試験は swimlane*・system* のまま。
// 名前は架空の業務（出張申請・承認・出張台帳・顧客管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
function setValue(el, value, type = 'change') {
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event(type, { bubbles: true }));
}

// ── 見本（架空の業務。kintone にアプリ 3 つ、Salesforce にアプリ 1 つ）──
const screen = (id, name) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const design = (id, name, target = 'kintone') => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens: [screen('s1-' + id, '一覧'), screen('s2-' + id, '詳細')], mapPos: {}, processPos: {}, flowPos: {},
});
const app = (id, name, target, designIds) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [],
});
function sampleState() {
  return plain({
    schemaVersion: 4,
    settings: { customTargets: [], mapPos: {} },
    designs: [design('d-trip', '出張申請'), design('d-appr', '承認'), design('d-led', '出張台帳'), design('d-cust', '顧客', 'salesforce')],
    systems: [
      app('y-trip', '出張申請アプリ', 'kintone', ['d-trip']), app('y-appr', '承認アプリ', 'kintone', ['d-appr']),
      app('y-led', '出張台帳アプリ', 'kintone', ['d-led']), app('y-cust', '顧客管理', 'salesforce', ['d-cust']),
    ],
  });
}
const REL = 'rel:kintone';

async function boot(t, state = sampleState()) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) } });
  if (t) t.after(() => a.close());
  const api = await a.api();
  const $ = (sel) => a.document.querySelector(sel);
  const $$ = (sel) => [...a.document.querySelectorAll(sel)];
  return {
    app: a, api, $, $$,
    // findSwim は描いている工程だけ。saved は settings.targets の行（描いていない工程も入る）
    rel: (target = 'kintone') => plain(api.findSwim(api.store.state, 'rel:' + target)),
    saved: (target = 'kintone') => plain(api.store.state.settings.targets[target]),
    lanes: (target = 'kintone') => plain(api.findSwim(api.store.state, 'rel:' + target).roles.map((r) => r.name)),
    // 図に描いたレーンの見出し（端に残す見出しの写しは数えない）
    drawn: () => $$('#sys-swim .swim-inner .swim-lab').map((e) => e.textContent),
    list: () => $('#sys-list').textContent.replace(/\s+/g, ''),
    call: async (tool, args = {}, session = 's-1') => plain(await api.aiDispatch(tool, args, { session, client: 'claude-code' })),
  };
}
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const ng = (r, code) => { assert.equal(r.ok, false, JSON.stringify(r.result)); if (code) assert.equal(r.error.code, code, r.error.message); return r.error; };
// 工程を 2 つ置いて矢印で接続する（出張申請アプリ → 承認アプリ。矢印の文字は受け渡すデータ）
function twoSteps(api) {
  const w1 = api.actions.addStepAt(REL, { roleId: 'y-trip', kind: 'task', flow: 200, cross: 65 });
  const w2 = api.actions.addStepAt(REL, { roleId: 'y-appr', kind: 'task', flow: 440, cross: 65 });
  api.actions.updateStep(REL, w1, { text: '出張を申請する', ref: { designId: 'd-trip', screenId: 's2-d-trip' } });
  api.actions.updateStep(REL, w2, { text: '申請を承認する' });
  const e = api.actions.addEdge(REL, w1, w2, '申請番号');
  return { w1, w2, e };
}

// ── システムの画面 ──
test('最初の画面: システムの見出し名を押すと、システムの画面（題名「<名前>（システム）」・アプリ相関図）を開く。▾ と見出しのほかの所は今までどおり畳む', async (t) => {
  const { api, $, $$, list } = await boot(t);
  assert.deepEqual($$('.sys-list .sys-sec').map((b) => b.textContent), ['▾システムkintoneアプリ 3 件', '▾システムSalesforceアプリ 1 件']);
  click($('.sys-list .sys-sec[data-target="kintone"] button.fold'));
  assert.equal(api.ui.homeFold.kintone, true, '▾ で畳む');
  click($('.sys-list .sys-sec[data-target="kintone"]'));
  assert.equal(api.ui.homeFold.kintone, false, '見出しのほかの所を押しても開く');
  click($('.sys-list .sys-sec[data-target="kintone"] button.nm'));
  assert.equal(api.ui.view, 'system');
  assert.equal(api.ui.systemId, REL);
  assert.equal(api.ui.sysPanel, 'swimlane', '最初はアプリ相関図');
  assert.equal($('#sys-title').textContent, 'kintone（システム）');
  assert.deepEqual($$('#sys-rail button').map((b) => [b.querySelector('span').textContent, b.title.split('\n')[0]]),
    [['概要', '概要　名前と説明'], ['アプリ相関図', 'アプリ相関図　工程なし'], ['操作確認', '操作確認　ホーム画面から'], ['履歴', '履歴　まだありません']]);
  assert.equal(list(), 'アプリ3つ出張申請アプリ画面設計1つ承認アプリ画面設計1つ出張台帳アプリ画面設計1つ＋アプリを追加する');
  assert.equal($('#sys-view h3').textContent, 'アプリ相関図（kintone）');
  assert.equal($('#toolbar [data-action="export"]'), null, 'システムの画面には出力のボタンがない');
  // アプリの行を押すと、そのアプリの画面を開く
  click($$('#sys-list .rel-app')[1]);
  assert.equal(api.ui.systemId, 'y-appr');
  assert.equal($('#sys-title').textContent, '承認アプリ（アプリ）');
});

test('システムの画面の入口: 概要（名前は変更できない・説明は保存する）・履歴。ほかの入口（役割・資料・設計ノート）は開かない', async (t) => {
  const { api, $, $$, rel } = await boot(t);
  api.openSystem(REL, { panel: 'overview' });
  assert.equal($('#sys-view .rel-name').textContent, 'kintone');
  assert.equal($('#sys-view [data-sy="name"]'), null);
  assert.equal($('#sys-view .sys-sum').textContent, 'アプリ 3 つ・工程なし・矢印なし');
  setValue($('#sys-view [data-sy="desc"]'), '申請・承認・台帳のアプリで、申請番号を受け渡す');
  assert.equal(rel().description, '申請・承認・台帳のアプリで、申請番号を受け渡す');
  api.runCommand('undo');
  assert.equal(rel().description, '');
  api.openSystemPanel('roles');
  assert.equal(api.ui.sysPanel, 'swimlane');
  api.openSystemPanel('history');
  assert.match($('#sys-view').textContent, /まだ履歴はありません/);
  assert.deepEqual($$('#sys-rail button').map((b) => b.dataset.panel), ['overview', 'swimlane', 'walk', 'history']); // 操作確認は v2.1.0
});

// ── レーンとアプリ ──
test('レーンは、そのシステムのアプリ（ごみ箱にないもの）。アプリの追加・名前の変更・ごみ箱・戻す・システムの変更で、レーンも合う', async (t) => {
  const { api, rel, saved, lanes, drawn } = await boot(t);
  assert.deepEqual(lanes(), ['出張申請アプリ', '承認アプリ', '出張台帳アプリ']);
  assert.deepEqual(lanes('salesforce'), ['顧客管理']);
  api.openSystem(REL);
  assert.deepEqual(drawn(), ['出張申請アプリ', '承認アプリ', '出張台帳アプリ']);
  const { w2 } = twoSteps(api);
  // 追加
  const id = api.actions.createSystem({ name: '精算アプリ', target: 'kintone' });
  assert.deepEqual(drawn(), ['出張申請アプリ', '承認アプリ', '出張台帳アプリ', '精算アプリ']);
  // 名前の変更（アプリの名前を変えるとレーンの名前も変わる。レーンの名前を変えるとアプリの名前が変わる）
  api.actions.updateSystem('y-led', { name: '台帳アプリ' });
  assert.deepEqual(lanes(), ['出張申請アプリ', '承認アプリ', '台帳アプリ', '精算アプリ']);
  assert.equal(api.actions.renameRole(REL, id, '旅費精算アプリ'), true);
  assert.equal(api.findSystem(api.store.state, id).name, '旅費精算アプリ');
  // ごみ箱: レーンと工程を描かない（データには残る）。戻すとまた描く
  api.actions.trashSystem('y-appr');
  assert.deepEqual(drawn(), ['出張申請アプリ', '台帳アプリ', '旅費精算アプリ']);
  assert.equal(rel().swimlane.steps.length, 1);
  assert.equal(saved().swimlane.steps.length, 2);
  api.actions.restoreSystem('y-appr');
  assert.deepEqual(lanes(), ['出張申請アプリ', '承認アプリ', '台帳アプリ', '旅費精算アプリ']);
  assert.ok(rel().swimlane.steps.some((w) => w.id === w2));
  // システムの変更: kintone のレーンから外れ、Salesforce のレーンに入る
  api.actions.updateSystem(id, { target: 'salesforce' });
  assert.deepEqual(lanes(), ['出張申請アプリ', '承認アプリ', '台帳アプリ']);
  assert.deepEqual(lanes('salesforce'), ['顧客管理', '旅費精算アプリ']);
  // アプリ相関図のレーンは、追加・削除の操作ではできない
  assert.equal(api.actions.addRole(REL, '新しいレーン'), null);
  assert.equal(api.actions.deleteRole(REL, 'y-trip'), false);
});

test('アプリを完全に削除すると、そのレーンの工程と矢印も消える。レーンの並べ替え・色・太さはアプリの id ごとに覚える', async (t) => {
  const { api, rel, lanes } = await boot(t);
  api.openSystem(REL);
  const { w1 } = twoSteps(api);
  assert.equal(api.actions.moveRole(REL, 'y-led', 0), true);
  assert.deepEqual(lanes(), ['出張台帳アプリ', '出張申請アプリ', '承認アプリ']);
  assert.equal(api.actions.setRoleColor(REL, 'y-trip', { bg: '#eff6ff', hd: '#bfdbfe' }), true);
  assert.equal(api.actions.setLaneWidth(REL, 'y-appr', 200), true);
  assert.deepEqual(rel().roles.map((r) => [r.id, r.bg || null, r.laneW || null]), [['y-led', null, null], ['y-trip', '#eff6ff', null], ['y-appr', null, { horizontal: 200 }]]);
  // 名前は持たない（アプリの名前を使う）
  assert.deepEqual(plain(api.store.state.settings.targets.kintone.lanes.map((l) => Object.keys(l).sort().join())), ['id', 'bg,hd,id', 'id,laneW']);
  api.actions.trashSystem('y-appr');
  assert.equal(api.actions.deleteSystemForever('y-appr'), true);
  assert.deepEqual(lanes(), ['出張台帳アプリ', '出張申請アプリ']);
  assert.deepEqual(rel().swimlane.steps.map((w) => w.id), [w1]);
  assert.deepEqual(rel().swimlane.edges, [], '消した工程につながる矢印も消える');
  assert.deepEqual(plain(api.store.state.settings.targets.kintone.lanes.map((l) => l.id)), ['y-led', 'y-trip']);
});

// ── 工程を追加する・接続する・元に戻す ──
test('工程を追加する・接続する操作は、アプリのスイムレーン図と同じ操作で、元に戻す（Ctrl+Z）・やり直すで戻る。データの形の版は 4 のまま', async (t) => {
  const { api, $, $$, rel } = await boot(t);
  api.openSystem(REL);
  const { w1, w2, e } = twoSteps(api);
  assert.deepEqual(rel().swimlane.steps.map((w) => [w.roleId, w.text]), [['y-trip', '出張を申請する'], ['y-appr', '申請を承認する']]);
  assert.deepEqual(rel().swimlane.edges.map((x) => [x.from, x.to, x.label]), [[w1, w2, '申請番号']]);
  assert.equal($$('#sys-swim .mnode.sw').length, 2);
  assert.match($('#sys-swim').textContent, /申請番号/);
  assert.match($('#sys-rail button[data-panel="swimlane"]').title, /^アプリ相関図　工程 2 つ\n/);
  assert.equal($('#sys-view .view-count').textContent, '工程 2 つ', '見出しの横にも書く');
  api.runCommand('undo');
  assert.equal(rel().swimlane.edges.length, 0, '矢印の追加を戻す');
  api.runCommand('redo');
  assert.equal(rel().swimlane.edges[0].id, e);
  // 工程を動かす（別のアプリのレーンへ）・整列・向き
  assert.equal(api.actions.placeStep(REL, w2, { roleId: 'y-led', flow: 440, cross: 65 }), true);
  assert.equal(rel().swimlane.steps.find((w) => w.id === w2).roleId, 'y-led');
  assert.equal(api.actions.arrangeSwimlane(REL), true);
  api.setSwimOrientView('vertical');
  assert.equal(rel().swimlane.orientation, 'vertical');
  assert.ok($('#sys-swim .swim-inner'), '縦向きでも描く');
  assert.equal(api.store.state.schemaVersion, 4);
});

test('工程のリンク先: レーンのアプリの画面設計から選ぶ。「リンク先を開く」で画面設計の画面を開き、「システムへ戻る」でシステムの画面へ戻る', async (t) => {
  const { api, $, $$ } = await boot(t);
  api.openSystem(REL);
  const { w1, w2 } = twoSteps(api);
  api.selectStep(w2);
  assert.match($('#sys-side').textContent, /アプリ（レーン）/);
  assert.deepEqual($$('#sys-side [data-sw="ref-design"] option').map((o) => o.textContent), ['（なし）', '承認'], '承認アプリの画面設計だけ');
  assert.equal($('#sys-side [data-action="sys-ref-open"]').disabled, true, 'リンク先がないときは押せない');
  api.selectStep(w1);
  assert.equal($('#sys-side .sw-ref-title').textContent, 'リンク先（この工程で使う画面とステータス）');
  assert.match($$('#sys-swim .mnode.sw').find((n) => n.dataset.node === 'w:' + w1).textContent, /詳細/, '工程の札にリンク先の画面');
  click($('#sys-side [data-action="sys-ref-open"]'));
  assert.equal(api.ui.view, 'editor');
  assert.equal(api.ui.designId, 'd-trip');
  assert.equal(api.ui.screenId, 's2-d-trip', '指していた画面を開く');
  assert.equal($('#tb-home-label').textContent, 'システムへ戻る');
  api.runCommand('backToSystem');
  assert.equal(api.ui.view, 'system');
  assert.equal(api.ui.systemId, REL);
});

// ── 保存と読み直し ──
test('保存と読み直し: settings.targets に、システムごとの説明・レーン・アプリ相関図を保存し、起動し直しても同じ図になる。知らない欄は残す', async (t) => {
  const first = await boot(null);
  const { api, app: a } = first;
  api.openSystem(REL);
  const { w1, e } = twoSteps(api);
  api.actions.setRelationDescription('kintone', 'システムの説明');
  await waitFor(() => /申請番号/.test(a.window.localStorage.getItem(KEY) || ''), { label: '保存' });
  const saved = JSON.parse(a.window.localStorage.getItem(KEY));
  a.close();
  assert.equal(saved.schemaVersion, 4);
  saved.settings.targets.kintone.future = { keep: true };
  const again = await boot(t, saved);
  const o = again.rel();
  assert.equal(o.description, 'システムの説明');
  assert.deepEqual(o.swimlane.steps.map((w) => w.id).includes(w1), true);
  assert.equal(o.swimlane.edges[0].id, e);
  assert.deepEqual(plain(again.api.store.state.settings.targets.kintone.future), { keep: true });
  // settings.targets のないデータは、欄を付けずに読む
  const none = await boot(t);
  assert.equal('targets' in none.api.store.state.settings, false);
  assert.deepEqual(none.rel().swimlane, { steps: [], edges: [] });
});

// ── 履歴 ──
test('履歴: AI が変更する前の中身の行から戻せる（今の中身は「戻す前の状態」の行に残る）', async (t) => {
  const { api, $, call, rel } = await boot(t);
  ok(await call('set_app_relation', { target: 'kintone', steps: [{ role: '出張申請アプリ', text: '出張を申請する' }] }));
  ok(await call('set_app_relation', { target: 'kintone', steps: [{ role: '出張申請アプリ', text: '出張を申請する' }, { role: '承認アプリ', text: '承認する' }] }));
  const rows = rel().revisions;
  assert.deepEqual(rows.map((r) => [r.kind, r.note]), [['ai', 'Claude Code が変更する前の状態']], '同じ接続では最初の 1 回だけ');
  assert.equal(rows[0].snapshot.swimlane.steps.length, 0);
  api.openSystem(REL, { panel: 'history' });
  assert.match($('#sys-view tbody').textContent.replace(/\s+/g, ''), /ClaudeCodeが変更する前の状態工程なし・矢印なし/);
  assert.equal(api.actions.restoreRelationRevision('kintone', rows[0].id), true);
  assert.equal(rel().swimlane.steps.length, 0);
  assert.deepEqual(rel().revisions.map((r) => r.kind), ['ai', 'restore']);
  assert.equal(rel().revisions[1].snapshot.swimlane.steps.length, 2);
  assert.equal(api.actions.restoreRelationRevision('kintone', rows[0].id), false, '今と同じ中身には戻さない');
});

// ── AI ──
test('AI: get_app_relation で読み、set_app_relation で書く（工程の role はアプリの名前・ref はレーンのアプリの画面設計・矢印の文字は受け渡すデータ）。1 回の依頼＝1 回の変更', async (t) => {
  const { api, call, rel } = await boot(t);
  const r0 = ok(await call('get_app_relation', { target: 'kintone' }));
  assert.deepEqual(r0.lanes.map((l) => [l.id, l.name, l.steps, l.designs]), [['y-trip', '出張申請アプリ', 0, 1], ['y-appr', '承認アプリ', 0, 1], ['y-led', '出張台帳アプリ', 0, 1]]);
  assert.equal(r0.target, 'kintone');
  assert.equal(r0.updatedAt, null);
  const w = ok(await call('set_app_relation', {
    target: 'kintone', expect: r0.updatedAt, orientation: 'vertical', description: '申請から台帳までの受け渡し',
    steps: [
      { key: 'a', role: '出張申請アプリ', kind: 'start', text: '出張を申請する', ref: { design: '出張申請', screen: '詳細' } },
      { key: 'b', role: 'y-appr', text: '申請を承認する' },
      { key: 'c', role: '出張台帳アプリ', kind: 'end', text: '台帳に登録する' },
    ],
    edges: [{ from: 'a', to: 'b', label: '申請番号' }, { from: 'b', to: 'c', label: '承認結果' }],
  }));
  assert.equal(w.changed, true);
  assert.equal(w.orientation, 'vertical');
  assert.deepEqual(w.steps.map((s) => [s.key, s.col]), [['a', 0], ['b', 1], ['c', 2]]);
  assert.equal(w.edgesTotal, 2);
  const o = rel();
  assert.equal(o.description, '申請から台帳までの受け渡し');
  assert.deepEqual(o.swimlane.steps[0].ref, { designId: 'd-trip', screenId: 's2-d-trip', stateId: null });
  assert.equal(api.store.undoStack.length, 0, '開いていないシステムの変更は、元に戻すの履歴を消す');
  // 読み直した中身をそのまま送ると、何も変わらない
  const r1 = ok(await call('get_app_relation', { target: 'kintone' }));
  assert.deepEqual(r1.steps.map((s) => [s.role, s.text, s.ref ? s.ref.screen.name : null]), [['出張申請アプリ', '出張を申請する', '詳細'], ['承認アプリ', '申請を承認する', null], ['出張台帳アプリ', '台帳に登録する', null]]);
  const same = ok(await call('set_app_relation', { target: 'kintone', expect: r1.updatedAt, steps: r1.steps, edges: r1.edges }));
  assert.equal(same.changed, false);
  // 断るとき: レーンにないアプリ・ほかのアプリの画面設計・古い expect・知らないシステム
  assert.match(ng(await call('set_app_relation', { target: 'kintone', steps: [{ role: '顧客管理', text: 'x' }] }), 'not_found').message, /アプリ相関図のレーンは、このシステムのアプリです/);
  assert.match(ng(await call('set_app_relation', { target: 'kintone', steps: [{ role: '承認アプリ', text: 'x', ref: { design: '出張申請' } }] }), 'bad_request').message, /「承認アプリ」に入っている画面設計/);
  ng(await call('set_app_relation', { target: 'kintone', expect: OLD, steps: [] }), 'stale');
  ng(await call('get_app_relation', { target: '在庫システム' }), 'not_found');
  // Salesforce（大文字と小文字は区別しない）
  assert.deepEqual(ok(await call('get_app_relation', { target: 'salesforce' })).lanes.map((l) => l.name), ['顧客管理']);
});

test('AI: 開いているシステムの画面のアプリ相関図を変えたときは、元に戻すの 1 回分として積む。get_view_image の target でアプリ相関図の画像を返す', async (t) => {
  const { api, call, rel } = await boot(t);
  api.openSystem(REL);
  ok(await call('set_app_relation', { target: 'kintone', steps: [{ role: '出張申請アプリ', text: '出張を申請する' }, { role: '承認アプリ', text: '承認する' }], edges: [{ from: '出張を申請する', to: '承認する', label: '申請番号' }] }));
  assert.equal(api.store.undoStack.length, 1);
  api.runCommand('undo');
  assert.equal(rel().swimlane.steps.length, 0);
  api.runCommand('redo');
  const p = await call('get_view_image', { target: 'kintone', view: 'swimlane' });
  assert.equal(p.ok, true, JSON.stringify(p.error));
  assert.deepEqual({ ...p.result, updatedAt: null }, { target: 'kintone', updatedAt: null, view: 'swimlane', boxes: 2, arrows: 1 });
  assert.equal(p.render.kind, 'image');
  assert.match(p.render.html, /kintone ／ アプリ相関図/);
  assert.match(p.render.html, /申請番号/);
  ng(await call('get_view_image', { target: 'kintone', system: 'y-trip', view: 'swimlane' }), 'bad_request');
  ng(await call('get_view_image', { target: 'kintone', view: 'map' }), 'bad_request');
});

test('AI: ごみ箱のアプリのレーンの工程は、読む返事に出さず（hiddenSteps に数）、set_app_relation でもそのまま残す', async (t) => {
  const { api, call, saved } = await boot(t);
  ok(await call('set_app_relation', { target: 'kintone', steps: [{ role: '出張申請アプリ', text: '申請する' }, { role: '承認アプリ', text: '承認する' }] }));
  api.actions.trashSystem('y-appr');
  const r = ok(await call('get_app_relation', { target: 'kintone' }));
  assert.equal(r.hiddenSteps, 1);
  assert.deepEqual(r.steps.map((s) => s.text), ['申請する']);
  ok(await call('set_app_relation', { target: 'kintone', steps: [...r.steps, { role: '出張台帳アプリ', text: '登録する' }] }));
  assert.deepEqual(saved().swimlane.steps.map((w) => w.text).sort(), ['申請する', '承認する', '登録する'].sort());
  api.actions.restoreSystem('y-appr');
  assert.equal(ok(await call('get_app_relation', { target: 'kintone' })).steps.length, 3);
});

// ── 描いていない工程（検査で見つかった直し）──
// 3 つのアプリのレーンに工程を 1 つずつ置き、矢印 3 本（申請番号・承認結果・台帳番号）で接続し、出張申請と承認の工程をグループにする
function threeSteps(api) {
  const w1 = api.actions.addStepAt(REL, { roleId: 'y-trip', kind: 'task', flow: 200, cross: 65 });
  const w2 = api.actions.addStepAt(REL, { roleId: 'y-appr', kind: 'task', flow: 440, cross: 65 });
  const w3 = api.actions.addStepAt(REL, { roleId: 'y-led', kind: 'task', flow: 680, cross: 65 });
  const e12 = api.actions.addEdge(REL, w1, w2, '申請番号');
  const e23 = api.actions.addEdge(REL, w2, w3, '承認結果');
  const e13 = api.actions.addEdge(REL, w1, w3, '台帳番号');
  const g = api.actions.groupSteps(REL, [w1, w2]);
  return { w1, w2, w3, e12, e23, e13, g };
}

test('ごみ箱のアプリのレーンの工程は、すべて選ぶ（Ctrl+A）・グループ化・整列・削除の対象にしない。アプリを戻すと、工程・矢印・グループが元のまま描かれる', async (t) => {
  const { api, saved, drawn } = await boot(t);
  api.openSystem(REL);
  const { w1, w2, w3, e12, e23, e13, g } = threeSteps(api);
  api.actions.trashSystem('y-appr');
  assert.deepEqual(drawn(), ['出張申請アプリ', '出張台帳アプリ']);
  api.runCommand('selectAll');
  assert.deepEqual(plain(api.ui.stepSels), [w1, w3], 'すべて選ぶのは描いている工程だけ');
  // 承認の工程と同じグループの出張申請の工程を選んでも、描いていない承認の工程は選ばない
  api.selectStep(w1);
  assert.deepEqual(plain(api.ui.stepSels), [w1]);
  api.runCommand('selectAll');
  api.runCommand('swimGroup');
  const byId = () => new Map(saved().swimlane.steps.map((w) => [w.id, w]));
  assert.equal(byId().get(w2).groupId, g, '描いていない工程のグループは変えない');
  assert.notEqual(byId().get(w1).groupId, g);
  assert.equal(byId().get(w1).groupId, byId().get(w3).groupId);
  assert.deepEqual(saved().swimlane.edges.map((e) => e.id).sort(), [e12, e23, e13].sort(), '描いていない工程につながる矢印も残る');
  // 整列は描いている工程の位置だけを消す
  api.runCommand('swimArrange');
  assert.ok(byId().get(w2).pos && byId().get(w2).pos.horizontal, '描いていない工程の位置は残す');
  assert.equal(byId().get(w1).pos && byId().get(w1).pos.horizontal, undefined);
  // 描いている工程を全部消しても、描いていない工程は残る（消した工程につながる矢印は消える）
  api.runCommand('selectAll');
  api.runCommand('swimDelete');
  assert.deepEqual(saved().swimlane.steps.map((w) => w.id), [w2]);
  assert.deepEqual(saved().swimlane.edges, []);
  api.runCommand('undo');
  assert.equal(saved().swimlane.steps.length, 3, '元に戻すで戻る');
  api.actions.restoreSystem('y-appr');
  assert.deepEqual(drawn(), ['出張申請アプリ', '承認アプリ', '出張台帳アプリ']);
  assert.equal(api.findSwim(api.store.state, REL).swimlane.edges.length, 3);
  assert.equal(byId().get(w2).groupId, g);
});

test('AI: set_app_relation は、描いていない工程につながる矢印を、もう片方の端の工程が残っていれば残す。返事の updatedAt は次の expect に使える', async (t) => {
  const { api, call, saved } = await boot(t);
  ok(await call('set_app_relation', {
    target: 'kintone',
    steps: [{ key: 'a', role: '出張申請アプリ', text: '申請する' }, { key: 'b', role: '承認アプリ', text: '承認する' }, { key: 'c', role: '出張台帳アプリ', text: '登録する' }],
    edges: [{ from: 'a', to: 'b', label: '申請番号' }, { from: 'b', to: 'c', label: '承認結果' }],
  }));
  api.actions.trashSystem('y-appr');
  const r = ok(await call('get_app_relation', { target: 'kintone' }));
  assert.deepEqual(r.steps.map((s) => s.text), ['申請する', '登録する']);
  assert.deepEqual(r.edges, [], '描いていない工程につながる矢印は読む返事に出さない');
  // edges を省いても、書いても、描いていない工程につながる矢印は残る
  const w = ok(await call('set_app_relation', { target: 'kintone', expect: r.updatedAt, steps: [...r.steps, { role: '出張台帳アプリ', text: '保管する' }] }));
  assert.equal(w.changed, true);
  assert.equal(w.updatedAt, saved().updatedAt, '返事に updatedAt');
  const w2 = ok(await call('set_app_relation', { target: 'kintone', expect: w.updatedAt, steps: ok(await call('get_app_relation', { target: 'kintone' })).steps, edges: [] }));
  assert.equal(w2.changed, false, '描いている矢印がないので、edges: [] でも変わらない');
  assert.deepEqual(saved().swimlane.edges.map((e) => e.label).sort(), ['承認結果', '申請番号'].sort());
  // 描いていない工程の片方の端の工程を消すと、その矢印は消える
  const r2 = ok(await call('get_app_relation', { target: 'kintone' }));
  ok(await call('set_app_relation', { target: 'kintone', expect: r2.updatedAt, steps: r2.steps.filter((s) => s.text !== '申請する') }));
  assert.deepEqual(saved().swimlane.edges.map((e) => e.label), ['承認結果']);
  api.actions.restoreSystem('y-appr');
  const back = ok(await call('get_app_relation', { target: 'kintone' }));
  assert.deepEqual(back.steps.map((s) => s.text).sort(), ['保管する', '承認する', '登録する'].sort());
  assert.deepEqual(back.edges.map((e) => e.label), ['承認結果']);
  // 履歴の行に戻しても、工程が 2 つにならない
  assert.equal(api.actions.restoreRelationRevision('kintone', saved().revisions[0].id), true);
  const ids = saved().swimlane.steps.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('アプリ相関図の文言: レーンの見出し名の欄・整列の説明・作業を追加する説明はアプリ。アプリのないシステムの画像・説明文ルールの注意（設計ノートを案内しない）', async (t) => {
  const { api, $, call } = await boot(t);
  api.openSystem(REL);
  const { w1 } = twoSteps(api);
  assert.match($('#sys-arrange').title, /順番（列）とアプリから並べ直します/);
  api.selectStep(w1);
  assert.match($('#sys-side [data-action="sys-step-add"]').title, /この工程と同じアプリの/);
  const head = $('#sys-swim .swim-inner .swim-lab[data-role="y-trip"]');
  head.dispatchEvent(new head.ownerDocument.defaultView.MouseEvent('dblclick', { bubbles: true }));
  assert.equal($('#sys-swim .swim-edit').placeholder, 'アプリの名前');
  const img = await call('get_view_image', { target: 'Claude で作るアプリ', view: 'swimlane' });
  assert.match(img.render.html, /このシステムには、まだアプリがありません/);
  const w = ok(await call('set_app_relation', { target: 'kintone', steps: [{ role: '出張申請アプリ', text: '出張の申請を受け付けて、承認アプリへ申請番号を渡す' }], edges: [] }));
  assert.equal(w.warnings.length, 1);
  assert.match(w.warnings[0], /アプリ相関図の工程「.+」が \d+ 字あります/);
  assert.match(w.warnings[0], /システムの画面には設計ノートがありません/);
  assert.doesNotMatch(w.warnings[0], /設計ノートに書いて/);
});

test('システムの画面の「＋ アプリを追加する」: 新しいアプリのウィンドウのシステムの欄は、そのシステム。作った後のお知らせは、システムの画面で次にできることを案内する', async (t) => {
  const { api, $, lanes } = await boot(t);
  api.openSystem(REL);
  click($('#sys-list [data-action="sys-app-add"]'));
  await waitFor(() => $('.modal [name=name]'), { label: 'ウィンドウ' });
  setValue($('.modal [name=name]'), '精算アプリ', 'input');
  click($('.modal [data-dlg="ok"]'));
  await waitFor(() => lanes().includes('精算アプリ'), { label: 'レーン' });
  assert.equal(api.ui.view, 'system');
  assert.equal($('#toast').textContent, '「精算アプリ」を作りました。アプリ相関図に、このアプリのレーンを追加しました。下の一覧のアプリの名前を押すと、アプリの画面で画面設計を追加できます。');
  assert.doesNotMatch($('#toast').textContent, /＋ 画面設計を追加する/);
});
