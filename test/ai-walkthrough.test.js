'use strict';
// v2.1.0 段階 D（v2.1.0_開発計画.md の 2-5）: AI のツール export_walkthrough（操作確認用 HTML を出力する）と、get_view_image の view "home"（ホーム画面の画像）のテスト。
// ページはファイルに書かず、render（export_walkthrough は kind 'files'、ホーム画面の画像は kind 'image'）を返す（書くのと PNG にするのは main。tools/check-mcp.js で確かめる）。
// 見本は架空の業務（営業・訪問・顧客・商談など）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── 見本: kintone にアプリ 2 つ（顧客は 2 つのアプリに共通）と（アプリ未登録）の画面設計 1 つ・ごみ箱のアプリ 1 つ、Salesforce にアプリ 2 つ、追加したシステムに画面設計 1 つ ──
const screen = (id, name) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const design = (id, name, target, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens: [screen('s1-' + id, '一覧'), screen('s2-' + id, '詳細')], mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const app = (id, name, target, designIds, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [], ...extra,
});
function sampleState() {
  return plain({
    schemaVersion: 4,
    settings: { customTargets: ['試作システム'], mapPos: {} },
    designs: [
      design('d-cust', '顧客', 'kintone', { revisions: [{ id: 'r1', kind: 'version', no: 1, date: OLD, note: '最初の版' }] }),
      design('d-deal', '商談', 'kintone'), design('d-memo', '訪問メモ', 'kintone'),
      design('d-acc', '取引先', 'salesforce'), design('d-case', '問い合わせ', 'salesforce'), design('d-proto', '試作の画面', '試作システム'),
    ],
    systems: [
      app('y-sales', '営業アプリ', 'kintone', ['d-cust', 'd-deal']), app('y-visit', '訪問アプリ', 'kintone', ['d-cust']),
      app('y-old', '古いアプリ', 'kintone', [], { trashedAt: '2026-10-05T00:00:00.000Z' }),
      app('y-acc', '取引先管理', 'salesforce', ['d-acc']), app('y-case', '問い合わせ管理', 'salesforce', ['d-case']),
    ],
  });
}

async function boot(t, state = sampleState()) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) } });
  t.after(() => a.close());
  const api = await a.api();
  const call = async (tool, args = {}) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  return { app: a, api, call };
}
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r; };
const ng = (r, code) => { assert.equal(r.ok, false, JSON.stringify(r.result)); assert.equal(r.error.code, code, r.error.message); return r.error; };
const embedded = (html) => JSON.parse(html.match(/<script type="application\/json" id="mim-embedded">([\s\S]*?)<\/script>/)[1]);
const noStamp = (html) => html.replace(/"exportedAt":"[^"]*"/, '"exportedAt":""');

// ── export_walkthrough ──
test('export_walkthrough: システムの画面の出力と同じ操作確認用 HTML を、ファイルの名前「<システムの名前>_操作確認.html」で返す。返事はアプリの一覧・（アプリ未登録）の数・画面設計の数', async (t) => {
  const { api, call } = await boot(t);
  const r = ok(await call('export_walkthrough', { target: 'kintone' }));
  assert.deepEqual(r.result, {
    target: 'kintone', format: 'html',
    apps: [{ id: 'y-sales', name: '営業アプリ', designs: 2 }, { id: 'y-visit', name: '訪問アプリ', designs: 1 }],
    unassigned: 1, designs: 3,
  });
  assert.equal(r.render.kind, 'files', 'export_design の HTML と同じ形（main が AI の出力のフォルダに書く）');
  assert.equal(r.render.files.length, 1);
  const f = r.render.files[0];
  assert.equal(f.name, 'kintone_操作確認.html');
  assert.equal(noStamp(f.text), noStamp(api.buildWalkHtml(api.store.state, 'kintone')), 'システムの画面の［操作確認用 HTML を出力する］と同じ中身');
  const p = embedded(f.text);
  assert.equal(p.format, api.WALK_EMBED_FORMAT);
  assert.deepEqual(p.data.designs.map((d) => d.name), ['顧客', '商談', '訪問メモ'], '共通の画面設計は 1 つ。ごみ箱のアプリとほかのシステムの画面設計は入れない');
  assert.deepEqual(p.data.designs.map((d) => d.revisions.length), [0, 0, 0], '改訂履歴は入れない');
  // Salesforce は名前の大文字と小文字を区別しない（get_app_relation と同じ受け方）
  const sf = ok(await call('export_walkthrough', { target: 'salesforce' }));
  assert.equal(sf.result.target, 'Salesforce');
  assert.equal(sf.render.files[0].name, 'Salesforce_操作確認.html');
  assert.deepEqual(sf.result.apps.map((a) => a.name), ['取引先管理', '問い合わせ管理']);
  const proto = ok(await call('export_walkthrough', { target: '試作システム' }));
  assert.deepEqual([proto.result.apps, proto.result.unassigned, proto.render.files[0].name], [[], 1, '試作システム_操作確認.html'], '追加したシステムも出力できる');
});

test('export_walkthrough: 画面設計がないシステム・知らないシステム・target がない頼みは断る', async (t) => {
  const { call } = await boot(t);
  const empty = ng(await call('export_walkthrough', { target: 'Claude で作るアプリ' }), 'bad_request');
  assert.match(empty.message, /システム「Claude で作るアプリ」には操作確認用 HTML に入れる画面設計がないため、出力できません/);
  ng(await call('export_walkthrough', { target: 'ないシステム' }), 'not_found');
  ng(await call('export_walkthrough', {}), 'bad_request');
});

test('export_walkthrough は書く頼みではない（元に戻すの履歴・画面設計とアプリの更新日時が変わらない）', async (t) => {
  const { api, call } = await boot(t);
  const undo0 = api.store.undoStack.length;
  const before = plain({ d: api.store.state.designs.map((d) => d.updatedAt), y: api.store.state.systems.map((y) => [y.updatedAt, y.revisions.length]) });
  ok(await call('export_walkthrough', { target: 'kintone' }));
  assert.equal(api.store.undoStack.length, undo0);
  assert.deepEqual(plain({ d: api.store.state.designs.map((d) => d.updatedAt), y: api.store.state.systems.map((y) => [y.updatedAt, y.revisions.length]) }), before);
});

// ── get_view_image の view "home" ──
test('get_view_image（view "home"）: kintone は target だけならポータル、system（アプリ）も書くとそのスペースの画面。操作確認モードと同じ描き方で、まわりに白の余白', async (t) => {
  const { api, call } = await boot(t);
  const r = ok(await call('get_view_image', { view: 'home', target: 'kintone' }));
  assert.deepEqual(r.result, { target: 'kintone', view: 'home', place: 'ポータル', apps: 2, designs: 3 });
  assert.equal(r.render.kind, 'image');
  assert.match(r.render.html, /^<!DOCTYPE html>/);
  assert.match(r.render.html, /<title>kintone ／ ホーム画面（ポータル）<\/title>/);
  const scope = api.walkScope(api.store.state, 'kintone');
  assert.ok(r.render.html.includes(api.walkHomeHtml(scope, api.walkHomeAt(api.store.state, 'kintone'))), 'ホーム画面の HTML は walkHomeHtml のまま');
  assert.equal(r.render.width, 1280 + 48, '幅はホーム画面の 1280 と、左右の余白 24');
  assert.ok(r.render.height >= 800 + 48, `高さ ${r.render.height}`);
  const space = ok(await call('get_view_image', { view: 'home', target: 'kintone', system: '訪問アプリ' }));
  assert.deepEqual(space.result, { target: 'kintone', view: 'home', place: 'スペース「訪問アプリ」', system: { id: 'y-visit', name: '訪問アプリ', updatedAt: OLD }, apps: 2, designs: 3 });
  // スペースの画面（v2.1.0 段階 3。計画の 5-3）: スペースのお知らせの本文と、右の列の［スレッド］［ピープル］［関連リンク］
  assert.match(space.render.html, /訪問アプリのスペースです。/);
  for (const title of ['スレッド', 'ピープル', '関連リンク']) assert.ok(space.render.html.includes(`<span class="wkk-card-t">${title}</span>`), title);
  assert.match(r.render.html, /class="wkk-head"/, 'ポータルの画像にも共通ヘッダーを描く');
});

test('get_view_image（view "home"）: Salesforce は target だけなら最初のアプリの最初の画面、system を書くとそのアプリの最初の画面。ほかのシステムは簡単なホーム', async (t) => {
  const { call } = await boot(t);
  // v2.1.0 の受入修正: アプリの最初の画面は、ナビゲーションバーの先頭の項目（ホームの画面がないアプリは、先頭のタブの画面設計の一覧の画面）
  const first = ok(await call('get_view_image', { view: 'home', target: 'Salesforce' }));
  assert.deepEqual(first.result, { target: 'Salesforce', view: 'home', place: '画面設計「取引先」／ 画面「一覧」', system: { id: 'y-acc', name: '取引先管理', updatedAt: OLD }, apps: 2, designs: 2 });
  assert.doesNotMatch(first.render.html, /class="wsf-card wsf-perf"/, '画面設計があるアプリには、標準のホームの形（四半期パフォーマンスなど）を使わない');
  assert.match(first.render.html, /class="screen wkh look-sf wsf-homescr"/, '先頭のタブ（取引先）の一覧の画面');
  assert.match(first.render.html, /<span class="sfb-app">取引先管理<\/span>/);
  const other = ok(await call('get_view_image', { view: 'home', target: 'Salesforce', system: 'y-case' }));
  assert.equal(other.result.system.name, '問い合わせ管理');
  assert.equal(other.result.place, '画面設計「問い合わせ」／ 画面「一覧」');
  assert.match(other.render.html, /<span class="sfb-app">問い合わせ管理<\/span>/);
  const proto = ok(await call('get_view_image', { view: 'home', target: '試作システム' }));
  assert.deepEqual(proto.result, { target: '試作システム', view: 'home', place: 'ホーム', apps: 0, designs: 1 });
  assert.match(proto.render.html, /試作システム ／ ホーム/);
  // 画面設計のないシステムも、空のホーム画面を描く
  const empty = ok(await call('get_view_image', { view: 'home', target: 'Claude で作るアプリ' }));
  assert.deepEqual([empty.result.apps, empty.result.designs], [0, 0]);
});

test('get_view_image（view "home"）: target がない・ほかのシステムのアプリ・ごみ箱のアプリ・簡単なホームの system・design・area は断る', async (t) => {
  const { call } = await boot(t);
  ng(await call('get_view_image', { view: 'home' }), 'bad_request');
  ng(await call('get_view_image', { view: 'home', target: 'ないシステム' }), 'not_found');
  assert.match(ng(await call('get_view_image', { view: 'home', target: 'kintone', system: '取引先管理' }), 'bad_request').message,
    /アプリ「取引先管理」は、システム「kintone」のホーム画面にありません/);
  ng(await call('get_view_image', { view: 'home', target: 'kintone', system: 'y-old' }), 'bad_request');
  assert.match(ng(await call('get_view_image', { view: 'home', target: '試作システム', system: '営業アプリ' }), 'bad_request').message, /ホーム画面は 1 つだけなので、system は書かないでください/);
  ng(await call('get_view_image', { view: 'home', target: 'kintone', design: '顧客' }), 'bad_request');
  ng(await call('get_view_image', { view: 'home', target: 'kintone', area: 1 }), 'bad_request');
  ng(await call('get_view_image', { view: 'home', target: 'kintone', flow: 'bf-1' }), 'bad_request');
  // 画面設計の図に target を書くと、"home" も添えて断る
  assert.match(ng(await call('get_view_image', { view: 'map', design: '顧客', target: 'kintone' }), 'bad_request').message, /target を書くのは view "swimlane"・"home" のときだけです/);
  assert.match(ng(await call('get_view_image', { view: 'diagram' }), 'bad_request').message, /"home"/);
});

// ── 入口の形（mcp-tools.js）──
test('入口: export_walkthrough は target だけを受け、ファイルを書くので読むだけにしない（時間のかかるツール）。get_view_image の view に "home" がある', () => {
  const { TOOLS } = require('../mcp-tools');
  const { SLOW_TOOLS } = require('../automation-main');
  const wt = TOOLS.find((x) => x.name === 'export_walkthrough');
  assert.ok(wt, 'export_walkthrough がある');
  assert.equal(wt.readOnly, false);
  assert.equal(wt.slow, true);
  assert.ok(SLOW_TOOLS.has('export_walkthrough'));
  assert.ok(wt.description.includes('ドキュメント\\モックイメージメーカー\\AI の出力'));
  assert.ok(wt.input.safeParse({ target: 'kintone' }).success);
  assert.equal(wt.input.safeParse({}).success, false, 'target は必ず書く');
  assert.equal(wt.input.safeParse({ target: 'kintone', path: 'x.html' }).success, false, 'ファイルの場所は受け取らない');
  const vi = TOOLS.find((x) => x.name === 'get_view_image');
  assert.ok(vi.input.safeParse({ view: 'home', target: 'kintone' }).success);
  assert.ok(vi.input.safeParse({ view: 'home', target: 'kintone', system: '営業アプリ' }).success);
  const { GUIDES } = require('../mcp-guide');
  assert.match(GUIDES.overview.text, /export_walkthrough（target）で操作確認用 HTML を出力し/);
  assert.match(GUIDES.overview.text, /get_view_image（view "home"・target）で見る/);
  assert.match(GUIDES.rules.text, /export_walkthrough/);
});
