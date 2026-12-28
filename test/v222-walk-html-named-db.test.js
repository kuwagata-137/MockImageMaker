'use strict';
// v2.2.2: 操作確認用 HTML で、元のデータベースを名前だけで指定した関連レコード一覧とルックアップから移動できる。
// 条件: 同じ名前の画面設計が保存データに 2 つ以上あり（アプリでは接続先が決まらない）、出力するシステムの中には 1 つだけある。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const MARK = 'かくし';
const item = (id, name, extra = {}) => ({ id, name, type: 'text1', required: false, memo: '', props: {}, lookup: null, link: null, ...extra });
const part = (id, type, y, extra) => ({ id, type, x: 40, y, w: 600, h: 60, no: 1, memo: '', ...extra });
const screen = (id, name, kind, parts = []) => ({ id, name, kind, device: 'pc', height: 1200, showHeader: true, parts, callouts: [] });
const design = (id, name, target, items, screens) => ({ id, name, target, look: target, description: '', items, screens, revisions: [] });
const freeDb = (name) => ({ designId: null, name, free: true });
const table = (id, y, display, name) => part(id, 'table', y, { tableKind: 'related', h: 260, label: id, view: { rows: 2, samples: { c1: ['A 案', 'B 案'] }, widths: {} },
  props: { display, db: freeDb(name), columns: [{ id: 'c1', ref: { itemId: null, name: '商談の名前' } }] } });
const deals = (id, target) => design(id, '商談', target, [item(`${id}-n`, '商談の名前'), item(`${id}-x`, `${MARK}使用していない項目`)],
  [screen(`${id}-list`, '商談の一覧', 'list'), screen(`${id}-add`, '商談の登録', 'add'), screen(`${id}-det`, '商談の詳細', 'detail', [part(`${id}-p`, 'text1', 60, { itemId: `${id}-n` })])]);
const sampleState = () => ({
  schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], bizFlows: [],
  designs: [
    design('d-cust', '顧客', 'kintone', [item('i-deal', '主な商談', { lookup: { db: freeDb('商談'), key: { itemId: null, name: '商談の名前' }, copies: [] } })],
      [screen('s-det', '顧客の詳細', 'detail', [part('p-lk', 'text1', 60, { itemId: 'i-deal', sample: 'A 案' }),
        table('p-tiles', 140, 'tiles', '商談'), table('p-table', 440, 'table', '商談'), table('p-none', 740, 'tiles', `${MARK}一覧にないデータベース`)])]),
    deals('d-deal', 'kintone'), deals('d-other', 'salesforce'),
  ],
});

async function boot(t) {
  const a = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify(sampleState()) } });
  t.after(() => a.close());
  const api = await a.api();
  const before = JSON.stringify(api.store.state);
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  assert.equal(JSON.stringify(api.store.state), before, '元の保存データは変わらない');
  assert.equal(api.store.state.designs[0].screens[0].parts[1].props.db.designId, null, 'アプリでは接続先が決まらない');
  return html;
}

test('名前だけで指定した関連レコード一覧とルックアップから、システムの中の画面設計へ移動する', async (t) => {
  const v = bootApp({ html: await boot(t), url: 'https://localhost/vendor/w.html' });
  t.after(() => v.close());
  const api = await v.api();
  const press = (sel) => {
    api.walkGoTo({ designId: 'd-cust', screenId: 's-det' });
    const el = v.document.querySelector(`#wk-stage ${sel}`);
    assert.ok(el, sel);
    el.dispatchEvent(new v.window.MouseEvent('click', { bubbles: true }));
    return `${api.walkState().designId}/${api.walkState().screenId}`;
  };
  const at = (id) => `[data-part-id="${id}"]`;
  assert.equal(press(`${at('p-tiles')} .ptl-new`), 'd-deal/d-deal-add', '［新規］');
  assert.equal(press(`${at('p-tiles')} .ptl-foot`), 'd-deal/d-deal-list', '「すべて表示」');
  assert.equal(press(`${at('p-tiles')} .wk-row`), 'd-deal/d-deal-det', '並べて表示の行');
  assert.equal(press(`${at('p-table')} .wk-relall`), 'd-deal/d-deal-list', '表の「一覧で表示」');
  assert.equal(press(at('p-lk')), 'd-deal/d-deal-det', 'ルックアップの値');
});

test('使用していない項目の名前と、画面に表示しない元のデータベースの名前は、HTML に入らない', async (t) => {
  assert.ok(!(await boot(t)).includes(MARK));
});
