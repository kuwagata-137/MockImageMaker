'use strict';
// 列ボタンの条件別移動先（colButtons の routes。2026-12-21。別セッションの報告: 一覧の列のボタンで、押した行の値によって移る画面が変わる）。
// 行移動先の条件別（props.rowTo の並びの when）と同じ形の条件で、押した行の値で移動先を分ける。
//   1. 操作確認モード: 行の値に合う条件の画面へ。合わない行は移動先（to）へ。to もない時は、進む条件を選ぶウィンドウ
//   2. walkMovesOf・check_walkthrough の branchGaps（to のない列ボタンで、移動先のない値）・巡回ツール（同じ件数）
//   3. 右のパネル（追加・変更・削除）・設定一覧の文・AI（edit_parts の colButtons の routes・get_screen）
// 画面設計の名前と値は架空の業務（経費申請・出張旅費など。tools/shoot-app-walk-extras.js と同じ見本）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { walker, settle, click, norm } = require('./walk-scenario-walker');
const { crawler } = require('../tools/walk-crawl-engine');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const at = (x, y, w, h) => ({ x, y, w, h, no: null });
const screen = (id, name, kind, parts = [], extra = {}) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const item = (id, name, type, props = {}) => ({ id, name, type, required: false, memo: '', props, lookup: null, link: null });
const ref = (screenId) => ({ designId: '', screenId });

// 経費申請（kintone。ステータスなし）: 申請の一覧（レコード一覧。列は申請名・差し戻し〔あり・なし〕・取り下げ〔［取り下げ］〕）→
// 取り下げの確認・取り下げ不可・申請の詳細。button は列ボタン（既定は「あり」→取り下げ不可、ほかは取り下げの確認）
function state(button = { to: 'screen', ...ref('s-ok'), notice: '', routes: [{ when: 'あり', ...ref('s-ng') }] }) {
  const records = {
    id: 'p-rec', type: 'table', tableKind: 'records', ...at(40, 120, 800, 160), no: 1, label: '申請の一覧',
    props: {
      columns: [{ id: 'c-name', ref: { itemId: 'i-name', name: '申請名' } }, { id: 'c-back', ref: { itemId: 'i-back', name: '差し戻し' } }, { id: 'c-wd', ref: { itemId: 'i-wd', name: '取り下げ' } }],
      colButtons: { 'c-wd': button },
    },
    view: { rows: 3, samples: { 'c-name': ['出張旅費', '消耗品', '会議費'], 'c-back': ['あり', 'なし', 'なし'], 'c-wd': ['［取り下げ］', '［取り下げ］', '［取り下げ］'] }, widths: {} },
  };
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-exp', name: '経費申請', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [],
      items: [item('i-name', '申請名', 'text1'), item('i-back', '差し戻し', 'dropdown', { options: ['あり', 'なし'] }), item('i-wd', '取り下げ', 'text1')],
      screens: [
        screen('s-list', '申請の一覧', 'list', [records]),
        screen('s-det', '申請の詳細', 'detail'),
        screen('s-ok', '取り下げの確認', 'other'),
        screen('s-ng', '取り下げ不可', 'other'),
      ],
      mapPos: {}, processPos: {}, flowPos: {},
    }],
  });
}
async function boot(t, button) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state(button)) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
async function walkFrom(t, button) {
  const { a, api } = await boot(t, button);
  api.openDesign('d-exp');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  return { w: walker(a, api), a, api };
}
const colButton = (w, n) => [...w.target('行', ['申請の一覧', n]).querySelectorAll('td')].find((td) => norm(td.textContent).includes('取り下げ'));
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const recProps = (api) => plain(api.store.state.designs[0].screens[0].parts[0].props);
const NO_TO = { to: '', designId: '', screenId: '', notice: '', routes: [{ when: 'あり', ...ref('s-ng') }, { when: 'なし', ...ref('s-ok') }] };

test('操作確認: 列ボタンは、押した行の値に合う条件の画面へ。合わない行は移動先（to）へ', async (t) => {
  const { w } = await walkFrom(t);
  click(colButton(w, 1));
  await settle();
  assert.equal(w.here(), '経費申請／取り下げ不可', '差し戻し「あり」の行');
  w.press('戻る'); await settle();
  click(colButton(w, 2));
  await settle();
  assert.equal(w.here(), '経費申請／取り下げの確認', '差し戻し「なし」の行は、移動先（to）へ');
});

test('操作確認: 移動先（to）がなく、行の値に合う条件もない時は、進む条件を選ぶウィンドウ', async (t) => {
  const { w, a } = await walkFrom(t, { ...NO_TO, routes: [NO_TO.routes[0]] });
  click(colButton(w, 2));
  await settle();
  assert.ok(a.document.querySelector('#dialog-root .modal'), 'ウィンドウを開く');
  a.document.querySelector('#dialog-root .wk-pick input').checked = true;
  click(a.document.querySelector('#dialog-root [data-dlg="ok"]'));
  await settle();
  assert.equal(w.here(), '経費申請／取り下げ不可');
});

test('押して移れる先・check_walkthrough: 条件別移動先を数え、移動先（to）のない列ボタンは移動先のない値を branchGaps に挙げる。巡回ツールも同じ件数', async (t) => {
  const { a, api } = await boot(t);
  const d = api.store.state.designs[0];
  assert.deepEqual(plain(api.walkMovesOf(d, d.screens[0], 'kintone').filter((m) => m.via === 'colbtn').map((m) => [m.label, m.to.screenId])),
    [['取り下げ', 's-ok'], ['取り下げ（あり）', 's-ng']]);
  const r1 = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  assert.deepEqual([r1.unreachable.length, r1.branchGaps.length], [0, 0], 'to があるので、合わない値は to へ移る');
  a.close();
  const gap = await boot(t, { ...NO_TO, routes: [NO_TO.routes[0]] });
  const r2 = ok(await call(gap.api, 'check_walkthrough', { target: 'kintone' }));
  assert.deepEqual(r2.branchGaps.map((x) => x.reason), ['列ボタン「取り下げ」の条件別移動先で、列「差し戻し」の値のうち、「なし」には移動先がありません']);
  const html = gap.api.buildWalkHtml(gap.api.store.state, 'kintone');
  gap.a.close();
  const c = await crawler(html).run();
  assert.equal(c.branchGaps.length, r2.branchGaps.length, JSON.stringify(c.branchGaps));
  // この見本では、取り下げの確認へ移る列ボタンがないので、check_walkthrough と巡回ツールの両方で、たどり着けない画面になる
  assert.deepEqual([c.unreachable, c.pageErrors], [r2.unreachable.map((x) => `${x.design.name}／${x.screen.name}`), []]);
});

test('AI: edit_parts の colButtons に routes を書き、get_screen で読む。設定一覧の文にも書く。null で外す', async (t) => {
  const { api } = await boot(t, { to: 'screen', ...ref('s-ok'), notice: '' });
  const edit = (props) => call(api, 'edit_parts', { design: '経費申請', screen: '申請の一覧', ops: [{ op: 'update', part: 'p-rec', props }] });
  ok(await edit({ colButtons: { 取り下げ: { routes: [{ when: 'あり', screen: '取り下げ不可' }] } } }));
  assert.deepEqual(recProps(api).colButtons['c-wd'].routes, [{ when: 'あり', designId: '', screenId: 's-ng' }]);
  assert.equal(recProps(api).colButtons['c-wd'].screenId, 's-ok', 'to はそのまま');
  const g = ok(await call(api, 'get_screen', { design: '経費申請', screen: '申請の一覧' }));
  const p = g.parts.find((x) => x.id === 'p-rec');
  assert.equal(p.colButtons['取り下げ'].routes[0].when, 'あり');
  assert.equal(p.colButtons['取り下げ'].routes[0].screen, '取り下げ不可');
  assert.match(p.setting, /列ボタン＝「取り下げ」→取り下げの確認の画面（条件別「あり」→取り下げ不可の画面）/);
  ok(await edit({ colButtons: { 取り下げ: { routes: null } } }));
  assert.equal('routes' in recProps(api).colButtons['c-wd'], false);
});

test('右のパネル: 列ボタンのカードで、条件別移動先を追加し、条件と画面を選び、削除する', async (t) => {
  const { a, api } = await boot(t, { to: 'screen', ...ref('s-ok'), notice: '' });
  api.openDesign('d-exp');
  api.openScreen('s-list');
  api.selectPart('p-rec');
  await settle();
  const $ = (sel) => a.document.querySelector(`#side-settings ${sel}`);
  click($('[data-action="mt-colbtn-route-add"][data-key="c-wd"]'));
  await settle();
  assert.deepEqual(recProps(api).colButtons['c-wd'].routes, [{ when: '', designId: '', screenId: '' }]);
  const when = $('[data-mt="colbtn-route"][data-key="c-wd"][data-f="when"]');
  when.value = 'あり';
  when.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  await settle();
  const pick = $('[data-mt="colbtn-route"][data-key="c-wd"][data-f="screen"]');
  pick.value = 's-ng';
  pick.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  await settle();
  assert.deepEqual(recProps(api).colButtons['c-wd'].routes, [{ when: 'あり', designId: '', screenId: 's-ng' }]);
  click($('[data-action="mt-colbtn-route-del"][data-key="c-wd"]'));
  await settle();
  assert.equal('routes' in recProps(api).colButtons['c-wd'], false, '最後の 1 つを削除すると、欄を外す');
});
