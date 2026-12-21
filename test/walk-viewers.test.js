'use strict';
// 表示対象と閲覧者（2026-12-17。統括役の依頼）: アイテムに表示対象（viewers: 役割の名前の並び。空なら全員）を持てるようにし、
// 操作確認モードの帯の「閲覧者」で選んだ役割に合わないアイテムを、操作確認モードで表示しない。編集の画面では全部表示し、札を付ける。
//   1. 編集の画面の札・右のパネルの表示対象の欄・設定一覧の文
//   2. 操作確認モードの帯の「閲覧者」（初めは全員。選んだ役割に合わないアイテムを表示しない。画面を移っても変えない）
//   3. AI の edit_parts（viewers）・get_screen・check_walkthrough（全部のアイテムで数える）・操作確認用 HTML の役割
// 画面設計の名前と値は架空の業務（経費申請・担当者・課長）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const screen = (id, name, kind, parts = []) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const button = (id, label, y, extra = {}) => ({ id, type: 'button', x: 40, y, w: 160, h: 40, no: null, label, props: { style: 'normal', action: '', to: 'screen', designId: '', screenId: 's-det', url: '' }, ...extra });

// 経費申請（kintone。アプリ 経費精算〔役割 担当者・課長〕に入れる）: 一覧の画面に［詳細を見る］（全員）と［承認する］（課長だけ）と［差し戻す］（課長だけ。移動先なし）
function state({ roleName = '課長' } = {}) {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} },
    systems: [{
      id: 'y-exp', name: '経費精算', target: 'kintone', description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds: ['d-exp'],
      roles: [{ id: 'l-1', name: '担当者', memo: '' }, { id: 'l-2', name: roleName, memo: '' }], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [],
    }],
    designs: [{
      id: 'd-exp', name: '経費申請', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
      screens: [
        screen('s-list', '申請の一覧', 'list', [
          button('p-open', '詳細を見る', 120, { no: 1 }),
          button('p-ok', '承認する', 180, { viewers: [roleName] }),
          button('p-back', '差し戻す', 240, { viewers: [roleName], props: { style: 'normal', action: '' } }),
        ]),
        screen('s-det', '申請の詳細', 'detail', [button('p-ok2', '承認する', 120, { viewers: [roleName] })]),
      ],
      mapPos: {}, processPos: {}, flowPos: {},
    }],
  });
}
async function boot(t, opts = {}) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state(opts)) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const partOf = (api, sid, pid) => plain(api.store.state.designs[0].screens.find((s) => s.id === sid).parts.find((p) => p.id === pid));
const shownIds = (a) => [...a.document.querySelectorAll('#wk-stage .part[data-part-id]')].map((e) => e.dataset.partId);
const pickViewer = (a, v) => {
  const sel = a.document.querySelector('#wk-band [data-walk-viewer]');
  assert.ok(sel, '帯に閲覧者の選択欄がある');
  sel.value = v;
  sel.dispatchEvent(new a.window.Event('change', { bubbles: true }));
};

test('編集の画面: 表示対象のあるアイテムに札を付ける。右のパネルで役割を選び、設定一覧の文に表示する', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-exp');
  api.openScreen('s-list');
  const badge = (pid) => a.document.querySelector(`#stage .screen .part[data-part-id="${pid}"] .vw-badge`);
  assert.equal(badge('p-ok').textContent, '表示対象：課長');
  assert.equal(badge('p-open'), null, '表示対象のないアイテムには札を付けない');
  api.selectPart('p-open');
  const boxes = () => [...a.document.querySelectorAll('#side-settings [data-vw]')];
  assert.deepEqual(boxes().map((x) => x.value), ['担当者', '課長'], 'アプリの役割を並べる');
  assert.ok(boxes().every((x) => !x.checked));
  const check = (name, on) => { const x = boxes().find((b) => b.value === name); x.checked = on; x.dispatchEvent(new a.window.Event('change', { bubbles: true })); };
  check('担当者', true);
  assert.deepEqual(partOf(api, 's-list', 'p-open').viewers, ['担当者']);
  assert.match(a.document.querySelector('#side-settings #pf-out').textContent, /表示対象＝担当者/);
  check('課長', true);
  assert.deepEqual(partOf(api, 's-list', 'p-open').viewers, ['担当者', '課長']);
  check('担当者', false);
  check('課長', false);
  assert.equal(partOf(api, 's-list', 'p-open').viewers, undefined, 'どれも選ばない時は欄を消す（全員）');
});

test('操作確認モード: 閲覧者は初めは全員。選んだ役割に合わないアイテムを表示しない。画面を移っても選んだ閲覧者のまま', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-exp');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  const sel = a.document.querySelector('#wk-band [data-walk-viewer]');
  assert.deepEqual([...sel.options].map((o) => o.textContent), ['全員', '担当者', '課長']);
  assert.equal(sel.value, '');
  assert.deepEqual(shownIds(a), ['p-open', 'p-ok', 'p-back'], '全員の時は全部表示する');
  pickViewer(a, '担当者');
  await settle();
  assert.deepEqual(shownIds(a), ['p-open'], '課長だけのアイテムを表示しない');
  pickViewer(a, '課長');
  await settle();
  assert.deepEqual(shownIds(a), ['p-open', 'p-ok', 'p-back']);
  pickViewer(a, '担当者');
  await settle();
  click(a.document.querySelector('#wk-stage .part[data-part-id="p-open"]'));
  await settle();
  assert.equal(a.document.querySelector('#wk-band [data-walk-viewer]').value, '担当者', '画面を移っても変えない');
  assert.deepEqual(shownIds(a), [], '詳細の画面の［承認する］も表示しない');
  click(a.document.querySelector('#wk-band [data-walk="back"]'));
  await settle();
  assert.deepEqual(shownIds(a), ['p-open'], '［← 戻る］でも閲覧者を変えない');
  api.runCommand('endWalkthrough');
  assert.ok(a.document.querySelector('#stage .screen .part[data-part-id="p-ok"]'), '編集の画面では全部表示する');
});

test('AI: edit_parts の viewers で表示対象を書き、get_screen で読む。check_walkthrough は全部のアイテムで数える', async (t) => {
  const { api } = await boot(t);
  const edit = (viewers) => call(api, 'edit_parts', { design: '経費申請', screen: '申請の一覧', ops: [{ op: 'update', part: 'p-open', viewers }] });
  ok(await edit(['担当者', ' 担当者 ', '']));
  assert.deepEqual(partOf(api, 's-list', 'p-open').viewers, ['担当者'], '空白を除き、同じ名前を 1 つにする');
  const sc = ok(await call(api, 'get_screen', { design: '経費申請', screen: '申請の一覧' }));
  assert.deepEqual(sc.parts.find((p) => p.id === 'p-open').viewers, ['担当者']);
  assert.match(sc.parts.find((p) => p.id === 'p-open').setting, /表示対象＝担当者/);
  ok(await edit(null));
  assert.equal(partOf(api, 's-list', 'p-open').viewers, undefined);
  assert.equal((await edit('課長')).ok, false, '並びでない値は断る');
  const r = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  assert.ok(r.deadEnds.some((x) => x.item && x.item.id === 'p-back'), '表示対象のあるアイテムも数える');
});

test('操作確認用 HTML: アプリの役割は入れず、帯の閲覧者は表示対象の名前から選べる', async (t) => {
  const { api } = await boot(t);
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  assert.equal(plain(api.walkPayload(api.store.state, 'kintone')).data.systems[0].roles, undefined);
  const b = bootApp({ html, url: 'https://localhost/vendor/kintone_walk.html' });
  t.after(() => b.close());
  const vapi = await b.api();
  await settle();
  vapi.walkGoTo({ designId: 'd-exp', screenId: 's-list' });
  await settle();
  const sel = b.document.querySelector('#wk-band [data-walk-viewer]');
  assert.deepEqual([...sel.options].map((o) => o.textContent), ['全員', '課長']);
  pickViewer(b, '課長');
  await settle();
  assert.ok(b.document.querySelector('#wk-stage .part[data-part-id="p-ok"]'));
});

test('役割の名前に HTML の文字があっても、札・右のパネル・帯に要素を作らない', async (t) => {
  const BAD = '"><img src=x onerror=alert(1)>';
  const { a, api } = await boot(t, { roleName: BAD });
  api.openDesign('d-exp');
  api.openScreen('s-list');
  api.selectPart('p-ok');
  assert.equal(a.document.querySelectorAll('#stage img, #side-settings img').length, 0);
  assert.ok([...a.document.querySelectorAll('#side-settings [data-vw]')].some((x) => x.value === BAD && x.checked));
  api.runCommand('startWalkthrough');
  await settle();
  assert.equal(a.document.querySelectorAll('#wk-band img').length, 0);
  pickViewer(a, BAD);
  await settle();
  assert.deepEqual(shownIds(a), ['p-open', 'p-ok', 'p-back']);
});
