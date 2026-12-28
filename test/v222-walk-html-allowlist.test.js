'use strict';
// v2.2.2 の K5（追加分）: 操作確認用 HTML は、操作確認に必要な欄だけを入れる（許可した欄の一覧。walkOut で始まる関数）。
// 画面に表示されない欄に目印の文字を入れて出力し、HTML の文字列全体を検索する。表示と判定が、情報を外す前のデータと同じことも確かめる。見本は架空の業務（備品の貸出）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const AT = '2019-02-03T04:05:06.000Z'; // 作成日時と更新日時（HTML の文字列から検索する）
const MARK = 'かくし';
const UNKNOWN = 'しらない欄';
const part = (id, type, y, extra) => ({ id, type, x: 40, y, w: 300, h: 60, no: 1, memo: `${MARK}メモ`, ...extra });
const screen = (id, name, kind, parts, extra = {}) => ({ id, name, kind, device: 'pc', height: 1600, showHeader: true, parts,
  callouts: [{ id: `k-${id}`, x: 900, y: 60, w: 200, h: 80, text: `${MARK}吹き出し`, color: 'yellow', target: null, tip: 'dot' }], ...extra });
const design = (id, name, items, screens, extra = {}) => ({ id, name, target: 'kintone', look: 'kintone', description: `${MARK}説明`, createdAt: AT, updatedAt: AT, items, screens, revisions: [], ...extra });
const item = (id, name, type, props = {}, extra = {}) => ({ id, name, type, memo: `${MARK}項目のメモ`, props, ...extra });
const to = (designId, screenId, action = '') => ({ to: 'screen', designId, screenId, action });

// 目印を入れた見本。貸出（一覧・登録・詳細・返却確認）が、備品（ルックアップ元）・取引先（範囲の外）・ごみ箱の画面設計を参照する
function sampleState() {
  const states = [{ id: 't1', name: '申請前' }, { id: 't2', name: '承認待ち' }, { id: 't3', name: '貸出中' }];
  const rent = design('d-rent', '備品の貸出', [
    item('i-name', '貸出先の名前', 'text1', { maxLen: `${MARK}最大文字数`, initial: `${MARK}初期値` }, {
      kintone: { type: 'SINGLE_LINE_TEXT', code: `${MARK}コード` }, link: { designId: 'd-src', itemId: 'x', name: `${MARK}取り込み元の項目`, designName: `${MARK}取り込み元の画面設計` } }),
    item('i-code', '備品番号', 'text1', {}, { lookup: { db: { designId: 'd-goods', name: `${MARK}元の画面設計の控え`, free: false },
      key: { itemId: 'g-code', name: `${MARK}検索する項目の控え` }, copies: [{ from: { itemId: 'g-secret', name: `${MARK}写す元の控え` }, to: { itemId: 'i-goods', name: `${MARK}写す先の控え` } }] } }),
    item('i-goods', '借りる備品', 'text1'),
    item('i-num', '数量', 'number', { unit: '個', min: `${MARK}最小`, max: `${MARK}最大`, decimals: `${MARK}けた` }),
    item('i-calc', '合計日数', 'calc', { formula: `${MARK}計算式`, unit: '日' }, { kintone: { type: 'CALC', code: `${MARK}計算コード`, formula: `${MARK}kintone の式` } }),
    item('i-st', '貸出の状況', 'status', { states, actions: [
      { id: 'a1', name: '申請する', from: 't1', to: 't2', role: `${MARK}申請する役割`, cond: `${MARK}申請の条件` },
      { id: 'a2', name: '承認する', from: 't2', to: 't3', role: '備品の係', cond: `${MARK}承認の条件` },
      { id: 'a3', name: `${MARK}画面にない操作`, from: 't3', to: 't1', role: '返却の係', cond: `${MARK}画面にない条件` },
    ] }),
    item('i-hidden', `${MARK}置いていない項目`, 'dropdown', { options: [`${MARK}置いていない選択肢`] }),
    item('i-hidst', `${MARK}置いていないステータス`, 'status', { states: [{ id: 'h1', name: `${MARK}ステータスの名前` }, { id: 'h2', name: `${MARK}ステータスの名前 2` }], actions: [] }),
  ], [
    screen('s-list', '貸出の一覧', 'list', [
      part('p-tbl', 'table', 120, { tableKind: 'records', w: 800, h: 240, label: '貸出の表', view: { rows: 2, samples: { c1: ['山の会', '海の会', `${MARK}描かない行`] }, widths: {} },
        props: { columns: [{ id: 'c1', ref: { itemId: 'i-name', name: `${MARK}列の控え` } }], rowTo: { designId: '', screenId: 's-det' }, cond: `${MARK}絞り込みの条件`, sort: `${MARK}並び順` } }),
      part('p-add', 'button', 60, { label: '貸出を登録する', props: { style: 'primary', ...to('', 's-add', `${MARK}文。「返却確認」を開く`) } }),
      part('p-dead', 'button', 400, { label: '一覧を印刷する', props: { style: 'normal', action: `${MARK}印刷の文`, url: `${MARK}使わない URL` } }),
      part('p-out', 'button', 480, { label: '取引先を開く', props: to('d-out', 's-out1') }),
      part('p-gone', 'button', 560, { label: '古い台帳を開く', props: to('d-trash', 's-trash') }),
    ]),
    screen('s-add', '貸出の登録', 'add', [
      part('p-name', 'text1', 60, { itemId: 'i-name' }), part('p-code', 'text1', 130, { itemId: 'i-code' }), part('p-goods', 'text1', 200, { itemId: 'i-goods' }),
      part('p-num', 'number', 270, { itemId: 'i-num' }), part('p-search', 'search', 340, { label: `${MARK}検索欄の名前`, props: { items: ['i-hidden'], button: true } }),
    ]),
    screen('s-det', '貸出の詳細', 'detail', [
      part('p-stat', 'status', 60, { itemId: 'i-st', view: { current: 't1', showWord: true } }), part('p-calc', 'calc', 130, { itemId: 'i-calc' }),
      part('p-ask', 'button', 200, { label: '申請する', viewers: ['借りる人'], props: { style: 'primary' } }), part('p-ok', 'button', 270, { label: '承認する', viewers: ['備品の係'], props: { style: 'primary' } }),
    ]),
    screen('s-back', '返却確認', 'other', [part('p-h', 'heading', 60, { label: '返却の見出し' })]),
  ]);
  const goods = design('d-goods', '備品', [item('g-code', '備品のコード', 'text1'), item('g-secret', `${MARK}備品の置いていない項目`, 'text1')],
    [screen('s-goods', '備品の一覧', 'list', [part('p-g', 'text1', 60, { itemId: 'g-code' })])]);
  const outer = (id, name, screens, extra) => design(id, name, [], screens, { target: 'salesforce', look: 'salesforce', ...extra });
  return {
    schemaVersion: 4, settings: { customTargets: [`${MARK}ほかのシステム`], mapPos: {} },
    systems: [{ id: 'y-1', name: '備品管理', description: `${MARK}アプリの説明`, target: 'kintone', createdAt: AT, updatedAt: AT, designIds: ['d-rent', 'd-goods'],
      roles: [{ id: 'l-1', name: `${MARK}アプリの役割`, memo: '' }], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [],
      navTabs: [{ name: `${MARK}Salesforce のタブ`, designId: 'd-rent', screenId: 's-list' }] }],
    designs: [rent, goods, outer('d-out', '取引先', [screen('s-out1', '取引先の一覧', 'list', []), screen('s-out2', `${MARK}移動先ではない画面`, 'other', [])]),
      outer('d-trash', `${MARK}ごみ箱の画面設計`, [screen('s-trash', `${MARK}ごみ箱の画面`, 'list', [])], { trashedAt: AT }),
      outer('d-src', `${MARK}参照のない画面設計`, [screen('s-src', `${MARK}参照のない画面`, 'list', [])])],
    bizFlows: [],
  };
}
// 全部の階層のデータに、アプリが知らない欄を加える（値は、場所が分かる目印）
function addUnknown(v, path = 'data') {
  if (Array.isArray(v)) { v.forEach((x, i) => addUnknown(x, `${path}[${i}]`)); return v; }
  if (!v || typeof v !== 'object') return v;
  Object.entries(v).forEach(([k, x]) => addUnknown(x, `${path}.${k}`));
  if (!/\.(samples|widths)$/.test(path)) v.zzNew = `${UNKNOWN}:${path}`; // 見本の値と列の幅は、列の id ごとの値だけを持つ
  return v;
}
async function boot(t, state) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
async function open(t, html) {
  const v = bootApp({ html, url: 'https://localhost/vendor/w.html' });
  t.after(() => v.close());
  return { v, api: await v.api() };
}
const marksIn = (text, mark) => [...new Set(text.match(new RegExp(`${mark}[^"\\\\<]*`, 'g')) || [])];
const flat = (s) => s.replace(/\s+/g, ' ').trim();

test('画面に表示されない欄の文字が、HTML の文字列のどこにも残らない', async (t) => {
  const { api } = await boot(t, sampleState());
  const before = JSON.stringify(api.store.state);
  assert.ok(marksIn(before, MARK).length > 40, '見本の保存データに目印がある');
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  assert.deepEqual(marksIn(html, MARK), []);
  assert.ok(!html.includes('2019-02-03'), '作成日時と更新日時');
  ['貸出先の名前', '山の会', '貸出を登録する', '備品のコード', '備品の係', '返却の係', '借りる人', '個', '取引先の一覧', '承認待ち'].forEach((s) => assert.ok(html.includes(s), `画面に表示する「${s}」は入る`));
  assert.equal(JSON.stringify(api.store.state), before, '元の保存データは変わらない');
});

test('アプリが知らない欄は、どの階層にあっても HTML に入らない', async (t) => {
  const { api } = await boot(t, addUnknown(sampleState()));
  const kept = marksIn(JSON.stringify(api.store.state), UNKNOWN).join('\n');
  ['designs[0]', 'screens[0]', 'parts[0]', 'items[0]', 'states[0]', 'actions[0]', 'columns[0]', 'systems[0]']
    .forEach((p) => assert.ok(kept.includes(p), `見本の保存データの ${p} に、知らない欄がある`));
  assert.deepEqual(marksIn(api.buildWalkHtml(api.store.state, 'kintone'), UNKNOWN), []);
});

// アイテムの種類の設定（props）のうち、操作確認用 HTML に入れないもの。移動先の欄（to・designId など）と「押したとき」の文は、形を変えて入れる
const NOT_COPIED = {
  text1: ['maxLen', 'initial'], text2: ['maxLen', 'initial'], number: ['min', 'max', 'decimals', 'initial'], date: ['initial', 'initialDate'], datetime: ['initial'],
  file: ['accept', 'maxCount'], user: ['scope', 'multiple', 'initial'], calc: ['formula'], graph: ['byItem', 'byUnit', 'agg', 'aggItem'], search: ['items'],
  button: ['action', 'to', 'designId', 'screenId', 'url'], link: ['to', 'designId', 'screenId', 'url'],
};
test('アイテムの設定は、全部が「入れる」か「入れない」のどちらかに分けてある（設定を追加した時に、どちらにするかを決める）', async (t) => {
  const { api } = await boot(t, sampleState());
  for (const [type, def] of Object.entries(api.PART_TYPES)) {
    const kept = [...(api.WALK_OUT_PROPS[type] || [])], dropped = NOT_COPIED[type] || [];
    assert.deepEqual([...kept, ...dropped].sort(), Object.keys(def.props || {}).sort(), `種類「${type}」の設定`);
  }
});

test('表示と判定（たどり着けない画面・押しても移らない所・表示対象）が、情報を外す前のデータと同じ', async (t) => {
  const { api } = await boot(t, sampleState());
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  // 情報を外す前のデータを、同じ HTML に入れる（範囲外の画面設計は、移動先の名前だけを渡す形のまま）
  const state = JSON.parse(JSON.stringify(api.store.state));
  const payload = JSON.parse(JSON.stringify(api.walkPayload(api.store.state, 'kintone')));
  payload.data = { ...state, designs: state.designs.filter((d) => ['d-rent', 'd-goods'].includes(d.id)) };
  payload.data.systems.forEach((y) => { y.roles = []; });
  const full = html.replace(/(<script type="application\/json" id="mim-embedded">)[\s\S]*?(<\/script>)/, (m, a, b) => a + JSON.stringify(payload).replace(/</g, '\\u003c') + b);
  assert.ok(full.includes(MARK), '情報を外す前のデータが入っている');
  const look = async (src) => {
    const { v, api: b } = await open(t, src);
    const out = {};
    const st = b.store.state;
    const scope = b.walkScope(st, 'kintone');
    for (const viewer of ['', '借りる人', '備品の係']) {
      b.walkState().viewer = viewer;
      for (const d of scope.designs) for (const s of d.screens) {
        b.walkGoTo({ designId: d.id, screenId: s.id });
        out[`${viewer} ${d.id}/${s.id}`] = flat(v.document.querySelector('#wk-stage').innerHTML);
      }
    }
    const reach = b.walkReach(scope);
    out.reach = [...reach].sort();
    out.lost = JSON.stringify([...b.walkLostReasons(st, scope, reach)]);
    out.dead = scope.designs.flatMap((d) => d.screens.flatMap((s) => b.walkDeadEndsOf(st, d, s, scope.look).map((x) => JSON.stringify([d.id, s.id, x.label, x.reason]))));
    return JSON.parse(JSON.stringify(out));
  };
  const a = await look(full), b = await look(html);
  assert.ok(!a.reach.includes('d-rent:s-back'), '返却確認は、たどり着けない画面');
  assert.ok(a.dead.some((x) => x.includes('一覧を印刷する')), '［一覧を印刷する］は、押しても移らない所');
  assert.deepEqual(b, a);
});

test('範囲外の移動先: 画面設計と画面の名前を通知に表示する。ごみ箱の画面設計は、名前の代わりに一般的な文を表示する', async (t) => {
  const { api } = await boot(t, sampleState());
  const { v, api: b } = await open(t, api.buildWalkHtml(api.store.state, 'kintone'));
  b.walkGoTo({ designId: 'd-rent', screenId: 's-list' });
  const press = (id) => {
    v.document.querySelector(`#wk-stage [data-part-id="${id}"]`).dispatchEvent(new v.window.MouseEvent('click', { bubbles: true }));
    return flat(v.document.querySelector('#wk-msg').textContent);
  };
  assert.match(press('p-out'), /画面設計「取引先」の画面「取引先の一覧」へ移ります（この HTML には入っていません）/);
  assert.match(press('p-gone'), /ほかの画面設計の画面へ移ります（この HTML には入っていません）/);
});

test('ステータスの操作と「次の作業者」は、今までどおり動く', async (t) => {
  const { api } = await boot(t, sampleState());
  const { v, api: b } = await open(t, api.buildWalkHtml(api.store.state, 'kintone'));
  b.walkGoTo({ designId: 'd-rent', screenId: 's-det' });
  v.document.querySelector('#wk-stage [data-part-id="p-ask"]').dispatchEvent(new v.window.MouseEvent('click', { bubbles: true }));
  assert.match(flat(v.document.querySelector('#wk-stage').textContent), /承認待ち/);
  assert.match(flat(v.document.querySelector('#walk-root').textContent), /備品の係/);
});

test('HTML のタイトル・スタイル・スクリプトに、パソコンの中の場所とユーザー名がない', async (t) => {
  const { api } = await boot(t, sampleState());
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  assert.match(html, /<title>kintone_操作確認<\/title>/);
  assert.doesNotMatch(html, /[A-Za-z]:(\\+|\/)Users(\\+|\/)|\/home\/|AppData/);
  const user = process.env.USERNAME || process.env.USER || '';
  if (user.length > 4) assert.ok(!html.includes(user), 'ユーザー名');
});
