'use strict';
// v2.1.0 の受入修正（別セッションの報告）: 表の見本の値（view.samples）と列の幅（view.widths）は列の id ごとに持つため、列を消しても、
// 消した列の値が画面に表示されないまま残り、HTML の埋め込みのデータに入っていた。AI の edit_parts でも消せなかった（消した列の名前を書くと断られる）。
//   1. 読み込んだ時に、今の列にない列の値を外す（HTML・PDF・操作確認用 HTML の出力に入らない）
//   2. 右のパネル・AI で列を消した時に、その列の値も外す（レコード一覧の列・テーブルの項目の列）
//   3. AI の edit_parts で、samples: null は全部の列、列の値の null はその列の見本の値を空にする
// 見本の値は架空の文字だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const GHOST = '架空の古い値-7Q3X'; // 出力にアプリの script も入るので、script の中にない文字にする
const plain = (v) => JSON.parse(JSON.stringify(v));
const item = (id, name, type = 'text1', props = {}) => ({ id, name, type, required: false, memo: '', props, lookup: null, link: null });
// 顧客管理（kintone）: 一覧の画面にレコード一覧（列は会社名・電話）、詳細の画面にテーブル「対応履歴」（項目の列は日付・内容）。
// どちらの表にも、今の列にない列（c-old・c-sub-old）の見本の値と列の幅が残っている
function state() {
  const items = [
    item('i-name', '会社名'), item('i-tel', '電話'),
    item('i-hist', '対応履歴', 'table', { columns: [{ id: 'c-sub-date', name: '日付', type: 'date', required: false, memo: '', props: {} }, { id: 'c-sub-text', name: '内容', type: 'text1', required: false, memo: '', props: {} }] }),
  ];
  const screen = (id, name, parts, kind) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
  const records = {
    id: 'p-rec', type: 'table', tableKind: 'records', x: 40, y: 120, w: 800, h: 160, no: null, label: '顧客の一覧',
    props: { columns: [{ id: 'c-name', ref: { itemId: 'i-name', name: '会社名' } }, { id: 'c-tel', ref: { itemId: 'i-tel', name: '電話' } }] },
    view: { rows: 2, samples: { 'c-name': ['見本商事', '架空工業'], 'c-tel': ['03-0000-0001', '06-0000-0002'], 'c-old': [GHOST, GHOST] }, widths: { 'c-name': 200, 'c-old': 120 } },
  };
  const sub = {
    id: 'p-sub', type: 'table', tableKind: 'subtable', itemId: 'i-hist', x: 40, y: 120, w: 640, h: 160, no: null,
    view: { rows: 1, samples: { 'c-sub-date': ['2026-10-01'], 'c-sub-text': ['電話で問い合わせ'], 'c-sub-old': [GHOST] }, widths: {} },
  };
  return {
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-cust', name: '顧客管理', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [],
      items, screens: [screen('s-list', '顧客一覧', [records], 'list'), screen('s-det', '顧客詳細', [sub], 'detail')], mapPos: {}, processPos: {}, flowPos: {},
    }],
  };
}
async function boot(t) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state()) } });
  t.after(() => a.close());
  const api = await a.api();
  return { a, api };
}
const D = (api) => api.store.state.designs.find((d) => d.id === 'd-cust');
const P = (api, id) => D(api).screens.flatMap((s) => s.parts).find((p) => p.id === id);
const dispatch = async (api, tool, args) => {
  const r = await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' });
  assert.equal(r.ok, true, JSON.stringify(r.error || ''));
  return r.result;
};

test('読み込んだ時に、今の列にない列の見本の値と列の幅を外す。HTML・PDF・操作確認用 HTML の出力に入らない', async (t) => {
  const { api } = await boot(t);
  assert.deepEqual(Object.keys(P(api, 'p-rec').view.samples), ['c-name', 'c-tel'], 'レコード一覧');
  assert.deepEqual(plain(P(api, 'p-rec').view.widths), { 'c-name': 200 }, '列の幅も');
  assert.deepEqual(Object.keys(P(api, 'p-sub').view.samples), ['c-sub-date', 'c-sub-text'], 'テーブル（項目の列）');
  const S = api.store.state;
  const outputs = {
    HTML: api.buildStandaloneHtml(D(api), S),
    PDF: api.exportDocument(D(api), S, { paper: 'A4', orient: 'landscape', cover: true, map: true, items: true, process: true, flow: true }).html,
    操作確認用HTML: api.buildWalkHtml(S, 'kintone'),
  };
  Object.entries(outputs).forEach(([name, html]) => {
    assert.equal(html.includes(GHOST), false, `${name}に、消した列の見本の値が入らない`);
    assert.equal(html.includes('見本商事'), true, `${name}に、今の列の見本の値は入る`);
  });
});

test('右のパネル・AI で列を消すと、その列の見本の値も外す（レコード一覧の列・テーブルの項目の列）', async (t) => {
  const { api } = await boot(t);
  // レコード一覧の列「電話」を消す（右のパネルと同じ updatePart）
  const pr = P(api, 'p-rec').props;
  api.actions.updatePart('d-cust', 's-list', 'p-rec', { props: { ...plain(pr), columns: plain(pr.columns).filter((c) => c.id !== 'c-tel') } });
  assert.deepEqual(Object.keys(P(api, 'p-rec').view.samples), ['c-name']);
  // テーブルの項目の列「内容」を AI の edit_items で消す
  const it = D(api).items.find((x) => x.id === 'i-hist');
  await dispatch(api, 'edit_items', { design: '顧客管理', ops: [{ op: 'update', item: '対応履歴', props: { columns: [{ name: '日付', type: 'date' }] } }] });
  const cols = D(api).items.find((x) => x.id === 'i-hist').props.columns;
  assert.equal(cols.length, 1, `列は 1 つ（前の列: ${it.props.columns.map((c) => c.name).join('・')}）`);
  assert.ok(Object.keys(P(api, 'p-sub').view.samples).every((id) => cols.some((c) => c.id === id)), '見本の値は、今の列の分だけ');
  assert.equal(JSON.stringify(P(api, 'p-sub').view.samples).includes('電話で問い合わせ'), false);
});

test('AI の edit_parts: samples の列の値を null にするとその列、samples を null にすると全部の列の見本の値を空にする', async (t) => {
  const { api } = await boot(t);
  await dispatch(api, 'edit_parts', { design: '顧客管理', screen: '顧客一覧', ops: [{ op: 'update', part: 'p-rec', samples: { 電話: null } }] });
  assert.deepEqual(plain(P(api, 'p-rec').view.samples), { 'c-name': ['見本商事', '架空工業'], 'c-tel': [] });
  await dispatch(api, 'edit_parts', { design: '顧客管理', screen: '顧客一覧', ops: [{ op: 'update', part: 'p-rec', samples: null }] });
  assert.deepEqual(plain(P(api, 'p-rec').view.samples), {});
});
