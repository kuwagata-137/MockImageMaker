'use strict';
// 画面と画面設計を複製した時の、グループ枠・レコードの見出しの所属（inFrame）のテスト（v2.1.0 の受入修正）。
// 複製した画面のアイテムは、複製した画面のグループ枠を指す。前に壊れたデータも、読み込む時に位置から入れ直す。
// 画面設計の名前は架空の業務（顧客管理など）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const $ = (app, sel) => app.document.querySelector(sel);
const scr = (api, did, sid) => api.store.state.designs.find((d) => d.id === did).screens.find((s) => s.id === sid);

// グループ枠（中にテキスト 2 つ）・レコードの見出し（中にボタン 1 つ）・外のテキスト 1 つを置いた画面設計を開いて起動する
async function bootFramed(t, opts) {
  const app = bootApp(opts);
  const api = await app.api();
  t.after(() => app.close());
  const did = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(did);
  const sid = api.currentScreen().id;
  const put = (type, [x, y, w, h]) => {
    const id = api.actions.addPart(did, sid, type, { x, y });
    if (w) api.actions.movePart(did, sid, id, { x, y, w, h });
    return id;
  };
  const btn = put('button', [1040, 72, 96, 40]);
  const head = put('recordHead', [32, 56]);
  const frame = put('frame', [40, 240, 600, 320]);
  const a = put('text1', [56, 280, 240, 64]);
  const b = put('text1', [320, 280, 240, 64]);
  const out = put('text1', [700, 280, 240, 64]);
  return { app, api, did, sid, ids: { btn, head, frame, a, b, out } };
}

// 画面の、アイテムの並びの順番 → 入っているアイテムの並びの順番（どこにも入っていなければ null）
const frameMap = (sc) => plain(sc.parts.map((p) => (p.inFrame ? sc.parts.findIndex((x) => x.id === p.inFrame) : null)));
// 画面の中の inFrame が、すべて同じ画面のアイテムを指しているか
const refsInside = (sc) => sc.parts.every((p) => !p.inFrame || sc.parts.some((x) => x.id === p.inFrame));

test('画面の複製: 複製した画面のアイテムは、複製した画面のグループ枠とレコードの見出しに入る。設定一覧の中のアイテムも正しい', async (t) => {
  const { app, api, did, sid, ids } = await bootFramed(t);
  const src = api.currentScreen();
  assert.equal(scr(api, did, sid).parts.find((p) => p.id === ids.btn).inFrame, ids.head, '元の画面: ボタンは見出しに入る');
  const copyId = api.actions.duplicateScreen(did, sid);
  const copy = scr(api, did, copyId);
  assert.ok(refsInside(copy), '複製した画面の inFrame は、複製した画面のアイテムを指す');
  assert.deepEqual(frameMap(copy), frameMap(src), '所属の形は元の画面と同じ');
  assert.ok(copy.parts.every((p) => !Object.values(ids).includes(p.id)), 'アイテムの id は付け直す');
  api.openScreen(copyId);
  const f = copy.parts[src.parts.findIndex((p) => p.id === ids.frame)];
  api.selectPart(f.id);
  const nos = [ids.a, ids.b].map((id) => src.parts.find((p) => p.id === id).no).join('・');
  assert.equal($(app, '#pf-out').textContent, `中のアイテム＝${nos}`, '複製した画面のグループ枠の設定一覧に、中のアイテムの番号を出す');
});

test('画面設計の複製: すべての画面の inFrame を、複製した画面設計のアイテムに付け直す', async (t) => {
  const { api, did, sid } = await bootFramed(t);
  const copyDid = api.actions.duplicateDesign(did);
  const copy = plain(api.store.state.designs.find((d) => d.id === copyDid));
  const sc = copy.screens[0];
  assert.ok(refsInside(sc));
  assert.deepEqual(frameMap(sc), frameMap(scr(api, did, sid)));
});

test('AI の add_screen の copyOf: 複製した画面のアイテムは、複製した画面のグループ枠とレコードの見出しに入る', async (t) => {
  const { api, did, sid } = await bootFramed(t);
  const name = scr(api, did, sid).name;
  const r = plain(await api.aiDispatch('add_screen', { design: did, copyOf: name, name: '確認' }, { session: 's-1', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  const copy = api.store.state.designs.find((d) => d.id === did).screens.find((s) => s.name === '確認');
  assert.ok(refsInside(copy));
  assert.deepEqual(frameMap(copy), frameMap(scr(api, did, sid)));
  const g = plain(await api.aiDispatch('get_screen', { design: did, screen: '確認' }, { session: 's-1', client: 'claude-code' }));
  const kids = (g.result.parts || []).filter((p) => p.inFrame);
  assert.equal(kids.length, 3, 'get_screen の inFrame も、複製した画面のアイテムを返す');
  assert.ok(kids.every((p) => copy.parts.some((x) => x.id === p.inFrame.id)));
});

// 壊れたデータ: 2 つ目の画面（複製した画面）のアイテムが、1 つ目の画面のグループ枠を指したまま残っている
const P = (id, type, x, y, extra = {}) => ({ id, type, x, y, w: type === 'frame' ? 400 : 160, h: type === 'frame' ? 240 : 64, no: null, label: 'x', props: type === 'frame' ? { color: 'blue' } : {}, ...extra });
const SC = (id, name, parts) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', itemView: 'input', callouts: [], parts });
const brokenState = (screens) => ({
  schemaVersion: 3, settings: { customTargets: [], mapPos: {} }, systems: [],
  designs: [{
    id: 'd1', name: '顧客管理', target: 'other', look: 'standard', bandTabs: [], description: '',
    createdAt: '2026-10-27T00:00:00.000Z', updatedAt: '2026-10-27T00:00:00.000Z', trashedAt: null, revisions: [], items: [],
    screens, mapPos: {}, processPos: {}, flowPos: {},
  }],
});

test('壊れたデータ: ほかの画面のグループ枠を指す inFrame は、読み込む時に、真ん中がある同じ画面のグループ枠に入れ直す。どこにもなければ外す', async (t) => {
  const state = brokenState([
    SC('s1', '詳細', [P('f1', 'frame', 40, 80), P('p1', 'heading', 56, 120, { inFrame: 'f1' })]),
    SC('s2', '詳細 のコピー', [
      P('f2', 'frame', 40, 80),
      P('p2', 'heading', 56, 120, { inFrame: 'f1' }), // 真ん中は f2 の中
      P('p3', 'heading', 600, 400, { inFrame: 'f1' }), // どこのグループ枠にも入らない
    ]),
  ]);
  const app = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify(state) } });
  t.after(() => app.close());
  const api = await app.api();
  const s2 = api.store.state.designs[0].screens[1];
  assert.equal(s2.parts.find((p) => p.id === 'p2').inFrame, 'f2');
  assert.equal('inFrame' in s2.parts.find((p) => p.id === 'p3'), false);
  api.openDesign('d1');
  api.openScreen('s2');
  assert.ok(app.document.querySelector('#stage .screen .part'), '壊れたデータでも画面を描ける');
});

test('壊れたデータ: 2 つの画面でグループ枠の id が重なっていた時も、id を付け直したグループ枠に、中のアイテムを入れ直す', async (t) => {
  const state = brokenState([
    SC('s1', '詳細', [P('f1', 'frame', 40, 80), P('p1', 'heading', 56, 120, { inFrame: 'f1' })]),
    SC('s2', '詳細 のコピー', [P('f1', 'frame', 40, 80), P('p2', 'heading', 56, 120, { inFrame: 'f1' })]),
  ]);
  const app = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify(state) } });
  t.after(() => app.close());
  const api = await app.api();
  const [s1, s2] = api.store.state.designs[0].screens;
  assert.equal(s1.parts[1].inFrame, 'f1');
  assert.notEqual(s2.parts[0].id, 'f1', '後のほうのグループ枠の id を付け直す');
  assert.equal(s2.parts[1].inFrame, s2.parts[0].id);
});
