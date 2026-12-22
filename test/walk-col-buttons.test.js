'use strict';
// 列ボタン（2026-12-17。別セッションの報告による追加）: レコード一覧・関連レコード一覧の列のボタン（サンプル値を［］で囲んだ列）は、同じ名前のステータスの操作しか
// 実行できず、ステータスを通さない記録の行のボタン（例 取り消し）は、押しても何も起きなかった。表の props.colButtons（{ 列の id: { to, designId, screenId, notice } }）で、
// 押した時の移動先（画面・前の画面に戻る）と通知文を持てるようにした。
//   1. 操作確認モード: 操作があれば実行し、移動先へ移り、通知文を表示する（ボタン・リンクの移動先と通知文と同じ順）。押した行のレコードを、移った先の画面に引き継ぐ
//   2. walkMovesOf・画面遷移図の線・check_walkthrough の deadEnds・get_flow・get_screen
//   3. AI の edit_parts で書く（{ 列の名前: { to, notice } }・null）。右のパネルで追加・変更・削除し、設定一覧の文に表示する
//   4. 列を消すと、その列の列ボタンも外す
// 画面設計の名前と値は架空の業務（計画案件・案件 1〜3）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { walker, settle, click, norm } = require('./walk-scenario-walker');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const at = (x, y, w, h) => ({ x, y, w, h, no: null });
const screen = (id, name, kind, parts = [], extra = {}) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const item = (id, name, type, props = {}) => ({ id, name, type, required: false, memo: '', props, lookup: null, link: null });
const NOTICE = '取り消しの確認を開きました。';

// 計画案件（kintone。ステータスなし）: 案件の一覧（レコード一覧。列は案件名・取り消し〔［取り消し］〕・保留〔［保留］。列ボタンなし〕）→
// 取り消しの確認（小さなウィンドウ。案件名を表示する）・案件の詳細
function state({ buttons = true } = {}) {
  const records = {
    id: 'p-rec', type: 'table', tableKind: 'records', ...at(40, 120, 800, 160), no: 1, label: '案件の一覧',
    props: {
      columns: [{ id: 'c-name', ref: { itemId: 'i-name', name: '案件名' } }, { id: 'c-cancel', ref: { itemId: 'i-cancel', name: '取り消し' } }, { id: 'c-hold', ref: { itemId: 'i-hold', name: '保留' } }],
      ...(buttons ? { colButtons: { 'c-cancel': { to: 'screen', designId: '', screenId: 's-conf', notice: NOTICE } } } : {}),
    },
    view: { rows: 3, samples: { 'c-name': ['案件 1', '案件 2', '案件 3'], 'c-cancel': ['［取り消し］', '［取り消し］', '［取り消し］'], 'c-hold': ['［保留］', '［保留］', '［保留］'] }, widths: {} },
  };
  const name = { id: 'p-name', type: 'text1', itemId: 'i-name', ...at(40, 80, 320, 64) };
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-plan', name: '計画案件', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [],
      items: [item('i-name', '案件名', 'text1'), item('i-cancel', '取り消し', 'text1'), item('i-hold', '保留', 'text1')],
      screens: [
        screen('s-list', '案件の一覧', 'list', [records]),
        screen('s-det', '案件の詳細', 'detail', [{ ...name, id: 'p-name2' }]),
        screen('s-conf', '取り消しの確認', 'other', [name], { overlay: { under: 's-list', pos: 'center', foot: false }, itemView: 'show' }),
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
async function walkFrom(t, opts = {}) {
  const { a, api } = await boot(t, opts);
  api.openDesign('d-plan');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  return walker(a, api);
}
// 一覧の n 行目の、文字が text の列のボタンの欄
const colButton = (w, n, text) => [...w.target('行', ['案件の一覧', n]).querySelectorAll('td')].find((td) => norm(td.textContent).includes(text));
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const recProps = (api) => plain(api.store.state.designs[0].screens[0].parts[0].props);

test('操作確認: 列ボタンを押すと、通知文を表示して移動先へ移り、押した行のレコードを引き継ぐ。列ボタンのない［保留］は押せない', async (t) => {
  const w = await walkFrom(t);
  const cell = colButton(w, 2, '取り消し');
  assert.equal(cell.dataset.wact, '取り消し');
  assert.ok(cell.classList.contains('wk-go'), '押せる印');
  assert.equal(colButton(w, 2, '保留').dataset.wact, undefined, '列ボタンも同じ名前の操作もない列は、押せる印を付けない');
  click(cell);
  await settle();
  assert.equal(w.here(), '計画案件／取り消しの確認');
  assert.equal(w.fieldText('案件名'), '案件 2', '押した行のレコードを引き継ぐ');
  assert.match(w.notices(), new RegExp(NOTICE));
  w.press('戻る'); await settle();
  assert.equal(w.here(), '計画案件／案件の一覧', '［← 戻る］で一覧に戻る');
});

test('操作確認: 同じ名前のステータスの操作がある時は、操作を実行してから列ボタンの移動先へ移る（実行後移動先がない時）', async (t) => {
  const s = state();
  s.designs[0].items.push(item('i-st', 'ステータス', 'status', {
    // ステータスの列がない一覧の行は、見本のステータス（2 つ目の「確認済み」）から始まる
    states: [{ id: 't1', name: '受付' }, { id: 't2', name: '確認済み' }, { id: 't3', name: '取消済み' }],
    actions: [{ id: 'a1', name: '取り消し', from: 't2', to: 't3', role: '担当者', cond: '' }],
  }));
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(s) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-plan');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  const w = walker(a, api);
  click(colButton(w, 1, '取り消し'));
  await settle();
  assert.equal(w.here(), '計画案件／取り消しの確認', w.notices());
  assert.match(w.notices(), /ステータスが「取消済み」になりました/);
  assert.match(w.notices(), new RegExp(NOTICE), '通知文は、操作を実行した後に表示する');
});

test('操作確認: 通知文だけの列ボタンは、画面を移らずに通知文を表示する', async (t) => {
  const { a, api } = await boot(t);
  ok(await call(api, 'edit_parts', { design: '計画案件', screen: '案件の一覧', ops: [{ op: 'update', part: 'p-rec', props: { colButtons: { 取り消し: { to: null } } } }] }));
  assert.deepEqual(recProps(api).colButtons, { 'c-cancel': { to: '', designId: '', screenId: '', notice: NOTICE } });
  api.openDesign('d-plan');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  const w = walker(a, api);
  click(colButton(w, 1, '取り消し'));
  await settle();
  assert.equal(w.here(), '計画案件／案件の一覧', '移らない');
  assert.match(w.notices(), new RegExp(NOTICE));
});

test('押して移れる先の一覧・画面遷移図・check_walkthrough・get_flow・get_screen: 列ボタンを数える。列ボタンのない［］の列は deadEnds', async (t) => {
  const { api } = await boot(t);
  const d = api.store.state.designs[0];
  const moves = api.walkMovesOf(d, d.screens[0], 'kintone').filter((m) => m.via === 'colbtn');
  assert.deepEqual(plain(moves.map((m) => [m.label, m.to.screenId, m.col])), [['取り消し', 's-conf', 'c-cancel']]);
  const edges = plain(api.flowModel(api.store.state, d).edges);
  assert.ok(edges.some((e) => e.from.endsWith('s-list') && e.to.endsWith('s-conf')), '画面遷移図に、一覧から取り消しの確認への線を描く');
  const r = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  const cols = r.deadEnds.filter((x) => /表の列のボタン/.test(x.reason));
  assert.deepEqual(cols.map((x) => x.reason), ['表の列のボタン「保留」には、同じ名前のステータスの操作も、列ボタンの移動先・通知文もありません']);
  assert.ok(!JSON.stringify(r.unreachable).includes('取り消しの確認'), '取り消しの確認の画面は、たどり着ける');
  const flow = ok(await call(api, 'get_flow', { design: '計画案件' }));
  assert.deepEqual(flow.moves.find((m) => m.part.id === 'p-rec').colButtons, { 取り消し: { to: { screen: '取り消しの確認', screenId: 's-conf' }, notice: NOTICE } });
  const sc = ok(await call(api, 'get_screen', { design: '計画案件', screen: '案件の一覧' }));
  assert.deepEqual(Object.keys(sc.parts.find((p) => p.id === 'p-rec').colButtons), ['取り消し']);
});

test('AI: edit_parts で colButtons を書く。前の画面に戻る・通知文・null で外す。ない列・URL は断る', async (t) => {
  const { api } = await boot(t, { buttons: false });
  const edit = (colButtons) => call(api, 'edit_parts', { design: '計画案件', screen: '案件の一覧', ops: [{ op: 'update', part: 'p-rec', props: { colButtons } }] });
  ok(await edit({ 保留: { to: { back: true }, notice: '保留にしました。' } }));
  assert.deepEqual(recProps(api).colButtons, { 'c-hold': { to: 'back', designId: '', screenId: '', notice: '保留にしました。' } });
  ok(await edit({ 取り消し: { to: '案件の詳細' } }));
  assert.deepEqual(Object.keys(recProps(api).colButtons).sort(), ['c-cancel', 'c-hold'], '書いた列だけを書き直す');
  assert.deepEqual(recProps(api).colButtons['c-cancel'], { to: 'screen', designId: '', screenId: 's-det', notice: '' });
  ok(await edit({ 保留: null }));
  assert.deepEqual(Object.keys(recProps(api).colButtons), ['c-cancel']);
  assert.equal((await edit({ ない列: { to: '案件の詳細' } })).ok, false);
  assert.equal((await edit({ 取り消し: { to: { url: 'https://example.com' } } })).ok, false);
  assert.equal((await edit({ 取り消し: { to: '案件の詳細', foo: 1 } })).ok, false);
  ok(await edit(null));
  assert.deepEqual(recProps(api).colButtons, {});
});

test('右のパネル: 列ボタンを追加して、移動先と通知文を選ぶ。設定一覧の文に表示する。✕ で外す。列を消すと、その列の列ボタンも外す', async (t) => {
  const { a, api } = await boot(t, { buttons: false });
  api.openDesign('d-plan');
  api.openScreen('s-list');
  api.selectPart('p-rec');
  const side = (sel) => a.document.querySelector('#side-settings ' + sel);
  const setValue = (el, v) => { assert.ok(el, '欄がある'); el.value = v; el.dispatchEvent(new a.window.Event('change', { bubbles: true })); };
  assert.match([...a.document.querySelectorAll('#side-settings .pf-sub')].map((e) => e.textContent).join('|'), /列ボタン/);
  setValue(side('[data-mt="colbtn-add"]'), 'c-cancel');
  setValue(side('[data-mt="colbtn"][data-key="c-cancel"][data-f="to"]'), 'screen');
  setValue(side('[data-mt="colbtn"][data-key="c-cancel"][data-f="screen"]'), 's-conf');
  setValue(side('[data-mt="colbtn"][data-key="c-cancel"][data-f="notice"]'), NOTICE);
  assert.deepEqual(recProps(api).colButtons, { 'c-cancel': { to: 'screen', designId: '', screenId: 's-conf', notice: NOTICE } });
  assert.match(side('#pf-out').textContent, /列ボタン＝「取り消し」→取り消しの確認の画面（通知文「取り消しの確認を開きました。」）/);
  setValue(side('[data-mt="colbtn-add"]'), 'c-hold');
  setValue(side('[data-mt="colbtn"][data-key="c-hold"][data-f="to"]'), 'back');
  assert.match(side('#pf-out').textContent, /「保留」→前の画面に戻る/);
  click(side('[data-action="mt-colbtn-del"][data-key="c-hold"]'));
  assert.deepEqual(Object.keys(recProps(api).colButtons), ['c-cancel']);
  // 列を消すと、その列の列ボタンも外す（pruneTableViews）
  ok(await call(api, 'edit_parts', { design: '計画案件', screen: '案件の一覧', ops: [{ op: 'update', part: 'p-rec', props: { columns: ['案件名', '保留'] } }] }));
  assert.deepEqual(recProps(api).colButtons, {});
});

test('右のパネル: 列の名前と通知文に HTML の文字があっても、要素を作らない', async (t) => {
  const BAD = '"><img src=x onerror=alert(1)>';
  const s = state();
  s.designs[0].items[1].name = BAD;
  s.designs[0].screens[0].parts[0].props.columns[1].ref.name = BAD;
  s.designs[0].screens[0].parts[0].props.colButtons['c-cancel'].notice = BAD;
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(s) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-plan');
  api.openScreen('s-list');
  api.selectPart('p-rec');
  assert.equal(a.document.querySelectorAll('#side-settings img').length, 0);
  assert.equal(a.document.querySelector('#side-settings [data-mt="colbtn"][data-f="notice"]').value, BAD);
  assert.equal(a.document.querySelector('#side-settings [data-action="mt-colbtn-del"]').getAttribute('aria-label'), `列「${BAD}」の列ボタンを外す`);
});
