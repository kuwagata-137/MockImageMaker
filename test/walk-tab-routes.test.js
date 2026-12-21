'use strict';
// v2.1.0 の受入修正（別セッションの報告）: 製品では、詳細の画面のタブの中身が、レコードの項目の値（例 種別）によって変わる。
// タブ移動先（tabTargets）は 1 つの画面しか指せないため、タブ移動先に、行移動先（rowTo）と同じ形の条件別（props.tabRoutes。
// tabs と同じ順の [[{ when, designId, screenId }]]）を追加した。
//   1. 操作確認モード: タブを押すと、今のレコードの項目の値と同じ when の移動先へ移る。合わない時はタブ移動先、それもない時は、進む条件を選ぶウィンドウ
//   2. 押して移れる先の一覧（walkMovesOf）・check_walkthrough の branchGaps・get_flow・get_screen も、条件別のタブ移動先を数える
//   3. AI の edit_parts・layout_screen で書く（{ タブの名前: [...] }・配列・null）。タブの名前を書き直すと、同じ名前の位置へ移る
//   4. 右のパネルでカードを追加・削除し、設定一覧の文に表示する
// 画面設計の名前と値は架空の業務（点検記録・種別A〜C）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { walker, settle, click } = require('./walk-scenario-walker');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const ref = (screenId, designId = '') => ({ designId, screenId });
const at = (x, y, w, h) => ({ x, y, w, h, no: null });
const screen = (id, name, kind, parts = []) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const item = (id, name, type, props = {}) => ({ id, name, type, required: false, memo: '', props, lookup: null, link: null });
const ROUTES = [{ when: '種別A', ...ref('s-la') }, { when: '種別B', ...ref('s-lb') }];

// 点検記録（kintone）: 点検の一覧（レコード一覧。列は点検名・種別）→ 点検の詳細（ドロップダウン「種別」の見本の値は「種別A」・タブ「基本」「台帳」）。
// タブ「台帳」は、種別A → 台帳（種別A）、種別B → 台帳（種別B）、ほか（種別C）→ 台帳（共通）
function state({ common = true } = {}) {
  const records = {
    id: 'p-rec', type: 'table', tableKind: 'records', ...at(40, 120, 800, 160), label: '点検の一覧',
    props: { columns: [{ id: 'c-name', ref: { itemId: 'i-name', name: '点検名' } }, { id: 'c-kind', ref: { itemId: 'i-kind', name: '種別' } }] },
    view: { rows: 3, samples: { 'c-name': ['点検 1', '点検 2', '点検 3'], 'c-kind': ['種別A', '種別B', '種別C'] }, widths: {} },
  };
  const kind = { id: 'p-kind', type: 'dropdown', itemId: 'i-kind', ...at(40, 120, 320, 64), sample: '種別A' };
  const tabs = {
    id: 'p-tabs', type: 'tabs', ...at(40, 220, 480, 40), no: 1, label: '', // 番号を付ける（設定一覧に出す）
    props: { tabs: ['基本', '台帳'], current: '基本', tabTargets: [null, common ? ref('s-ledger') : null], tabRoutes: [[], ROUTES] },
  };
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-chk', name: '点検記録', target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [],
      items: [item('i-name', '点検名', 'text1'), item('i-kind', '種別', 'dropdown', { options: ['種別A', '種別B', '種別C'], initial: '' })],
      screens: [
        screen('s-list', '点検の一覧', 'list', [records]),
        screen('s-det', '点検の詳細', 'detail', [kind, tabs]),
        screen('s-la', '台帳（種別A）', 'other'), screen('s-lb', '台帳（種別B）', 'other'), screen('s-ledger', '台帳（共通）', 'other'),
      ],
      mapPos: {}, processPos: {}, flowPos: {},
    }],
  });
}
async function boot(t, opts = {}) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state(opts)) } });
  t.after(() => a.close());
  const api = await a.api();
  return { a, api };
}
async function walkFrom(t, opts = {}) {
  const { a, api } = await boot(t, opts);
  api.openDesign('d-chk');
  api.openScreen('s-list');
  api.runCommand('startWalkthrough');
  await settle();
  return walker(a, api);
}
const call = async (api, tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const tabProps = (api) => plain(api.store.state.designs[0].screens.find((s) => s.id === 's-det').parts.find((p) => p.id === 'p-tabs').props);

test('操作確認: タブを押すと、一覧の行から開いたレコードの種別に合う画面へ移る。合わない種別はタブ移動先へ移る', async (t) => {
  const w = await walkFrom(t);
  const open = async (n) => {
    w.press('行', ['点検の一覧', n]);
    await settle();
    assert.equal(w.here(), '点検記録／点検の詳細');
    w.press('タブ', '台帳');
    await settle();
  };
  await open(2);
  assert.equal(w.here(), '点検記録／台帳（種別B）', '詳細の画面のドロップダウンの見本の値（種別A）より、レコードの値（種別B）を先に比べる');
  w.press('戻る'); await settle(); w.press('戻る'); await settle();
  await open(1);
  assert.equal(w.here(), '点検記録／台帳（種別A）');
  w.press('戻る'); await settle(); w.press('戻る'); await settle();
  await open(3);
  assert.equal(w.here(), '点検記録／台帳（共通）', '種別C は、条件別移動先に合わないので、タブ移動先へ移る');
  assert.equal(w.doc.querySelector('#dialog-root .modal'), null, 'ウィンドウは開かない');
});

test('操作確認: タブ移動先がなく、種別が合わない時は、進む条件を選ぶウィンドウで選んで進む', async (t) => {
  const w = await walkFrom(t, { common: false });
  w.press('行', ['点検の一覧', 3]);
  await settle();
  w.press('タブ', '台帳');
  await settle();
  assert.equal(w.here(), '点検記録／点検の詳細', 'まだ移らない');
  assert.equal(w.doc.querySelector('#dialog-root h2').textContent, 'どの条件で進みますか');
  assert.deepEqual([...w.doc.querySelectorAll('#dialog-root .wk-pick span')].map((e) => e.textContent), ['種別A', '種別B']);
  await w.choose('種別B');
  assert.equal(w.here(), '点検記録／台帳（種別B）');
});

test('押して移れる先の一覧・check_walkthrough・get_flow・get_screen: 条件別のタブ移動先を数える', async (t) => {
  const { api } = await boot(t);
  const d = api.store.state.designs[0];
  const det = d.screens.find((s) => s.id === 's-det');
  const tabs = api.walkMovesOf(d, det, 'kintone').filter((m) => m.via === 'tab').map((m) => [m.label, m.to.screenId, m.when || null]);
  assert.deepEqual(plain(tabs), [['台帳', 's-ledger', null], ['台帳（種別A）', 's-la', '種別A'], ['台帳（種別B）', 's-lb', '種別B']]);
  // 画面遷移図: 点検の詳細から、台帳の 3 つの画面へ線を描く
  const edges = plain(api.flowModel(api.store.state, d).edges).filter((e) => e.from.endsWith('s-det'));
  assert.deepEqual(['s-ledger', 's-la', 's-lb'].map((id) => edges.some((e) => e.to.endsWith(id))), [true, true, true], JSON.stringify(edges));
  // タブ移動先があれば、合わない種別はそこへ移るので、分岐の欠けに数えない。台帳の 3 つの画面は、たどり着ける
  let r = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  assert.deepEqual(r.branchGaps.filter((g) => g.item && g.item.type === 'tabs'), []);
  assert.ok(!JSON.stringify(r.unreachable).includes('台帳（種別'), 'たどり着けない画面に、台帳（種別A）・台帳（種別B）がない');
  const flow = ok(await call(api, 'get_flow', { design: '点検記録' }));
  const row = flow.moves.find((m) => m.part.id === 'p-tabs');
  assert.deepEqual(row.tabTargets, { 台帳: { screen: '台帳（共通）', screenId: 's-ledger' } });
  assert.deepEqual(row.tabRoutes.台帳.map((x) => [x.when, x.screen]), [['種別A', '台帳（種別A）'], ['種別B', '台帳（種別B）']]);
  const sc = ok(await call(api, 'get_screen', { design: '点検記録', screen: '点検の詳細' }));
  assert.deepEqual(Object.keys(sc.parts.find((p) => p.id === 'p-tabs').tabRoutes), ['台帳']);
  // タブ移動先を外すと、種別C が分岐の欠けになる
  ok(await call(api, 'edit_parts', { design: '点検記録', screen: '点検の詳細', ops: [{ op: 'update', part: 'p-tabs', props: { tabTargets: null } }] }));
  r = ok(await call(api, 'check_walkthrough', { target: 'kintone' }));
  const gaps = r.branchGaps.filter((g) => g.item && g.item.type === 'tabs');
  assert.deepEqual(gaps.map((g) => g.values), [['種別C']]);
  assert.match(gaps[0].reason, /タブ「台帳」の条件別移動先で、項目「種別」の値のうち、「種別C」には移動先がありません/);
});

test('AI: edit_parts と layout_screen で tabRoutes を書く。タブの名前を書き直すと同じ名前の位置へ移る。null で外す。ないタブは断る', async (t) => {
  const { api } = await boot(t);
  const edit = (props) => call(api, 'edit_parts', { design: '点検記録', screen: '点検の詳細', ops: [{ op: 'update', part: 'p-tabs', props }] });
  ok(await edit({ tabRoutes: { 台帳: [{ when: '種別C', screen: '台帳（共通）' }] } }));
  assert.deepEqual(tabProps(api).tabRoutes, [[], [{ when: '種別C', designId: '', screenId: 's-ledger' }]], '書いたタブだけを書き直す');
  ok(await edit({ tabs: ['台帳', '基本', '履歴'] }));
  assert.deepEqual(tabProps(api).tabRoutes, [[{ when: '種別C', designId: '', screenId: 's-ledger' }], [], []], 'タブの名前を書き直すと、同じ名前の位置へ移る');
  assert.deepEqual(tabProps(api).tabTargets, [ref('s-ledger'), null, null]);
  ok(await edit({ tabRoutes: [null, [{ when: '種別A', screen: '台帳（種別A）' }]] }));
  assert.deepEqual(tabProps(api).tabRoutes, [[], [{ when: '種別A', designId: '', screenId: 's-la' }], []], '配列は全部を書き直す');
  ok(await edit({ tabRoutes: null }));
  assert.deepEqual(tabProps(api).tabRoutes, [], 'null で全部外す');
  assert.equal((await edit({ tabRoutes: { ないタブ: [] } })).ok, false);
  assert.equal((await edit({ tabRoutes: { 台帳: [{ when: '種別A', screen: 'ない画面' }] } })).ok, false);
  // layout_screen でも書ける
  ok(await call(api, 'layout_screen', {
    design: '点検記録', screen: '台帳（共通）',
    layout: { rows: [[{ type: 'tabs', props: { tabs: ['概要', '台帳'], tabRoutes: { 台帳: [{ when: '種別B', screen: '台帳（種別B）' }] } } }]] },
  }));
  const p = api.store.state.designs[0].screens.find((s) => s.id === 's-ledger').parts.find((x) => x.type === 'tabs');
  assert.deepEqual(plain(p.props.tabRoutes), [[], [{ when: '種別B', designId: '', screenId: 's-lb' }]]);
});

test('右のパネル: タブごとに条件別移動先のカードを追加して、項目の値と画面を選ぶ。設定一覧の文に表示する。✕ で削除する', async (t) => {
  const { a, api } = await boot(t);
  api.openDesign('d-chk');
  api.openScreen('s-det');
  api.selectPart('p-tabs');
  const side = (sel) => a.document.querySelector('#side-settings ' + sel);
  const setValue = (el, v) => { assert.ok(el, '欄がある'); el.value = v; el.dispatchEvent(new a.window.Event('change', { bubbles: true })); };
  assert.equal(side('[data-mt="tab-route"][data-t="1"][data-i="1"][data-f="when"]').value, '種別B', '今の条件別移動先をカードで表示する');
  assert.deepEqual([...a.document.querySelectorAll('#mt-tab-when option')].map((o) => o.value), ['種別A', '種別B', '種別C'], '条件の候補は項目の選択肢');
  click(side('[data-action="mt-tab-route-add"][data-t="1"]'));
  setValue(side('[data-mt="tab-route"][data-t="1"][data-i="2"][data-f="when"]'), '種別C');
  setValue(side('[data-mt="tab-route"][data-t="1"][data-i="2"][data-f="screen"]'), 's-ledger');
  assert.deepEqual(tabProps(api).tabRoutes[1].map((r) => [r.when, r.screenId]), [['種別A', 's-la'], ['種別B', 's-lb'], ['種別C', 's-ledger']]);
  assert.match(side('#pf-out').textContent, /タブ移動先（「台帳」の条件別）＝「種別A」→台帳（種別A）の画面・「種別B」→台帳（種別B）の画面・「種別C」→台帳（共通）の画面/);
  click(side('[data-action="mt-tab-route-del"][data-t="1"][data-i="0"]'));
  assert.deepEqual(tabProps(api).tabRoutes[1].map((r) => r.when), ['種別B', '種別C']);
  click(side('[data-action="mt-tab-route-add"][data-t="0"]'));
  assert.deepEqual(tabProps(api).tabRoutes[0], [{ when: '', designId: '', screenId: '' }], 'タブ「基本」にも追加できる');
});

// 自動のセキュリティの点検の指摘: 取り込んだ HTML のデータの文字（タブの名前など）を、esc せずに属性や HTML へ入れると、右のパネルに任意の HTML を入れられる。
// v2.1.0 で追加した右のパネルの欄（タブ移動先の条件別・条件別移動先・通知文・ステータスを進めない・ボタン名・自動実行・実行後移動先）に、要素ができないことを確かめる
test('右のパネル: タブの名前・条件・通知文・操作の名前とボタン名に HTML の文字があっても、要素を作らず、属性の文字のまま表示する', async (t) => {
  const BAD = '"><img src=x onerror=alert(1)>';
  const s = state();
  const det = s.designs[0].screens.find((x) => x.id === 's-det');
  const tabs = det.parts.find((p) => p.id === 'p-tabs');
  tabs.props.tabs = ['基本', BAD];
  tabs.props.tabRoutes = [[], [{ when: BAD, ...ref('s-la') }]];
  det.parts.push({ id: 'p-btn', type: 'button', ...at(40, 300, 160, 40), no: 2, label: BAD,
    props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '', routes: [{ when: BAD, ...ref('s-la') }], noAction: true, notice: BAD } });
  s.designs[0].items.push(item('i-st', BAD, 'status', { states: [{ id: 't1', name: BAD }, { id: 't2', name: '完了' }],
    actions: [{ id: 'a1', name: BAD, from: 't1', to: 't2', role: BAD, cond: '', button: BAD, auto: true, after: ref('s-la') }] }));
  det.parts.push({ id: 'p-steps', type: 'steps', ...at(40, 360, 900, 40), no: 3, itemId: 'i-st', view: { current: 't1' } });
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(s) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-chk');
  api.openScreen('s-det');
  const side = (sel) => a.document.querySelector('#side-settings ' + sel);
  for (const id of ['p-tabs', 'p-btn', 'p-steps']) {
    api.selectPart(id);
    assert.equal(a.document.querySelectorAll('#side-settings img').length, 0, `${id}: 右のパネルに img の要素ができない`);
  }
  api.selectPart('p-tabs');
  const when = side('[data-mt="tab-route"][data-t="1"][data-i="0"][data-f="when"]');
  assert.equal(when.value, BAD, '条件の欄は、文字のまま');
  assert.equal(when.getAttribute('aria-label'), `1 つ目のタブ「${BAD}」の条件別移動先の項目の値`, '読み上げの名前は、文字のまま');
  assert.equal(side('[data-action="mt-tab-route-del"][data-t="1"]').getAttribute('title'), `このタブ「${BAD}」の条件別移動先を削除する`);
  assert.match(side('[data-action="mt-tab-route-add"][data-t="1"]').getAttribute('title'), new RegExp(`タブ「${BAD.replace(/[()]/g, '\\$&')}」の移動先を分けます`));
  api.selectPart('p-btn');
  assert.equal(side('[data-pf="props.notice"]').value, BAD, '通知文は、文字のまま');
  api.selectPart('p-steps');
  assert.equal(side('[data-pa="a1"][data-k="button"]').value, BAD, 'ボタン名は、文字のまま');
  assert.equal(side('[data-pa="a1"][data-k="auto"]').checked, true);
});
