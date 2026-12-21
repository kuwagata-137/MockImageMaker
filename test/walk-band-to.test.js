'use strict';
// 編集移動先・追加移動先（画面の欄 editTo・addTo。2026-12-17。統括役の依頼）: 1 つの画面設計に画面種別が編集の画面が 2 つ以上ある時、
// 操作確認モードで詳細の画面の帯の鉛筆を押すと、どの詳細の画面からも最初の編集の画面へ移っていた。詳細の画面に編集移動先、
// 一覧・詳細の画面に追加移動先を選ぶ欄を追加し、選んだ画面へ移る（選ばない時は今までどおり最初の画面）。
// 画面設計の名前と値は架空の業務（請求管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { crawler } = require('../tools/walk-crawl-engine');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const screen = (id, name, kind, parts = [], extra = {}) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const button = (id, label, y, screenId) => ({ id, type: 'button', x: 40, y, w: 200, h: 40, no: null, label, props: { style: 'normal', action: '', to: 'screen', designId: '', screenId, url: '' } });

// 請求管理（kintone）: 請求の一覧（追加移動先 → 月次の追加。［月次の詳細］で月次の詳細へ）・請求の詳細（編集移動先なし）・月次の詳細（編集移動先 → 月次の編集）・
// 請求の編集・月次の編集・請求の追加・月次の追加
function state(look = 'kintone') {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-bill', name: '請求管理', target: look, look, bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
      screens: [
        screen('s-list', '請求の一覧', 'list', [button('b-m', '月次の詳細', 120, 's-mdet'), button('b-d', '請求の詳細', 180, 's-det')], { addTo: 's-madd' }),
        screen('s-det', '請求の詳細', 'detail'),
        screen('s-mdet', '月次の詳細', 'detail', [], { editTo: 's-medit' }),
        screen('s-edit', '請求の編集', 'edit'),
        screen('s-medit', '月次の編集', 'edit'),
        screen('s-add', '請求の追加', 'add'),
        screen('s-madd', '月次の追加', 'add'),
      ],
      mapPos: {}, processPos: {}, flowPos: {},
    }],
  });
}
async function boot(t, look) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state(look)) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const design = (api) => api.store.state.designs[0];
const scr = (api, id) => design(api).screens.find((s) => s.id === id);
const bandTo = (api, sid, via, look = 'kintone') => plain(api.walkMovesOf(design(api), scr(api, sid), look).filter((m) => m.via === via).map((m) => m.to && m.to.screenId));
const where = (a) => norm(a.document.querySelector('#wk-band .wk-where').textContent);

test('押して移れる先: 帯の鉛筆・［＋］は、編集移動先・追加移動先の画面へ。選んでいない画面は最初の画面へ（kintone と Salesforce）', async (t) => {
  const { api } = await boot(t);
  assert.deepEqual(bandTo(api, 's-mdet', 'edit'), ['s-medit'], '月次の詳細の鉛筆は、月次の編集へ');
  assert.deepEqual(bandTo(api, 's-det', 'edit'), ['s-edit'], '編集移動先のない詳細の画面は、最初の編集の画面へ');
  assert.deepEqual(bandTo(api, 's-list', 'add'), ['s-madd'], '一覧の［＋］は、追加移動先へ');
  assert.deepEqual(bandTo(api, 's-det', 'add'), ['s-add']);
  const sf = await boot(t, 'salesforce');
  assert.deepEqual(bandTo(sf.api, 's-mdet', 'edit', 'salesforce'), ['s-medit'], 'Salesforce の詳細の［編集］');
  assert.deepEqual(bandTo(sf.api, 's-list', 'add', 'salesforce'), ['s-madd'], 'Salesforce の一覧の［新規］');
  const r = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  assert.deepEqual(r.unreachable.map((x) => x.screen.name), [], '2 つ目の編集・追加の画面にもたどり着ける');
});

test('操作確認モード: 詳細の画面の鉛筆と一覧の［＋］を押すと、選んだ画面へ移る', async (t) => {
  const { a, api } = await boot(t);
  const go = async (sid) => { api.walkGoTo({ designId: 'd-bill', screenId: sid }); await settle(); };
  api.openDesign('d-bill');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  click(a.document.querySelector('#wk-stage .wkk-add'));
  await settle();
  assert.match(where(a), /画面「月次の追加」/);
  await go('s-mdet');
  click(a.document.querySelector('#wk-stage .wkk-edit'));
  await settle();
  assert.match(where(a), /画面「月次の編集」/);
  await go('s-det');
  click(a.document.querySelector('#wk-stage .wkk-edit'));
  await settle();
  assert.match(where(a), /画面「請求の編集」/, '編集移動先のない詳細の画面は、今までどおり');
});

test('右のパネル: 詳細の画面に編集移動先・追加移動先、一覧の画面に追加移動先の欄。選ぶと保存し、（指定なし）で外す', async (t) => {
  const { a, api } = await boot(t);
  const sel = (sk) => a.document.querySelector(`#side-settings [data-field="screen-${sk}-to"]`);
  api.openDesign('d-bill');
  api.openScreen('s-det');
  api.selectNone && api.selectNone();
  await settle();
  assert.ok(sel('edit') && sel('add'), '詳細の画面には 2 つの欄');
  assert.deepEqual([...sel('edit').options].map((o) => o.textContent), ['（指定なし）', '請求の編集', '月次の編集']);
  sel('edit').value = 's-medit';
  sel('edit').dispatchEvent(new a.window.Event('change', { bubbles: true }));
  await settle();
  assert.equal(scr(api, 's-det').editTo, 's-medit');
  api.openScreen('s-list');
  await settle();
  assert.ok(!sel('edit') && sel('add'), '一覧の画面は追加移動先だけ');
  sel('add').value = '';
  sel('add').dispatchEvent(new a.window.Event('change', { bubbles: true }));
  await settle();
  assert.equal('addTo' in scr(api, 's-list'), false, '（指定なし）で外す');
  api.openScreen('s-edit');
  await settle();
  assert.ok(!sel('edit') && !sel('add'), '編集の画面には欄を表示しない');
});

test('AI: edit_screen の editTo・addTo（画面の名前か id。null で外す）と get_screen。画面種別の合わない画面は断る', async (t) => {
  const { api } = await boot(t);
  const edit = (op) => call(api, 'edit_screen', { design: '請求管理', ops: [{ op: 'update', ...op }] });
  ok(await edit({ screen: '請求の詳細', editTo: '月次の編集' }));
  assert.equal(scr(api, 's-det').editTo, 's-medit');
  const g = ok(await call(api, 'get_screen', { design: '請求管理', screen: '請求の詳細' }));
  assert.equal(g.editTo || (g.screen || {}).editTo, '月次の編集');
  ok(await edit({ screen: '請求の詳細', editTo: null }));
  assert.equal('editTo' in scr(api, 's-det'), false);
  assert.equal((await edit({ screen: '請求の詳細', editTo: '月次の追加' })).ok, false, '編集の画面でない画面は断る');
  assert.equal((await edit({ screen: '請求の編集', editTo: '月次の編集' })).ok, false, '詳細の画面でない画面には書けない');
});

test('画面設計の複製: 編集移動先・追加移動先を、複製した画面の id に付け直す', async (t) => {
  const { api } = await boot(t);
  const id = api.actions.duplicateDesign('d-bill');
  const c = api.store.state.designs.find((d) => d.id === id);
  const byName = (n) => c.screens.find((s) => s.name === n);
  assert.equal(byName('月次の詳細').editTo, byName('月次の編集').id);
  assert.equal(byName('請求の一覧').addTo, byName('月次の追加').id);
});

test('巡回ツール: 詳細の画面ごとに鉛筆を押し、選んだ編集の画面にたどり着く（外れ 0 件）', async (t) => {
  const { a, api } = await boot(t);
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  a.close();
  const r = await crawler(html).run();
  assert.deepEqual({ unreachable: r.unreachable, pageErrors: r.pageErrors, stuck: r.stuck }, { unreachable: [], pageErrors: [], stuck: [] });
});
