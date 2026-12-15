'use strict';
// v2.1.0「システム全体の操作確認モード」と「操作確認用 HTML」のテスト（v2.1.0_開発計画.md の 2 章）。
// 範囲の組み立て（walkScope）・システムの画面の入口［操作確認］・ホーム画面（kintone のポータルとスペース・Salesforce のホームとアプリケーションランチャー・
// ほかのシステムの簡単なホーム）・画面の帯の押せる所（タブ・パンくず・アプリケーションランチャーの印）・［⌂ ホーム画面に戻る］・範囲の外の画面設計・
// 保存データを変えないこと・操作確認用 HTML（起動・終わらない・範囲の外の通知・取り込みで断る）。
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
      design('d-opp', '商談', 'salesforce', 'salesforce', [screen('s-opp', '商談の一覧')]),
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
// kintone のアプリのアイコンの色（ポータルのタイルと同じ。レーンの順の AFLOW_COLORS と、（アプリ未登録）の灰色）
const RGB = { blue: 'rgb(59, 130, 246)', green: 'rgb(22, 163, 74)', gray: 'rgb(148, 163, 184)' };
const appIconColor = (a) => $(a, '#wk-stage .ktb-appicon').style.backgroundColor;
// ホーム画面の .screen の高さ
const homeHeight = (a, sel = '#wk-stage') => parseFloat($(a, `${sel} .screen.wkh`).style.height);
const message = (a) => ($(a, '#wk-msg').hidden ? '' : $(a, '#wk-msg').textContent);
// 今の場所（ホーム画面は page・target・appId、画面は designId・screenId）
const place = (api) => { const w = api.walkState(); return plain({ page: w.page, target: w.target, appId: w.appId, designId: w.designId, screenId: w.screenId }); };
// 押せる所（data-wgo）の行き先の id の並び。sel で範囲を絞る
const goIds = (a, kind, sel = '#wk-stage') => $$(a, `${sel} [data-wgo="${kind}"]`).map((el) => el.dataset.id || '');
// 押せる所を押す（同じ行き先が 2 つある時は最初のもの）
function press(a, kind, id = null, sel = '#wk-stage') {
  const el = $(a, `${sel} [data-wgo="${kind}"]${id != null ? `[data-id="${id}"]` : ''}`);
  assert.ok(el, `押せる所（${kind} ${id || ''}）がある`);
  click(el);
}
const pressPart = (a, id) => click($(a, `#wk-stage .part[data-part-id="${id}"]`));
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
  // ホーム画面の場所: Salesforce は、その画面設計を入れているアプリ（なければ最初のアプリ）のホーム
  assert.deepEqual(plain(api.walkHomeAt(api.store.state, 'kintone')), { page: 'home', target: 'kintone', appId: null });
  assert.deepEqual(plain(api.walkHomeAt(api.store.state, 'salesforce')), { page: 'home', target: 'salesforce', appId: 'y-sfa' });
  assert.equal(api.walkHomeAt(api.store.state, 'salesforce', 'd-case').appId, 'y-svc');
  assert.equal(api.walkHomeAt(api.store.state, 'salesforce', 'd-camp').appId, 'y-sfa', '（アプリ未登録）の画面設計は最初のアプリ');
});

// ── システムの画面の入口 ──
test('システムの画面の入口［操作確認］: 左の一覧の入口・ホーム画面の縮小表示・範囲の数の文・［▶ 操作確認を始める］と［操作確認用 HTML を出力する］。画面設計がないシステムは出力のボタンを押せない', async (t) => {
  const { app: a, api, calls } = await boot(t);
  api.openSystem('rel:kintone', { panel: 'walk' });
  assert.equal(api.ui.sysPanel, 'walk');
  assert.deepEqual($$(a, '#sys-list .sys-entry').map((b) => b.dataset.panel), ['overview', 'swimlane', 'walk', 'history']);
  const entry = $(a, '#sys-list .sys-entry[data-panel="walk"]');
  assert.equal(entry.textContent.replace(/\s+/g, ''), '▶操作確認ホーム画面から');
  assert.ok(entry.classList.contains('active'));
  assert.equal($(a, '#sys-view h3').textContent, '操作確認（kintone）');
  const thumb = $(a, '#sys-view .rel-walk-thumb');
  assert.equal(thumb.getAttribute('aria-hidden'), 'true');
  assert.ok(thumb.querySelector('.screen.wkh.look-kt'), 'kintone のポータルの縮小表示');
  assert.equal(homeHeight(a, '#sys-view .rel-walk-thumb'), 800, 'kintone のポータルの高さは 800 より低くしない');
  assert.equal(thumb.getAttribute('style'), '--k:0.45;width:576px;height:360px', '高さ 800 のホーム画面は 0.45 倍');
  assert.deepEqual(goIds(a, 'design', '#sys-view .rel-walk-thumb'), KT_DESIGNS);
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
  assert.equal($(a, '#sys-view .rel-walk-side .sys-sum').textContent, 'アプリ 2 件・画面設計 5 件・画面 7 件');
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
test('kintone: 入口から始める → ポータル（スペースとアプリのタイル）→ スペース（関連アプリ）→ アプリ（画面設計の最初の画面）→ 画面の帯のパンくずの「ポータル」→ ポータル。［← 戻る］で順に戻る', async (t) => {
  const { app: a, api } = await boot(t);
  api.openSystem('rel:kintone', { panel: 'walk' });
  click($(a, '#sys-view [data-action="sys-walk-start"]'));
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' });
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  assert.equal(bandBtn(a, 'back').disabled, true);
  assert.equal(bandBtn(a, 'home').disabled, true, 'ホーム画面では［⌂ ホーム画面に戻る］を押せない');
  assert.equal(bandBtn(a, 'home').title, 'ホーム画面を表示しています');
  assert.ok(bandBtn(a, 'end'), 'アプリの中では［操作確認を終了する］がある');
  assert.equal(a.document.activeElement, bandBtn(a, 'end'));
  assert.equal(guide(a), GUIDE.kintone, '帯の右の案内は、kintone のホーム画面の案内');
  // ポータル: 帯（ロゴの箱・場所「ポータル」）と、お知らせ・未処理・スペース・アプリ。説明文は描かない
  assert.ok($(a, '#wk-stage .screen.wkh.look-kt'));
  assert.equal(homeHeight(a), 800);
  assert.equal($(a, '#wk-stage .ktb-crumb').textContent, 'ポータル');
  assert.equal($(a, '#wk-stage .ktb-logo').textContent, 'ロゴ');
  assert.deepEqual(cardTitles(a), ['お知らせ', '未処理', 'スペース', 'アプリ']);
  assert.deepEqual($$(a, '#wk-stage .wkh-card > h4 small').map((s) => s.textContent), ['3 件', '6 件']);
  assert.deepEqual(goIds(a, 'space'), ['y-rep', 'y-sales', 'y-stock']);
  assert.deepEqual($$(a, '#wk-stage [data-wgo="space"]').map((el) => el.textContent), ['日報管理', '営業管理', '在庫管理']);
  assert.deepEqual(goIds(a, 'design'), KT_DESIGNS);
  assert.ok(!$(a, '#wk-stage').textContent.includes('開発者向けの説明'), '画面設計とアプリの説明文は描かない');
  // スペースを押す → スペースの画面（場所「ポータル ＞ 営業管理」・関連アプリ）
  press(a, 'space', 'y-sales');
  assert.deepEqual(place(api), { page: 'space', target: 'kintone', appId: 'y-sales' });
  assert.equal(where(a), 'システム「kintone」／ スペース「営業管理」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（ポータル）');
  assert.equal(bandBtn(a, 'home').disabled, false);
  assert.equal(flat($(a, '#wk-stage .ktb-crumb').textContent), 'ポータル ＞ 営業管理');
  assert.equal($(a, '#wk-stage .ktb-appname').textContent, '営業管理');
  assert.equal(guide(a), GUIDE.kintone);
  assert.deepEqual(cardTitles(a), ['スペースのお知らせ', 'スレッド', '関連アプリ']);
  assert.deepEqual(goIds(a, 'design'), ['d-cust', 'd-deal', 'd-sfin'], 'ごみ箱の画面設計（旧顧客）は出さない');
  // アプリを押す → 画面設計の最初の画面
  press(a, 'design', 'd-cust');
  assert.deepEqual(place(api), { designId: 'd-cust', screenId: 's-cust-list' });
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（スペース「営業管理」）');
  assert.equal(bandBtn(a, 'home').title, 'システム「kintone」のホーム画面に戻ります');
  assert.equal(guide(a), GUIDE.screen, '画面設計の画面では、今までどおりの案内');
  // 画面の帯（kintone）: 場所「ポータル ＞ スペース ＞ 画面設計」と 2 行目のアプリの名前に押せる印。
  // 2 つのアプリに入る画面設計（顧客管理）のスペースの段は、来たスペース（最後に表示したアプリ。営業管理）。アプリのアイコンは、そのアプリの色
  assert.equal(flat($(a, '#wk-stage .ktb-crumb').textContent), 'ポータル ＞ 営業管理 ＞ 顧客管理');
  assert.deepEqual(goIds(a, 'home', '#wk-stage .ktb-crumb'), ['']);
  assert.deepEqual(goIds(a, 'space', '#wk-stage .ktb-crumb'), ['y-sales']);
  assert.equal(appIconColor(a), RGB.green);
  assert.deepEqual(goIds(a, 'design', '#wk-stage .screen-band'), ['d-cust', 'd-cust']);
  assert.ok($(a, '#wk-stage .ktb-appname').classList.contains('wk-go'));
  assert.deepEqual($$(a, '#wk-stage .part.wk-go').map((el) => el.dataset.partId).sort(), ['p-acc', 'p-deal', 'p-detail', 'p-gone']);
  pressPart(a, 'p-detail');
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」');
  // 2 行目のアプリの名前 → その画面設計の最初の画面
  click($(a, '#wk-stage .ktb-appname'));
  assert.equal(where(a), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  // パンくずの「ポータル」→ ポータル
  press(a, 'home', null, '#wk-stage .ktb-crumb');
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
  // スペースの画面のパンくずの「ポータル」・画面設計のないスペース
  press(a, 'space', 'y-stock');
  assert.equal($(a, '#wk-stage .wkh-empty').textContent, 'このスペースにアプリはありません');
  press(a, 'home', null, '#wk-stage .ktb-crumb');
  assert.equal(where(a), 'システム「kintone」／ ポータル');
  // 1 つのアプリにだけ入る画面設計（案件管理）: 場所のスペースの段はそのアプリ（営業管理）。押すとスペースの画面
  press(a, 'design', 'd-deal');
  assert.equal(flat($(a, '#wk-stage .ktb-crumb').textContent), 'ポータル ＞ 営業管理 ＞ 案件管理');
  assert.equal(appIconColor(a), RGB.green);
  press(a, 'space', 'y-sales', '#wk-stage .ktb-crumb');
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
  // （アプリ未登録）の画面設計（備品管理）: 場所にスペースの段はなく、アプリのアイコンは灰色
  press(a, 'design', 'd-equip');
  assert.equal(flat($(a, '#wk-stage .ktb-crumb').textContent), 'ポータル ＞ 備品管理');
  assert.deepEqual(goIds(a, 'space', '#wk-stage .ktb-crumb'), []);
  assert.equal(appIconColor(a), RGB.gray);
  // 終わると、システムの画面に戻る
  click(bandBtn(a, 'end'));
  assert.equal(api.walkState(), null);
  assert.equal($(a, '#walk-root'), null);
  assert.equal(api.ui.view, 'system');
  assert.equal(api.ui.systemId, 'rel:kintone');
  assert.equal(a.document.activeElement, $(a, '#sys-view [data-action="sys-walk-start"]'), '［▶ 操作確認を始める］にフォーカスを戻す');
});

// ── Salesforce ──
test('Salesforce: ホーム（最初のアプリ）→ タブで画面設計（帯のアプリ名は画面設計を入れているアプリ）→ 画面の帯のタブ（同じ名前の画面設計。今のアプリを先に探す。ない名前は通知）→ アプリケーションランチャー（アプリのタイル・すべての項目・✕）', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('salesforce');
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-sfa' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ ホーム');
  assert.ok($(a, '#wk-stage .screen.wkh.look-sf'));
  assert.equal(homeHeight(a), 800);
  assert.equal(guide(a), GUIDE.salesforce, '帯の右の案内は、Salesforce のホーム画面の案内');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  const tabs = () => $$(a, '#wk-stage .sfb-tab').map((el) => [flat(el.textContent), el.dataset.wgo, el.dataset.id]);
  assert.deepEqual(tabs(), [['ホーム', 'home', 'y-sfa'], ['取引先 ▾', 'design', 'd-acc'], ['商談 ▾', 'design', 'd-opp']]);
  assert.ok($(a, '#wk-stage .sfb-tab').classList.contains('on'), 'タブ「ホーム」に下線');
  assert.deepEqual(cardTitles(a), ['四半期の実績', 'アシスタント', '今日の ToDo', '最近使ったデータ']);
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wkh-list'), ['d-acc', 'd-opp']);
  assert.equal(bandBtn(a, 'home').disabled, true);
  // タブ → 画面設計の最初の画面
  press(a, 'design', 'd-acc', '#wk-stage .sfb-nav');
  assert.equal(where(a), 'システム「Salesforce」／ 画面設計「取引先」／ 画面「取引先の一覧」');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（ホーム）');
  assert.equal(guide(a), GUIDE.screen);
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援', '画面の帯のアプリ名は、画面設計を入れているアプリの名前（画面設計の名前「取引先」ではない）');
  // 画面の帯（Salesforce）: タブ（bandTabs。書いていない時は「ホーム」と画面設計の名前）とアプリケーションランチャーの印に押せる印
  assert.deepEqual(goIds(a, 'tab'), ['ホーム', '取引先']);
  assert.deepEqual(goIds(a, 'launcher'), ['']);
  press(a, 'tab', 'ホーム');
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-sfa' }, 'タブ「ホーム」→ その画面設計を入れているアプリのホーム');
  click(bandBtn(a, 'back'));
  // アプリケーションランチャーの印 → ランチャー（後ろは、その画面設計を入れているアプリのホーム）
  press(a, 'launcher');
  assert.deepEqual(place(api), { page: 'launcher', target: 'salesforce', appId: 'y-sfa' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリケーションランチャー');
  assert.equal(guide(a), GUIDE.salesforce);
  assert.equal($(a, '#wk-stage .wkh-launch h3').firstChild.textContent, 'アプリケーションランチャー');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, '営業支援');
  assert.deepEqual(goIds(a, 'home', '#wk-stage .wkh-launch'), ['y-sfa', 'y-svc'], 'すべてのアプリケーション');
  assert.deepEqual($$(a, '#wk-stage .wkh-launch .wkh-tile span').map((el) => el.textContent), ['営業支援', 'サービス']);
  assert.deepEqual(goIds(a, 'design', '#wk-stage .wkh-items'), SF_DESIGNS, 'すべての項目（範囲の画面設計）');
  // ✕ → 1 つ前の場所（取引先の一覧）
  press(a, 'close');
  assert.equal(where(a), 'システム「Salesforce」／ 画面設計「取引先」／ 画面「取引先の一覧」');
  // アプリのタイル → そのアプリのホーム
  press(a, 'launcher');
  press(a, 'home', 'y-svc', '#wk-stage .wkh-launch');
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ ホーム');
  assert.deepEqual(tabs().map((x) => x[2]), ['y-svc', 'd-case', 'd-opp2']);
  // 画面の帯のタブ: 今のアプリ（サービス）の「商談」を先に、ないものは範囲全体（取引先）から探す
  press(a, 'design', 'd-case', '#wk-stage .sfb-nav');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  assert.deepEqual(goIds(a, 'tab'), ['ホーム', '問い合わせ', '商談', '取引先', 'レポート']);
  press(a, 'tab', '商談');
  assert.deepEqual(place(api), { designId: 'd-opp2', screenId: 's-opp2' }, '同じ名前の画面設計が 2 つある時は、今のアプリの画面設計');
  click(bandBtn(a, 'back'));
  press(a, 'tab', '取引先');
  assert.deepEqual(place(api), { designId: 'd-acc', screenId: 's-acc-list' });
  click(bandBtn(a, 'back'));
  press(a, 'tab', 'レポート');
  assert.equal(message(a), 'タブ「レポート」と同じ名前の画面設計がありません');
  assert.deepEqual(place(api), { designId: 'd-case', screenId: 's-case-list' }, '移らない');
  // ランチャー（後ろはサービスのホーム）→ すべての項目の（アプリ未登録）の画面設計 → ［⌂ ホーム画面に戻る］は最初のアプリのホーム
  press(a, 'launcher');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  press(a, 'design', 'd-camp', '#wk-stage .wkh-items');
  assert.equal(where(a), 'システム「Salesforce」／ 画面設計「キャンペーン」／ 画面「キャンペーンの一覧」');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'キャンペーン', 'アプリに入っていない画面設計は、画面設計の名前のまま');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ ホーム');
});

test('アプリケーションランチャーで［⌂ ホーム画面に戻る］を押すと、後ろに表示しているアプリのホームへ移る', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('salesforce');
  // ホームのアプリをサービスに切り替えてから、ランチャーを開く
  press(a, 'launcher');
  press(a, 'home', 'y-svc', '#wk-stage .wkh-launch');
  press(a, 'launcher');
  assert.deepEqual(place(api), { page: 'launcher', target: 'salesforce', appId: 'y-svc' });
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  assert.equal(bandBtn(a, 'home').disabled, false, 'ランチャーでは押せる');
  click(bandBtn(a, 'home'));
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-svc' });
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ ホーム');
  assert.equal(flat(bandBtn(a, 'back').textContent), '← 戻る（アプリケーションランチャー）');
  click(bandBtn(a, 'back'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリケーションランチャー');
  // 画面設計の画面から開いたランチャー（後ろは、その画面設計を入れているアプリ）
  press(a, 'design', 'd-case', '#wk-stage .wkh-items');
  press(a, 'launcher');
  assert.equal($(a, '#wk-stage .sfb-app').textContent, 'サービス');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ ホーム');
  // 最初のアプリのホームから開いたランチャー
  press(a, 'launcher');
  press(a, 'home', 'y-sfa', '#wk-stage .wkh-launch');
  press(a, 'launcher');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ ホーム');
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
  assert.deepEqual(place(api), { page: 'home', target: 'salesforce', appId: 'y-sfa' });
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
  assert.equal(fromEditor('d-case'), 'システム「Salesforce」／ アプリ「サービス」／ ホーム');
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
  press(a, 'tab', 'ホーム');
  assert.deepEqual(place(api), { page: 'home', target: 'kintone' }, '画面の帯のタブ「ホーム」も、来たシステムのホーム画面');
});

test('2 つのシステムのアプリに入る画面設計: 最後に表示したホーム画面のシステムへ戻る。ホーム画面を通らずに始めた時は、入れている最初のアプリのシステム', async (t) => {
  const state = sampleState();
  state.systems.find((y) => y.id === 'y-svc').designIds.push('d-sfin');
  const { app: a, api } = await boot(t, state);
  // Salesforce のホームから（ランチャーのすべての項目）
  api.startSystemWalk('salesforce');
  press(a, 'launcher', null, '#wk-stage .sfb-nav');
  press(a, 'design', 'd-sfin', '#wk-stage .wkh-items');
  assert.equal(where(a), 'システム「Salesforce」／ 画面設計「問い合わせ受付」／ 画面「受付の一覧」');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「サービス」／ ホーム', '画面設計を入れている Salesforce のアプリのホーム');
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

test('範囲の外とごみ箱の画面設計: アプリの中では範囲の外の画面設計へも今までどおり移り、帯のシステムの名前も変わる（［⌂ ホーム画面に戻る］は移った先のシステム）。ごみ箱の画面設計へは移らない', async (t) => {
  const { app: a, api } = await boot(t);
  api.startSystemWalk('kintone');
  press(a, 'design', 'd-cust');
  pressPart(a, 'p-gone');
  assert.equal(message(a), '画面設計「旧顧客」はごみ箱にあるため、その画面へは移りません');
  pressPart(a, 'p-acc');
  assert.equal(where(a), 'システム「Salesforce」／ 画面設計「取引先」／ 画面「取引先の一覧」');
  click(bandBtn(a, 'home'));
  assert.equal(where(a), 'システム「Salesforce」／ アプリ「営業支援」／ ホーム');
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
  press(a, 'home', null, '#wk-stage .ktb-crumb');
  click(bandBtn(a, 'back'));
  for (const cmd of ['undo', 'redo', 'deletePart', 'addScreen', 'exportDialog']) {
    assert.equal(api.runCommand(cmd), true);
    assert.match(message(a), /操作確認モードの間は、ほかの操作はできません/);
  }
  keydown(a, 'z', { ctrlKey: true });
  assert.equal($(a, '.modal'), null, 'ウィンドウは開かない');
  api.runCommand('endWalkthrough');
  api.startSystemWalk('salesforce');
  press(a, 'launcher');
  press(a, 'design', 'd-case', '#wk-stage .wkh-items');
  press(a, 'tab', '商談');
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
  assert.deepEqual($$(v, '#wk-band [data-walk]').map((el) => el.dataset.walk), ['back', 'home']);
  assert.deepEqual(goIds(v, 'space'), ['y-rep', 'y-sales', 'y-stock']);
  assert.deepEqual(goIds(v, 'design'), KT_DESIGNS);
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
  press(v, 'home', null, '#wk-stage .ktb-crumb');
  assert.equal(where(v), 'システム「kintone」／ ポータル');
});

test('操作確認用 HTML（Salesforce）: 最初のアプリのホームから始まり、タブとアプリケーションランチャーで移れる', async (t) => {
  const { api } = await boot(t);
  const v = bootApp({ html: api.buildWalkHtml(api.store.state, 'salesforce'), url: 'https://localhost/vendor/Salesforce_操作確認.html' });
  t.after(() => v.close());
  const api2 = await v.api();
  assert.equal(where(v), 'システム「Salesforce」／ アプリ「営業支援」／ ホーム');
  press(v, 'launcher');
  assert.deepEqual(goIds(v, 'home', '#wk-stage .wkh-launch'), ['y-sfa', 'y-svc']);
  assert.deepEqual(goIds(v, 'design', '#wk-stage .wkh-items'), SF_DESIGNS);
  press(v, 'home', 'y-svc', '#wk-stage .wkh-launch');
  press(v, 'design', 'd-case', '#wk-stage .sfb-nav');
  press(v, 'tab', '商談');
  assert.deepEqual(place(api2), { designId: 'd-opp2', screenId: 's-opp2' });
  click(bandBtn(v, 'home'));
  assert.equal(where(v), 'システム「Salesforce」／ アプリ「サービス」／ ホーム');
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
