'use strict';
// v2.0.0 #v2-5: 業務フロー図（たたき台 1・3）のテスト。最初の画面の「業務フロー図」の段と「＋ MPD から業務フロー図を追加する」・業務フロー図の画面・
// 工程のリンク先（システム → アプリ → 画面設計 → 画面 → ステータス）と［リンク先を開く］・工程から操作確認モード・MPD の取り込み直し（工程の id とリンク先を保つ）・
// MPD への出力（元の MPD の対応しないシェイプ・グループ枠・補足を残す）・編集の画面の「業務フロー図の工程」・保存と読み直し・元に戻す・ごみ箱と完全な削除。
// 資料の窓口（preload.js の materialsAPI）は身代わり。MPD の案と出力は、本物の bdm-swimlane.js・bdm-export.js で作る（main の側と同じ中身）。
// 名前は架空の業務（出張申請・旅費精算・顧客管理）だけを使う。AI のツールの試験は test/business-flow-ai.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootApp, waitFor } = require('./harness');
const { bdmPlan } = require('../bdm-swimlane');
const { exportBdmHtml } = require('../bdm-export');
const { extractBdmState } = require('../bdm-state');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = () => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 4) => { for (let i = 0; i < n; i++) await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
function setValue(el, value, type = 'change') {
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event(type, { bubbles: true }));
}

// ── MPD の見本（test/fixtures の出張申請の図に、グループ枠と補足〔メモ〕を追加した物）──
const TRIP = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'materials', 'bdm-trip-state.json'), 'utf8'));
const GROUP = { id: 'e20', type: 'group_box', x: 10, y: 60, w: 200, h: 200, text: '申請の手続き', lid: 'e1' };
const MEMO = { id: 'e21', type: 'supplement', x: 230, y: 200, w: 100, h: 40, text: '旅費規程を確認する', lid: 'e2' };
const MEMO_EDGE = { id: 'e22', from: 'e21', to: 'e7', label: '', fromLabel: '', toLabel: '', fromLid: null, toLid: null };
const MPD_V1 = { ...TRIP, diagramName: '出張申請の流れ', nodes: [...TRIP.nodes, GROUP, MEMO], edges: [...TRIP.edges, MEMO_EDGE], uid: 22 };
// 新しい版: 「出張を申請する」の名前を変え（e5）、「出張精算書」（e10）を削除し、「旅費を振り込む」（e30。経理）を追加し、「概算払いを処理する」（e9）を
// 承認の前に並べ替えた（承認されたか → 終了 の矢印に変え、概算払いの位置を承認の前の列に動かした）
function mpdV2() {
  const s = JSON.parse(JSON.stringify(MPD_V1));
  s.nodes.find((n) => n.id === 'e5').text = '出張の申請書を書く';
  s.nodes = s.nodes.filter((n) => n.id !== 'e10');
  s.edges = s.edges.filter((e) => e.to !== 'e10');
  s.nodes.push({ id: 'e30', type: 'rect', lid: 'e3', x: 500, y: 540, w: 120, h: 37, text: '旅費を振り込む' });
  s.edges.push({ id: 'e31', from: 'e9', to: 'e30', label: '' });
  s.uid = 31;
  return s;
}
const BACKSLASH = String.fromCharCode(92);
const htmlOf = (st) => `<!DOCTYPE html>\n<html><head><title>図</title><script id="swimlane-state">window.__SWIMLANE_STATE__=${JSON.stringify(st).replace(/<\/script>/gi, '<' + BACKSLASH + '/script>')};</script></head>\n<body><div id="app"></div></body></html>`;

// 資料の窓口の身代わり。pick は queue の先頭のファイル（{ name, state }。なければ取りやめ）を、業務フロー図の id のフォルダに写した返事を返す。
// bdmPlan と bdmExport は、写したファイルの MPD を本物の bdm-swimlane.js・bdm-export.js で読む。頼みは calls に控える
function fakeMaterials() {
  const files = new Map(); // `${systemId}/${file}` → MPD の図の中身
  const calls = { pick: [], plan: [], export: [], remove: [], sweep: [] };
  const queue = [];
  let n = 0;
  const api = {
    available: true,
    pick: async (systemId) => {
      calls.pick.push(systemId);
      const next = queue.shift();
      if (!next) return { ok: false, canceled: true };
      n += 1;
      const id = `m-${n}`;
      if (next.kind && next.kind !== 'bdm') return { ok: true, added: [{ id, name: next.name, kind: next.kind, size: 100, file: `${id}.pdf` }], skipped: [] };
      files.set(`${systemId}/${id}.html`, next.state);
      return { ok: true, added: [{ id, name: next.name, kind: 'bdm', size: 4096, file: `${id}.html` }], skipped: [] };
    },
    addDropped: async () => ({ ok: true, added: [], skipped: [] }),
    read: async () => ({ ok: false, error: { code: 'unavailable', message: '身代わり' } }),
    bdmPlan: async (req) => {
      calls.plan.push(plain(req));
      const st = files.get(`${req.systemId}/${req.file}`);
      return st ? { ok: true, plan: bdmPlan(st) } : { ok: false, error: { code: 'file_missing', message: '資料のファイルが見つかりません。' } };
    },
    bdmExport: async (req) => {
      calls.export.push(plain(req));
      const st = files.get(`${req.systemId}/${req.file}`);
      const out = exportBdmHtml(htmlOf(st), req.plan);
      calls.lastHtml = out.html;
      return { ok: true, path: `C:\\出力\\${req.name}`, warnings: out.warnings, counts: out.counts };
    },
    sweep: async (keep) => { calls.sweep.push(plain(keep)); return { ok: true, removedFiles: 0, removedDirs: 0 }; },
    removeSystem: async (systemId) => { calls.remove.push(systemId); return { ok: true, removed: 1 }; },
  };
  return { api, calls, queue, files };
}

// ── 見本（架空の業務。kintone に出張申請アプリ、Salesforce に旅費精算アプリ）──
const screen = (id, name, parts = []) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const STATUS = {
  id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', lookup: null, link: null,
  props: { states: [{ id: 't-draft', name: '下書き' }, { id: 't-wait', name: '承認待ち' }], actions: [] },
};
// 申請の入力の画面の［申請する］ボタンは、申請の一覧の画面へ移る（操作確認モードの確かめ）
const SUBMIT = { id: 'p-submit', type: 'button', x: 40, y: 600, w: 160, h: 40, label: '申請する', props: { to: 'screen', toScreen: 's-list' } };
const design = (id, name, target, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens: [screen(`s1-${id}`, '一覧')], mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const app = (id, name, target, designIds) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [],
});
function sampleState() {
  return plain({
    schemaVersion: 4,
    settings: { customTargets: [], mapPos: {} },
    designs: [
      design('d-trip', '出張申請', 'kintone', { screens: [screen('s-list', '申請の一覧'), screen('s-in', '申請の入力', [SUBMIT])], items: [STATUS] }),
      design('d-pay', '旅費精算', 'salesforce'),
      design('d-cust', '顧客管理', 'salesforce'),
    ],
    systems: [app('y-trip', '出張申請アプリ', 'kintone', ['d-trip']), app('y-pay', '旅費精算アプリ', 'salesforce', ['d-pay'])],
  });
}

async function boot(t, { state = sampleState(), materials = fakeMaterials(), storage = null } = {}) {
  const a = bootApp({ localStorage: storage ? null : { [KEY]: JSON.stringify(state) }, storage, materialsAPI: materials ? materials.api : null });
  if (t) t.after(() => a.close());
  const api = await a.api();
  const $ = (sel) => a.document.querySelector(sel);
  const $$ = (sel) => [...a.document.querySelectorAll(sel)];
  const S = () => api.store.state;
  return {
    app: a, api, $, $$, S, materials,
    flows: () => plain(api.bizFlowsOf(S())),
    flow: (id) => plain(api.findBizFlow(S(), id)),
    toast: () => $('#toast').textContent,
    side: () => $('#sys-side').textContent,
    list: () => $('#sys-list').textContent.replace(/\s+/g, ''),
    node: (id) => $(`#sys-swim .mnode[data-node="w:${id}"]`),
    // 工程の src.id（元の MPD の箱の id）から工程を引く
    stepOf: (flowId, box) => plain(api.findBizFlow(S(), flowId).swimlane.steps.find((w) => w.src && w.src.id === box) || null),
    dialog: () => $('#dialog-root .modal'),
    ok: () => click($('#dialog-root [data-dlg="ok"]')),
    cancel: () => click($('#dialog-root [data-dlg="cancel"]')),
  };
}
// 最初の画面の［追加・取り込み ▾］を開き、「MPD から業務フロー図を追加する」を返す（ない時は null。v2.2.0 で左の一覧の下から移した）
const bizAddBtn = (b) => {
  if (!b.$('.home-add-pop')) click(b.$('.ui-top [data-action="home-add-menu"]'));
  return b.$('.home-add-pop [data-action="add-biz"]');
};
// MPD から業務フロー図を作る（最初の画面の「MPD から業務フロー図を追加する」を押す）。戻り値は作った業務フロー図の id
async function addFlow(b, state = MPD_V1, name = '出張申請の流れ.html') {
  b.materials.queue.push({ name, state });
  click(bizAddBtn(b));
  await waitFor(() => b.api.ui.view === 'system' && b.api.isBizFlowId(b.api.ui.systemId), { label: '業務フロー図の画面' });
  return b.api.ui.systemId;
}
// 工程を選んで、右のパネルの選ぶ欄（data-sw）を変える
function pickRef(b, stepId, sw, value) {
  b.api.selectStep(stepId);
  const el = b.$(`#sys-side select[data-sw="${sw}"]`);
  assert.ok(el, `右のパネルに ${sw} の欄がある`);
  setValue(el, value);
}

// ── 最初の画面と MPD からの作成 ──
test('最初の画面: 「＋ MPD から業務フロー図を追加する」は資料の窓口があるときだけ。押すと MPD を選び、工程・役割・矢印・src を取り込んだ業務フロー図を作って開く', async (t) => {
  const plainBoot = await boot(t, { materials: null });
  assert.equal(bizAddBtn(plainBoot), null, 'ブラウザで開いたとき（資料の窓口なし）は出さない');
  const b = await boot(t);
  assert.equal(bizAddBtn(b).querySelector('b').textContent, 'MPD から業務フロー図を追加する');
  assert.equal(b.$('.sys-list .sys-sec-box.biz'), null, '業務フロー図がないときは段を出さない');
  const id = await addFlow(b);
  assert.match(id, /^bf-/);
  assert.deepEqual(b.materials.calls.pick, [id], '新しい業務フロー図の id のフォルダに写してもらう');
  assert.deepEqual(b.materials.calls.plan, [{ systemId: id, file: 'm-1.html' }]);
  const f = b.flow(id);
  assert.equal(f.name, '出張申請の流れ', '名前は MPD の図の名前');
  assert.deepEqual(f.roles.map((r) => r.name), ['申請者', '上長', '経理']);
  assert.equal(f.swimlane.orientation, 'vertical', '図の向きは MPD の向き');
  assert.deepEqual(f.swimlane.steps.map((w) => [w.src.id, w.text, w.kind]), [
    ['e4', '開始', 'start'], ['e5', '出張を申請する', 'task'], ['e6', '出張申請システムに入力', 'input'], ['e7', '上長が承認する', 'task'],
    ['e8', '承認されたか', 'decision'], ['e9', '概算払いを処理する', 'task'], ['e10', '出張精算書', 'doc'], ['e11', '終了', 'end'],
  ]);
  assert.deepEqual(f.swimlane.steps[1].src, { id: 'e5', x: 60, y: 140, w: 120, h: 37, material: 'm-1', text: '出張を申請する', role: '申請者' }, 'src に元の箱・資料の行・取り込んだ時の文字と役割');
  assert.equal(f.swimlane.edges.length, 8);
  assert.equal(f.swimlane.edges.find((e) => e.label === '差し戻し').to, b.stepOf(id, 'e5').id);
  assert.deepEqual({ ...f.source, addedAt: '' }, { id: 'm-1', name: '出張申請の流れ.html', kind: 'bdm', size: 4096, addedAt: '', memo: '', file: 'm-1.html', keys: ['e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10', 'e11'] });
  // 業務フロー図の画面（たたき台 3）
  assert.equal(b.$('#sys-title').textContent, '出張申請の流れ（業務フロー図）');
  assert.equal(b.api.ui.sysPanel, 'swimlane');
  assert.deepEqual(b.$$('#sys-rail button').map((e) => e.title.split('\n')[0]), ['概要　名前と説明', '役割　3 つ', '業務フロー図　工程 8 つ', '元にした MPD　出張申請の流れ.html', '履歴　まだありません']);
  assert.match(b.list(), /リンク先まだリンク先がありません/);
  assert.deepEqual(b.$$('#toolbar > [role="group"]').map((e) => e.getAttribute('aria-label')).slice(-2), ['表示', 'MPD']);
  assert.equal(b.$('#sys-biz-reimport').disabled, false);
  assert.equal(b.$('#sys-biz-export').disabled, false);
  assert.equal(b.$('#toolbar [data-action="export"]'), null, 'アプリを出力するボタンは出さない');
  assert.equal(b.$$('#sys-swim .swim-inner .mnode.sw').length, 8);
  assert.match(b.toast(), /「出張申請の流れ\.html」から業務フロー図「出張申請の流れ」を作りました（工程 8 つ・矢印 8 本）/);
  // 最初の画面の段（たたき台 1）
  b.api.goHome();
  assert.equal(b.$('.sys-list .sys-sec-box.biz .sys-sec').textContent.replace(/\s+/g, ''), '▾業務業務フロー図1件');
  assert.deepEqual(b.$$('.sys-list .sys-item.biz').map((e) => e.textContent), ['出張申請の流れ工程 8 つ']);
  click(b.$('.sys-list .sys-sec-box.biz .fold'));
  assert.equal(b.$$('.sys-list .sys-item.biz').length, 0, '▾ で畳む');
  click(b.$('.sys-list .sys-sec-box.biz .fold'));
  click(b.$('.sys-list .sys-item.biz'));
  assert.equal(b.api.ui.systemId, id, '行を押すと業務フロー図の画面を開く');
});

test('MPD でないファイル・工程のない図は、業務フロー図を作らない。取りやめたときは何もしない', async (t) => {
  const b = await boot(t);
  b.materials.queue.push({ name: '出張規程.pdf', kind: 'pdf' });
  click(bizAddBtn(b));
  await waitFor(() => b.toast(), { label: 'お知らせ' });
  assert.match(b.toast(), /MPD ではありません/);
  b.materials.queue.push({ name: '空の図.html', state: { ...TRIP, nodes: [], edges: [] } });
  click(bizAddBtn(b));
  await waitFor(() => /工程がありません/.test(b.toast()), { label: '工程がない' });
  click(bizAddBtn(b));
  await ticks();
  assert.deepEqual(b.flows(), [], '業務フロー図は作らない');
  assert.equal(b.S().bizFlows, undefined, 'state に欄も付けない');
});

// ── 工程のリンク先 ──
test('リンク先: 右のパネルでシステム → アプリ → 画面設計 → 画面 → ステータスを選ぶ。工程の下に「システム › 画面設計 › 画面」を、システムの色で出す。左の一覧に「リンク先 N つ」', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const w = b.stepOf(id, 'e6');
  b.api.selectStep(w.id);
  assert.deepEqual(b.$$('#sys-side .biz-ref .field > span').map((e) => e.textContent), ['システム', 'アプリ', '画面設計', '画面', 'ステータス']);
  assert.deepEqual(b.$$('#sys-side select[data-sw="ref-target"] option').map((o) => o.textContent), ['（なし）', 'kintone', 'Salesforce', 'Claude で作るアプリ']);
  assert.equal(b.$('#sys-side [data-action="sys-ref-open"]').disabled, true, 'リンク先がないときは開けない');
  assert.equal(b.$('#sys-side [data-action="sys-biz-walk"]').disabled, true, '画面を選ぶまで操作確認は押せない');
  assert.match(b.side(), /元にした MPD の工程「出張申請システムに入力」（レーン「申請者」）と対応しています。/);
  pickRef(b, w.id, 'ref-target', 'kintone');
  assert.deepEqual(b.$$('#sys-side select[data-sw="ref-app"] option').map((o) => o.textContent), ['（なし）', '出張申請アプリ'], 'システムのアプリだけ');
  pickRef(b, w.id, 'ref-app', 'y-trip');
  assert.deepEqual(b.$$('#sys-side select[data-sw="ref-design"] option').map((o) => o.textContent), ['（なし）', '出張申請'], 'アプリの画面設計だけ');
  pickRef(b, w.id, 'ref-design', 'd-trip');
  pickRef(b, w.id, 'ref-screen', 's-in');
  pickRef(b, w.id, 'ref-state', 't-draft');
  assert.deepEqual(b.stepOf(id, 'e6').ref, { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: 's-in', stateId: 't-draft' });
  const tag = b.node(w.id).querySelector('.ref');
  assert.equal(tag.textContent, 'kintone › 出張申請 › 申請の入力');
  assert.match(tag.getAttribute('style'), /color:#15803d/, 'kintone は緑');
  assert.match(b.node(w.id).title, /リンク先: kintone › 出張申請 › 申請の入力/);
  assert.match(b.list(), /リンク先1つ出張申請kintone›出張申請アプリ/);
  // アプリだけを指す工程（Salesforce は青）と、画面設計だけを指す工程（システムは画面設計のシステム）
  const w2 = b.stepOf(id, 'e9');
  pickRef(b, w2.id, 'ref-app', 'y-pay');
  assert.deepEqual(b.stepOf(id, 'e9').ref, { target: 'salesforce', appId: 'y-pay', designId: null, screenId: null, stateId: null }, 'アプリを選ぶと、システムもそのアプリのシステム');
  assert.equal(b.node(w2.id).querySelector('.ref').textContent, 'Salesforce › 旅費精算アプリ');
  assert.match(b.node(w2.id).querySelector('.ref').getAttribute('style'), /color:#1d4ed8/, 'Salesforce は青');
  const w3 = b.stepOf(id, 'e11');
  pickRef(b, w3.id, 'ref-design', 'd-cust');
  assert.equal(b.node(w3.id).querySelector('.ref').textContent, 'Salesforce › 顧客管理');
  assert.match(b.list(), /リンク先3つ出張申請kintone›出張申請アプリ旅費精算アプリSalesforce顧客管理Salesforce/);
  // システムを選び直すと、入らないアプリ・画面設計は外す
  pickRef(b, w.id, 'ref-target', 'salesforce');
  assert.deepEqual(b.stepOf(id, 'e6').ref, { target: 'salesforce', designId: null, screenId: null, stateId: null });
  // 元に戻す（Ctrl+Z）で、選ぶ前に戻る
  b.api.runCommand('undo');
  assert.deepEqual(b.stepOf(id, 'e6').ref, { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: 's-in', stateId: 't-draft' });
});

test('［リンク先を開く］: 画面設計（選んだ画面）を開き、ツールバーの「業務フロー図へ戻る」で戻る。アプリだけならアプリの画面、システムだけならシステムの画面。左の一覧の行も開く', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const w = b.stepOf(id, 'e6');
  b.api.actions.updateStep(id, w.id, { ref: { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: 's-in' } });
  b.api.selectStep(w.id);
  click(b.$('#sys-side [data-action="sys-ref-open"]'));
  assert.equal(b.api.ui.view, 'editor');
  assert.deepEqual([b.api.ui.designId, b.api.ui.screenId], ['d-trip', 's-in']);
  assert.equal(b.$('#tb-home').textContent.replace(/\s+/g, ''), '業務フロー図へ戻る');
  assert.equal(b.$('#tb-home').title, '出張申請の流れの画面へ戻ります');
  b.api.runCommand('backToSystem');
  assert.deepEqual([b.api.ui.view, b.api.ui.systemId], ['system', id]);
  b.api.actions.updateStep(id, w.id, { ref: { appId: 'y-pay' } });
  b.api.openBizRef(b.flow(id), w.id);
  assert.deepEqual([b.api.ui.view, b.api.ui.systemId], ['system', 'y-pay'], 'アプリの画面');
  b.api.openSystem(id);
  b.api.actions.updateStep(id, w.id, { ref: { target: 'salesforce' } });
  b.api.openBizRef(b.flow(id), w.id);
  assert.equal(b.api.ui.systemId, 'rel:salesforce', 'システムの画面');
  b.api.openSystem(id);
  b.api.actions.updateStep(id, w.id, { ref: { designId: 'd-cust' } });
  click(b.$('#sys-list .biz-link[data-id="d-cust"]'));
  assert.deepEqual([b.api.ui.view, b.api.ui.designId], ['editor', 'd-cust'], '左の一覧のリンク先の行は、その画面設計を開く');
});

test('［▶ 操作確認］: リンク先の画面から操作確認モードを始める。終了すると、その画面設計の編集の画面（「業務フロー図へ戻る」で戻れる）', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const w = b.stepOf(id, 'e6');
  b.api.actions.updateStep(id, w.id, { ref: { designId: 'd-trip' } });
  b.api.selectStep(w.id);
  assert.equal(b.$('#sys-side [data-action="sys-biz-walk"]').disabled, true, '画面がないときは押せない');
  b.api.actions.updateStep(id, w.id, { ref: { designId: 'd-trip', screenId: 's-in' } });
  b.api.selectStep(w.id);
  const btn = b.$('#sys-side [data-action="sys-biz-walk"]');
  assert.equal(btn.disabled, false);
  assert.match(btn.title, /リンク先の画面「申請の入力」から、操作確認モードを始めます/);
  click(btn);
  // 操作確認モードの状態は、場所の欄（アプリの WALK_AT_KEYS）と戻り先（trail）だけを比べる（確かめた画面の記録 seen・倍率・ステータス・
  // 選んだ値・入力した値などの欄は比べない。欄が増えても壊れないように）
  const ws = plain(b.api.walkState());
  const at = Object.fromEntries(['page', 'target', 'appId', 'designId', 'screenId', 'trail'].filter((k) => ws[k] != null).map((k) => [k, ws[k]]));
  assert.deepEqual(at, { designId: 'd-trip', screenId: 's-in', trail: [] });
  assert.ok(b.$('#walk-root'));
  b.api.endWalkthrough();
  assert.deepEqual([b.api.ui.view, b.api.ui.designId, b.api.ui.editorFrom], ['editor', 'd-trip', id]);
});

// ── MPD の取り込み直し ──
// 業務フロー図を作り、工程 2 つにリンク先を付け、業務フロー図で工程を 1 つ追加して、概算払いを処理する → その工程 の矢印を付ける
async function linkedFlow(b) {
  const id = await addFlow(b);
  const S = () => b.api.store.state;
  const w5 = b.stepOf(id, 'e5');
  const w10 = b.stepOf(id, 'e10');
  b.api.actions.updateStep(id, w5.id, { ref: { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: 's-in' } });
  b.api.actions.updateStep(id, w10.id, { ref: { appId: 'y-pay', target: 'salesforce' } });
  const f = b.api.findBizFlow(S(), id);
  const mine = b.api.actions.addStep(id, { roleId: f.roles[2].id, kind: 'task', text: '旅費規程を見る' });
  b.api.actions.addEdge(id, b.stepOf(id, 'e9').id, mine);
  return { id, w5, w10, mine };
}
// 新しい版の MPD（mpdV2 に、申請者のレーンの 2 つの工程の並べ替えも足した物）
function mpdV2Reordered() {
  const s = mpdV2();
  const [a, c] = [s.nodes.find((n) => n.id === 'e5'), s.nodes.find((n) => n.id === 'e6')];
  [a.y, c.y] = [c.y, a.y];
  return s;
}

test('取り込み直し: 工程の追加・削除・名前の変更・並べ替えがあっても、工程の src で照合して、工程の id とリンク先を保つ。確認のウィンドウに照合の数。履歴に「MPD を取り込み直す前の状態」', async (t) => {
  const b = await boot(t);
  const { id, w5, w10, mine } = await linkedFlow(b);
  const before = b.flow(id);
  const ids0 = new Map(before.swimlane.steps.filter((w) => w.src).map((w) => [w.src.id, w.id]));
  b.materials.queue.push({ name: '出張申請の流れ（第 2 版）.html', state: mpdV2Reordered() });
  click(b.$('#toolbar [data-action="sys-biz-reimport"]'));
  await waitFor(() => b.dialog(), { label: '確認のウィンドウ' });
  assert.deepEqual(b.materials.calls.pick, [id, id], '同じ業務フロー図のフォルダに写す');
  assert.equal(b.$('#dialog-root .modal-title, #dialog-root h2').textContent, 'MPD を取り込み直しますか？');
  assert.deepEqual(b.$$('#dialog-root .biz-stats tr').map((tr) => tr.textContent.replace(/\s+/g, '')), [
    '照合できた工程（リンク先を残す）7つ', 'MPDで追加された工程（追加する）1つ', 'MPDにない工程（削除する）1つ（そのうちリンク先のある工程1つ）', 'この業務フロー図で追加した工程（残す）1つ',
  ]);
  assert.ok(b.$('#dialog-root [data-dlg="ok"]').classList.contains('danger'), 'リンク先のある工程が消えるときは危ない操作の色');
  b.ok();
  await waitFor(() => /取り込み直しました/.test(b.toast()), { label: 'お知らせ' });
  const f = b.flow(id);
  for (const box of ['e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e11']) assert.equal(b.stepOf(id, box).id, ids0.get(box), `${box} の工程の id を保つ`);
  assert.equal(b.stepOf(id, 'e5').text, '出張の申請書を書く', 'MPD で変えた名前');
  assert.deepEqual(b.stepOf(id, 'e5').ref, { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: 's-in', stateId: null }, 'リンク先を保つ');
  assert.ok(b.stepOf(id, 'e6').col < b.stepOf(id, 'e5').col, '並べ替えた順（列）は MPD のもの');
  assert.equal(f.swimlane.steps.some((w) => w.id === w10.id), false, 'MPD で削除した工程は削除する');
  assert.equal(b.stepOf(id, 'e30').text, '旅費を振り込む', 'MPD で追加した工程を追加する');
  assert.equal(f.swimlane.steps.find((w) => w.id === mine).text, '旅費規程を見る', '業務フロー図で追加した工程は残す');
  assert.ok(f.swimlane.edges.some((e) => e.from === b.stepOf(id, 'e9').id && e.to === mine), '業務フロー図で追加した工程の矢印も残す');
  assert.deepEqual(f.source.keys, ['e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e11', 'e30']);
  assert.equal(f.source.name, '出張申請の流れ（第 2 版）.html');
  assert.equal(b.stepOf(id, 'e5').src.material, f.source.id, 'src の資料の行は新しい MPD');
  assert.deepEqual(f.revisions.map((r) => [r.kind, r.note]), [['import', '「出張申請の流れ.html」から取り込んだ中身']]);
  assert.equal(f.revisions[0].snapshot.swimlane.steps.length, 9);
  assert.match(b.toast(), /照合 7・追加 1・削除 1・残した工程 1/);
  b.api.openSystemPanel('history');
  assert.match(b.$('#sys-view').textContent, /MPD を取り込み直す前の状態/);
  assert.match(b.$('#sys-rail button[data-panel="history"]').title, /^履歴　1 件\n/);
  // 元に戻す（Ctrl+Z）1 回で、中身と元にした MPD が戻る
  b.api.runCommand('undo');
  assert.deepEqual(b.flow(id), before);
});

test('取り込み直し: 確認のウィンドウでキャンセルすると変えない。同じ中身の MPD は、元にした MPD だけを置き換える。文字も役割も変わった箱は、別の工程として扱う', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const before = b.flow(id);
  b.materials.queue.push({ name: '第 2 版.html', state: mpdV2() });
  click(b.$('#toolbar [data-action="sys-biz-reimport"]'));
  await waitFor(() => b.dialog(), { label: '確認のウィンドウ' });
  b.cancel();
  await ticks();
  assert.deepEqual(b.flow(id), before, 'キャンセルでは変わらない');
  b.materials.queue.push({ name: '同じ図.html', state: MPD_V1 });
  click(b.$('#toolbar [data-action="sys-biz-reimport"]'));
  await waitFor(() => b.dialog(), { label: '確認のウィンドウ' });
  assert.equal(b.$('#dialog-root [data-dlg="ok"]').classList.contains('danger'), false);
  b.ok();
  await waitFor(() => /同じ中身/.test(b.toast()), { label: 'お知らせ' });
  const noMat = (f) => f.swimlane.steps.map((w) => ({ ...w, src: { ...w.src, material: null } }));
  assert.deepEqual(noMat(b.flow(id)), noMat(before), '工程は変わらない（src の資料の行だけ新しい MPD）');
  assert.equal(b.flow(id).source.name, '同じ図.html');
  assert.equal(b.flow(id).revisions.length, 0, '中身が変わらないときは履歴の行を残さない');
  // 別の図（同じ箱の id で、文字も役割も違う）
  const other = JSON.parse(JSON.stringify(MPD_V1));
  other.nodes.find((n) => n.id === 'e7').text = '経理が確かめる';
  other.nodes.find((n) => n.id === 'e7').lid = 'e3';
  other.nodes.find((n) => n.id === 'e7').x = 520;
  const w7 = b.stepOf(id, 'e7').id;
  const st = b.api.bizReimport(b.api.findBizFlow(b.S(), id), bdmPlan(other), 'm-x').stats;
  assert.deepEqual(plain(st), { matched: 7, added: 1, removed: 1, removedLinked: 0, kept: 0 });
  b.materials.queue.push({ name: '別の図.html', state: other });
  click(b.$('#toolbar [data-action="sys-biz-reimport"]'));
  await waitFor(() => b.dialog(), { label: '確認のウィンドウ' });
  b.ok();
  await waitFor(() => /取り込み直しました/.test(b.toast()), { label: 'お知らせ' });
  assert.notEqual(b.stepOf(id, 'e7').id, w7, '文字も役割も違う箱は、新しい工程');
});

// ── MPD への出力 ──
test('MPD に出力: 元にした MPD を元にし、対応しないシェイプ・グループ枠・補足を残し、業務フロー図で削除した工程のシェイプは外す。追加した工程は新しいシェイプ', async (t) => {
  const b = await boot(t);
  const { id, w10 } = await linkedFlow(b);
  b.api.actions.deleteStep(id, w10.id);
  click(b.$('#toolbar [data-action="sys-biz-export"]'));
  await waitFor(() => /MPD に出力しました/.test(b.toast()), { label: 'お知らせ' });
  assert.equal(b.toast(), 'MPD に出力しました（C:\\出力\\出張申請の流れ.html）。');
  const req = b.materials.calls.export[0];
  assert.equal(req.systemId, id);
  assert.equal(req.file, 'm-1.html');
  assert.equal(req.name, '出張申請の流れ.html');
  assert.equal(req.plan.keepOriginal, true);
  assert.deepEqual(req.plan.dropBoxes, ['e10'], '業務フロー図で削除した工程のシェイプ');
  assert.deepEqual(req.plan.steps.map((s) => s.box), ['e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e11', null]);
  const st = extractBdmState(b.materials.calls.lastHtml);
  const ids = st.nodes.map((n) => n.id);
  for (const keep of ['e20', 'e21']) assert.ok(ids.includes(keep), `${keep}（グループ枠・補足）は残す`);
  assert.equal(ids.includes('e10'), false, '削除した工程のシェイプは外す');
  assert.ok(st.edges.some((e) => e.id === 'e22'), '補足の矢印も残す');
  assert.ok(st.nodes.some((n) => n.text === '旅費規程を見る'), '業務フロー図で追加した工程');
  assert.equal(st.diagramName, '出張申請の流れ');
  // 元にした MPD がない・資料の窓口に出力がないときは出力しない
  const s2 = b.api.findBizFlow(b.S(), id);
  b.api.store.commit(() => { s2.source = null; });
  await b.api.exportBizFlowToMpd(id);
  assert.equal(b.toast(), '元にした MPD がないので、MPD に出力できません。');
  assert.equal(b.materials.calls.export.length, 1);
});

// ── 出力と取り込み直しの繰り返し・履歴から戻した後の出力（v2.0.0 #v2-5。検査で見つかった直し）──
// ［MPD に出力する］を押し、出力した MPD の図の中身を返す
async function exportNow(b) {
  const k = b.materials.calls.export.length;
  b.$('#toast').textContent = '';
  click(b.$('#toolbar [data-action="sys-biz-export"]'));
  await waitFor(() => b.materials.calls.export.length === k + 1 && /MPD に出力しました/.test(b.toast()), { label: '出力' });
  return extractBdmState(b.materials.calls.lastHtml);
}
// ［MPD を取り込み直す］で st を選び、確認のウィンドウの［MPD を取り込み直す］を押す。戻り値は確認のウィンドウの数の行
async function reimportNow(b, st, name) {
  b.materials.queue.push({ name, state: st });
  b.$('#toast').textContent = '';
  click(b.$('#toolbar [data-action="sys-biz-reimport"]'));
  await waitFor(() => b.dialog(), { label: '確認のウィンドウ' });
  const rows = b.$$('#dialog-root .biz-stats tr').map((tr) => tr.textContent.replace(/\s+/g, ''));
  b.ok();
  await waitFor(() => /取り込み直しました|同じ中身/.test(b.toast()), { label: 'お知らせ' });
  return rows;
}
const statsOf = (b, id, st) => plain(b.api.bizReimport(b.api.findBizFlow(b.S(), id), bdmPlan(st), 'm-x').stats);

test('出力した MPD を取り込み直す: 業務フロー図で追加した工程は、文字と役割の名前で照合し、重ならない。出力と取り込み直しを繰り返しても、工程とシェイプは増えない', async (t) => {
  const b = await boot(t);
  const { id, mine } = await linkedFlow(b);
  b.api.actions.updateStep(id, mine, { ref: { appId: 'y-pay', target: 'salesforce' } });
  const edges0 = b.flow(id).swimlane.edges.length;
  const st1 = await exportNow(b);
  const shape1 = st1.nodes.find((n) => n.text === '旅費規程を見る');
  assert.ok(shape1, '業務フロー図で追加した工程は、新しいシェイプ');
  assert.deepEqual(statsOf(b, id, st1), { matched: 9, added: 0, removed: 0, removedLinked: 0, kept: 0 });
  assert.deepEqual((await reimportNow(b, st1, '出力した図.html'))[0], '照合できた工程（リンク先を残す）9つ');
  const after1 = b.flow(id);
  assert.equal(after1.swimlane.steps.length, 9, '「旅費規程を見る」は 1 つのまま');
  const w = after1.swimlane.steps.find((x) => x.id === mine);
  assert.equal(w.src.id, shape1.id, '照合した工程は、出力したシェイプと対応する');
  assert.deepEqual(w.ref, { appId: 'y-pay', target: 'salesforce', designId: null, screenId: null, stateId: null }, 'リンク先を保つ');
  assert.equal(after1.swimlane.edges.length, edges0, '矢印も重ならない');
  // 2 回目の出力は、すべての工程が元にした MPD のシェイプを使い、シェイプは増えない。取り込み直しても工程は増えない
  const st2 = await exportNow(b);
  assert.ok(b.materials.calls.export[1].plan.steps.every((s) => s.box), 'どの工程も、元にした MPD のシェイプを使う');
  assert.deepEqual(b.materials.calls.export[1].plan.dropBoxes, []);
  assert.equal(st2.nodes.length, st1.nodes.length, 'シェイプの数は同じ');
  assert.equal(st2.nodes.filter((n) => n.text === '旅費規程を見る').length, 1);
  assert.deepEqual(statsOf(b, id, st2), { matched: 9, added: 0, removed: 0, removedLinked: 0, kept: 0 });
  await reimportNow(b, st2, '出力した図（2 回目）.html');
  const after2 = b.flow(id);
  assert.deepEqual(after2.swimlane.steps.map((x) => x.id), after1.swimlane.steps.map((x) => x.id), '工程の id を保つ');
  assert.equal(after2.swimlane.edges.length, edges0);
  const st3 = await exportNow(b);
  assert.equal(st3.nodes.length, st1.nodes.length, '3 回目の出力でもシェイプの数は同じ');
});

test('出力した MPD のシェイプの並びを入れ替えて取り込み直しても、同じ役割にある同じ文字の工程は列の順に照合し、リンク先は入れ替わらない', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const boss = b.flow(id).roles.find((r) => r.name === '上長').id;
  const first = b.api.actions.addStep(id, { roleId: boss, kind: 'task', text: '内容を確認する', col: 1, ref: { designId: 'd-trip' } });
  const second = b.api.actions.addStep(id, { roleId: boss, kind: 'task', text: '内容を確認する', col: 6, ref: { designId: 'd-pay' } });
  const st = await exportNow(b);
  const shapes = st.nodes.filter((n) => n.text === '内容を確認する');
  assert.equal(shapes.length, 2);
  const [upper, lower] = [...shapes].sort((x, y) => x.y - y.y); // 縦向きの図なので、上のシェイプが前の列
  // 2 つのシェイプの並び（nodes の順）だけを入れ替える（位置と id は変えない。前面・背面へ動かした時と同じ）
  const [i, j] = shapes.map((n) => st.nodes.indexOf(n));
  [st.nodes[i], st.nodes[j]] = [st.nodes[j], st.nodes[i]];
  assert.deepEqual(statsOf(b, id, st), { matched: 10, added: 0, removed: 0, removedLinked: 0, kept: 0 });
  await reimportNow(b, st, '並びを入れ替えた図.html');
  const stepOfId = (x) => b.flow(id).swimlane.steps.find((w) => w.id === x);
  assert.equal(stepOfId(first).src.id, upper.id, '前の列の工程は、上のシェイプと対応する');
  assert.equal(stepOfId(second).src.id, lower.id, '後の列の工程は、下のシェイプと対応する');
  assert.equal(stepOfId(first).ref.designId, 'd-trip', 'リンク先は入れ替わらない');
  assert.equal(stepOfId(second).ref.designId, 'd-pay');
  assert.ok(stepOfId(first).col < stepOfId(second).col);
  // 照合の組み方（bizPairByCol）: 数が同じなら列の順、数が違うなら列が近い組から
  const pair = (ps, ws) => plain(b.api.bizPairByCol(ps, ws.map((col, k) => ({ id: `w${k}`, col }))).map(([n, w]) => [n, w.id]));
  assert.deepEqual(pair([{ i: 0, col: 6 }, { i: 1, col: 1 }], [1, 6]), [[1, 'w0'], [0, 'w1']]);
  assert.deepEqual(pair([{ i: 0, col: 2 }, { i: 1, col: 3 }], [3, 4]), [[0, 'w0'], [1, 'w1']], '列がずれていても順に組にする');
  assert.deepEqual(pair([{ i: 0, col: 5 }], [1, 6]), [[0, 'w1']], '数が違う時は列が近い工程');
});

test('出力と取り込み直しの往復で、業務フロー図で書いた工程のメモを残す（MPD から読んだメモが空の時）。MPD にメモがある時は MPD のメモにする', async (t) => {
  const b = await boot(t);
  const { id, mine } = await linkedFlow(b);
  const w8 = b.stepOf(id, 'e8').id;
  const w7 = b.stepOf(id, 'e7').id;
  b.api.actions.updateStep(id, mine, { memo: '規程の第 3 条' });
  b.api.actions.updateStep(id, w8, { memo: '差し戻しの基準' });
  b.api.actions.updateStep(id, w7, { memo: '上長のメモ' });
  const st = await exportNow(b);
  await reimportNow(b, st, '出力した図.html');
  const memoOf = (x) => b.flow(id).swimlane.steps.find((w) => w.id === x).memo;
  assert.equal(memoOf(mine), '規程の第 3 条', '業務フロー図で追加した工程のメモ');
  assert.equal(memoOf(w8), '差し戻しの基準', 'MPD から取り込んだ工程でも、MPD のメモが空なら残す');
  // MPD にメモがある工程（e7 は補足とつながっている）は、MPD のメモにする
  await reimportNow(b, MPD_V1, '出張申請の流れ.html');
  assert.match(memoOf(w7), /補足: 旅費規程を確認する/);
});

test('履歴から戻した後の出力:今の元にした MPD にあるシェイプを使う（MPD を取り込み直す前の状態・AI が変更する前の状態のどちらに戻しても）。出力した MPD を取り込み直すと、全部の工程を照合する', async (t) => {
  const b = await boot(t);
  const { id } = await linkedFlow(b);
  const r = await b.api.aiDispatch('set_business_flow', { flow: id, links: [{ step: '上長が承認する', ref: { app: '出張申請アプリ' } }] }, { session: 's-1', client: 'claude-code' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  await reimportNow(b, mpdV2Reordered(), '出張申請の流れ（第 2 版）.html');
  const rowOf = (kind) => b.flow(id).revisions.find((x) => x.kind === kind).id;
  for (const kind of ['import', 'ai']) {
    assert.equal(b.api.actions.restoreBizFlowRevision(id, rowOf(kind)), true, `${kind} の行に戻す`);
    const f = b.flow(id);
    assert.equal(f.source.name, '出張申請の流れ（第 2 版）.html', '元にした MPD は新しい版のまま');
    const st = await exportNow(b);
    const req = b.materials.calls.export.at(-1);
    const box = new Map(f.swimlane.steps.map((w) => [w.text, req.plan.steps.find((s) => s.key === w.id).box]));
    for (const text of ['開始', '出張を申請する', '出張申請システムに入力', '上長が承認する', '承認されたか', '概算払いを処理する', '終了']) {
      assert.ok(box.get(text), `${kind}: 「${text}」は新しい版の MPD のシェイプを使う`);
    }
    assert.equal(box.get('出張精算書'), null, `${kind}: 新しい版の MPD にないシェイプの工程は、新しいシェイプ`);
    assert.deepEqual(req.plan.dropBoxes, ['e30'], `${kind}: 戻した中身にない工程のシェイプだけを外す`);
    assert.deepEqual(statsOf(b, id, st), { matched: 9, added: 0, removed: 0, removedLinked: 0, kept: 0 }, `${kind}: 出力した MPD を取り込み直すと、全部の工程を照合する`);
  }
  // 右のパネルの「元にした MPD の工程」も、今の元にした MPD にシェイプがあるかで書く
  b.api.openSystemPanel('swimlane');
  b.api.selectStep(b.flow(id).swimlane.steps.find((w) => w.text === '出張精算書').id);
  assert.match(b.side(), /今の元にした MPD にはこのシェイプがないため、MPD に出力すると新しいシェイプにします/);
  b.api.selectStep(b.flow(id).swimlane.steps.find((w) => w.text === '開始').id);
  assert.match(b.side(), /「開始」（レーン「申請者」）と対応しています。/);
});

test('リンク先のアプリを後からほかのシステムへ移すと、工程の札・左の一覧・右のパネルのシステムは、アプリの今のシステムにする', async (t) => {
  const b = await boot(t);
  const { id, w5 } = await linkedFlow(b);
  b.api.openSystemPanel('swimlane');
  assert.match(b.node(w5.id).textContent, /kintone › 出張申請 › 申請の入力/);
  b.api.actions.updateSystem('y-trip', { target: 'salesforce' });
  b.api.openSystem(id);
  b.api.openSystemPanel('swimlane');
  assert.match(b.node(w5.id).textContent, /Salesforce › 出張申請 › 申請の入力/, '工程の札');
  assert.match(b.list(), /出張申請Salesforce›出張申請アプリ/, '左の一覧');
  b.api.selectStep(w5.id);
  assert.equal(b.$('#sys-side select[data-sw="ref-target"]').value, 'salesforce', '右のパネルのシステム');
  assert.equal(b.$('#sys-side select[data-sw="ref-app"]').value, 'y-trip', 'アプリはそのまま選べる');
  const g = await b.api.aiDispatch('get_business_flow', { flow: id }, { session: 's-1', client: 'claude-code' });
  assert.equal(plain(g).result.steps.find((w) => w.id === w5.id).ref.target, 'Salesforce', 'AI の返事も同じ');
});

test('業務フロー図の画面の文言: ツールバーの拡大・縮小・全体を表示と、役割のレーンの欄の説明は「業務フロー図」と書く。アプリ相関図は「アプリ相関図」、アプリは今のまま', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const titles = () => ['zoom-in', 'zoom-out', 'zoom-fit'].map((a) => b.$(`#toolbar [data-action="${a}"]`).title);
  assert.deepEqual(titles(), ['業務フロー図を拡大（Ctrl+＋）', '業務フロー図を縮小（Ctrl+－）', '業務フロー図の全体（幅と高さ）が、表示領域に収まる倍率にします']);
  b.api.openSystemPanel('roles');
  assert.ok(b.$$('#sys-view .sys-lanew').every((el) => /業務フロー図では、レーンの境目をドラッグしても変えられます/.test(el.title)));
  b.api.openSystem(b.api.relationId('kintone'));
  assert.deepEqual(titles(), ['アプリ相関図を拡大（Ctrl+＋）', 'アプリ相関図を縮小（Ctrl+－）', 'アプリ相関図の幅を、表示領域の幅に合わせます']);
  b.api.openSystem('y-trip');
  assert.deepEqual(titles(), ['スイムレーン図を拡大（Ctrl+＋）', 'スイムレーン図を縮小（Ctrl+－）', 'スイムレーン図の幅を、スイムレーン図を出す所の幅に合わせます']);
  b.api.goHome();
  assert.match(b.$('.home-note').textContent, /業務フロー図を押すと、複数のシステムにまたがる業務の流れの図を開きます。/);
  assert.ok(id);
});

// ── 画面設計の側の一覧 ──
test('編集の画面: 右のパネルの「業務フロー図の工程」に、その画面設計をリンク先にしている工程を出す（開いている画面の工程は太い枠）。押すと業務フロー図のその工程を開く', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  const [w6, w9] = [b.stepOf(id, 'e6'), b.stepOf(id, 'e9')];
  b.api.actions.updateStep(id, w6.id, { ref: { designId: 'd-trip', screenId: 's-in' } });
  b.api.actions.updateStep(id, w9.id, { ref: { designId: 'd-trip' } });
  b.api.openDesign('d-pay');
  assert.equal(b.$('#side-settings .biz-uses'), null, 'リンク先にしている工程がない画面設計には出さない');
  b.api.openDesign('d-trip');
  b.api.openScreen('s-in');
  assert.equal(b.$('#side-settings .biz-uses .panel-title').textContent, '業務フロー図の工程 2 つ');
  assert.deepEqual(b.$$('#side-settings .biz-use').map((e) => [e.querySelector('b').textContent, e.querySelector('small').textContent, e.classList.contains('here')]), [
    ['出張申請システムに入力', '出張申請の流れ › 申請の入力', true], ['概算払いを処理する', '出張申請の流れ', false],
  ]);
  click(b.$$('#side-settings .biz-use')[1]);
  assert.deepEqual([b.api.ui.view, b.api.ui.systemId, b.api.ui.sysPanel], ['system', id, 'swimlane']);
  assert.deepEqual(plain(b.api.ui.stepSels), [w9.id], 'その工程を選ぶ');
  assert.ok(b.node(w9.id).classList.contains('sel'));
});

// ── 保存と読み直し・データの形 ──
test('保存と読み直し: state.bizFlows に保存し、読み直しても同じ（データの形の版は 4 のまま）。知らない欄は残し、形の違う欄は直す。起動時の掃除で元にした MPD を残す', async (t) => {
  const b = await boot(t);
  const { id } = await linkedFlow(b);
  const saved = JSON.parse(b.app.window.localStorage.getItem(KEY));
  assert.equal(saved.schemaVersion, 4);
  assert.equal(saved.bizFlows.length, 1);
  saved.bizFlows[0].futureField = { x: 1 };
  saved.bizFlows.push({ id: 'oops', name: '  ', source: { name: 'a.html' }, swimlane: { steps: [{ id: 'w-x', roleId: 'l-x', kind: 'odd', text: 'x', ref: { target: '', appId: 3 } }] } });
  const b2 = await boot(t, { state: saved });
  const flows = b2.flows();
  assert.deepEqual({ ...flows[0], futureField: undefined }, { ...b.flow(id), futureField: undefined }, '読み直しても同じ');
  assert.deepEqual(flows[0].futureField, { x: 1 }, '知らない欄は残す');
  assert.match(flows[1].id, /^bf-/, 'bf- でない id は新しい id');
  assert.equal(flows[1].name, '名前なし');
  assert.equal(flows[1].source, null, 'ファイルの名前のない元にした MPD は null');
  assert.deepEqual(flows[1].swimlane.steps[0].ref, { designId: null, screenId: null, stateId: null }, '空のシステム・文字でないアプリは欄を外す');
  assert.equal(flows[1].swimlane.steps[0].kind, 'task');
  await waitFor(() => b2.materials.calls.sweep.length, { label: '起動時の掃除' });
  assert.deepEqual(b2.materials.calls.sweep[0][id], ['m-1.html'], '元にした MPD のファイルは残す');
  assert.deepEqual(b2.materials.calls.sweep[0][flows[1].id], []);
  // 業務フロー図のない保存データは、欄を付けないまま
  const b3 = await boot(t);
  assert.equal('bizFlows' in b3.S(), false);
});

test('画面設計とアプリを完全に削除すると、業務フロー図の工程のリンク先から外す（工程は残す）。画面を削除すると、その画面だけ外す', async (t) => {
  const b = await boot(t);
  const { id, w5, w10 } = await linkedFlow(b);
  b.api.actions.deleteScreen('d-trip', 's-in');
  assert.deepEqual(b.stepOf(id, 'e5').ref, { target: 'kintone', appId: 'y-trip', designId: 'd-trip', screenId: null, stateId: null });
  b.api.actions.trashDesign('d-trip');
  b.api.actions.deleteDesignForever('d-trip');
  assert.deepEqual(b.stepOf(id, 'e5').ref, { target: 'kintone', appId: 'y-trip', designId: null, screenId: null, stateId: null });
  b.api.actions.trashSystem('y-pay');
  b.api.actions.deleteSystemForever('y-pay');
  assert.deepEqual(b.flow(id).swimlane.steps.find((w) => w.id === w10.id).ref, { target: 'salesforce', designId: null, screenId: null, stateId: null });
  assert.equal(b.flow(id).swimlane.steps.find((w) => w.id === w5.id).text, '出張を申請する', '工程は残す');
});

// ── ごみ箱 ──
test('ごみ箱: 概要の「この業務フロー図を削除する（ごみ箱へ移す）」で最初の画面へ。ごみ箱の「業務フロー図」から戻す・完全に削除する（元にした MPD のコピーも消す）', async (t) => {
  const b = await boot(t);
  const id = await addFlow(b);
  b.api.openSystemPanel('overview');
  click(b.$('#sys-view [data-action="sys-biz-trash"]'));
  assert.equal(b.api.ui.view, 'home');
  assert.equal(b.$$('.sys-list .sys-item.biz').length, 0);
  assert.match(b.toast(), /「出張申請の流れ」をごみ箱へ移しました/);
  click(b.$('#home-trash [data-action="toggle-trash"]'));
  assert.equal(b.$('#home-trash .trash-toggle').textContent, '▾ ごみ箱（1）');
  assert.deepEqual(b.$$('#home-trash .trash-sub').map((e) => e.textContent), ['業務フロー図', '画面設計']);
  click(b.$('#home-trash [data-action="restore-biz"]'));
  assert.equal(b.flow(id).trashedAt, null);
  assert.equal(b.$$('.sys-list .sys-item.biz').length, 1);
  b.api.actions.trashBizFlow(id);
  click(b.$('#home-trash [data-action="delete-biz-forever"]'));
  await waitFor(() => b.dialog(), { label: '確認のウィンドウ' });
  assert.match(b.dialog().textContent, /元にした MPD のコピーも消えます（元のファイルは消えません）/);
  b.ok();
  await waitFor(() => b.materials.calls.remove.length, { label: 'コピーを消す' });
  assert.deepEqual(b.materials.calls.remove, [id]);
  assert.deepEqual(b.flows(), []);
  assert.equal(b.api.store.canUndo(), false, '完全な削除は元に戻せない');
});

test('名前で探す: 名前の当たる業務フロー図だけを出す。アプリにも当たらないときも、業務フロー図が当たれば段を出す', async (t) => {
  const b = await boot(t);
  await addFlow(b);
  b.api.goHome();
  const search = b.$('#home-search');
  setValue(search, '出張申請の流れ', 'input');
  await ticks();
  assert.deepEqual(b.$$('.sys-list .sys-item.biz').map((e) => e.querySelector('.nm').textContent), ['出張申請の流れ']);
  setValue(b.$('#home-search'), '在庫', 'input');
  await ticks();
  assert.equal(b.$$('.sys-list .sys-item.biz').length, 0);
});
