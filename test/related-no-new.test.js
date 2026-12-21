'use strict';
// ［新規］を表示しない（2026-12-17。別セッションの報告による追加）: 関連レコード一覧の並べて表示の見出しの［新規］を、画面設計で消せなかった。
// 製品の関連リストには［新規］を表示しない設定があるので、props.noNew（true の時だけ持つ）を追加した。
//   1. 編集の画面・出力（同じ tilesHtml で描く）で［新規］を描かない。右のパネルのチェックと設定一覧の文
//   2. 操作確認モードで押せる所・check_walkthrough の deadEnds（追加の画面がない時）から外す
//   3. AI の edit_parts・layout_screen（props.noNew）・get_screen（parts[].noNew）
// 画面設計の名前と値は架空の業務（取引先・商談）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await tick(); await tick(); };
const screen = (id, name, kind, parts = []) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const design = (id, name, items, screens) => ({
  id, name, target: 'salesforce', look: 'salesforce', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items, screens,
  mapPos: {}, processPos: {}, flowPos: {},
});
const item = (id, name) => ({ id, name, type: 'text1', required: false, memo: '', props: {}, lookup: null, link: null });

// 取引先の詳細に、商談の関連レコード一覧（並べて表示）。商談には一覧と詳細だけがあり、追加の画面がない
function state({ noNew = false } = {}) {
  const rel = {
    id: 'p-rel', type: 'table', tableKind: 'related', x: 24, y: 160, w: 400, h: 240, no: 1, label: '商談',
    props: { display: 'tiles', db: { designId: 'd-deal', name: '商談', free: false }, columns: [{ id: 'c-1', ref: { itemId: 'i-deal', name: '商談名' } }],
      cond: { from: { itemId: null, name: '' }, to: { itemId: null, name: '' } }, sort: '', perPage: '', limit: '', ...(noNew ? { noNew: true } : {}) },
    view: { rows: 2, samples: { 'c-1': ['商談 1', '商談 2'] }, widths: {} },
  };
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      design('d-acc', '取引先', [item('i-acc', '取引先名')], [screen('s-acc-list', '取引先の一覧', 'list'), screen('s-acc-det', '取引先の詳細', 'detail', [rel])]),
      design('d-deal', '商談', [item('i-deal', '商談名')], [screen('s-deal-list', '商談の一覧', 'list'), screen('s-deal-det', '商談の詳細', 'detail')]),
    ],
  });
}
async function boot(t, opts = {}) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state(opts)) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const relProps = (api) => plain(api.store.state.designs[0].screens[1].parts[0].props);
const newIn = (a, root) => a.document.querySelectorAll(`${root} .part[data-part-id="p-rel"] .ptl-new`).length;
const relAddDeadEnds = async (api) => ok(await call(api, 'check_walkthrough', { target: 'salesforce' })).deadEnds.filter((x) => x.item && x.item.id === 'p-rel' && /新規/.test(JSON.stringify(x)));

test('編集の画面: ［新規］を表示しない時は［新規］を描かない。右のパネルのチェックで切り替え、設定一覧の文に書く', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-acc');
  api.openScreen('s-acc-det');
  assert.equal(newIn(a, '#stage'), 1, '最初は［新規］を描く');
  api.selectPart('p-rel');
  const box = a.document.querySelector('#side-settings [data-pf="props.noNew"]');
  assert.ok(box, '並べて表示の時に、チェックがある');
  box.checked = true;
  box.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  assert.equal(relProps(api).noNew, true);
  assert.equal(newIn(a, '#stage'), 0, '［新規］を描かない');
  assert.match(a.document.querySelector('#side-settings #pf-out').textContent, /［新規］を表示しない/);
  const box2 = a.document.querySelector('#side-settings [data-pf="props.noNew"]');
  box2.checked = false;
  box2.dispatchEvent(new a.window.Event('change', { bubbles: true }));
  assert.equal('noNew' in relProps(api), false, 'false の時は欄を持たない');
  assert.equal(newIn(a, '#stage'), 1);
});

test('操作確認モードと check_walkthrough: ［新規］を表示しない時は、押せる所にも deadEnds にもならない', async (t) => {
  const on = await boot(t);
  assert.equal((await relAddDeadEnds(on.api)).length, 1, '追加の画面がない［新規］は deadEnds に数える');
  const off = await boot(t, { noNew: true });
  assert.deepEqual(await relAddDeadEnds(off.api), [], '［新規］を表示しない時は数えない');
  const d = off.api.store.state.designs[0];
  assert.deepEqual(plain(off.api.walkMovesOf(d, d.screens[1], 'salesforce').filter((m) => m.via === 'reladd')), []);
  off.api.openDesign('d-acc');
  off.api.openScreen('s-acc-det');
  off.api.runCommand('startWalkthrough');
  await settle();
  assert.equal(newIn(off.a, '#wk-stage'), 0);
  assert.ok(off.a.document.querySelector('#wk-stage .part[data-part-id="p-rel"] .ptl-foot.wk-go'), '［すべて表示］は押せるまま');
});

test('出力: PDF のページと、画面設計の HTML（単体で開いた画面）にも、［新規］を表示しない時は［新規］を描かない', async (t) => {
  const pdfNew = (api) => {
    const d = api.store.state.designs[0];
    const doc = api.exportDocument(d, api.store.state, { paper: 'A4', orient: 'landscape', cover: false, map: false, items: false, process: false, flow: false }, OLD);
    return (doc.pages.join('\n').match(/class="ptl-new"/g) || []).length;
  };
  const htmlNew = async (api) => {
    const html = api.buildStandaloneHtml(api.store.state.designs[0], api.store.state);
    const b = bootApp({ html, url: 'https://localhost/vendor/acc.html' });
    t.after(() => b.close());
    const api2 = await b.api();
    api2.openScreen('s-acc-det');
    return newIn(b, '#stage');
  };
  const on = await boot(t);
  assert.equal(pdfNew(on.api), 1, '最初は PDF に［新規］を描く');
  assert.equal(await htmlNew(on.api), 1, '最初は HTML に［新規］を描く');
  const off = await boot(t, { noNew: true });
  assert.equal(pdfNew(off.api), 0, 'PDF に描かない');
  assert.equal(await htmlNew(off.api), 0, 'HTML に描かない');
});

test('AI: edit_parts の props.noNew で切り替え、get_screen の parts[].noNew で読む。true・false・null のほかは断る', async (t) => {
  const { api } = await boot(t);
  const edit = (noNew) => call(api, 'edit_parts', { design: '取引先', screen: '取引先の詳細', ops: [{ op: 'update', part: 'p-rel', props: { noNew } }] });
  ok(await edit(true));
  assert.equal(relProps(api).noNew, true);
  const sc = ok(await call(api, 'get_screen', { design: '取引先', screen: '取引先の詳細' }));
  assert.equal(sc.parts.find((p) => p.id === 'p-rel').noNew, true);
  assert.match(sc.parts.find((p) => p.id === 'p-rel').setting, /［新規］を表示しない/);
  ok(await edit(null));
  assert.equal('noNew' in relProps(api), false);
  assert.equal((await edit('はい')).ok, false);
});
