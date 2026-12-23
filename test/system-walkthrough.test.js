'use strict';
// v2.1.0「システム全体の操作確認モード」と「操作確認用 HTML」のテスト（v2.1.0_開発計画.md の 2 章）。
// 範囲の組み立て（walkScope）・システムの画面の入口［操作確認］・ホーム画面（kintone のポータルとスペース・Salesforce のホームとアプリケーションランチャー・
// ほかのシステムの簡単なホーム）・画面の帯の押せる所（タブ・パンくず・アプリケーションランチャーの印）・［⌂ ホーム画面に戻る］・範囲の外の画面設計・
// 保存データを変えないこと・操作確認用 HTML（起動・終わらない・範囲の外の通知・取り込みで断る）。
// v2.1.0 段階 3（計画の 5-1〜5-3）: kintone の共通ヘッダー（押せる所・サイドメニュー）・ポータル（お知らせ・通知・未処理・スペース・アプリ）・
// スペースの画面（スレッド・アプリ・ピープル・関連リンク）・画面設計の画面のアプリの帯（パンくず・［レコードを追加する］［レコードを編集する］）。
// 画面設計の画面だけの操作確認モード（v2.0.0 #v2-1）の試験は test/walkthrough.test.js。名前は架空の業務（顧客管理・案件管理・日報 など）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const keydown = (app, k, opts = {}) => {
  const ev = new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
  app.document.dispatchEvent(ev);
  return ev;
};
const flat = (s) => s.replace(/\s+/g, ' ').trim();

// ── 見本（架空の業務）──
// kintone: アプリ 営業管理（顧客管理・ごみ箱の旧顧客・案件管理・Salesforce の画面設計 問い合わせ受付）・日報管理（日報・顧客管理）・
//   ごみ箱のアプリ 旧申請（古い申請）・画面設計のないアプリ 在庫管理。（アプリ未登録）は 備品管理。レーンの順は 旧申請（ごみ箱）・日報管理・営業管理（在庫管理は覚えていない）
// Salesforce: アプリ 営業支援（取引先・商談）・サービス（問い合わせ・商談〔同じ名前のもう 1 つ〕）。（アプリ未登録）は キャンペーン
// Claude で作るアプリ: アプリ 備品貸出（貸出申請）。（アプリ未登録）は 返却確認。利用者が追加したシステム 社内ポータル には、アプリも画面設計もない
const screen = (id, name, parts = []) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const design = (id, name, target, look, screens, extra = {}) => ({
  id, name, target, look, bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens, mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const app = (id, name, target, designIds, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [], ...extra,
});
const toScreen = (designId, screenId) => ({ to: 'screen', designId, screenId, url: '' });
const button = (id, label, to, y) => ({ id, type: 'button', x: 40, y, w: 160, h: 40, label, props: { style: 'normal', action: '', ...to } });
const link = (id, label, to, y) => ({ id, type: 'link', x: 40, y, w: 200, h: 24, label, props: { ...to } });
const DEV_NOTE = '開発者向けの説明: 顧客の連絡先と取引の状況を管理する';

function sampleState() {
  const cust = design('d-cust', '顧客管理', 'kintone', 'kintone', [
    screen('s-cust-list', '顧客の一覧', [
      button('p-detail', '詳細を見る', toScreen('', 's-cust-det'), 120),
      link('p-deal', '案件を開く', toScreen('d-deal', 's-deal-list'), 180),
      button('p-acc', '取引先を開く', toScreen('d-acc', 's-acc-list'), 230),
      button('p-gone', '旧顧客を開く', toScreen('d-gone', 's-gone'), 290),
    ]),
    screen('s-cust-det', '顧客の詳細', [button('p-back', '一覧に戻る', toScreen('', 's-cust-list'), 120)]),
  ], { description: DEV_NOTE });
  const snap = plain(cust);
  delete snap.revisions;
  cust.revisions = [{ id: 'r1', kind: 'revision', no: 1, date: OLD, note: '最初の版', snapshot: snap, changes: null, baseNo: null }];
  return plain({
    schemaVersion: 4,
    settings: {
      customTargets: ['社内ポータル'], mapPos: {},
      targets: { kintone: { description: '', lanes: [{ id: 'y-old' }, { id: 'y-rep' }, { id: 'y-sales' }], swimlane: { steps: [], edges: [] }, updatedAt: null, revisions: [] } },
    },
    designs: [
      design('d-daily', '日報', 'kintone', 'kintone', [screen('s-daily', '日報の一覧')]),
      cust,
      design('d-deal', '案件管理', 'kintone', 'kintone', [screen('s-deal-list', '案件の一覧'), screen('s-deal-det', '案件の詳細')]),
      design('d-sfin', '問い合わせ受付', 'salesforce', 'salesforce', [screen('s-sfin', '受付の一覧')]),
      design('d-gone', '旧顧客', 'kintone', 'kintone', [screen('s-gone', '旧顧客の一覧')], { trashedAt: '2026-10-07T00:00:00.000Z' }),
      design('d-equip', '備品管理', 'kintone', 'kintone', [screen('s-equip', '備品の一覧')]),
      design('d-old', '古い申請', 'kintone', 'kintone', [screen('s-old', '申請の一覧')]),
      design('d-acc', '取引先', 'salesforce', 'salesforce', [screen('s-acc-list', '取引先の一覧'), screen('s-acc-det', '取引先の詳細')]),
      design('d-opp', '商談', 'salesforce', 'salesforce', [screen('s-opp', '商談の一覧'), screen('s-opp-det', '商談の詳細')]),
      design('d-case', '問い合わせ', 'salesforce', 'salesforce', [screen('s-case-list', '問い合わせの一覧'), screen('s-case-det', '問い合わせの詳細')],
        { bandTabs: ['ホーム', '問い合わせ', '商談', '取引先', 'レポート'] }),
      design('d-opp2', '商談', 'salesforce', 'salesforce', [screen('s-opp2', '保守商談の一覧')]),
      design('d-camp', 'キャンペーン', 'salesforce', 'salesforce', [screen('s-camp', 'キャンペーンの一覧')]),
      design('d-lend', '貸出申請', 'claude', 'standard', [screen('s-lend', '貸出申請の入力')]),
      design('d-return', '返却確認', 'claude', 'standard', [screen('s-return', '返却の一覧')]),
    ],
    systems: [
      app('y-sales', '営業管理', 'kintone', ['d-cust', 'd-gone', 'd-deal', 'd-sfin'], { description: '開発者向けの説明: 営業のアプリ' }),
      app('y-rep', '日報管理', 'kintone', ['d-daily', 'd-cust']),
      app('y-old', '旧申請', 'kintone', ['d-old'], { trashedAt: '2026-10-08T00:00:00.000Z' }),
      app('y-stock', '在庫管理', 'kintone', []),
      app('y-sfa', '営業支援', 'salesforce', ['d-acc', 'd-opp']),
      app('y-svc', 'サービス', 'salesforce', ['d-case', 'd-opp2']),
      app('y-lend', '備品貸出', 'claude', ['d-lend']),
    ],
  });
}
const KT_DESIGNS = ['d-daily', 'd-cust', 'd-deal', 'd-sfin', 'd-equip', 'd-old'];
const SF_DESIGNS = ['d-acc', 'd-opp', 'd-case', 'd-opp2', 'd-camp'];

async function boot(t, state = sampleState()) {
  const calls = [];
  const exportAPI = { saveHtml: async (p) => { calls.push(p); return { ok: true, path: '/tmp/' + p.name }; } };
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) }, exportAPI });
  t.after(() => a.close());
  const api = await a.api();
  return { app: a, api, calls };
}
const $ = (a, sel) => a.document.querySelector(sel);
const $$ = (a, sel) => [...a.document.querySelectorAll(sel)];
const where = (a) => $(a, '#wk-band .wk-where').textContent;
const guide = (a) => $(a, '#wk-band .wk-guide').textContent;
const bandBtn = (a, k) => $(a, `#wk-band [data-walk="${k}"]`);
// 帯の右の案内（ホーム画面は見た目ごと、画面設計の画面は WALK_GUIDE）
const GUIDE = {
  kintone: 'スペースとアプリを押すと、その画面へ移ります',
  salesforce: 'タブとアプリケーションランチャーを押すと、その画面へ移ります',
  standard: '画面設計を押すと、その画面へ移ります',
  screen: '移動先のあるボタンを押すと、その画面へ移ります',
};
// kintone のアプリの帯のアイコンの色（レーンの順の AFLOW_COLORS と、（アプリ未登録）の灰色）
const RGB = { blue: '#3b82f6', green: '#16a34a', gray: '#94a3b8' };
const appIconColor = (a) => $(a, '#wk-stage .wkk-app-ic rect').getAttribute('fill');
// kintone の部位の見出し（sel で列を絞る）と、アプリの帯のパンくずの段（家のアイコンの後ろ）
const ktCards = (a, sel = '#wk-stage') => $$(a, `${sel} .wkk-card-t`).map((t) => t.textContent);
const crumbs = (a) => $$(a, '#wk-stage .wkk-crumb .wkk-cr').map((el) => el.textContent);
// ホーム画面の .screen の高さ
const homeHeight = (a, sel = '#wk-stage') => parseFloat($(a, `${sel} .screen.wkh`).style.height);
const message = (a) => ($(a, '#wk-msg').hidden ? '' : $(a, '#wk-msg').textContent);
// 今の場所（ホーム画面は page・target・appId、画面は designId・screenId）
const place = (api) => { const w = api.walkState(); return plain({ page: w.page, target: w.target, appId: w.appId, designId: w.designId, screenId: w.screenId }); };
// 押せる所（data-wgo）の行き先の id の並び。sel で範囲を絞る
const goIds = (a, kind, sel = '#wk-stage') => $$(a, `${sel} [data-wgo="${kind}"]`).map((el) => el.dataset.id || '');
// 押せる所を押す（同じ行き先が 2 つある時は最初のもの）。画面設計（design）は sk（画面種別）で絞る。sk を書かない時は、
// 一覧の画面へ移る所（data-sk のないもの）を先に探し、なければ最初のもの（kintone のポータルは、通知〔詳細〕がアプリ〔一覧〕より前に並ぶため）
function press(a, kind, id = null, sel = '#wk-stage', sk = null) {
  const base = `${sel} [data-wgo="${kind}"]${id != null ? `[data-id="${id}"]` : ''}`;
  const el = kind !== 'design' ? $(a, base) : sk ? $(a, `${base}[data-sk="${sk}"]`) : $(a, `${base}:not([data-sk])`) || $(a, base);
  assert.ok(el, `押せる所（${kind} ${id || ''} ${sk || ''}）がある`);
  click(el);
}
const pressPart = (a, id) => click($(a, `#wk-stage .part[data-part-id="${id}"]`));
// Salesforce: 3×3 の点でクイックビューを開き、［すべて表示］でアプリケーションランチャーのウィンドウを開く（v2.1.0 段階 4）
function openLauncher(a) {
  press(a, 'quick');
  press(a, 'launcher', null, '#wk-stage .wsf-quick');
}
// Salesforce のホームのカードの見出し（sel で列を絞る）
const sfTitles = (a, sel = '') => $$(a, `#wk-stage ${sel} .wsf-card > h4 > span:first-child`).map((el) => el.textContent);
// カードの見出し（右の件数〔small〕を除く）
const cardTitles = (a, sel = '#wk-stage') => $$(a, `${sel} .wkh-card > h4`).map((h) => {
  const s = h.querySelector('small');
  return flat(s ? h.textContent.slice(0, -s.textContent.length) : h.textContent);
});
// 埋め込みのデータ（操作確認用 HTML の文字から取る）
const embedded = (html) => JSON.parse(html.match(/<script type="application\/json" id="mim-embedded">([\s\S]*?)<\/script>/)[1]);

// ── 範囲 ──
test('walkScope: アプリはアプリ相関図のレーンの順（覚えていないアプリは後ろ）。ごみ箱のアプリと画面設計を除き、（アプリ未登録）の画面設計を後ろに入れる。2 つのアプリに入る画面設計は designs に 1 つだけ', async (t) => {
  const { api } = await boot(t);
  const kt = plain(api.walkScope(api.store.state, 'kintone'));
  assert.equal(kt.target, 'kintone');
  assert.equal(kt.label, 'kintone');
  assert.equal(kt.look, 'kintone');
  assert.deepEqual(kt.apps.map((a) => a.name), ['日報管理', '営業管理', '在庫管理'], 'レーンの順。ごみ箱のアプリ（旧申請）は除き、覚えていないアプリ（在庫管理）は後ろ');
  assert.deepEqual(kt.apps.map((a) => a.designs.map((d) => d.id)), [['d-daily', 'd-cust'], ['d-cust', 'd-deal', 'd-sfin'], []], 'ごみ箱の画面設計（旧顧客）は除く');
  assert.deepEqual(kt.apps.map((a) => a.color.line), ['#3b82f6', '#16a34a', '#ea580c'], '色はレーンの順の AFLOW_COLORS');
  assert.deepEqual(kt.lone.map((d) => d.id), ['d-equip', 'd-old'], '（アプリ未登録）: ごみ箱のアプリにだけ入る画面設計も（アプリ未登録）（最初の画面と同じ）');
  assert.deepEqual(kt.designs.map((d) => d.id), KT_DESIGNS, '2 つのアプリに入る顧客管理は 1 つだけ。Salesforce の画面設計でも kintone のアプリに入っていれば入る');
  // Salesforce: レーンの並びの記録がない時は、アプリの並び（systems）の順
  const sf = plain(api.walkScope(api.store.state, 'salesforce'));
  assert.equal(sf.label, 'Salesforce');
  assert.equal(sf.look, 'salesforce');
  assert.deepEqual(sf.apps.map((a) => a.id), ['y-sfa', 'y-svc']);
  assert.deepEqual(sf.lone.map((d) => d.id), ['d-camp'], 'kintone のアプリに入る Salesforce の画面設計（問い合わせ受付）は（アプリ未登録）に入らない');
  assert.deepEqual(sf.designs.map((d) => d.id), SF_DESIGNS);
  // ほかのシステム
  const cl = plain(api.walkScope(api.store.state, 'claude'));
  assert.equal(cl.label, 'Claude で作るアプリ');
  assert.equal(cl.look, 'standard');
  assert.deepEqual(cl.designs.map((d) => d.id), ['d-lend', 'd-return']);
  const none = plain(api.walkScope(api.store.state, '社内ポータル'));
  assert.deepEqual([none.look, none.apps.length, none.designs.length], ['standard', 0, 0]);
  // ホーム画面の場所: Salesforce は、アプリの最初の画面（v2.1.0 の受入修正。ホームの画面がないアプリは、先頭のタブの画面設計の一覧の画面。
  // app は表示するアプリ、home は来たシステム）。アプリは、その画面設計を入れているアプリ（なければ最初のアプリ）
  assert.deepEqual(plain(api.walkHomeAt(api.store.state, 'kintone')), { page: 'home', target: 'kintone', appId: null });
  assert.deepEqual(plain(api.walkHomeAt(api.store.state, 'salesforce')), { designId: 'd-acc', screenId: 's-acc-list', home: 'salesforce', app: 'y-sfa' });
  assert.deepEqual(plain(api.walkHomeAt(api.store.state, 'salesforce', 'd-case')), { designId: 'd-case', screenId: 's-case-list', home: 'salesforce', app: 'y-svc' });
  assert.equal(api.walkHomeAt(api.store.state, 'salesforce', 'd-camp').app, 'y-sfa', '（アプリ未登録）の画面設計は最初のアプリ');
});

// ── システムの画面の入口 ──
test('システムの画面の入口［操作確認］: 左のアイコンの列の入口・ホーム画面の縮小表示・範囲の数の文・［▶ 操作確認を始める］と［操作確認用 HTML を出力する］。画面設計がないシステムは出力のボタンを押せない', async (t) => {
  const { app: a, api, calls } = await boot(t);
  api.openSystem('rel:kintone', { panel: 'walk' });
  assert.equal(api.ui.sysPanel, 'walk');
  assert.deepEqual($$(a, '#sys-rail button').map((b) => b.dataset.panel), ['overview', 'swimlane', 'walk', 'history']);
  const entry = $(a, '#sys-rail button[data-panel="walk"]');
  assert.equal(entry.textContent, '操作確認');
  assert.match(entry.title, /^操作確認　ホーム画面から\n/);
  assert.ok(entry.classList.contains('active'));
  assert.equal($(a, '#sys-view h3').textContent, '操作確認（kintone）');
  const thumb = $(a, '#sys-view .rel-walk-thumb');
  assert.equal(thumb.getAttribute('aria-hidden'), 'true');
  assert.ok(thumb.querySelector('.screen.wkh.look-kt'), 'kintone のポータルの縮小表示');
  assert.equal(homeHeight(a, '#sys-view .rel-walk-thumb'), 800, 'kintone のポータルの高さは 800 より低くしない');
  assert.equal(thumb.getAttribute('style'), '--k:0.45;width:576px;height:360px', '高さ 800 のホーム画面は 0.45 倍');
  assert.deepEqual(goIds(a, 'design', '#sys-view .rel-walk-thumb .wkk-c-app'), KT_DESIGNS, 'ポータルの［アプリ］');
  assert.ok($(a, '#sys-view .rel-walk-thumb .wkk-head'), '共通ヘッダーも描く');
  assert.equal($(a, '#sys-view .rel-walk-side .sys-sum').textContent, 'アプリ 3 件・画面設計 6 件・画面 8 件');
  const start = $(a, '#sys-view [data-action="sys-walk-start"]');
  const exp = $(a, '#sys-view [data-action="sys-walk-export"]');
  assert.equal(flat(start.textContent), '▶ 操作確認を始める');
  assert.equal(flat(exp.textContent), '操作確認用 HTML を出力する');
  assert.equal(exp.disabled, false);
  // 出力する（デスクトップ版は保存のウィンドウ。名前は「<システムの名前>_操作確認.html」）
  click(exp);
  await waitFor(() => calls.length, { label: '操作確認用 HTML の保存' });
  assert.equal(calls[0].name, 'kintone_操作確認.html');
  assert.equal(embedded(calls[0].html).format, 'mockimagemaker-walkthrough');
  await waitFor(() => /操作確認用 HTML を出力しました/.test($(a, '#toast').textContent), { label: '出力のお知らせ' });
  assert.equal($(a, '#toast').textContent, '操作確認用 HTML を出力しました（/tmp/kintone_操作確認.html）。');
  // Salesforce: ホームの縮小表示と数
  api.openSystem('rel:salesforce', { panel: 'walk' });
  assert.ok($(a, '#sys-view .rel-walk-thumb .screen.wkh.look-sf'));
  assert.equal($(a, '#sys-view .rel-walk-side .sys-sum').textContent, 'アプリ 2 件・画面設計 5 件・画面 8 件');
  // 画面設計がないシステム: 出力のボタンは押せない。命令で出力しようとしても、出力せずに知らせる
  api.openSystem('rel:社内ポータル', { panel: 'walk' });
  assert.ok($(a, '#sys-view .rel-walk-thumb .screen.wkh-std'));
  assert.equal(homeHeight(a, '#sys-view .rel-walk-thumb'), 480, '標準のホーム画面の高さは 480 より低くしない');
  assert.equal($(a, '#sys-view .rel-walk-thumb').getAttribute('style'), '--k:0.45;width:576px;height:216px', '0.45 倍より大きくしない');
  assert.equal($(a, '#sys-view .rel-walk-side .sys-sum').textContent, 'アプリなし・画面設計なし・画面なし');
  const none = $(a, '#sys-view [data-action="sys-walk-export"]');
  assert.equal(none.disabled, true);
  assert.equal(none.title, 'このシステムには画面設計がないため、出力できません');
  assert.equal($(a, '#sys-view [data-action="sys-walk-start"]').disabled, false, '始めるボタンは押せる');
  assert.equal(await api.exportWalkthrough('社内ポータル'), null);
  assert.equal($(a, '#toast').textContent, 'このシステムには画面設計がないため、操作確認用 HTML を出力できません。');
  assert.equal(calls.length, 1, '保存のウィンドウを開かない');
});

test('システムの画面の入口の縮小表示: 高さ 800 を超えるホーム画面は、全体が高さ 360 に収まる倍率（0.45 より小さい）で描く', async (t) => {
  const state = sampleState();
  // （アプリ未登録）の画面設計を 30 個に増やし、ポータルのアプリの並びを縦に長くする
  for (let i = 1; i <= 28; i++) state.designs.push(design(`d-memo${i}`, `業務メモ ${i}`, 'kintone', 'kintone', [screen(`s-memo${i}`, 'メモの一覧')]));
  const { app: a, api } = await boot(t, state);
  api.openSystem('rel:kintone', { panel: 'walk' });
  const h = homeHeight(a, '#sys-view .rel-walk-thumb');
  assert.ok(h > 800, `ポータルの高さ ${h} が 800 を超える`);
  const k = Math.min(0.45, 360 / h);
  assert.ok(k < 0.45);
  assert.equal($(a, '#sys-view .rel-walk-thumb').getAttribute('style'), `--k:${k};width:${Math.round(1280 * k)}px;height:${Math.round(h * k)}px`);
  assert.equal(Math.round(h * k), 360);
});

// ── kintone ──
test('kintone: 入口から始める → ポータル（共通ヘッダー・お知らせ・通知・スペース・アプリ）→ スペースの画面（スレッド・アプリ・ピープル・関連リンク）→ アプリ（一覧の画面）→ アプリの帯のパンくずの家 → ポータル。［← 戻る］で順に戻る', async (t) => {
  const { app: a, api } = await boot(t);
  api.openSystem('rel:kintone', { panel: 'walk' });
  click($(a, '#sys-view [data-action="sys-walk-start"]'));
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' });
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  assert.equal(bandBtn(a, 'back').disabled, true);
  assert.equal(bandBtn(a, 'home').disabled, true, 'ホーム画面では［⌂ ホーム画面に戻る］を押せない');
  assert.equal(bandBtn(a, 'home').title, 'ホーム画面を表示しています');
  assert.ok(bandBtn(a, 'end'), 'アプリの中では［操作確認を終了する］がある');
  assert.equal(a.document.activeElement, a.document.querySelector('#wk-stage'), '始めた時は画面の欄にフォーカス（v2.1.0 の検査役の B4）');
  assert.equal(guide(a), GUIDE.kintone, '帯の右の案内は、kintone のホーム画面の案内');
  // ポータル: 共通ヘッダー（ロゴの箱・ユーザー名・検索欄「全体検索」）・カバー画像の帯「ポータル」と、左にお知らせ・通知、右にスペース・アプリ。
  // 未処理は、ステータスの項目がある画面設計がないので描かない。説明文は描かない
  assert.ok($(a, '#wk-stage .screen.wkh.look-kt'));
  assert.equal(homeHeight(a), 800);
  assert.equal($(a, '#wk-stage .wkk-head .wkk-logo').textContent, 'ロゴ');
  assert.equal($(a, '#wk-stage .wkk-user').textContent, 'ユーザー名');
  assert.equal($(a, '#wk-stage .wkk-search').textContent, '全体検索');
  assert.equal($(a, '#wk-stage .wkk-cover > b').textContent, 'ポータル');
  assert.deepEqual(ktCards(a, '#wk-stage .wkk-main'), ['お知らせ', '通知']);
  assert.deepEqual(ktCards(a, '#wk-stage .wkk-side'), ['スペース', 'アプリ']);
  assert.match(flat($(a, '#wk-stage .wkk-c-info .wkk-info').textContent), /^■ kintone の試作品 ?スペースとアプリを押すと、その画面へ移ります。$/);
  assert.equal($(a, '#wk-stage .wkk-c-space .wkk-drop').textContent, '参加中のスペース');
  assert.equal($(a, '#wk-stage .wkk-c-app .wkk-drop').textContent, 'すべてのアプリ');
  assert.deepEqual(goIds(a, 'space'), ['y-rep', 'y-sales', 'y-stock']);
  assert.deepEqual($$(a, '#wk-stage [data-wgo="space"]').map((el) => el.textContent), ['日報管理', '営業管理', '在庫管理']);
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wkk-c-app'), KT_DESIGNS, 'アプリは範囲の画面設計');
  assert.deepEqual($$(a, '#wk-stage .wkk-c-app .wkk-row').map((el) => el.textContent), ['日報', '顧客管理', '案件管理', '問い合わせ受付', '備品管理', '古い申請']);
  // 通知: 詳細の画面がある画面設計ごとに 1 件（最大 6 件。2026-12-21 に、詳細の画面がない画面設計を除いた）。押すと詳細の画面。題名はサンプル値（ない時は画面設計の名前）
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wkk-c-notice'), ['d-cust', 'd-deal']);
  assert.ok($$(a, '#wk-stage .wkk-note').every((el) => el.dataset.sk === 'detail'));
  assert.deepEqual([...$(a, '#wk-stage .wkk-note .wkk-note-b').children].map((el) => el.textContent), ['顧客管理', '顧客管理', 'レコードが追加されました。', '9:00　by ユーザー名']);
  assert.equal($(a, '#wk-stage .wkk-c-pend'), null, '未処理は描かない');
  assert.ok(!$(a, '#wk-stage').textContent.includes('開発者向けの説明'), '画面設計とアプリの説明文は描かない');
  // スペースを押す → スペースの画面（カバー画像の帯にスペース名。パンくずは置かない）
  press(a, 'space', 'y-sales');
  assert.deepEqual(place(api), { page: 'space', target: 'kintone', appId: 'y-sales' });
  assert.equal(where(a), 'システム「kintone」／ スペース「営業管理」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（ポータル）');
  assert.equal(bandBtn(a, 'home').disabled, false);
  assert.equal($(a, '#wk-stage .wkk-cover > b').textContent, '営業管理');
  assert.deepEqual([...$(a, '#wk-stage .wkk-cover-r').children].map((el) => el.textContent), ['公開スペース', 'お気に入りに追加', '•••']);
  assert.equal($(a, '#wk-stage .wkk-crumb'), null, 'スペースの画面にパンくずは置かない');
  assert.equal($(a, '#wk-stage .wkk-search').textContent, 'スペース内検索');
  assert.equal(guide(a), GUIDE.kintone);
  assert.deepEqual(ktCards(a, '#wk-stage .wkk-main'), ['お知らせ']);
  assert.deepEqual(ktCards(a, '#wk-stage .wkk-side'), ['スレッド', 'アプリ', 'ピープル', '関連リンク']);
  assert.equal($(a, '#wk-stage .wkk-c-info .wkk-info').textContent, '営業管理のスペースです。');
  assert.equal($$(a, '#wk-stage .wkk-person').length, 3);
  assert.deepEqual(goIds(a, 'design'), ['d-cust', 'd-deal', 'd-sfin'], 'ごみ箱の画面設計（旧顧客）は出さない');
  // アプリを押す → 画面設計の一覧の画面（共通ヘッダーを画面の上に置き、合わせて縮める）
  press(a, 'design', 'd-cust');
  assert.deepEqual(place(api), { designId: 'd-cust', screenId: 's-cust-list' });
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（スペース「営業管理」）');
  assert.equal(bandBtn(a, 'home').title, 'システム「kintone」のホーム画面に戻ります');
  assert.equal(guide(a), GUIDE.screen, '画面設計の画面では、今までどおりの案内');
  const page = $(a, '#wk-stage .wk-fit > .wk-page');
  assert.ok(page && page.firstElementChild.classList.contains('wkk-head'), '共通ヘッダーを画面の上に置く');
  // 画面の高さは、中身の下端で終える（800 の画面の下の大きな空白を詰める。受入修正 C4）
  const pageScreenH = parseFloat($(a, '#wk-stage .wk-page > .screen').style.height);
  assert.ok(pageScreenH < 800, `画面の下の空白を詰める（${pageScreenH}）`);
  assert.equal(page.style.height, `${88 + pageScreenH}px`, '共通ヘッダー 88 と画面の高さ');
  assert.equal($(a, '#wk-stage .wk-page > .screen > .screen-band.wkk-band').style.height, '', 'アプリの帯の高さ（88）は CSS のまま');
  // アプリの帯: 1 行目にアプリのアイコン（アプリの色）と画面設計の名前。2 行目にパンくず「家 ＞ スペース: 〇〇 ＞ アプリ: 〇〇」と、右端の操作。
  // 2 つのアプリに入る画面設計（顧客管理）のスペースは、来たスペース（最後に表示したアプリ。営業管理）
  assert.equal($(a, '#wk-stage .wkk-app-n').textContent, '顧客管理');
  assert.deepEqual(crumbs(a), ['スペース: 営業管理', 'アプリ: 顧客管理']);
  assert.deepEqual(goIds(a, 'home', '#wk-stage .wkk-crumb'), ['']);
  assert.deepEqual(goIds(a, 'space', '#wk-stage .wkk-crumb'), ['y-sales']);
  assert.equal(appIconColor(a), RGB.green);
  assert.equal($(a, '#wk-stage .wkk-app [data-wgo]'), null, '1 行目には押せる所を置かない');
  assert.deepEqual($$(a, '#wk-stage .screen-band [data-wgo="design"]').map((el) => [el.dataset.id, el.dataset.sk || '', el.title || el.textContent]),
    [['d-cust', '', '顧客管理'], ['d-cust', 'add', 'レコードを追加する']], '一覧の画面には［レコードを編集する］を置かない');
  assert.equal($(a, '#wk-stage .ktb-crumb'), null, '編集の画面の帯の文字（ポータル ＞ 〇〇）は描かない');
  assert.deepEqual($$(a, '#wk-stage .part.wk-go').map((el) => el.dataset.partId).sort(), ['p-acc', 'p-deal', 'p-detail', 'p-gone']);
  pressPart(a, 'p-detail');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」');
  // 詳細の画面: ［レコードを編集する］を置く。編集・追加の画面がない画面設計では、帯の下に知らせて移らない
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wkk-tools'), ['d-cust', 'd-cust']);
  press(a, 'design', 'd-cust', '#wk-stage .wkk-tools', 'edit');
  assert.equal(message(a), '画面設計「顧客管理」には、画面種別が追加・編集の画面がありません'); // 編集の画面も、代わりに開く追加の画面もない（実データの巡回の結果による直し）
  press(a, 'design', 'd-cust', '#wk-stage .wkk-tools', 'add');
  assert.equal(message(a), '画面設計「顧客管理」には、画面種別が追加・編集の画面がありません');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」', '移らない');
  // パンくずの「アプリ: 〇〇」→ その画面設計の一覧の画面
  press(a, 'design', 'd-cust', '#wk-stage .wkk-crumb .wkk-cr');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  // パンくずの家 → ポータル
  press(a, 'home', null, '#wk-stage .wkk-crumb');
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' });
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（顧客管理 ／ 顧客の一覧）', 'ホーム画面から見て前の場所は画面設計の画面なので、画面設計の名前も書く');
  assert.equal(bandBtn(a, 'home').disabled, true);
  // ［← 戻る］で移った順に戻る
  const backs = [];
  while (!bandBtn(a, 'back').disabled) { click(bandBtn(a, 'back')); backs.push(where(a)); }
  assert.deepEqual(backs, [
    'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」',
    'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」',
    'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」',
    'システム「kintone」／ スペース「営業管理」',
    'システム「kintone」／ ポータル',
  ]);
  // 画面設計のないスペース。共通ヘッダーのロゴでポータルへ
  press(a, 'space', 'y-stock');
  assert.equal($(a, '#wk-stage .wkk-c-app .wkk-none').textContent, 'このスペースにアプリはありません');
  click($(a, '#wk-stage .wkk-head .wkk-logo'));
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  // 1 つのアプリにだけ入る画面設計（案件管理）: パンくずのスペースはそのアプリ（営業管理）。押すとスペースの画面
  press(a, 'design', 'd-deal', '#wk-stage .wkk-c-app');
  assert.deepEqual(crumbs(a), ['スペース: 営業管理', 'アプリ: 案件管理']);
  assert.equal(appIconColor(a), RGB.green);
  press(a, 'space', 'y-sales', '#wk-stage .wkk-crumb');
  assert.equal(where(a), 'システム「kintone」／ スペース「営業管理」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（案件管理 ／ 案件の一覧）');
  click(bandBtn(a, 'back'));
  // ［⌂ ホーム画面に戻る］: 画面からポータルへ移り、［← 戻る］で元の画面へ戻る
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（案件管理 ／ 案件の一覧）');
  assert.equal(api.runCommand('walkBack'), true);
  assert.equal(where(a), 'システム「kintone」／ 画面設計「案件管理」／ 画面「案件の一覧」');
  assert.equal(api.runCommand('walkHome'), true, '命令でもホーム画面へ移る');
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  // （アプリ未登録）の画面設計（備品管理）: パンくずは「家 ＞ アプリ: 備品管理」（スペースの段はない）。アプリのアイコンは灰色
  press(a, 'design', 'd-equip');
  assert.deepEqual(crumbs(a), ['アプリ: 備品管理']);
  assert.deepEqual(goIds(a, 'space', '#wk-stage .wkk-crumb'), []);
  assert.deepEqual(goIds(a, 'home', '#wk-stage .wkk-crumb'), ['']);
  assert.equal(appIconColor(a), RGB.gray);
  // 終わると、システムの画面に戻る
  click(bandBtn(a, 'end'));
  assert.equal(api.walkState(), null);
  assert.equal($(a, '#walk-root'), null);
  assert.equal(api.ui.view, 'system');
  assert.equal(api.ui.systemId, 'rel:kintone');
  assert.equal(a.document.activeElement, $(a, '#sys-view [data-action="sys-walk-start"]'), '［▶ 操作確認を始める］にフォーカスを戻す');
});

test('kintone の共通ヘッダー: ポータル・スペースの画面・画面設計の画面の上に置く。家とロゴはポータル、通知一覧・ブックマーク・設定・ヘルプ・ユーザー名・検索欄は「〇〇は、この試作品には入っていません」。Salesforce の見た目とスマホの画面には置かない', async (t) => {
  const state = sampleState();
  Object.assign(state.designs.find((d) => d.id === 'd-old').screens[0], { device: 'phone', width: 375, height: 667 });
  const { app: a, api } = await boot(t, state);
  api.startSystemWalk('kintone');
  const head = '#wk-stage .wkk-head';
  assert.deepEqual($$(a, `${head} [data-wgo]`).map((el) => [el.dataset.wgo, el.dataset.id || '', el.title]), [
    ['home', '', 'ポータル'], ['none', 'ユーザーメニュー', 'ユーザーメニュー'], ['menu', '', 'サイドメニュー'], ['home', '', 'ポータル'], ['none', '通知一覧', '通知一覧'],
    ['none', 'ブックマーク', 'ブックマーク'], ['none', '設定', '設定'], ['none', 'ヘルプ', 'ヘルプ'], ['none', '全体検索', '全体検索'],
  ]);
  for (const name of ['通知一覧', 'ブックマーク', '設定', 'ヘルプ', 'ユーザーメニュー', '全体検索']) {
    press(a, 'none', name, head);
    assert.equal(message(a), `${name}は、この試作品には入っていません`);
  }
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' }, '移らない');
  // ポータルとスペースの画面の、試作品に入っていない所（お知らせの編集・［＋］・ドロップダウン・「…」・スレッド・ピープル・関連リンク）
  assert.deepEqual(goIds(a, 'none', '#wk-stage .wkk-cover'), ['ポータルの設定']);
  assert.deepEqual(goIds(a, 'none', '#wk-stage .wkk-body'), ['お知らせの編集', '通知の絞り込み', '既読の通知', 'スペースの作成', 'スペースの絞り込み', 'アプリの作成', 'アプリの絞り込み']);
  press(a, 'space', 'y-sales');
  assert.deepEqual(goIds(a, 'none', '#wk-stage .wkk-cover'), ['お気に入り', 'スペースの設定']);
  assert.deepEqual(goIds(a, 'none', '#wk-stage .wkk-body'),
    ['お知らせの編集', 'スレッドの作成', 'スレッド', 'アプリの作成', 'アプリの絞り込み', 'メンバーの追加', 'ピープル', '関連リンクの追加', '関連リンク']);
  press(a, 'none', 'スペース内検索', head);
  assert.equal(message(a), 'スペース内検索は、この試作品には入っていません');
  press(a, 'none', 'スレッド');
  assert.equal(message(a), 'スレッドは、この試作品には入っていません');
  assert.equal(where(a), 'システム「kintone」／ スペース「営業管理」', '移らない');
  // 画面設計の画面: 共通ヘッダーの家 → ポータル
  press(a, 'design', 'd-deal');
  assert.ok($(a, '#wk-stage .wk-page > .wkk-head'));
  assert.equal($(a, `${head} .wkk-search`).textContent, '全体検索');
  press(a, 'home', null, `${head} .wkk-nav`);
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' });
  // Salesforce の見た目の画面設計（kintone のアプリに入る問い合わせ受付）には置かない（Salesforce のヘッダーがあるため）
  press(a, 'design', 'd-sfin', '#wk-stage .wkk-c-app');
  assert.equal($(a, '#wk-stage .wkk-head'), null);
  assert.ok($(a, '#wk-stage .wk-fit > .screen > .screen-band.sfb'));
  click(bandBtn(a, 'back'));
  // スマホの画面には置かない。アプリの帯（パソコンの帯）も描かず、機器の札「スマホ」と画面設計の名前と画面の名前を描く（検査の B8）
  press(a, 'design', 'd-old', '#wk-stage .wkk-c-app');
  assert.equal($(a, '#wk-stage .wkk-head'), null);
  assert.equal($(a, '#wk-stage .wkk-band'), null);
  const mob = $(a, '#wk-stage .wk-fit > .screen > .screen-band.wk-mob');
  assert.deepEqual([...mob.children].map((el) => el.textContent), ['スマホ', '古い申請', '申請の一覧']);
  assert.equal(mob.style.height, '88px', '帯の高さは変えない（帯の下のアイテムの位置を変えないため）');
  // Salesforce のシステムのホーム画面にも置かない
  api.runCommand('endWalkthrough');
  api.startSystemWalk('salesforce');
  assert.equal($(a, '#wk-stage .wkk-head'), null);
});

test('kintone のサイドメニュー: 共通ヘッダーの［サイドメニュー］で開き、ポータル・スペース・アプリを並べる。押すとその画面へ移って閉じる。［サイドメニュー］・✕・暗くした所で閉じる。画面設計の画面でも開ける', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('kintone');
  const menu = '#wk-stage .wkk-menu';
  const open = () => press(a, 'menu', null, '#wk-stage .wkk-head');
  assert.equal($(a, menu), null, '最初は閉じている');
  open();
  assert.ok($(a, menu));
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' }, '移らない');
  assert.equal(bandBtn(a, 'back').disabled, true, '戻る先に積まない');
  assert.deepEqual($$(a, `${menu} h5`).map((h) => h.textContent), ['スペース', 'アプリ']);
  assert.deepEqual(goIds(a, 'home', menu), ['']);
  assert.deepEqual(goIds(a, 'space', menu), ['y-rep', 'y-sales', 'y-stock']);
  assert.deepEqual(goIds(a, 'design', menu), KT_DESIGNS);
  // 見出し「アプリ」の後の「ピープル」は、試作品に入っていない所の通知（移らず、サイドメニューも閉じない）
  assert.deepEqual($$(a, `${menu} > *`).slice(-1).map((el) => el.textContent), ['ピープル'], 'アプリの一覧の後に置く');
  assert.deepEqual(goIds(a, 'none', menu), ['ピープル']);
  press(a, 'none', 'ピープル', menu);
  assert.equal(message(a), 'ピープルは、この試作品には入っていません');
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' }, '移らない');
  assert.ok($(a, menu), 'サイドメニューは開いたまま');
  // 閉じる: ［サイドメニュー］・✕・暗くした所
  open();
  assert.equal($(a, menu), null);
  open();
  click($(a, `${menu} .wkk-menu-x`));
  assert.equal($(a, menu), null);
  open();
  click($(a, '#wk-stage .wkk-dim'));
  assert.equal($(a, menu), null);
  // スペースを押す → スペースの画面（閉じる）
  open();
  press(a, 'space', 'y-sales', menu);
  assert.equal(where(a), 'システム「kintone」／ スペース「営業管理」');
  assert.equal($(a, menu), null, '移ったら閉じる');
  // 画面設計の画面で開いてアプリを押す → 一覧の画面。［← 戻る］で戻った画面でも閉じている
  press(a, 'design', 'd-deal');
  open();
  assert.ok($(a, '#wk-stage .wk-page > .wkk-menu'));
  press(a, 'design', 'd-daily', menu);
  assert.equal(where(a), 'システム「kintone」／ 画面設計「日報」／ 画面「日報の一覧」');
  assert.equal($(a, menu), null);
  click(bandBtn(a, 'back'));
  assert.equal(where(a), 'システム「kintone」／ 画面設計「案件管理」／ 画面「案件の一覧」');
  assert.equal($(a, menu), null);
  // ポータルの行 → ポータル
  open();
  press(a, 'home', null, menu);
  assert.equal(where(a), 'システム「kintone」／ ポータル');
});

test('kintone のポータルの未処理と通知: 未処理はステータスの項目がある画面設計（件数は見本の値）。通知の題名は最初の文字（1 行）の項目のサンプル値（入力欄か、レコード一覧のその列の行。どちらもない時は画面設計の名前）。通知を押すと詳細の画面', async (t) => {
  const { app: a, api } = await boot(t);
  const call = async (tool, args) => {
    const r = plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
    assert.equal(r.ok, true, JSON.stringify(r.error));
  };
  await call('edit_items', { design: 'd-deal', ops: [{ op: 'add', name: 'ステータス', type: 'status', props: { states: ['未着手', '対応中', '完了'] } }] });
  await call('edit_items', { design: 'd-cust', ops: [{ op: 'add', name: '顧客番号', type: 'number' }, { op: 'add', name: '顧客名', type: 'text1' }] });
  await call('layout_screen', { design: 'd-cust', screen: '顧客の詳細', layout: { rows: [[{ item: '顧客名', sample: '株式会社サンプル商事' }]] } });
  await call('edit_items', { design: 'd-daily', ops: [{ op: 'add', name: '訪問先', type: 'text1' }] });
  await call('layout_screen', { design: 'd-daily', screen: '日報の一覧', layout: { rows: [[{ type: 'table', tableKind: 'records', props: { columns: ['訪問先'] }, samples: { 訪問先: ['東京支店', '大阪支店'] } }]] } });
  // サンプル値のない文字（1 行）の項目（備品管理の備品名）: 通知の題名は項目の名前（2 行目のアプリ名と同じ文字を 2 行続けない）
  await call('edit_items', { design: 'd-equip', ops: [{ op: 'add', name: '数量', type: 'number' }, { op: 'add', name: '備品名', type: 'text1' }] });
  // 通知は、詳細の画面がある画面設計だけ（2026-12-21）。日報と備品管理に、空の詳細の画面を追加する（問い合わせ受付・古い申請は詳細の画面がないまま）
  for (const [design, name] of [['d-daily', '日報の詳細'], ['d-equip', '備品の詳細']]) {
    await call('add_screen', { design, name, template: 'blank' });
    await call('edit_screen', { design, ops: [{ op: 'update', screen: name, kind: 'detail' }] });
  }
  api.startSystemWalk('kintone');
  assert.deepEqual(ktCards(a, '#wk-stage .wkk-side'), ['未処理', 'スペース', 'アプリ']);
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wkk-c-pend'), ['d-deal']);
  assert.deepEqual([$(a, '#wk-stage .wkk-c-pend .wkk-badge').textContent, $(a, '#wk-stage .wkk-c-pend .wkk-row-t').textContent], ['2', '案件管理'],
    '件数はステータスの数 3 から最後のステータスを除いた数');
  press(a, 'design', 'd-deal', '#wk-stage .wkk-c-pend');
  assert.deepEqual(place(api), { designId: 'd-deal', screenId: 's-deal-list' }, '未処理の行 → 一覧の画面');
  click(bandBtn(a, 'back'));
  assert.deepEqual($$(a, '#wk-stage .wkk-note-b > b').map((b) => b.textContent), ['東京支店', '株式会社サンプル商事', '案件管理', '備品名']);
  assert.deepEqual($$(a, '#wk-stage .wkk-note-b > small').map((el) => el.textContent), ['日報', '顧客管理', '案件管理', '備品管理'],
    '2 行目はアプリ名。詳細の画面がない画面設計（問い合わせ受付・古い申請）の通知は表示しない');
  press(a, 'design', 'd-cust', '#wk-stage .wkk-c-notice', 'detail');
  assert.deepEqual(place(api), { designId: 'd-cust', screenId: 's-cust-det' }, '通知 → 詳細の画面');
  click(bandBtn(a, 'back'));
  press(a, 'design', 'd-daily', '#wk-stage .wkk-c-notice', 'detail');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「日報」／ 画面「日報の詳細」', '追加した詳細の画面へ移る');
});

test('kintone のアプリの帯の 2 行目: 右端に［レコードを追加する］（灰色の丸）・詳細の画面だけ［レコードを編集する］（灰色の枠）・［アプリの設定］・［オプション］。詳細と編集の画面のパンくずは「一覧: （すべて）」と「レコード: 〇〇」まで', async (t) => {
  const state = sampleState();
  const cust = state.designs.find((d) => d.id === 'd-cust');
  cust.screens.push({ ...cust.screens[1], id: 's-cust-edit', name: '顧客の編集', kind: 'edit', parts: [] });
  cust.items = [{ id: 'i-name', name: '顧客名', type: 'text1', props: {} }];
  const { app: a, api } = await boot(t, state);
  api.startSystemWalk('kintone');
  press(a, 'space', 'y-sales');
  press(a, 'design', 'd-cust');
  const tools = '#wk-stage .wkk-crumb > .wkk-tools';
  const toolList = () => $$(a, `${tools} > [data-wgo]`).map((el) => [el.dataset.wgo, el.dataset.sk || el.dataset.id || '', el.title]);
  // 一覧の画面: パンくずは「アプリ: 〇〇」まで。右端は［＋］・歯車・…（鉛筆はない）。帯の高さ（88）は CSS のまま
  assert.deepEqual(crumbs(a), ['スペース: 営業管理', 'アプリ: 顧客管理']);
  assert.ok($(a, '#wk-stage .wkk-crumb').lastElementChild.classList.contains('wkk-tools'), 'パンくずの行の右端');
  assert.deepEqual(toolList(), [['design', 'add', 'レコードを追加する'], ['none', 'アプリの設定', 'アプリの設定'], ['none', 'オプション', 'オプション']]);
  assert.ok($(a, `${tools} > .wkk-add`), '［＋］は灰色の丸');
  for (const name of ['アプリの設定', 'オプション']) {
    press(a, 'none', name, tools);
    assert.equal(message(a), `${name}は、この試作品には入っていません`);
  }
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」', '移らない');
  // 詳細の画面: ［＋］の右に鉛筆。パンくずに「一覧: （すべて）」と「レコード: 〇〇」（〇〇は通知の題名と同じ。サンプル値のない時は項目の名前）
  pressPart(a, 'p-detail');
  assert.deepEqual(crumbs(a), ['スペース: 営業管理', 'アプリ: 顧客管理', '一覧: （すべて）', 'レコード: 顧客名']);
  assert.deepEqual(toolList(), [['design', 'add', 'レコードを追加する'], ['design', 'edit', 'レコードを編集する'],
    ['none', 'アプリの設定', 'アプリの設定'], ['none', 'オプション', 'オプション']]);
  assert.ok($(a, `${tools} > .wkk-edit`), '鉛筆は灰色の枠');
  assert.deepEqual($$(a, '#wk-stage .wkk-crumb .wkk-cr [data-wgo]').map((el) => [el.dataset.wgo, el.dataset.id, el.textContent]),
    [['space', 'y-sales', '営業管理'], ['design', 'd-cust', '顧客管理'], ['design', 'd-cust', '（すべて）']], '「レコード: 〇〇」は押せない');
  // 鉛筆 → 編集の画面。編集の画面のパンくずも「レコード: 〇〇」まで。鉛筆は置かない
  press(a, 'design', 'd-cust', tools, 'edit');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の編集」');
  assert.deepEqual(crumbs(a), ['スペース: 営業管理', 'アプリ: 顧客管理', '一覧: （すべて）', 'レコード: 顧客名']);
  assert.equal($(a, `${tools} > .wkk-edit`), null);
  // 「一覧: （すべて）」→ その画面設計の一覧の画面
  click($$(a, '#wk-stage .wkk-crumb .wkk-cr [data-wgo="design"]').find((el) => el.textContent === '（すべて）'));
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  assert.equal($(a, '#wk-stage .wk-page > .screen > .screen-band.wkk-band').style.height, '', 'アプリの帯の高さ（88）は CSS のまま');
});

// ── Salesforce ──
test('Salesforce: 始めた時は最初のアプリの最初の画面（ホームの画面がないアプリは、タブ「ホーム」を置かず、先頭のタブの一覧の画面）→ タブで画面設計 → ロゴ → アプリケーションランチャー（アプリのタイル・すべての項目・✕）', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('salesforce');
  // v2.1.0 の受入修正: 製品と同じく、アプリを開くとナビゲーションバーの先頭の項目を表示する（アプリを選んでいない状態はない）
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「取引先」／ 画面「取引先の一覧」');
  assert.equal(guide(a), GUIDE.screen);
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  const tabs = () => $$(a, '#wk-stage .sfb-tab').map((el) => [flat(el.textContent), el.dataset.wgo, el.dataset.id]);
  assert.deepEqual(tabs(), [['取引先', 'design', 'd-acc'], ['商談', 'design', 'd-opp']], 'ホームの画面がないアプリには、タブ「ホーム」を置かない');
  assert.deepEqual($$(a, '#wk-stage .sfb-tab.on').map((el) => el.dataset.id), ['d-acc'], '先頭のタブに下線');
  assert.equal($(a, '#wk-stage .sfb-tab.on').getAttribute('style'), 'border-bottom-color:#3b82f6', '下線はアプリの色');
  assert.deepEqual($$(a, '#wk-stage .sfb-tab').map((el) => !!el.querySelector('.wsf-chev')), [true, true], 'タブは「名前 ∨」の形');
  assert.deepEqual(sfTitles(a), [], '標準のホームの形（四半期パフォーマンスなど）は描かない');
  assert.equal(bandBtn(a, 'home').disabled, true, 'アプリの最初の画面では［⌂ ホーム画面に戻る］を押せない');
  assert.equal(bandBtn(a, 'home').title, 'アプリの最初の画面を表示しています');
  // タブ → 画面設計の一覧の画面
  press(a, 'design', 'd-opp', '#wk-stage .sfb-nav');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「商談」／ 画面「商談の一覧」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（取引先 ／ 取引先の一覧）');
  assert.equal(bandBtn(a, 'home').disabled, false);
  assert.equal(bandBtn(a, 'home').title, 'アプリ「営業支援」の最初の画面（ナビゲーションバーの先頭の項目）に戻ります');
  // 画面の帯（Salesforce。v2.1.0 段階 4）: ナビゲーションバーはアプリごとに 1 つ（今の画面設計のタブに下線）。
  // 画面設計ごとのタブ（bandTabs）は使わない。ヘッダーもホーム画面と同じ形（ロゴ → アプリの最初の画面、検索欄とアイコン → 試作品に入っていない所）
  assert.deepEqual(tabs(), [['取引先', 'design', 'd-acc'], ['商談', 'design', 'd-opp']]);
  assert.deepEqual($$(a, '#wk-stage .sfb-tab.on').map((el) => el.dataset.id), ['d-opp'], '今の画面設計のタブに下線');
  assert.deepEqual(goIds(a, 'tab'), [], '画面設計ごとのタブ（bandTabs）は使わない');
  assert.deepEqual(goIds(a, 'quick'), ['']);
  assert.deepEqual(goIds(a, 'home', '#wk-stage .sfb-top'), [''], 'ロゴ');
  assert.deepEqual(goIds(a, 'none', '#wk-stage .sfb-top'), ['検索', 'お気に入り', 'グローバルアクション', 'ヘルプ', '設定', '通知', 'ユーザーメニュー']);
  assert.equal(flat($(a, '#wk-stage .sfb-search').textContent), '検索...');
  press(a, 'home', null, '#wk-stage .sfb-top');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' }, 'ロゴ → 今のアプリの最初の画面');
  click(bandBtn(a, 'back'));
  // 3×3 の点 → クイックビュー →［すべて表示］→ ランチャー（後ろは、今のアプリの最初の画面）
  openLauncher(a);
  assert.deepEqual(place(api), { page: 'launcher', target: 'salesforce', appId: 'y-sfa' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリケーションランチャー');
  assert.equal(guide(a), GUIDE.salesforce);
  assert.equal($(a, '#wk-stage .wsf-launch h3').textContent, 'アプリケーションランチャー');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  assert.ok($(a, '#wk-stage .wsf-homescr .wsf-launch'), 'ランチャーの後ろは、アプリの最初の画面（取引先の一覧）');
  assert.deepEqual(goIds(a, 'home', '#wk-stage .wsf-launch'), ['y-sfa', 'y-svc'], 'すべてのアプリケーション');
  assert.deepEqual($$(a, '#wk-stage .wsf-launch .wsf-tile b').map((el) => el.textContent), ['営業支援', 'サービス']);
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wsf-items'), SF_DESIGNS, 'すべての項目（範囲の画面設計）');
  // ✕ → 1 つ前の場所（商談の一覧）
  press(a, 'close');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「商談」／ 画面「商談の一覧」');
  // アプリのタイル → そのアプリの最初の画面（サービスは、先頭のタブの問い合わせの一覧）
  openLauncher(a);
  press(a, 'home', 'y-svc', '#wk-stage .wsf-launch');
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「問い合わせ」／ 画面「問い合わせの一覧」');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  // 画面の帯のタブ: 画面設計ごとのタブ（問い合わせ・商談・取引先・レポート）ではなく、今のアプリ（サービス）のタブ
  assert.deepEqual(tabs(), [['問い合わせ', 'design', 'd-case'], ['商談', 'design', 'd-opp2']]);
  assert.equal($(a, '#wk-stage .sfb-tab.on').getAttribute('style'), 'border-bottom-color:#16a34a', '下線はサービスの色');
  press(a, 'design', 'd-opp2', '#wk-stage .sfb-nav');
  assert.deepEqual(place(api), { designId: 'd-opp2', screenId: 's-opp2' }, '同じ名前の画面設計が 2 つある時も、今のアプリの画面設計');
  assert.deepEqual($$(a, '#wk-stage .sfb-tab.on').map((el) => el.dataset.id), ['d-opp2']);
  click(bandBtn(a, 'home'));
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' }, '［⌂ ホーム画面に戻る］→ 今のアプリの最初の画面');
});

test('アプリケーションランチャーで［⌂ ホーム画面に戻る］を押すと、後ろに表示しているアプリの最初の画面へ移る', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('salesforce');
  // アプリをサービスに切り替えてから、ランチャーを開く
  openLauncher(a);
  press(a, 'home', 'y-svc', '#wk-stage .wsf-launch');
  openLauncher(a);
  assert.deepEqual(place(api), { page: 'launcher', target: 'salesforce', appId: 'y-svc' });
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  assert.equal(bandBtn(a, 'home').disabled, false, 'ランチャーでは押せる');
  click(bandBtn(a, 'home'));
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「問い合わせ」／ 画面「問い合わせの一覧」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（アプリケーションランチャー）');
  click(bandBtn(a, 'back'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリケーションランチャー');
  // 最初のアプリの最初の画面から開いたランチャー
  press(a, 'home', 'y-sfa', '#wk-stage .wsf-launch');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' });
  openLauncher(a);
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「取引先」／ 画面「取引先の一覧」');
});

// アプリの切り替え（v2.1.0 の受入修正。指摘 6「Salesforceはアプリを切り替えても画面が変わらない。」）: 営業支援はダッシュボード（画面種別がホームの画面）、サービスはホームの画面がない
test('Salesforce のアプリの切り替え: アプリを切り替えると、ナビゲーションバーのアプリ名・タブ・下線の色と中身の画面が変わる。ホームの画面がないアプリは一覧の画面から始まる。今のアプリにない画面設計は一時タブ（「*」）で開き、アプリを切り替えると消える', async (t) => {
  const { app: a, api } = await boot(t, dashboardState());
  api.startSystemWalk('salesforce');
  const tabs = () => $$(a, '#wk-stage .sfb-nav .sfb-tab').map((el) => flat(el.textContent) + (el.classList.contains('on') ? '（下線）' : ''));
  const before = { app: $(a, '#wk-stage .sfb-app').textContent, tabs: tabs(), dash: !!$(a, '#wk-stage .wsf-homescr .part[data-part-id="p-graph"]') };
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-sfa' }, '始めた時: 最初のアプリ（営業支援）のホーム');
  assert.deepEqual(before, { app: '営業支援', tabs: ['ホーム（下線）', '取引先', '商談', 'ダッシュボード'], dash: true });
  assert.equal($(a, '#wk-stage .sfb-tab.on').getAttribute('style'), 'border-bottom-color:#3b82f6');
  // クイックビューでサービスへ: ホームの画面がないので、タブ「ホーム」を置かず、先頭のタブ（問い合わせ）の一覧の画面
  press(a, 'quick');
  press(a, 'home', 'y-svc', '#wk-stage .wsf-quick');
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' });
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  assert.deepEqual(tabs(), ['問い合わせ（下線）', '商談']);
  assert.equal($(a, '#wk-stage .sfb-tab.on').getAttribute('style'), 'border-bottom-color:#16a34a', '下線はアプリの色');
  assert.equal($(a, '#wk-stage .wsf-homescr'), null, '中身はダッシュボードではない');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「問い合わせ」／ 画面「問い合わせの一覧」');
  // 今のアプリにない画面設計（取引先）をランチャーのすべての項目で開く: アプリは変わらず、末尾の一時タブ
  openLauncher(a);
  press(a, 'design', 'd-acc', '#wk-stage .wsf-items');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' });
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス', 'アプリは変えない');
  assert.deepEqual(tabs(), ['問い合わせ', '商談', '*取引先（下線）']);
  assert.ok($(a, '#wk-stage .sfb-tab.sfb-temp[data-id="d-acc"]'), '一時タブの印');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「取引先」／ 画面「取引先の一覧」');
  // 一時タブは、アプリの中で移っても残る。一時タブを押すと、その画面設計の一覧の画面
  press(a, 'design', 'd-opp2', '#wk-stage .sfb-nav');
  assert.deepEqual(tabs(), ['問い合わせ', '商談（下線）', '*取引先']);
  press(a, 'design', 'd-acc', '#wk-stage .sfb-nav');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' });
  // アプリを切り替えると、一時タブを消す
  press(a, 'quick');
  press(a, 'home', 'y-sfa', '#wk-stage .wsf-quick');
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-sfa' });
  assert.deepEqual(tabs(), ['ホーム（下線）', '取引先', '商談', 'ダッシュボード']);
  press(a, 'quick');
  press(a, 'home', 'y-svc', '#wk-stage .wsf-quick');
  assert.deepEqual(tabs(), ['問い合わせ（下線）', '商談'], 'サービスに戻っても、一時タブはない');
  // ［← 戻る］は、前に表示したアプリのまま戻る
  click(bandBtn(a, 'back'));
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
});

// ── Salesforce のホーム・クイックビュー・アプリケーションランチャー（v2.1.0 段階 4。v2.1.0_開発計画.md の 3-2・5-4〜5-6）──
// 標準のホームの形（四半期パフォーマンスなど）は、タブの画面設計がないアプリだけに使う（v2.1.0 の受入修正）。画面設計のないアプリ「マーケティング」を最初に置いた見本
function emptyAppFirstState(state = sampleState()) {
  state.systems.unshift(plain(app('y-mkt', 'マーケティング', 'salesforce', [])));
  return state;
}
test('Salesforce の標準のホーム（画面設計のないアプリ）: 実際の画面と同じ部位（ヘッダー・四半期パフォーマンス・ニュース・2 列の格子・アシスタント）。レコード名は詳細の画面へ、見本の所は「この試作品には入っていません」', async (t) => {
  const { app: a, api } = await boot(t, emptyAppFirstState());
  api.startSystemWalk('salesforce');
  const home = { page: 'home', target: 'salesforce', appId: 'y-mkt' };
  assert.deepEqual(place(api), home);
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「マーケティング」／ ホーム');
  assert.ok($(a, '#wk-stage .screen.wkh.look-sf'));
  // 高さ: 帯 88・上下の余白 24・左の列（四半期パフォーマンス 246・ニュース 196・今日の行動 166・主要な商談 3 行 190・間 3 つ 36）
  assert.equal(homeHeight(a), 946);
  assert.equal(guide(a), GUIDE.salesforce, '帯の右の案内は、Salesforce のホーム画面の案内');
  assert.deepEqual($$(a, '#wk-stage .sfb-nav .sfb-tab').map((el) => [flat(el.textContent), el.dataset.wgo, el.dataset.id, el.classList.contains('on')]),
    [['ホーム', 'home', 'y-mkt', true]], 'タブは「ホーム」だけ（下線）');
  assert.equal(bandBtn(a, 'home').disabled, true);
  // ヘッダー: 検索欄「検索...」、ロゴ → 今のアプリの最初の画面、検索欄とアイコン → 試作品に入っていない所
  assert.equal(flat($(a, '#wk-stage .sfb-search').textContent), '検索...');
  assert.deepEqual(goIds(a, 'home', '#wk-stage .sfb-top'), ['y-mkt'], 'ロゴ');
  assert.deepEqual(goIds(a, 'none', '#wk-stage .sfb-top'), ['検索', 'お気に入り', 'グローバルアクション', 'ヘルプ', '設定', '通知', 'ユーザーメニュー']);
  assert.deepEqual(goIds(a, 'quick', '#wk-stage .sfb-nav'), ['']);
  // 左の広い列と右の列
  assert.deepEqual(sfTitles(a, '.wsf-main'), ['四半期パフォーマンス', 'ニュース', '今日の行動', '今日の ToDo', '最近使ったデータ', '主要な商談']);
  assert.deepEqual(sfTitles(a, '.wsf-side'), ['アシスタント']);
  assert.deepEqual($$(a, '#wk-stage .wsf-stat').map((el) => flat(el.textContent)), ['完了済み¥0', '進行中 (>70%)¥0', '目標¥400,000']);
  assert.equal($$(a, '#wk-stage .wsf-article').length, 3, 'ニュースの記事は 3 枚');
  assert.equal(flat($(a, '#wk-stage .wsf-news .wsf-foot').textContent), 'ニュースをさらに表示');
  assert.deepEqual($$(a, '#wk-stage .wsf-card .wsf-foot > span:first-child').map((el) => el.textContent), ['ニュースをさらに表示', 'カレンダーを表示', 'すべて表示']);
  // レコード名（サンプル値がない時は画面設計の名前）→ 詳細の画面。最近使ったデータは今のアプリの画面設計を先に、主要な商談は名前に「商談」を含む画面設計を先に
  const recs = (sel) => $$(a, `#wk-stage ${sel} [data-wgo="design"]`).map((el) => [el.dataset.id, el.dataset.sk, el.textContent]);
  assert.deepEqual(recs('.wsf-recent'), [['d-acc', 'detail', '取引先'], ['d-opp', 'detail', '商談'], ['d-case', 'detail', '問い合わせ']],
    '詳細の画面がない画面設計（サービスの商談・キャンペーン）は並べない');
  assert.deepEqual(recs('.wsf-deals').map((r) => r[0]), ['d-opp', 'd-acc', 'd-case']);
  assert.deepEqual($$(a, '#wk-stage .wsf-deals .wsf-no').map((el) => el.textContent), ['1.', '2.', '3.']);
  assert.deepEqual(recs('.wsf-assist').map((r) => r[0]), ['d-acc', 'd-opp', 'd-case'], 'アシスタントは画面設計ごとに 1 枚');
  assert.deepEqual($$(a, '#wk-stage .wsf-assist li > .wsf-sub').map((el) => el.textContent), ['営業支援', '営業支援', 'サービス'],
    'レコード名が画面設計の名前の時は、下の行にアプリの名前');
  assert.deepEqual($$(a, '#wk-stage .wsf-assist .wsf-as-btn').map((el) => el.textContent), ['新規行動', 'メール']);
  assert.deepEqual(recs('.wsf-todo').map((r) => r[0]), ['d-acc', 'd-opp'], '今日の ToDo の関連先');
  press(a, 'design', 'd-acc', '#wk-stage .wsf-recent', 'detail');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-det' }, '最近使ったデータ → 詳細の画面');
  click(bandBtn(a, 'back'));
  press(a, 'design', 'd-acc', '#wk-stage .wsf-assist', 'detail');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-det' }, 'アシスタントのレコード名 → 詳細の画面');
  click(bandBtn(a, 'back'));
  press(a, 'design', 'd-opp', '#wk-stage .wsf-deals', 'detail');
  assert.deepEqual(place(api), { designId: 'd-opp', screenId: 's-opp-det' }, '主要な商談 → 詳細の画面');
  click(bandBtn(a, 'back'));
  // 見本の所 → 帯の下の通知（移らない）
  const none = (sel, want) => { click($(a, `#wk-stage ${sel}`)); assert.equal(message(a), want, sel); };
  none('.sfb-search', '検索は、この試作品には入っていません');
  none('.wsf-fav', 'お気に入りは、この試作品には入っていません');
  none('.sfb-avatar', 'ユーザーメニューは、この試作品には入っていません');
  none('.wsf-perf .wsf-ibtn', '更新は、この試作品には入っていません');
  none('.wsf-pen', '目標の編集は、この試作品には入っていません');
  none('.wsf-article', 'ニュースは、この試作品には入っていません');
  none('.wsf-ev .wsf-link', '今日の行動は、この試作品には入っていません');
  none('.wsf-ev .wsf-foot > span', 'カレンダーは、この試作品には入っていません');
  none('.wsf-todo .wsf-check', 'ToDo の完了は、この試作品には入っていません');
  none('.wsf-todo .wsf-link', 'ToDo の詳細は、この試作品には入っていません');
  none('.wsf-as-btn', '新規行動は、この試作品には入っていません');
  none('.wsf-as-x', 'カードを閉じる操作は、この試作品には入っていません');
  assert.deepEqual(place(api), home);
  assert.equal(bandBtn(a, 'back').disabled, true, '見本の所は戻る先に積まない');
  // ロゴ: サービスでは、サービスの最初の画面（問い合わせの一覧。最初のアプリへ移らない）
  openLauncher(a);
  press(a, 'home', 'y-svc', '#wk-stage .wsf-launch');
  press(a, 'design', 'd-opp2', '#wk-stage .sfb-nav');
  press(a, 'home', null, '#wk-stage .sfb-top');
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' });
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
});

test('Salesforce のクイックビュー: 3×3 の点で開き（場所は変わらない）、もう一度押すか外を押すと閉じる。アプリの行 → そのアプリの最初の画面、［すべて表示］→ アプリケーションランチャーのウィンドウ（題名・検索欄・タイル 3 列・すべての項目）', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('salesforce');
  const quick = () => $(a, '#wk-stage .wsf-quick');
  press(a, 'quick');
  assert.ok(quick(), 'クイックビューを開く');
  assert.ok($(a, '#wk-stage .wk-fit .screen > .wsf-quick'), '画面設計の画面（アプリの最初の画面）に重ねる');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' }, '場所は変わらない');
  assert.equal(bandBtn(a, 'back').disabled, true, '戻る先に積まない');
  assert.equal(flat($(a, '#wk-stage .wsf-quick-search').textContent), 'アプリケーションおよび項目を検索...');
  assert.equal($(a, '#wk-stage .wsf-quick h5').textContent, 'アプリケーション');
  assert.deepEqual($$(a, '#wk-stage .wsf-quick li').map((el) => [el.dataset.wgo, el.dataset.id, el.querySelector('span').textContent]),
    [['home', 'y-sfa', '営業支援'], ['home', 'y-svc', 'サービス']]);
  assert.equal($(a, '#wk-stage .wsf-quick [data-wgo="launcher"]').textContent, 'すべて表示');
  press(a, 'quick');
  assert.equal(quick(), null, 'もう一度押すと閉じる');
  press(a, 'quick');
  click($(a, '#wk-stage .sfb-app'));
  assert.equal(quick(), null, '外を押すと閉じる');
  press(a, 'quick');
  click($(a, '#wk-stage .wsf-quick-search'));
  assert.ok(quick(), '中の検索欄を押しても閉じない');
  assert.equal(message(a), '検索は、この試作品には入っていません');
  press(a, 'home', 'y-svc', '#wk-stage .wsf-quick');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「問い合わせ」／ 画面「問い合わせの一覧」');
  assert.equal(quick(), null);
  // ［すべて表示］で、今のアプリ（サービス）の最初の画面を後ろにしたアプリケーションランチャー
  press(a, 'quick');
  press(a, 'launcher', null, '#wk-stage .wsf-quick');
  assert.deepEqual(place(api), { page: 'launcher', target: 'salesforce', appId: 'y-svc' });
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（問い合わせ ／ 問い合わせの一覧）');
  // アプリケーションランチャーのウィンドウ
  assert.equal($(a, '#wk-stage .wsf-launch h3').textContent, 'アプリケーションランチャー');
  assert.equal(flat($(a, '#wk-stage .wsf-launch-search').textContent), 'アプリケーションおよび項目を検索...');
  assert.deepEqual($$(a, '#wk-stage .wsf-launch h5').map((el) => el.textContent), ['すべてのアプリケーション', 'すべての項目']);
  assert.deepEqual($$(a, '#wk-stage .wsf-tile').map((el) => [el.dataset.id, el.querySelector('b').textContent, el.querySelector('small').textContent]),
    [['y-sfa', '営業支援', '画面設計 2 件'], ['y-svc', 'サービス', '画面設計 2 件']]);
  click($(a, '#wk-stage .wsf-launch-search'));
  assert.equal(message(a), '検索は、この試作品には入っていません');
  press(a, 'design', 'd-acc', '#wk-stage .wsf-items');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' }, 'すべての項目 → 一覧の画面');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス', '今のアプリに入っていない画面設計を開いても、アプリは変わらない（一時タブ）');
  click(bandBtn(a, 'back'));
  press(a, 'close');
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' }, '✕ → 開く前の画面');
});

test('Salesforce のホームのレコード名: 画面設計の最初の文字（1 行）の項目のサンプル値（入力欄・レコード一覧の列の行）。主要な商談の取引先名は 2 番目の文字（1 行）の項目。画面設計がないシステムは空の表示', async (t) => {
  const state = sampleState();
  const opp = state.designs.find((d) => d.id === 'd-opp');
  opp.items = [
    { id: 'i-amt', name: '金額', type: 'number', required: false, memo: '', props: {}, lookup: null, link: null },
    { id: 'i-opp', name: '商談名', type: 'text1', required: false, memo: '', props: {}, lookup: null, link: null },
    { id: 'i-cust', name: '取引先名', type: 'text1', required: false, memo: '', props: {}, lookup: null, link: null },
  ];
  opp.screens[0].parts = [
    { id: 'p-opp-name', type: 'text1', x: 40, y: 80, w: 240, h: 56, itemId: 'i-opp', labelPos: 'top', sample: '空調の入れ替え', placeholder: '' },
    { id: 'p-opp-list', type: 'table', tableKind: 'records', x: 40, y: 160, w: 600, h: 160, label: '商談の一覧',
      props: { columns: [{ id: 'c-opp', ref: { itemId: 'i-opp', name: '商談名' } }, { id: 'c-cust', ref: { itemId: 'i-cust', name: '取引先名' } }] },
      view: { rows: 3, samples: { 'c-opp': ['空調の入れ替え', '照明の工事'], 'c-cust': ['見本商事', '架空工業'] }, widths: {} } },
  ];
  const { app: a, api } = await boot(t, emptyAppFirstState(state)); // 標準のホームは、画面設計のないアプリ（マーケティング）
  api.startSystemWalk('salesforce');
  const names = (sel) => $$(a, `#wk-stage ${sel} [data-wgo="design"]`).map((el) => el.textContent);
  assert.deepEqual(names('.wsf-recent'), ['取引先', '空調の入れ替え', '問い合わせ'], '入力欄のサンプル値を先に');
  assert.deepEqual(names('.wsf-deals'), ['空調の入れ替え', '照明の工事', '取引先'], '商談の画面設計のサンプル値で行を作る');
  assert.deepEqual($$(a, '#wk-stage .wsf-assist li > .wsf-sub').map((el) => el.textContent)[1], '商談', 'アシスタントのレコード名の下は、画面設計の名前');
  const subs = $$(a, '#wk-stage .wsf-deals .wsf-sub').map((el) => el.textContent);
  assert.match(subs[0], /^見本商事 · \d{4}\/\d{1,2}\/\d{1,2} · ¥2,500,000$/, '取引先名・日付・金額');
  assert.match(subs[1], /^架空工業 · /);
  assert.match(subs[2], /^\d{4}\/\d{1,2}\/\d{1,2} · ¥1,200,000$/, '取引先名のサンプル値がない時は、日付と金額だけ');
  // 画面設計がないシステム（アプリだけ）: 最近使ったデータ・主要な商談・アシスタントは空の表示
  const empty = sampleState();
  empty.designs = empty.designs.filter((d) => d.target !== 'salesforce');
  empty.systems.forEach((y) => { if (y.target === 'salesforce') y.designIds = []; });
  const e = await boot(t, empty);
  e.api.startSystemWalk('salesforce');
  assert.equal($(e.app, '#wk-stage .wsf-recent-card .wsf-empty').textContent, '最近使ったデータはありません');
  assert.equal($(e.app, '#wk-stage .wsf-deals-card .wsf-empty').textContent, '主要な商談はありません');
  assert.equal(flat($(e.app, '#wk-stage .wsf-as-none').textContent), 'お知らせはありません。しばらくしてからもう一度確認してください。');
  assert.ok($(e.app, '#wk-stage .wsf-as-none svg'), '線画');
  // 高さ: 帯 88・上下の余白 24・左の列（246・196・166・空の最近使ったデータ 104・間 3 つ 36）
  assert.equal(homeHeight(e.app), 860, '高さは、空の表示の行の高さから決める');
});

// ── Salesforce のナビゲーションバー・お客さま向けのポータルサイト・アプリのホームにした画面（v2.1.0 段階 4）──
const sfTabIds = (a) => $$(a, '#wk-stage .sfb-nav .sfb-tab:not(.sfb-more)').map((el) => el.dataset.id || '');
// 「さらに表示 ▾」にまとめたタブ（ない時は null）
const sfMoreIds = (a) => { const el = $(a, '#wk-stage .sfb-nav .sfb-more'); return el ? el.dataset.id.split(' ') : null; };
test('Salesforce のナビゲーションバー: 画面設計の画面もホームと同じタブ（アプリの画面設計）。幅に収まらないタブは「さらに表示 ▾」のメニューにまとめ、メニューから選んだタブはナビゲーションバーの末尾に表示する。アプリに画面設計を追加すると、すべての画面のタブに表示される', async (t) => {
  const state = sampleState();
  const extra = Array.from({ length: 12 }, (_, i) => design(`d-x${i + 1}`, `見積${i + 1}`, 'salesforce', 'salesforce', [screen(`s-x${i + 1}`, `見積${i + 1}の一覧`)]));
  state.designs.push(...plain(extra));
  state.systems.find((y) => y.id === 'y-sfa').designIds.push(...extra.map((d) => d.id));
  const { app: a, api } = await boot(t, state);
  api.startSystemWalk('salesforce');
  // 幅 1280 には 12 件まで並ぶ（字の数から決めた幅の見積もり）。残りの 2 件は「さらに表示 ▾」にまとめる（検査の A7。前は 12 件で打ち切っていた）
  const first12 = ['d-acc', 'd-opp', ...extra.slice(0, 10).map((d) => d.id)];
  assert.deepEqual(sfTabIds(a), first12, 'アプリの最初の画面（取引先の一覧）: 幅に収まるタブ');
  assert.deepEqual(sfMoreIds(a), ['d-x11', 'd-x12']);
  assert.equal(flat($(a, '#wk-stage .sfb-more').textContent), 'さらに表示', '末尾のタブ「さらに表示 ∨」');
  press(a, 'design', 'd-opp', '#wk-stage .sfb-nav');
  assert.deepEqual(sfTabIds(a), first12, 'ほかの画面設計の画面も、同じタブ');
  assert.deepEqual($$(a, '#wk-stage .sfb-tab.on').map((el) => el.dataset.id), ['d-opp']);
  // 「さらに表示 ▾」→ まとめたタブのメニュー（移らない）。外を押すと閉じる
  const menu = '#wk-stage .wk-fit .screen > .wsf-more-menu';
  press(a, 'more', null, '#wk-stage .sfb-nav');
  assert.deepEqual(goIds(a, 'design', menu), ['d-x11', 'd-x12']);
  assert.deepEqual($$(a, `${menu} [data-wgo]`).map((el) => el.textContent), ['見積11', '見積12']);
  assert.deepEqual(place(api), { designId: 'd-opp', screenId: 's-opp' }, '場所は変わらない');
  click($(a, '#wk-stage .sfb-app'));
  assert.equal($(a, menu), null, '外を押すと閉じる');
  press(a, 'more', null, '#wk-stage .sfb-nav');
  press(a, 'more', null, '#wk-stage .sfb-nav');
  assert.equal($(a, menu), null, 'もう一度押すと閉じる');
  // メニューから選んだタブ（見積12）は、ナビゲーションバーの末尾に下線を付けて表示する（入りきらないタブ〔見積10〕はメニューへ）
  press(a, 'more', null, '#wk-stage .sfb-nav');
  press(a, 'design', 'd-x12', menu);
  assert.deepEqual(place(api), { designId: 'd-x12', screenId: 's-x12' });
  assert.deepEqual(sfTabIds(a), [...first12.slice(0, 11), 'd-x12']);
  assert.deepEqual(sfMoreIds(a), ['d-x10', 'd-x11']);
  assert.equal($(a, '#wk-stage .sfb-tab.on').dataset.id, 'd-x12');
  api.runCommand('endWalkthrough');
  // サービスのアプリに画面設計（キャンペーン）を追加すると、サービスの最初の画面と画面設計の画面のタブに表示される
  api.actions.addDesignsToSystem('y-svc', ['d-camp']);
  api.startSystemWalk('salesforce');
  openLauncher(a);
  press(a, 'home', 'y-svc', '#wk-stage .wsf-launch');
  assert.deepEqual(sfTabIds(a), ['d-case', 'd-opp2', 'd-camp']);
  press(a, 'design', 'd-camp', '#wk-stage .sfb-nav');
  assert.deepEqual(sfTabIds(a), ['d-case', 'd-opp2', 'd-camp']);
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス', '2 つ目のアプリから来た時は、来たアプリのナビゲーションバー');
});

test('お客さま向けのポータルサイトの画面設計（一覧の画面のヘッダーの形がお客さまポータル）は、ナビゲーションバーのタブとホームの行に並べない。アプリケーションランチャーと移動先からは移れる', async (t) => {
  const state = sampleState();
  state.designs.push(plain(design('d-site', 'お客さまサイト', 'salesforce', 'salesforce', [
    { ...screen('s-site', 'サイトの一覧'), headerKind: 'portal' }, screen('s-site-det', 'サイトの詳細'),
  ])));
  state.systems.find((y) => y.id === 'y-sfa').designIds.push('d-site');
  state.designs.find((d) => d.id === 'd-acc').screens[0].parts = [button('p-site', 'サイトを開く', toScreen('d-site', 's-site'), 120)];
  const { app: a, api } = await boot(t, state);
  api.startSystemWalk('salesforce');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' }, 'アプリの最初の画面は、先頭のタブ（お客さまサイトではない）');
  assert.deepEqual(sfTabIds(a), ['d-acc', 'd-opp'], 'タブに並べない');
  // 移動先のボタン → お客さまポータルのヘッダーの画面（Salesforce の帯ではないので、タブはない）
  pressPart(a, 'p-site');
  assert.deepEqual(place(api), { designId: 'd-site', screenId: 's-site' });
  assert.equal($(a, '#wk-stage .sfb-nav'), null, 'お客さまポータルの画面には、ナビゲーションバーがない');
  click(bandBtn(a, 'home'));
  // アプリケーションランチャーのすべての項目からは移れる
  openLauncher(a);
  assert.ok(goIds(a, 'design', '#wk-stage .wsf-items').includes('d-site'));
  press(a, 'design', 'd-site', '#wk-stage .wsf-items');
  assert.deepEqual(place(api), { designId: 'd-site', screenId: 's-site' });
  // 詳細の画面がお客さまポータルでなくても、一覧の画面で決める（詳細の画面は Salesforce の帯。タブには並べない）
  api.walkGoTo({ designId: 'd-site', screenId: 's-site-det' });
  assert.deepEqual(sfTabIds(a), ['d-acc', 'd-opp', 'd-site'], '今の画面設計のタブは、下線を付けて末尾に表示する');
  assert.equal($(a, '#wk-stage .sfb-tab.on').dataset.id, 'd-site');
  assert.equal($(a, '#wk-stage .sfb-tab.sfb-temp'), null, 'アプリに入っている画面設計なので、一時タブではない');
  // 標準のホーム（画面設計のないアプリ）のレコードの行にも並べない
  api.runCommand('endWalkthrough');
  const e = await boot(t, emptyAppFirstState(state));
  e.api.startSystemWalk('salesforce');
  for (const sel of ['.wsf-recent', '.wsf-deals', '.wsf-assist']) assert.ok(!goIds(e.app, 'design', `#wk-stage ${sel}`).includes('d-site'), sel);
});

// アプリ「営業支援」に、画面種別がホームの画面を持つ画面設計「ダッシュボード」を追加した見本（グラフ・取引先へのボタン・商談のレコード一覧）。
// detail が false の時は、詳細の画面を入れない（画面種別がホームの画面だけの画面設計）
function dashboardState({ look = 'salesforce', target = 'salesforce', app: appId = 'y-sfa', detail = true } = {}) {
  const state = sampleState();
  const dash = design('d-dash', 'ダッシュボード', target, look, [
    { ...screen('s-dash', 'ダッシュボード', [
      { id: 'p-graph', type: 'graph', no: 1, x: 40, y: 120, w: 400, h: 240, label: '今月の売上',
        props: { chart: 'bar', byItem: '', byUnit: '', agg: 'sum', aggItem: '', samples: '4月, 120\n5月, 180', unit: '', target: '', series: '' } },
      button('p-to-acc', '取引先を見る', toScreen('d-acc', 's-acc-list'), 400),
      { id: 'p-recs', type: 'table', tableKind: 'records', x: 480, y: 120, w: 600, h: 160, label: '商談の一覧',
        props: { columns: [{ id: 'c-name', ref: { itemId: '', name: '商談名' } }, { id: 'c-amt', ref: { itemId: '', name: '金額' } }] },
        view: { rows: 3, samples: {}, widths: {} } },
    ]), kind: 'home' },
    ...(detail ? [screen('s-dash-det', 'ダッシュボードの詳細')] : []),
  ]);
  state.designs.push(plain(dash));
  state.systems.find((y) => y.id === appId).designIds.push('d-dash');
  return state;
}

test('Salesforce のアプリのホーム: 画面種別がホームの画面があれば、その画面の中身（上はホームと同じヘッダーとナビゲーションバー）。アイテムを押せる。画面一覧の ✓ とたどり着ける画面にも入る', async (t) => {
  const { app: a, api } = await boot(t, dashboardState());
  api.startSystemWalk('salesforce');
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-sfa' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ ホーム');
  const scr = $(a, '#wk-stage .screen.wkh.look-sf.wsf-homescr');
  assert.ok(scr, 'ホームの画面');
  assert.equal(scr.style.width, '1280px');
  assert.equal(scr.style.height, '800px', '高さは画面の高さ');
  assert.deepEqual(sfTitles(a), [], '標準のホームのカードは描かない');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  assert.deepEqual(sfTabIds(a), ['y-sfa', 'd-acc', 'd-opp', 'd-dash']);
  assert.ok($(a, '#wk-stage .sfb-tab').classList.contains('on'), 'タブ「ホーム」に下線');
  assert.equal($(a, '#wk-stage .sfb-tab[data-id="d-dash"]').classList.contains('on'), false);
  assert.ok($(a, '#wk-stage .part[data-part-id="p-graph"]'), 'グラフのアイテム');
  assert.equal($$(a, '#wk-stage .part .pno').length, 0, '赤い番号（グラフの 1）は描かない');
  assert.deepEqual(goIds(a, 'home', '#wk-stage .sfb-top'), ['y-sfa'], 'ロゴ');
  // 画面一覧の ✓ とたどり着ける画面
  const key = api.walkScreenKey('d-dash', 's-dash');
  assert.ok(api.walkState().seen.has(key), 'ホームに表示した画面にも ✓');
  assert.ok(api.walkReach(api.walkScope(api.store.state, 'salesforce')).has(key), 'ホームの画面を起点にする');
  // アイテム: 移動先のボタン → 取引先の一覧。レコード一覧の行 → 同じ画面設計の詳細
  assert.ok($(a, '#wk-stage .part[data-part-id="p-to-acc"]').classList.contains('wk-go'));
  pressPart(a, 'p-to-acc');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' });
  click(bandBtn(a, 'back'));
  assert.ok($(a, '#wk-stage .wsf-homescr'), '戻ると、ホームの画面');
  press(a, 'design', 'd-dash', '#wk-stage .part[data-part-id="p-recs"]', 'detail');
  assert.deepEqual(place(api), { designId: 'd-dash', screenId: 's-dash-det' });
  // ランチャー（後ろはホームの画面）・［⌂ ホーム画面に戻る］・タブ「ホーム」も、ホームの画面
  openLauncher(a);
  assert.ok($(a, '#wk-stage .wsf-homescr .wsf-launch'), 'ランチャーの後ろはホームの画面');
  assert.equal($(a, '#wk-stage .wsf-homescr .part.wk-go'), null, 'ランチャーを開いている間は、後ろのアイテムを押せない');
  press(a, 'close');
  click(bandBtn(a, 'home'));
  assert.ok($(a, '#wk-stage .wsf-homescr'));
  // ホームの画面がないアプリ（サービス）は、先頭のタブ（問い合わせ）の一覧の画面。標準のホームの形は使わない（v2.1.0 の受入修正）
  openLauncher(a);
  press(a, 'home', 'y-svc', '#wk-stage .wsf-launch');
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' });
  assert.equal($(a, '#wk-stage .wsf-homescr'), null);
  assert.deepEqual(sfTitles(a), []);
});

test('標準のホームのレコードの行（最近使ったデータ・主要な商談・アシスタント・今日の ToDo）には、詳細の画面がない画面設計（ダッシュボード・一覧だけの画面設計）を並べない。並べた行は押すと詳細の画面へ移る', async (t) => {
  // 標準のホームの形は、画面設計のないアプリ（マーケティング）だけに使う（v2.1.0 の受入修正）
  const { app: a, api } = await boot(t, emptyAppFirstState(dashboardState({ detail: false })));
  api.startSystemWalk('salesforce');
  assert.equal($(a, '#wk-stage .wsf-homescr'), null, 'マーケティングは標準のホーム');
  const rows = ['.wsf-recent', '.wsf-deals', '.wsf-assist', '.wsf-todo'];
  const ids = (sel) => goIds(a, 'design', `#wk-stage ${sel}`);
  for (const sel of rows) {
    for (const id of ['d-dash', 'd-opp2', 'd-camp']) assert.ok(!ids(sel).includes(id), `${sel} に ${id} を並べない`);
  }
  assert.deepEqual(ids('.wsf-recent'), ['d-acc', 'd-opp', 'd-case'], '範囲の画面設計（詳細の画面があるもの）');
  // 並べた行は、どれを押しても詳細の画面へ移る（「詳細の画面がありません」の通知を表示しない）
  const home = place(api);
  for (const sel of rows) {
    $$(a, `#wk-stage ${sel} [data-wgo="design"]`).forEach((_, i) => {
      api.walkGoTo(home);
      const el = $$(a, `#wk-stage ${sel} [data-wgo="design"]`)[i];
      click(el);
      assert.equal(message(a), '', `${sel} の ${el.textContent}`);
      assert.equal(api.walkState().screenId, api.screenOfKind(api.store.state.designs.find((d) => d.id === el.dataset.id), 'detail').id);
    });
  }
  // 並べる画面設計がない時は、今の空の表示（サービスは画面設計のないアプリにし、キャンペーンは（アプリ未登録）のまま）
  const empty = dashboardState({ detail: false });
  empty.designs = empty.designs.filter((d) => d.target !== 'salesforce' || d.id === 'd-dash' || d.id === 'd-camp');
  empty.systems.forEach((y) => { if (y.target === 'salesforce') y.designIds = y.id === 'y-svc' ? [] : ['d-dash']; });
  const e = await boot(t, empty);
  e.api.startSystemWalk('salesforce');
  assert.ok($(e.app, '#wk-stage .wsf-homescr'), '営業支援のホームはダッシュボード');
  openLauncher(e.app);
  press(e.app, 'home', 'y-svc', '#wk-stage .wsf-launch');
  assert.equal($(e.app, '#wk-stage .wsf-recent-card .wsf-empty').textContent, '最近使ったデータはありません');
  assert.equal($(e.app, '#wk-stage .wsf-deals-card .wsf-empty').textContent, '主要な商談はありません');
  assert.ok($(e.app, '#wk-stage .wsf-as-none'), 'アシスタントも空の表示');
  assert.deepEqual(goIds(e.app, 'design', '#wk-stage .wsf-todo'), [], '今日の ToDo の関連先も並べない');
});

test('画面種別がホームの画面: AI の get_view_image（view "home"）とシステムの画面の縮小表示も同じ見た目（walkHomeHtml）。kintone と標準の見た目では、その他と同じ扱い', async (t) => {
  const { api } = await boot(t, dashboardState());
  const scope = api.walkScope(api.store.state, 'salesforce');
  const html = api.walkHomeHtml(scope, api.walkHomeAt(api.store.state, 'salesforce'));
  assert.match(html, /class="screen wkh look-sf wsf-homescr"/);
  assert.match(html, /data-part-id="p-graph"/);
  const r = plain(await api.aiDispatch('get_view_image', { view: 'home', target: 'Salesforce' }, { session: 's-1', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.ok(r.render.html.includes(html), 'AI の画像も同じ HTML');
  assert.deepEqual([r.render.width, r.render.height], [1280 + 48, 800 + 48], '大きさは画面の大きさと、まわりの余白 24');
  // kintone の見た目の画面設計（kintone のアプリ）: ポータルは今までどおり。ホームの画面は、ほかの画面と同じく一覧の代わり（最初の画面）として移る
  const k = await boot(t, dashboardState({ look: 'kintone', target: 'kintone', app: 'y-sales' }));
  k.api.startSystemWalk('kintone');
  assert.equal($(k.app, '#wk-stage .wsf-homescr'), null);
  assert.ok($(k.app, '#wk-stage .screen.wkh.look-kt'));
  press(k.app, 'design', 'd-dash');
  assert.deepEqual(place(k.api), { designId: 'd-dash', screenId: 's-dash' });
  // Salesforce のアプリに入っている標準の見た目の画面設計の、画面種別がホームの画面は、ホームに表示しない（アプリの最初の画面は、先頭のタブの一覧の画面）
  const s = await boot(t, dashboardState({ look: 'standard' }));
  s.api.startSystemWalk('salesforce');
  assert.deepEqual(place(s.api), { designId: 'd-acc', screenId: 's-acc-list' });
  assert.equal($(s.app, '#wk-stage .wsf-homescr'), null);
  // ホームの画面がないアプリの縮小表示と AI の画像は、アプリの最初の画面（先頭のタブの一覧の画面）の絵
  const html2 = s.api.walkHomeHtml(s.api.walkScope(s.api.store.state, 'salesforce'), s.api.walkHomeAt(s.api.store.state, 'salesforce'));
  assert.match(html2, /class="screen wkh look-sf wsf-homescr"/);
  assert.match(html2, /<span class="sfb-tab wk-go on" style="border-bottom-color:#3b82f6" data-wgo="design" data-id="d-acc">取引先/);
});

test('スペースの画面を表示している間に、そのアプリが範囲からなくなると（ごみ箱へ移した時など）、操作確認モードを終わらずにポータルを表示する。戻る先からも、そのスペースを外す', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('kintone');
  press(a, 'space', 'y-sales');
  assert.equal(where(a), 'システム「kintone」／ スペース「営業管理」');
  api.actions.trashSystem('y-sales');
  assert.ok(api.walkState() && $(a, '#walk-root'), '操作確認モードを終わらない');
  assert.ok(!/操作確認モードを終了しました/.test($(a, '#toast').textContent), '終了のお知らせを表示しない');
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' });
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  assert.ok($(a, '#wk-stage .screen.wkh.look-kt'));
  assert.deepEqual(goIds(a, 'space'), ['y-rep', 'y-stock'], 'ごみ箱へ移したアプリは、スペースに表示しない');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（ポータル）');
  // 戻る先にあるスペースの画面: 画面設計の画面を表示している間に、そのアプリをごみ箱へ移す
  press(a, 'space', 'y-rep');
  press(a, 'design', 'd-daily');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（スペース「日報管理」）');
  api.actions.trashSystem('y-rep');
  assert.deepEqual(place(api), { designId: 'd-daily', screenId: 's-daily' }, '画面設計の画面はそのまま');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（ポータル）', '戻る先から、スペース「日報管理」を外す');
  click(bandBtn(a, 'back'));
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  assert.deepEqual(goIds(a, 'space'), ['y-stock']);
});

// ── ほかのシステム ──
test('ほかのシステム（Claude で作るアプリ・利用者が追加したシステム）: 標準の見た目の簡単なホーム（システムの名前の帯と、アプリごとの画面設計のタイル）', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('claude');
  assert.equal(where(a), 'システム「Claude で作るアプリ」／ ホーム');
  assert.ok($(a, '#wk-stage .screen.wkh.wkh-std'));
  assert.equal(homeHeight(a), 480, '標準のホーム画面の高さは 480 より低くしない（kintone・Salesforce は 800）');
  assert.equal(guide(a), GUIDE.standard, '帯の右の案内は、標準のホーム画面の案内');
  assert.equal($(a, '#wk-stage .screen-band').textContent, 'Claude で作るアプリ ／ ホーム');
  assert.deepEqual(cardTitles(a), ['備品貸出', '（アプリ未登録）']);
  assert.deepEqual($$(a, '#wk-stage .wkh-card > h4 small').map((s) => s.textContent), ['1 件', '1 件']);
  assert.deepEqual(goIds(a, 'design'), ['d-lend', 'd-return']);
  press(a, 'design', 'd-lend');
  assert.equal(where(a), 'システム「Claude で作るアプリ」／ 画面設計「貸出申請」／ 画面「貸出申請の入力」');
  assert.equal($$(a, '#wk-stage .screen-band .wk-go').length, 0, '標準の帯には押せる印を付けない');
  assert.equal(guide(a), GUIDE.screen);
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Claude で作るアプリ」／ ホーム');
  api.runCommand('endWalkthrough');
  // アプリも画面設計もないシステム
  api.startSystemWalk('社内ポータル');
  assert.equal(where(a), 'システム「社内ポータル」／ ホーム');
  assert.equal(homeHeight(a), 480);
  assert.deepEqual(cardTitles(a), ['アプリ']);
  assert.equal($(a, '#wk-stage .wkh-empty').textContent, '画面設計はありません');
});

// ── 始め方 ──
test('アプリのメニューの「表示 > 操作確認」: システムの画面ではホーム画面から始める。アプリの画面では始めずに知らせる', async (t) => {
  const { app: a, api } = await boot(t);
  api.openSystem('rel:salesforce');
  assert.equal(api.runCommand('startWalkthrough'), true);
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' }, '最初のアプリ（営業支援）の最初の画面');
  api.runCommand('endWalkthrough');
  api.openSystem('y-sales');
  api.runCommand('startWalkthrough');
  assert.equal(api.walkState(), null);
  assert.equal($(a, '#toast').textContent, '操作確認モードは、編集の画面で画面を開いてから始めてください。');
});

test('編集の画面の［▶ 操作確認］から始めた時も、［⌂ ホーム画面に戻る］で、その画面設計のシステムのホーム画面へ移る（Salesforce は画面設計を入れているアプリのホーム）。［← 戻る］で元の画面に戻る', async (t) => {
  const { app: a, api } = await boot(t);
  const fromEditor = (designId) => {
    api.openDesign(designId);
    click($(a, '#tb-walk'));
    assert.equal(bandBtn(a, 'home').disabled, false);
    click(bandBtn(a, 'home'));
    return where(a);
  };
  assert.equal(fromEditor('d-deal'), 'システム「kintone」／ ポータル');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（案件管理 ／ 案件の一覧）');
  click(bandBtn(a, 'back'));
  assert.equal(where(a), 'システム「kintone」／ 画面設計「案件管理」／ 画面「案件の一覧」');
  click(bandBtn(a, 'end'));
  assert.equal(api.ui.view, 'editor');
  assert.equal(api.ui.designId, 'd-deal');
  // Salesforce は、画面設計を入れているアプリ（サービス）の最初の画面（先頭のタブの問い合わせの一覧。v2.1.0 の受入修正）
  assert.equal(fromEditor('d-opp2'), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「問い合わせ」／ 画面「問い合わせの一覧」');
  api.runCommand('endWalkthrough');
  api.openDesign('d-case');
  click($(a, '#tb-walk'));
  assert.equal(bandBtn(a, 'home').disabled, true, '問い合わせの一覧は、サービスの最初の画面なので押せない');
  api.runCommand('endWalkthrough');
  assert.equal(fromEditor('d-equip'), 'システム「kintone」／ ポータル', '（アプリ未登録）の画面設計は、画面設計の欄「システム」のホーム画面');
  api.runCommand('endWalkthrough');
  assert.equal(fromEditor('d-return'), 'システム「Claude で作るアプリ」／ ホーム');
  api.runCommand('endWalkthrough');
  assert.equal(fromEditor('d-sfin'), 'システム「kintone」／ ポータル', 'アプリに入っている画面設計は、アプリのシステム（画面設計の欄「システム」は Salesforce）');
});

test('アプリと違うシステムの画面設計: kintone のアプリに入っている Salesforce の画面設計を kintone のポータルから開くと、帯のシステムは kintone。［⌂ ホーム画面に戻る］とタブ「ホーム」で kintone のポータルへ戻る', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('kintone');
  press(a, 'design', 'd-sfin');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「問い合わせ受付」／ 画面「受付の一覧」');
  assert.ok($(a, '#wk-stage .screen-band.sfb'), '画面設計の見た目は Salesforce のまま');
  assert.equal(bandBtn(a, 'home').title, 'システム「kintone」のホーム画面に戻ります');
  click(bandBtn(a, 'home'));
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' });
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  assert.ok($(a, '#wk-stage .screen.wkh.look-kt'));
  click(bandBtn(a, 'back'));
  // ナビゲーションバーは、画面設計を入れている kintone のアプリ（営業管理）のタブ。「ホーム」は来たシステム（kintone）のホーム画面
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業管理');
  assert.deepEqual(goIds(a, 'design', '#wk-stage .sfb-nav'), ['d-cust', 'd-deal', 'd-sfin']);
  press(a, 'home', null, '#wk-stage .sfb-nav');
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' }, '画面の帯のタブ「ホーム」も、来たシステムのホーム画面');
});

test('2 つのシステムのアプリに入る画面設計: 最後に表示したホーム画面のシステムへ戻る。ホーム画面を通らずに始めた時は、入れている最初のアプリのシステム', async (t) => {
  const state = sampleState();
  state.systems.find((y) => y.id === 'y-svc').designIds.push('d-sfin');
  const { app: a, api } = await boot(t, state);
  // Salesforce の最初の画面から（ランチャーのすべての項目）。今のアプリ（営業支援）に入っていないので、アプリは変えずに一時タブで開く（v2.1.0 の受入修正）
  api.startSystemWalk('salesforce');
  openLauncher(a);
  press(a, 'design', 'd-sfin', '#wk-stage .wsf-items');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「問い合わせ受付」／ 画面「受付の一覧」');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「取引先」／ 画面「取引先の一覧」', '今の Salesforce のアプリの最初の画面');
  api.runCommand('endWalkthrough');
  // kintone のポータルから
  api.startSystemWalk('kintone');
  press(a, 'design', 'd-sfin');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「問い合わせ受付」／ 画面「受付の一覧」');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  api.runCommand('endWalkthrough');
  // 編集の画面から（アプリの並びで最初の営業管理は kintone）
  api.openDesign('d-sfin');
  click($(a, '#tb-walk'));
  assert.equal(where(a), 'システム「kintone」／ 画面設計「問い合わせ受付」／ 画面「受付の一覧」');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「kintone」／ ポータル');
});

test('範囲の外とごみ箱の画面設計: システムの操作確認では、範囲の外のシステムの画面へは移らずに、帯の下で知らせる（操作確認用 HTML と同じ）。ごみ箱の画面設計へは移らない。画面設計の画面だけの操作確認モードは今までどおり移る', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('kintone');
  press(a, 'design', 'd-cust');
  pressPart(a, 'p-gone');
  assert.equal(message(a), '画面設計「旧顧客」はごみ箱にあるため、その画面へは移りません');
  pressPart(a, 'p-acc');
  assert.equal(message(a), '画面設計「取引先」の画面「取引先の一覧」へ移ります（システム「kintone」の操作確認には入っていません）', '検査の B6');
  assert.deepEqual(place(api), { designId: 'd-cust', screenId: 's-cust-list' }, '移らない');
  assert.equal(bandBtn(a, 'back').disabled, false, '戻る先は、ホーム画面のまま（積まない）');
  assert.equal(api.walkState().trail.length, 1);
  // Salesforce の範囲から kintone の画面設計（問い合わせ受付は Salesforce の見た目だが、kintone のアプリに入る）へも移らない
  api.runCommand('endWalkthrough');
  const s = sampleState();
  s.designs.find((d) => d.id === 'd-acc').screens[0].parts = [button('p-in', '問い合わせ受付を開く', toScreen('d-sfin', 's-sfin'), 120)];
  const b = await boot(t, s);
  b.api.startSystemWalk('salesforce');
  pressPart(b.app, 'p-in');
  assert.equal(message(b.app), '画面設計「問い合わせ受付」の画面「受付の一覧」へ移ります（システム「Salesforce」の操作確認には入っていません）');
  // 画面設計の画面だけの操作確認モード（編集の画面の［▶ 操作確認］）は、ホーム画面から始めていないので、今までどおり移る
  b.api.runCommand('endWalkthrough');
  b.api.openDesign('d-acc');
  click($(b.app, '#tb-walk'));
  pressPart(b.app, 'p-in');
  assert.deepEqual(place(b.api), { designId: 'd-sfin', screenId: 's-sfin' });
});

// ── 帯の受入修正（検査の A6・B3・B7・B8）と、筋書き S4（追加と保存）──
// 見た目が標準の画面設計: kintone のアプリ「営業管理」に 作業メモ、Salesforce のアプリ「営業支援」に 経費（一覧・追加・詳細・編集の 4 画面）
function formState() {
  const state = sampleState();
  const top = { id: 'p-top', type: 'button', x: 40, y: 40, w: 160, h: 40, label: '絞り込み', props: { style: 'normal', action: '' } };
  state.designs.push(plain(design('d-memo', '作業メモ', 'kintone', 'standard', [
    screen('s-memo-list', '作業メモの一覧', [top]), screen('s-memo-add', '作業メモの追加'), screen('s-memo-det', '作業メモの詳細'), screen('s-memo-edit', '作業メモの編集'),
  ])));
  state.designs.push(plain(design('d-exp', '経費', 'salesforce', 'standard', [
    screen('s-exp-list', '経費の一覧'), screen('s-exp-add', '経費の新規登録'), screen('s-exp-det', '経費の詳細'), screen('s-exp-edit', '経費の編集'),
  ])));
  state.systems.find((y) => y.id === 'y-sales').designIds.push('d-memo');
  state.systems.find((y) => y.id === 'y-sfa').designIds.push('d-exp');
  return state;
}
const ktTools = (a) => $$(a, '#wk-stage .wkk-tools [data-wgo]').map((el) => [el.dataset.wgo, el.dataset.sk || '', el.textContent || el.title]);
test('筋書き S4（kintone）: 見た目が標準の画面設計にも kintone のアプリの帯を描く（帯の下のアイテムは 48 下へ）。一覧 →［＋］→ 追加の画面の帯は［キャンセル］［保存］→［保存］で詳細 → 鉛筆で編集 →［キャンセル］で前の画面', async (t) => {
  const { app: a, api } = await boot(t, formState());
  api.startSystemWalk('kintone');
  press(a, 'space', 'y-sales');
  press(a, 'design', 'd-memo');
  assert.deepEqual(place(api), { designId: 'd-memo', screenId: 's-memo-list' });
  // 検査の A6: 標準の帯ではなく、kintone のアプリの帯（共通ヘッダーも置く）。帯の高さの差（88 − 40）だけ、帯の下のアイテムを下へずらす
  assert.ok($(a, '#wk-stage .wk-page > .wkk-head'));
  assert.ok($(a, '#wk-stage .wk-page > .screen > .wk-sysband.look-kt > .screen-band.wkk-band'));
  assert.deepEqual(crumbs(a), ['スペース: 営業管理', 'アプリ: 作業メモ']);
  assert.equal($(a, '#wk-stage .part[data-part-id="p-top"]').style.top, '88px');
  assert.equal(api.store.state.designs.find((d) => d.id === 'd-memo').screens[0].parts[0].y, 40, '保存データは変えない');
  assert.deepEqual(ktTools(a), [['design', 'add', 'レコードを追加する'], ['none', '', 'アプリの設定'], ['none', '', 'オプション']]);
  // ［＋］→ 追加の画面。帯は［キャンセル］［保存］だけ（検査の B3）
  press(a, 'design', 'd-memo', '#wk-stage .wkk-tools', 'add');
  assert.deepEqual(place(api), { designId: 'd-memo', screenId: 's-memo-add' });
  assert.deepEqual(ktTools(a), [['back', '', 'キャンセル'], ['design', 'detail', '保存']]);
  // ［保存］→ 同じ画面設計の詳細の画面
  press(a, 'design', 'd-memo', '#wk-stage .wkk-tools', 'detail');
  assert.deepEqual(place(api), { designId: 'd-memo', screenId: 's-memo-det' });
  assert.deepEqual(ktTools(a).map((x) => x[2]), ['レコードを追加する', 'レコードを編集する', 'アプリの設定', 'オプション']);
  // 鉛筆 → 編集の画面（［キャンセル］［保存］）→［キャンセル］→ 前の画面（詳細）
  press(a, 'design', 'd-memo', '#wk-stage .wkk-tools', 'edit');
  assert.deepEqual(place(api), { designId: 'd-memo', screenId: 's-memo-edit' });
  assert.deepEqual(ktTools(a).map((x) => x[2]), ['キャンセル', '保存']);
  press(a, 'back', null, '#wk-stage .wkk-tools');
  assert.deepEqual(place(api), { designId: 'd-memo', screenId: 's-memo-det' });
  assert.deepEqual(goIds(a, 'back', '#wk-stage .wkk-tools'), [], '詳細の画面には［キャンセル］がない');
  // 追加の画面の［キャンセル］→ 前の画面（詳細から［＋］で開いた時は、詳細）
  press(a, 'design', 'd-memo', '#wk-stage .wkk-tools', 'add');
  press(a, 'back', null, '#wk-stage .wkk-tools');
  assert.deepEqual(place(api), { designId: 'd-memo', screenId: 's-memo-det' });
});

test('筋書き S4（Salesforce）: 見た目が標準の画面設計にも Salesforce のヘッダーとナビゲーションバーを描く。追加の画面の下の行は［キャンセル］［保存 & 新規］［保存］、編集の画面は［キャンセル］［保存］', async (t) => {
  const { app: a, api } = await boot(t, formState());
  api.startSystemWalk('salesforce');
  press(a, 'design', 'd-exp', '#wk-stage .sfb-nav');
  assert.deepEqual(place(api), { designId: 'd-exp', screenId: 's-exp-list' });
  assert.ok($(a, '#wk-stage .wk-fit > .screen > .wk-sysband.look-sf > .screen-band.sfb'), '検査の A6');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  assert.deepEqual(sfTabIds(a), ['d-acc', 'd-opp', 'd-exp']);
  assert.equal($(a, '#wk-stage .sfb-tab.on').dataset.id, 'd-exp');
  assert.equal($(a, '#wk-stage .wsf-formbar'), null, '一覧の画面には下の行を置かない');
  const bar = () => $$(a, '#wk-stage .wk-fit > .screen > .wsf-formbar [data-wgo]').map((el) => [el.textContent, el.dataset.wgo, el.dataset.sk || '']);
  api.walkGoTo({ designId: 'd-exp', screenId: 's-exp-add' });
  assert.deepEqual(bar(), [['キャンセル', 'back', ''], ['保存 & 新規', 'design', 'add'], ['保存', 'design', 'detail']]);
  press(a, 'design', 'd-exp', '#wk-stage .wsf-formbar', 'add');
  assert.deepEqual(place(api), { designId: 'd-exp', screenId: 's-exp-add' }, '保存 & 新規 → 新しい追加の画面');
  press(a, 'design', 'd-exp', '#wk-stage .wsf-formbar', 'detail');
  assert.deepEqual(place(api), { designId: 'd-exp', screenId: 's-exp-det' }, '保存 → 詳細の画面');
  assert.equal($(a, '#wk-stage .wsf-formbar'), null);
  api.walkGoTo({ designId: 'd-exp', screenId: 's-exp-edit' });
  assert.deepEqual(bar(), [['キャンセル', 'back', ''], ['保存', 'design', 'detail']]);
  press(a, 'back', null, '#wk-stage .wsf-formbar');
  assert.deepEqual(place(api), { designId: 'd-exp', screenId: 's-exp-det' }, 'キャンセル → 前の画面');
});

test('画面種別がホームの画面だけの画面設計はタブに並べない（検査の B7）。スマホとタブレットの画面には、パソコンの帯を描かず、機器の札を付ける（検査の B8）', async (t) => {
  const state = dashboardState({ detail: false });
  Object.assign(state.designs.find((d) => d.id === 'd-opp').screens[0], { device: 'tablet', width: 768, height: 1024 });
  const { app: a, api } = await boot(t, state);
  api.startSystemWalk('salesforce');
  assert.deepEqual(sfTabIds(a), ['y-sfa', 'd-acc', 'd-opp'], 'ダッシュボードのタブはない（タブ「ホーム」と同じ中身のため）');
  openLauncher(a);
  assert.ok(goIds(a, 'design', '#wk-stage .wsf-items').includes('d-dash'), 'アプリケーションランチャーのすべての項目には並ぶ');
  press(a, 'close');
  press(a, 'design', 'd-opp', '#wk-stage .sfb-nav');
  assert.equal($(a, '#wk-stage .sfb-nav'), null, 'タブレットの画面には、ナビゲーションバーを描かない');
  assert.deepEqual($$(a, '#wk-stage .screen-band.wk-mob > *').map((el) => el.textContent), ['タブレット', '商談', '商談の一覧']);
});

test('保存データ・元に戻すの履歴・更新日時は変わらない。操作確認モードの間は、戻る・ホーム画面に戻る・終わるのほかの命令を受けない', async (t) => {
  const { app: a, api } = await boot(t);
  api.openSystem('rel:kintone', { panel: 'walk' });
  api.actions.updateDesignInfo('d-equip', { description: '備品の貸し借りを記録する' });
  const before = JSON.stringify(api.store.state);
  const saved = a.window.localStorage.getItem(api.STORAGE_KEY);
  const undo = api.store.undoStack.length;
  assert.ok(undo > 0);
  const stamps = JSON.stringify(api.store.state.designs.map((d) => d.updatedAt));
  click($(a, '#sys-view [data-action="sys-walk-start"]'));
  press(a, 'space', 'y-sales');
  press(a, 'design', 'd-cust');
  pressPart(a, 'p-detail');
  pressPart(a, 'p-back');
  pressPart(a, 'p-deal');
  press(a, 'menu', null, '#wk-stage .wkk-head'); // kintone のサイドメニューを開いても、保存データは変わらない
  press(a, 'home', null, '#wk-stage .wkk-crumb');
  click(bandBtn(a, 'back'));
  for (const cmd of ['undo', 'redo', 'deletePart', 'addScreen', 'exportDialog']) {
    assert.equal(api.runCommand(cmd), true);
    assert.match(message(a), /操作確認モードの間は、ほかの操作はできません/);
  }
  keydown(a, 'z', { ctrlKey: true });
  assert.equal($(a, '.modal'), null, 'ウィンドウは開かない');
  api.runCommand('endWalkthrough');
  api.startSystemWalk('salesforce');
  openLauncher(a);
  press(a, 'design', 'd-case', '#wk-stage .wsf-items');
  press(a, 'design', 'd-opp', '#wk-stage .sfb-nav');
  press(a, 'quick');
  press(a, 'home', 'y-svc', '#wk-stage .wsf-quick');
  press(a, 'design', 'd-opp2', '#wk-stage .sfb-nav');
  api.runCommand('endWalkthrough');
  assert.equal(JSON.stringify(api.store.state), before, '保存データは変わらない');
  assert.equal(api.store.undoStack.length, undo, '元に戻すの履歴に積まない');
  assert.equal(JSON.stringify(api.store.state.designs.map((d) => d.updatedAt)), stamps, '画面設計の更新日時は変わらない');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(a.window.localStorage.getItem(api.STORAGE_KEY), saved, '保存し直さない');
});

// ── 操作確認用 HTML ──
test('操作確認用 HTML の中身: 範囲の画面設計（改訂履歴を外す）と、アプリの名前と並び・システムの名前・範囲の外の移動先の名前を入れる', async (t) => {
  const { api } = await boot(t);
  assert.equal(api.store.state.designs.find((d) => d.id === 'd-cust').revisions.length, 1, '元の画面設計には改訂履歴がある');
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  assert.match(html, /<title>kintone_操作確認<\/title>/);
  const p = embedded(html);
  assert.equal(p.format, api.WALK_EMBED_FORMAT);
  assert.equal(p.format, 'mockimagemaker-walkthrough');
  assert.equal(p.target, 'kintone');
  assert.equal(p.label, 'kintone');
  assert.deepEqual(p.data.designs.map((d) => d.id), KT_DESIGNS);
  assert.ok(p.data.designs.every((d) => Array.isArray(d.revisions) && d.revisions.length === 0), '改訂履歴の行と版の写しを入れない');
  assert.deepEqual(p.data.systems.map((y) => [y.id, y.name, y.target, y.designIds]),
    [['y-rep', '日報管理', 'kintone', ['d-daily', 'd-cust']], ['y-sales', '営業管理', 'kintone', ['d-cust', 'd-deal', 'd-sfin']], ['y-stock', '在庫管理', 'kintone', []]],
    'アプリはホーム画面の並び。ごみ箱のアプリ・ごみ箱の画面設計は入れない');
  assert.deepEqual(Object.keys(p.data.systems[0]).sort(), ['createdAt', 'designIds', 'id', 'name', 'target', 'updatedAt'], 'アプリの説明・役割・スイムレーン図などは入れない');
  assert.deepEqual(p.screenPeers.map((x) => [x.id, x.name, x.screens.map((s) => s.name), !!x.trashed]).sort(),
    [['d-acc', '取引先', ['取引先の一覧', '取引先の詳細'], false], ['d-gone', '旧顧客', ['旧顧客の一覧'], true]]);
});

test('操作確認用 HTML（kintone）: 開くとホーム画面から操作確認モードで始まる。［操作確認を終了する］がなく、Esc でも終わらない。範囲の外の画面設計への移動先は「（この HTML には入っていません）」の通知', async (t) => {
  const { api } = await boot(t);
  const v = bootApp({ html: api.buildWalkHtml(api.store.state, 'kintone'), url: 'https://localhost/vendor/kintone_操作確認.html' });
  t.after(() => v.close());
  const api2 = await v.api();
  assert.equal(api2.isWalkOnly(), true);
  assert.ok($(v, '#walk-root'));
  assert.deepEqual(place(api2), { page: 'home', target: 'kintone' });
  assert.equal(where(v), 'システム「kintone」／ ポータル');
  assert.equal(bandBtn(v, 'end'), null, '［操作確認を終了する］を出さない');
  assert.equal(guide(v), GUIDE.kintone);
  assert.deepEqual($$(v, '#wk-band [data-walk]').map((el) => el.dataset.walk), ['back', 'home', 'list']);
  assert.deepEqual(goIds(v, 'space'), ['y-rep', 'y-sales', 'y-stock']);
  assert.deepEqual(goIds(v, 'design', '#wk-stage .wkk-c-app'), KT_DESIGNS);
  assert.ok(api2.store.state.designs.every((d) => d.revisions.length === 0), '改訂履歴が入っていない');
  // Esc・命令でも終わらない。保存と印刷のキーは何もしない
  keydown(v, 'Escape');
  assert.ok($(v, '#walk-root') && api2.walkState(), 'Esc で終わらない');
  assert.equal(api2.runCommand('endWalkthrough'), true);
  assert.ok($(v, '#walk-root') && api2.walkState(), '命令でも終わらない');
  for (const k of ['s', 'p']) assert.equal(keydown(v, k, { ctrlKey: true }).defaultPrevented, true, `Ctrl+${k.toUpperCase()} を止める`);
  assert.equal($(v, '.modal'), null);
  // 押して移る
  press(v, 'space', 'y-sales');
  press(v, 'design', 'd-cust');
  assert.equal(where(v), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  pressPart(v, 'p-deal');
  assert.equal(where(v), 'システム「kintone」／ 画面設計「案件管理」／ 画面「案件の一覧」');
  click(bandBtn(v, 'back'));
  pressPart(v, 'p-acc');
  assert.equal(message(v), '画面設計「取引先」の画面「取引先の一覧」へ移ります（この HTML には入っていません）');
  assert.equal(where(v), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」', '移らない');
  // 画面の帯のパンくずと［⌂ ホーム画面に戻る］
  assert.equal(bandBtn(v, 'home').title, 'システム「kintone」のホーム画面に戻ります');
  click(bandBtn(v, 'home'));
  assert.equal(where(v), 'システム「kintone」／ ポータル');
  click(bandBtn(v, 'back'));
  press(v, 'home', null, '#wk-stage .wkk-crumb');
  assert.equal(where(v), 'システム「kintone」／ ポータル');
  // 共通ヘッダーのサイドメニュー（操作確認用 HTML でも同じ）
  press(v, 'menu', null, '#wk-stage .wkk-head');
  press(v, 'space', 'y-rep', '#wk-stage .wkk-menu');
  assert.equal(where(v), 'システム「kintone」／ スペース「日報管理」');
});

test('操作確認用 HTML（Salesforce）: 最初のアプリの最初の画面から始まり、タブとアプリケーションランチャーで移れる', async (t) => {
  const { api } = await boot(t);
  const v = bootApp({ html: api.buildWalkHtml(api.store.state, 'salesforce'), url: 'https://localhost/vendor/Salesforce_操作確認.html' });
  t.after(() => v.close());
  const api2 = await v.api();
  assert.equal(where(v), 'システム「Salesforce」／ アプリ「営業支援」／ 画面設計「取引先」／ 画面「取引先の一覧」');
  openLauncher(v);
  assert.deepEqual(goIds(v, 'home', '#wk-stage .wsf-launch'), ['y-sfa', 'y-svc']);
  assert.deepEqual(goIds(v, 'design', '#wk-stage .wsf-items'), SF_DESIGNS);
  press(v, 'home', 'y-svc', '#wk-stage .wsf-launch');
  assert.deepEqual(place(api2), { designId: 'd-case', screenId: 's-case-list' });
  press(v, 'design', 'd-opp2', '#wk-stage .sfb-nav');
  assert.deepEqual(place(api2), { designId: 'd-opp2', screenId: 's-opp2' });
  click(bandBtn(v, 'home'));
  assert.equal(where(v), 'システム「Salesforce」／ アプリ「サービス」／ 画面設計「問い合わせ」／ 画面「問い合わせの一覧」');
});

test('操作確認用 HTML は取り込めない: parseExportedHtml と［HTML を取り込む］の命令（importHtmlText）は「この HTML は操作確認用 HTML のため、取り込めません。」で断る', async (t) => {
  const { app: a, api } = await boot(t);
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  assert.deepEqual(plain(api.parseExportedHtml(html)), { error: 'この HTML は操作確認用 HTML のため、取り込めません。' });
  const before = JSON.stringify(api.store.state);
  const r = plain(await api.importHtmlText(html));
  assert.equal(r.status, 'error');
  assert.equal(r.error, 'この HTML は操作確認用 HTML のため、取り込めません。');
  assert.equal($(a, '#toast').textContent, 'この HTML は操作確認用 HTML のため、取り込めません。');
  assert.equal(JSON.stringify(api.store.state), before, '一覧は変わらない');
});
