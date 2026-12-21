'use strict';
// 操作確認モードの表の横のスクロール（2026-12-21。統括役の依頼）。表（テーブル・レコード一覧）の列が表の幅に収まらない時は、実際の kintone・Salesforce の一覧と同じく、
// 表の中を横にスクロールして全部の列を見る（見出しの行も一緒に動く）。編集の画面と PDF・PNG の出力は今のまま（右の列を切る）。
// 行を押す動き・行移動先・列のボタンは、スクロールした後も今までどおり動く。描き直した時と［← 戻る］では、表の中の横の位置を保つ。
// 画面設計の名前は架空の業務（受注管理）だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (a, sel) => a.document.querySelector(sel);
const $$ = (a, sel) => [...a.document.querySelectorAll(sel)];

const screen = (id, name, parts = [], extra = {}) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
// 53 列の受注の一覧（1 列目は受注番号、52 列目は通知文だけの列ボタン「出力」、53 列目は移動先のある列ボタン「取消」）
const COLS = Array.from({ length: 53 }, (_, i) => {
  const n = i + 1;
  return [`c${String(n).padStart(2, '0')}`, n === 1 ? '受注番号' : n === 52 ? '出力' : n === 53 ? '取消' : `受注項目${n}`];
});
const sample = (cid, r) => (cid === 'c01' ? `R-${r + 1}` : cid === 'c52' ? '［出力］' : cid === 'c53' ? '［取消］' : `値${r + 1}`);
function sampleState() {
  const list = {
    id: 'p-list', type: 'table', tableKind: 'records', x: 40, y: 120, w: 900, h: 136, no: null, label: '受注の一覧',
    props: {
      columns: COLS.map(([id, name]) => ({ id, ref: { itemId: '', name } })),
      rowTo: { designId: '', screenId: 's-detail' },
      colButtons: { c52: { to: '', designId: '', screenId: '', notice: '受注の一覧を出力しました' }, c53: { to: 'screen', designId: '', screenId: 's-cancel', notice: '' } },
    },
    view: { rows: 2, samples: Object.fromEntries(COLS.map(([id]) => [id, [sample(id, 0), sample(id, 1)]])), widths: {} },
  };
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-order', name: '受注管理', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
      screens: [
        screen('s-list', '受注の一覧', [list], { kind: 'list' }),
        screen('s-detail', '受注の詳細', [], { kind: 'detail', itemView: 'show' }),
        screen('s-cancel', '受注の取消', [], { kind: 'other' }),
      ],
      mapPos: {}, processPos: {}, flowPos: {},
    }],
  });
}

async function boot(t) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-order');
  api.openScreen('s-list');
  return { app: a, api };
}
const here = (api) => `${api.walkState().designId}/${api.walkState().screenId}`;
const wrapOf = (a) => $(a, '#wk-stage .part[data-part-id="p-list"] > .ptbl-wrap');
const cssText = (a) => $$(a, 'style').map((x) => x.textContent).join('\n');

test('操作確認モードだけ、表の中を横にスクロールする。見出しの行も同じ表の中にあり、全部の列を描く。編集の画面と出力は右の列を切るまま', async (t) => {
  const { app: a, api } = await boot(t);
  const css = cssText(a);
  assert.match(css, /\.ptbl-wrap\{[^}]*overflow:hidden/, '編集の画面・PDF・PNG の出力の表は、今までどおり右の列を切る');
  assert.match(css, /#walk-root \.ptbl-wrap\{overflow-x:auto;overflow-y:hidden;flex-shrink:0/, '操作確認モードの表は、横にスクロールする');
  assert.match(css, /#walk-root \.sc-under \.ptbl-wrap\{overflow:hidden\}/, '小さなウィンドウの下に重ねた画面の表は、今までどおり');
  const edit = $(a, '#app .part[data-part-id="p-list"] > .ptbl-wrap');
  assert.ok(edit && !edit.closest('#walk-root'), '編集の画面の表は #walk-root の外');
  api.runCommand('startWalkthrough');
  const wrap = wrapOf(a);
  assert.ok(wrap, '操作確認モードの表');
  assert.equal(wrap.querySelectorAll('table.ptbl').length, 1, '見出しの行と行は 1 つの表の中（横にスクロールすると一緒に動く）');
  const heads = [...wrap.querySelectorAll('tr:first-child th')].map((th) => th.textContent).filter(Boolean);
  assert.equal(heads.length, 53, '53 列を全部描く');
  assert.deepEqual([heads[0], heads[52]], ['受注番号', '取消']);
});

test('表を右へスクロールした後も、行を押すと行移動先へ移り、［← 戻る］で表の中の横の位置も戻る', async (t) => {
  const { app: a, api } = await boot(t);
  api.runCommand('startWalkthrough');
  wrapOf(a).scrollLeft = 1500;
  click($(a, '#wk-stage .part[data-part-id="p-list"] tr.wk-row td:not(.ic)'));
  assert.equal(here(api), 'd-order/s-detail', '行移動先の画面へ移る');
  click($(a, '#wk-band [data-walk="back"]'));
  assert.equal(here(api), 'd-order/s-list');
  assert.equal(wrapOf(a).scrollLeft, 1500, '戻った時は、表の中の横の位置も移る前に戻す');
});

test('表を右へスクロールした後も、列のボタンが動く。通知文だけの列ボタンで描き直しても、表の中の横の位置を保つ', async (t) => {
  const { app: a, api } = await boot(t);
  api.runCommand('startWalkthrough');
  wrapOf(a).scrollLeft = 1800;
  click($(a, '#wk-stage .part[data-part-id="p-list"] tr.wk-row td[data-wcol="c52"]'));
  assert.equal(here(api), 'd-order/s-list', '通知文だけの列ボタンは移らない');
  assert.match(a.document.body.textContent, /受注の一覧を出力しました/, '通知文を表示する');
  assert.equal(wrapOf(a).scrollLeft, 1800, '描き直した後も、表の中の横の位置を保つ');
  click($(a, '#wk-stage .part[data-part-id="p-list"] tr.wk-row td[data-wcol="c53"]'));
  assert.equal(here(api), 'd-order/s-cancel', '移動先のある列ボタンは、その画面へ移る');
});

test('Shift＋ホイールは、表の上では表の中を横に送り、表の右端まで送った後は帯の下の欄を送る', async (t) => {
  const { app: a, api } = await boot(t);
  api.runCommand('startWalkthrough');
  const wrap = wrapOf(a);
  const stage = $(a, '#wk-stage');
  Object.defineProperty(wrap, 'scrollWidth', { value: 2200, configurable: true });
  Object.defineProperty(wrap, 'clientWidth', { value: 900, configurable: true });
  const wheel = (dy) => $(a, '#wk-stage .part[data-part-id="p-list"] tr.wk-row td:not(.ic)')
    .dispatchEvent(new a.window.WheelEvent('wheel', { deltaY: dy, shiftKey: true, bubbles: true, cancelable: true }));
  wheel(100);
  assert.deepEqual([wrap.scrollLeft, stage.scrollLeft], [100, 0], '表の中を送る');
  wrap.scrollLeft = 1300; // 右端（2200 − 900）
  wheel(100);
  assert.deepEqual([wrap.scrollLeft, stage.scrollLeft], [1300, 100], '表の右端の後は、帯の下の欄を送る');
});
