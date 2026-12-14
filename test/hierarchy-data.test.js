'use strict';
// v2.0.0 #v2-2 階層再編の工程 1（データの形の版 4）のテスト: 版 3 → 版 4 の移し替え（アプリ〔systems の 1 件〕に target）・
// target の読み込みの直し・アプリを作る／システムを変える操作・「＋ 新しいシステム」の操作・AI の list_systems・get_system・create_system・update_system の target。
// 画面の文では systems の 1 件を「アプリ」、構築先（target）を「システム」と呼ぶ。名前は架空の業務（出張申請・顧客管理など）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const CUSTOM = '社内ポータル基盤'; // 利用者が追加したシステム（架空）
const plain = (v) => JSON.parse(JSON.stringify(v));

const screen = (id) => ({ id, name: '一覧', device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const design = (id, name, target, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens: [screen('s-' + id)], mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const app = (id, name, designIds, extra = {}) => ({
  id, name, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [], ...extra,
});
const TRASHED = '2026-10-05T00:00:00.000Z';

// 版 3 の見本。アプリ（systems）には target がない
function v3State() {
  return {
    schemaVersion: 3,
    future: { keep: 1 },
    settings: { customTargets: [], mapPos: {} },
    designs: [
      design('d-trip', '出張申請', 'kintone'),
      design('d-exp', '経費精算', 'kintone'),
      design('d-emp', '社員マスタ', 'salesforce'),
      design('d-cust', '顧客管理', 'salesforce'),
      design('d-deal', '商談管理', CUSTOM),
      design('d-daily', '日報', 'kintone'), // どのアプリにも入っていない
      design('d-none', 'システムなしの画面設計', ''),
      design('d-old1', '古い申請 1', 'salesforce', { trashedAt: TRASHED }),
      design('d-old2', '古い申請 2', 'salesforce', { trashedAt: TRASHED }),
    ],
    systems: [
      // kintone 2 つ・Salesforce 1 つ（ごみ箱の Salesforce 2 つは数えない）→ kintone。社員マスタは 2 つのアプリに入っている
      app('y-trip', '出張申請システム', ['d-trip', 'd-old1', 'd-exp', 'd-emp', 'd-old2'], {
        extra: 'のこす',
        revisions: [{ id: 'r-1', kind: 'ai', date: OLD, note: 'Claude Code が変更する前の状態', snapshot: { name: '前の名前', description: '', roles: [], swimlane: { steps: [], edges: [] }, designIds: ['d-trip'] } }],
      }),
      app('y-tie', '同じ数のアプリ', ['d-emp', 'd-trip']), // 同じ数 → 並びで先の Salesforce
      app('y-custom', '商談のアプリ', ['d-deal']), // 追加したシステム（customTargets にない）→ 一覧に追加する
      app('y-empty', '空のアプリ', []), // 画面設計なし → kintone
      app('y-trashonly', 'ごみ箱の画面設計だけ', ['d-old1']), // 数える画面設計なし → kintone
      app('y-none', 'システムなしの画面設計だけ', ['d-none']), // システムを書いていない画面設計は数えない → kintone
      app('y-gone', 'ごみ箱のアプリ', ['d-cust'], { trashedAt: TRASHED }), // ごみ箱のアプリにも付ける → Salesforce
      app('y-keep', 'target のあるアプリ', ['d-trip'], { target: 'claude' }), // もう target があるときは変えない
    ],
  };
}

async function boot(t, state = v3State()) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) } });
  t.after(() => a.close());
  const api = await a.api();
  const S = () => api.store.state;
  return {
    app: a, api, S,
    sys: (id) => plain(S().systems.find((y) => y.id === id)),
    call: async (tool, args = {}, session = 's-1') => plain(await api.aiDispatch(tool, args, { session, client: 'claude-code' })),
  };
}
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const ng = (r) => { assert.equal(r.ok, false, JSON.stringify(r.result)); return r.error; };

// ── 版 3 → 版 4 の移し替え ──
test('版 3 → 版 4: アプリの target は、入っている、ごみ箱にない画面設計の target のうち最も多いもの（同じ数は並びの先・なければ kintone）', async (t) => {
  const { api } = await boot(t);
  const { state, blockReason } = api.migrate(v3State());
  assert.equal(blockReason, null);
  assert.equal(state.schemaVersion, 4);
  const targets = Object.fromEntries(state.systems.map((y) => [y.id, y.target]));
  assert.deepEqual(targets, {
    'y-trip': 'kintone', 'y-tie': 'salesforce', 'y-custom': CUSTOM, 'y-empty': 'kintone', 'y-trashonly': 'kintone', 'y-none': 'kintone',
    'y-gone': 'salesforce', 'y-keep': 'claude',
  });
  // 追加したシステムの名前は、追加したシステムの一覧に追加する
  assert.deepEqual(plain(state.settings.customTargets), [CUSTOM]);
  // 画面設計の target・入れ物の中身・知らない欄は変えない
  assert.deepEqual(state.designs.map((d) => d.target), ['kintone', 'kintone', 'salesforce', 'salesforce', CUSTOM, 'kintone', '', 'salesforce', 'salesforce']);
  const trip = state.systems.find((y) => y.id === 'y-trip');
  assert.deepEqual(plain(trip.designIds), ['d-trip', 'd-old1', 'd-exp', 'd-emp', 'd-old2']);
  assert.equal(trip.extra, 'のこす');
  assert.deepEqual(plain(state.future), { keep: 1 });
  assert.equal(state.systems.find((y) => y.id === 'y-gone').trashedAt, TRASHED);
  // システムの履歴の写しは直さない（target を足さない）
  assert.equal('target' in trip.revisions[0].snapshot, false);
  // 版 4 をもう一度通しても同じ
  assert.deepEqual(plain(api.migrate(plain(state)).state), plain(state));
});

test('版 3 → 版 4: 起動したときに保存データを移し替え、どのアプリにも入っていない画面設計はそのまま残す', async (t) => {
  const { S, sys } = await boot(t);
  assert.equal(S().schemaVersion, 4);
  assert.equal(sys('y-custom').target, CUSTOM);
  assert.equal(S().designs.find((d) => d.id === 'd-daily').target, 'kintone');
  assert.equal(S().systems.some((y) => y.designIds.includes('d-daily')), false);
});

test('読み込みの直し（版 4）: target が文字でない・空のときは kintone。追加したシステムの名前はそのまま残し、一覧に追加する', async (t) => {
  const { api } = await boot(t);
  const raw = {
    schemaVersion: 4,
    settings: { customTargets: [], mapPos: {} },
    designs: [design('d-trip', '出張申請', 'salesforce')],
    systems: [
      app('y-1', '数の target', ['d-trip'], { target: 3 }),
      app('y-2', '空の target', ['d-trip'], { target: '  ' }),
      app('y-3', '追加したシステム', [], { target: CUSTOM }),
      app('y-4', 'target なし', ['d-trip']), // 版 4 では移し替えない（kintone）
    ],
  };
  const { state } = api.migrate(raw);
  assert.deepEqual(state.systems.map((y) => y.target), ['kintone', 'kintone', CUSTOM, 'kintone']);
  assert.deepEqual(plain(state.settings.customTargets), [CUSTOM]);
  assert.equal(api.normalizeSystem({ name: 'x' }, new Set()).target, 'kintone');
  assert.equal(api.createSystemData({ name: 'x' }).target, 'kintone');
  assert.equal(api.createSystemData({ name: 'x', target: 'salesforce' }).target, 'salesforce');
});

// ── アプリを作る・システムを変える（actions）──
test('アプリを作る（target を省くと kintone）・システムを変える（store.commit。元に戻すで戻る。画面設計の target は変えない。空は今のまま）', async (t) => {
  const { api, S, sys } = await boot(t);
  const a = api.actions.createSystem({ name: '経費精算アプリ' });
  assert.equal(sys(a).target, 'kintone');
  const b = api.actions.createSystem({ name: '新しいアプリ', target: '別の基盤' });
  assert.equal(sys(b).target, '別の基盤');
  assert.ok(S().settings.customTargets.includes('別の基盤'), '組み込みでない名前は一覧に追加する');
  const undo = api.store.undoStack.length;
  assert.equal(api.actions.updateSystem('y-trip', { target: 'salesforce' }), true);
  assert.equal(sys('y-trip').target, 'salesforce');
  assert.equal(api.store.undoStack.length, undo + 1, '元に戻すの履歴に積む');
  assert.notEqual(sys('y-trip').updatedAt, OLD, '中身が変わったので更新日時を変える');
  assert.equal(S().designs.find((d) => d.id === 'd-trip').target, 'kintone', 'アプリに入っている画面設計の target は変えない');
  api.store.undo();
  assert.equal(sys('y-trip').target, 'kintone');
  // 空・文字でないときは今のまま（履歴に積まない）
  const n = api.store.undoStack.length;
  api.actions.updateSystem('y-trip', { target: '' });
  api.actions.updateSystem('y-trip', { target: 5 });
  assert.equal(sys('y-trip').target, 'kintone');
  assert.equal(api.store.undoStack.length, n);
});

test('「＋ 新しいシステム」の操作（addTarget）: 追加したシステムの一覧に追加する。組み込みと同じ名前（大文字と小文字を区別しない）・もうある名前・空は断る', async (t) => {
  const { api, S } = await boot(t);
  for (const name of ['', '  ', 'kintone', 'KINTONE', 'Salesforce', 'salesforce', 'claude', 'Claude で作るアプリ', CUSTOM]) {
    assert.equal(api.actions.addTarget(name), null, name);
  }
  assert.equal(api.targetExists(S(), 'KINTONE'), true);
  assert.equal(api.actions.addTarget('  勤怠の基盤  '), '勤怠の基盤');
  assert.deepEqual(plain(S().settings.customTargets), [CUSTOM, '勤怠の基盤']);
  assert.equal(api.actions.addTarget('勤怠の基盤'), null, 'もうある名前');
  api.store.undo();
  assert.deepEqual(plain(S().settings.customTargets), [CUSTOM], '元に戻すで消える');
});

test('システムの履歴: AI が変更する前の写しに target が入り、戻すと target も戻る。target のない古い写しに戻すときは、今の target のまま', async (t) => {
  const { api, sys } = await boot(t);
  // 古い写し（target なし）: 名前だけが前に戻り、target は今の kintone のまま
  api.actions.updateSystem('y-trip', { target: 'salesforce' });
  assert.equal(api.actions.restoreSystemRevision('y-trip', 'r-1'), true);
  assert.deepEqual([sys('y-trip').name, sys('y-trip').target], ['前の名前', 'salesforce']);
  const before = sys('y-trip').revisions.at(-1);
  assert.equal(before.snapshot.target, 'salesforce', '戻す前の状態の写しには target が入る');
});

// ── AI の窓口 ──
test('AI: list_systems・get_system の返事に target（get_design と同じ形の名前）を追加した', async (t) => {
  const { call } = await boot(t);
  const list = ok(await call('list_systems', { trashed: true })).systems;
  assert.deepEqual(list.map((y) => [y.id, y.target]), [
    ['y-trip', 'kintone'], ['y-tie', 'Salesforce'], ['y-custom', CUSTOM], ['y-empty', 'kintone'], ['y-trashonly', 'kintone'], ['y-none', 'kintone'],
    ['y-keep', 'Claude で作るアプリ'], ['y-gone', 'Salesforce'],
  ]);
  const g = ok(await call('get_system', { system: 'y-tie' }));
  assert.equal(g.target, 'Salesforce');
  const d = ok(await call('get_design', { design: 'd-emp' }));
  assert.equal(d.target, g.target, 'get_design の target と同じ形');
});

test('AI: create_system の target（省くと kintone・名前でも id でも受ける・追加したシステムの名前は一覧に追加する）', async (t) => {
  const { call, sys, S } = await boot(t);
  const a = ok(await call('create_system', { name: '受注管理アプリ' }));
  assert.deepEqual([a.target, sys(a.id).target], ['kintone', 'kintone']);
  const b = ok(await call('create_system', { name: '問い合わせ管理', target: 'Salesforce' }));
  assert.deepEqual([b.target, sys(b.id).target], ['Salesforce', 'salesforce']);
  const c = ok(await call('create_system', { name: '作業報告', target: 'claude' }));
  assert.equal(sys(c.id).target, 'claude');
  const e = ok(await call('create_system', { name: '社内の申請', target: '申請の基盤' }));
  assert.equal(sys(e.id).target, '申請の基盤');
  assert.ok(S().settings.customTargets.includes('申請の基盤'));
  ng(await call('create_system', { name: '形の違う target', target: { id: 'kintone' } }));
});

test('AI: update_system の target（アプリだけを変え、画面設計は変えない。空・null は断る。同じ値は変わらない。直す前の行の写しに target が入る）', async (t) => {
  const { call, sys, S } = await boot(t);
  const u = ok(await call('update_system', { system: 'y-trip', target: 'salesforce' }));
  assert.deepEqual([u.target, sys('y-trip').target], ['Salesforce', 'salesforce']);
  assert.equal(S().designs.find((d) => d.id === 'd-trip').target, 'kintone');
  const row = sys('y-trip').revisions.filter((r) => r.kind === 'ai').at(-1);
  assert.equal(row.snapshot.target, 'kintone', 'AI が変更する前の状態の行に、変える前の target が入る');
  assert.match(ng(await call('update_system', { system: 'y-trip', target: null })).message, /target/);
  assert.match(ng(await call('update_system', { system: 'y-trip', target: '' })).message, /target/);
  assert.equal(ok(await call('update_system', { system: 'y-trip', target: 'Salesforce' })).changed, false, '同じシステムを書いたときは変わらない');
  assert.match(ng(await call('update_system', { system: 'y-trip' })).message, /name・description・target/);
});

test('人がアプリの履歴の「AI が変更する前の状態」の行に戻すと、target も戻る', async (t) => {
  const { api, call, sys } = await boot(t);
  ok(await call('update_system', { system: 'y-tie', target: 'kintone' }));
  const row = sys('y-tie').revisions.find((r) => r.kind === 'ai');
  assert.equal(api.actions.restoreSystemRevision('y-tie', row.id), true);
  assert.equal(sys('y-tie').target, 'salesforce');
});
