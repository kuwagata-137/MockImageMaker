'use strict';
// v2.2.2 の K3: 項目の使用箇所（置いたアイテム・列・かんばん・グラフ・検索欄・絞り込み欄・レコードの見出し・関連レコード一覧・ルックアップ・取り込み）を数え、
// 項目一覧・画面設計点検・全体検索・項目の削除の確認で使う。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { screen, item, ipart, design, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const part = (id, type, label, props = {}, extra = {}) => ({ id, type, x: 40, y: 400, w: 400, h: 200, no: null, label, labelPos: 'top', sample: '', placeholder: '', props, ...extra });
const col = (id, itemId, name) => ({ id, ref: { itemId, name } });
const lookup = (designId, name, key, copies = []) => ({ db: { designId, name, free: false }, key, copies });
const ref = (itemId, name) => ({ itemId, name });
// d1 顧客管理: 項目を 1 つずつ別の場所で使う。どこでも使わない項目は「未使用」だけ
function state() {
  return {
    schemaVersion: 2, settings: { customTargets: [], mapPos: {} },
    designs: [
      design('d1', '顧客管理', 'kintone', {
        items: [
          item('i-name', '顧客名', 'text1'), item('i-tel', '電話番号', 'text1'), item('i-rank', '区分', 'dropdown', { props: { options: ['A', 'B'], initial: '' } }),
          item('i-sum', '取引額', 'number'), item('i-day', '登録日', 'date'), item('i-area', '地域', 'text1'), item('i-tag', '業種', 'text1'), item('i-owner', '担当者', 'text1'),
          item('i-code', '顧客コード', 'text1'), item('i-copy', '写し先', 'text1'), item('i-none', '未使用', 'text1'),
          item('i-key', '親会社', 'text1', { lookup: lookup('d2', '受注管理', ref('o-no', '受注番号'), [{ from: ref('o-memo', '備考'), to: ref('i-copy', '写し先') }]) }),
        ],
        screens: [
          screen('s1', '顧客登録', [ipart('p1', 32, 64, 1, 'i-name'), ipart('p2', 32, 164, 2, 'i-key')]),
          screen('s2', '顧客一覧', [
            part('t1', 'table', '一覧', { columns: [col('c1', 'i-name', '顧客名'), col('c2', 'i-tel', '電話番号'), col('c3', null, '未使用')] }, { tableKind: 'records' }),
            part('se', 'search', '', { items: ['i-area'], button: true }), part('fi', 'filter', '', { items: ['i-tag'], values: [] }),
          ]),
          screen('s3', '集計', [
            part('k1', 'table', 'かんばん', { display: 'kanban', columns: [col('c4', 'i-rank', '区分')], laneItem: 'i-rank', sumItem: '' }, { tableKind: 'records' }),
            part('g1', 'graph', '取引額', { chart: 'bar', byItem: 'i-day', byUnit: '', agg: 'sum', aggItem: 'i-sum', samples: '4月, 1' }),
          ]),
          screen('s4', '顧客詳細', [
            part('rh', 'recordHead', '', { kind: '', name: '', items: ['i-owner'], values: [] }),
            part('r1', 'table', '受注', { db: { designId: 'd2', name: '受注管理', free: false }, cond: { from: ref('o-cust', '顧客コード'), to: ref('i-code', '顧客コード') }, columns: [col('c5', 'o-no', '受注番号')] }, { tableKind: 'related' }),
          ]),
        ],
      }),
      design('d2', '受注管理', 'kintone', {
        items: [
          item('o-no', '受注番号', 'text1'), item('o-cust', '顧客コード', 'text1'), item('o-memo', '備考', 'text1'),
          item('o-look', '顧客', 'text1', { lookup: lookup('d1', '顧客管理', ref('i-tel', '電話番号'), [{ from: ref('i-area', '地域'), to: ref('o-memo', '備考') }]) }),
          item('o-link', '取引額', 'number', { link: { designId: 'd1', itemId: 'i-sum', designName: '顧客管理', lost: false } }),
        ],
        screens: [screen('q1', '受注登録', [ipart('q-p1', 32, 64, 1, 'o-look')])],
      }),
      design('d3', '古い受注管理', 'kintone', { trashedAt: '2026-10-05T00:00:00.000Z', items: [item('x1', '顧客', 'text1', { lookup: lookup('d1', '顧客管理', ref('i-none', '未使用')) })] }),
    ],
  };
}
async function boot(t, open = 'd1') {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state()) } });
  t.after(() => app.close());
  const T = await app.api();
  const $ = (s) => app.document.querySelector(s);
  T.openDesign(open);
  await tick();
  const d = () => T.store.state.designs.find((x) => x.id === open);
  return { app, T, $, d };
}

test('画面設計点検: 列・かんばん・グラフ・検索欄・絞り込み欄・レコードの見出し・関連レコード一覧の条件で使う項目は、「画面に置いていない項目」に入れない', async (t) => {
  const { T, d } = await boot(t);
  const unplaced = () => plain(T.designCheckRows(T.store.state, d()).filter((r) => r.kind === 'unplaced').map((r) => r.title));
  // 写し先（ルックアップのコピー先）は、どの画面にもないので残る
  assert.deepEqual(unplaced(), ['写し先', '未使用']);
  // 列から外すと、点検結果に戻る
  T.actions.updatePart('d1', 's2', 't1', { props: { columns: [col('c1', 'i-name', '顧客名')] } });
  assert.deepEqual(unplaced(), ['電話番号', '写し先', '未使用']);
});

test('項目一覧と右のパネル: 使用している場所を表示し、どこでも使わない項目だけ「どの画面にもない」にする', async (t) => {
  const { app, $ } = await boot(t);
  $('[data-action="open-items"]').click();
  const cell = (id) => app.document.querySelector(`#db-view tr[data-id="${id}"]`).children[5].textContent;
  assert.equal($('#db-view thead tr').children[5].textContent, '使用している場所');
  assert.equal(cell('i-name'), '顧客登録・顧客一覧の列');
  assert.equal(cell('i-tel'), '顧客一覧の列');
  assert.equal(cell('i-rank'), '集計のかんばん');
  assert.equal(cell('i-sum'), '集計のグラフ');
  assert.equal(cell('i-day'), '集計のグラフ');
  assert.equal(cell('i-area'), '顧客一覧の検索欄');
  assert.equal(cell('i-tag'), '顧客一覧の絞り込み欄');
  assert.equal(cell('i-owner'), '顧客詳細のレコードの見出し');
  assert.equal(cell('i-code'), '顧客詳細の関連レコード一覧の条件');
  assert.equal(cell('i-none'), 'どの画面にもない');
  $('#db-view tr[data-id="i-tel"]').click();
  assert.equal($('#side-settings .pf-used').textContent, 'この項目を使用している場所: 顧客一覧の列');
});

test('項目の削除: 使用している場所を、ルックアップとほかの画面設計も含めて確認の窓に並べる。どこでも使わない項目は、確認せずに削除する', async (t) => {
  const { $, d } = await boot(t);
  $('[data-action="open-items"]').click();
  const del = (id) => $(`#db-view [data-action="delete-item"][data-id="${id}"]`).click();
  const cancel = async () => { $('.modal [data-dlg="cancel"]').click(); await tick(); };
  del('i-tel');
  assert.equal($('.modal h2').textContent, '項目の削除');
  assert.match($('.modal').textContent, /「電話番号」を使用している場所: 顧客一覧の列、受注管理 ＞ 受注登録のルックアップ/);
  assert.equal($('.modal .warn'), null, '画面に置いたアイテムはない');
  await cancel();
  assert.ok(d().items.some((x) => x.id === 'i-tel'), 'キャンセルでは削除しない');
  del('i-sum');
  assert.match($('.modal').textContent, /使用している場所: 集計のグラフ、受注管理 ＞ 項目「取引額」の取り込み/);
  await cancel();
  del('i-copy');
  assert.match($('.modal').textContent, /使用している場所: 顧客登録のルックアップ/, 'この画面設計の項目「親会社」のコピー先');
  await cancel();
  del('i-name');
  assert.match($('.modal').textContent, /使用している場所: 顧客登録のアイテム、顧客一覧の列/);
  assert.match($('.modal .warn').textContent, /顧客登録の画面にあるアイテムは残り/);
  await cancel();
  del('i-none');
  assert.equal($('.modal'), null, 'ごみ箱の画面設計と、項目につながっていない同じ名前の列は数えない');
  assert.equal(d().items.some((x) => x.id === 'i-none'), false);
});

test('項目の削除: 関連レコード一覧の列と条件で、ほかの画面設計が使う項目も数える', async (t) => {
  const { $ } = await boot(t, 'd2');
  $('[data-action="open-items"]').click();
  $('#db-view [data-action="delete-item"][data-id="o-no"]').click();
  assert.match($('.modal').textContent, /使用している場所: 顧客管理 ＞ 顧客詳細の関連レコード一覧、顧客管理 ＞ 顧客登録のルックアップ/);
});

test('全体検索: 列などで使う項目は「画面に置いていません」にせず、使用している画面を開く', async (t) => {
  const { app, T, $ } = await boot(t);
  const search = async (text) => {
    T.runCommand('globalSearch');
    const el = $('#gs-input');
    el.value = text;
    el.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    return $('#gs-list .gs-row .spot').textContent;
  };
  assert.equal(await search('電話番号'), '顧客一覧の列');
  $('#gs-list .gs-row').click();
  await tick();
  assert.deepEqual([T.ui.screenId, T.ui.partId], ['s2', 't1']);
  assert.equal(await search('未使用'), '画面に置いていません');
});
