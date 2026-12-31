'use strict';
// v2.1.0 の受入修正「移動先の欄」のテスト（v2.1.0_開発計画.md の 14 章）: ボタン・リンクの条件別移動先（routes）・前の画面に戻る（to: 'back'）・
// 表の行移動先（rowTo。全行共通と条件別）・タブ移動先（tabTargets）・タイル移動先（tileTargets）・ツリーの行移動先（lineTargets）・
// ステータスの操作の実行後移動先（after）を、右のパネルと AI のツールで書いて読む（欄の名前は v2.1.0 の再検査の N7）。画面を消した時・画面設計を完全に削除した時の掃除と、
// 画面と画面設計の複製・設定一覧の文も確かめる。画面設計の名前は架空の業務（顧客管理・経費精算）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (app, sel) => app.document.querySelector(sel);
const $$ = (app, sel) => [...app.document.querySelectorAll(sel)];
const plain = (v) => JSON.parse(JSON.stringify(v));
function setValue(el, value) {
  assert.ok(el, '欄がある');
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
}

// 顧客管理（一覧・詳細・入力の 3 画面）と経費精算（精算の入力）を作り、顧客管理の一覧を開いた状態で起動する
async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const s1 = d(A).screens[0].id;
  api.actions.updateScreen(A, s1, { name: '一覧' });
  const s2 = api.actions.addScreen(A, 'blank', s1);
  api.actions.updateScreen(A, s2, { name: '詳細' });
  const s3 = api.actions.addScreen(A, 'blank', s2);
  api.actions.updateScreen(A, s3, { name: '入力' });
  const B = api.actions.createDesign('経費精算', 'kintone');
  const b1 = d(B).screens[0].id;
  api.actions.updateScreen(B, b1, { name: '精算の入力' });
  api.openDesign(A);
  api.openScreen(s1);
  const side = (sel) => $(app, '#side-settings ' + sel);
  const add = (type) => {
    click($(app, `.pal-btn[data-type="${type}"]`));
    const parts = api.currentScreen().parts;
    return parts[parts.length - 1].id;
  };
  const props = (pid, screenId = s1, designId = A) => plain(d(designId).screens.find((s) => s.id === screenId).parts.find((p) => p.id === pid).props);
  const out = () => side('#pf-out').textContent;
  const undo = () => api.runCommand('undo');
  const call = async (tool, args = {}) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  return { app, api, A, B, s1, s2, s3, b1, d, side, add, props, out, undo, call };
}
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
const ng = (r) => { assert.equal(r.ok, false, '断る'); return r.error; };

// ── 右のパネル ──
test('ボタンの条件別移動先: 追加して、選んだ値・条件と画面を選ぶと props.routes に入る。設定一覧の文に表示される。元に戻すで戻る。✕ で削除する', async (t) => {
  const { app, A, B, s2, s3, b1, side, add, props, out, undo } = await boot(t);
  const b = add('button');
  assert.match($$(app, '#side-settings .pf-sub').map((e) => e.textContent).join('|'), /条件別移動先/);
  click(side('[data-action="mt-route-add"]'));
  assert.deepEqual(props(b).routes, [{ when: '', designId: '', screenId: '' }]);
  assert.equal(app.document.activeElement, side('[data-mt="route"][data-i="0"][data-f="when"]'), '追加した行の条件の欄にフォーカス');
  // 選択肢の書き方は、ボタンの移動先の欄と同じ（v2.3.1 の B3・C5: この画面設計の画面を番号付きで直接並べる。画面設計の選択欄は「ほかの画面設計の画面…」を選んだ時だけ）
  const opts = (sel) => plain($$(app, `#side-settings ${sel} option`).map((o) => o.textContent));
  assert.equal(side('[data-mt="route"][data-i="0"][data-f="design"]'), null);
  assert.deepEqual(opts('[data-mt="route"][data-i="0"][data-f="screen"]'), ['（なし）', '1 一覧', '2 詳細', '3 入力', 'ほかの画面設計の画面…']);
  setValue(side('[data-mt="route"][data-i="0"][data-f="when"]'), '国内出張');
  setValue(side('[data-mt="route"][data-i="0"][data-f="screen"]'), s2);
  click(side('[data-action="mt-route-add"]'));
  setValue(side('[data-mt="route"][data-i="1"][data-f="when"]'), '50 万円以上');
  setValue(side('[data-mt="route"][data-i="1"][data-f="screen"]'), '__other__');
  assert.deepEqual(opts('[data-mt="route"][data-i="1"][data-f="design"]'), ['この画面設計（顧客管理）', '経費精算']);
  setValue(side('[data-mt="route"][data-i="1"][data-f="design"]'), B);
  assert.deepEqual(props(b).routes[1], { when: '50 万円以上', designId: B, screenId: '' }, '画面設計を選び直すと、画面は外れる');
  setValue(side('[data-mt="route"][data-i="1"][data-f="screen"]'), b1);
  assert.deepEqual(props(b).routes, [{ when: '国内出張', designId: '', screenId: s2 }, { when: '50 万円以上', designId: B, screenId: b1 }]);
  assert.match(out(), /条件別移動先＝「国内出張」→詳細の画面・「50 万円以上」→経費精算 ／ 精算の入力の画面/);
  undo();
  assert.deepEqual(props(b).routes[1], { when: '50 万円以上', designId: B, screenId: '' }, '元に戻すで 1 つ前に戻る');
  click(side('[data-action="mt-route-del"][data-i="0"]'));
  assert.deepEqual(props(b).routes.map((r) => r.when), ['50 万円以上']);
  void A; void s3;
});

test('ボタン・リンクの移動先「前の画面に戻る」: 選ぶと props.to が back になり、画面の欄を表示せず、設定一覧の文に「前の画面に戻る」と書く', async (t) => {
  const { app, side, add, props, out } = await boot(t);
  const b = add('button');
  setValue(side('[data-pf="props.to"]'), 'back');
  assert.equal(props(b).to, 'back');
  assert.equal(side('[data-pf="props.screenId"]'), null);
  assert.match(side('.hint').parentElement.textContent, /開いた元の画面に戻ります/);
  assert.match(out(), /移動先＝前の画面に戻る/);
  void app;
});

test('レコード一覧の行移動先: 全行共通と条件別を切り替える。条件別はカードで追加・削除する', async (t) => {
  const { api, A, s1, s2, s3, side, props, out, undo } = await boot(t);
  const ls = api.actions.addScreen(A, 'list', s3);
  api.openScreen(ls);
  const tbl = api.currentScreen().parts.find((p) => p.type === 'table' && p.tableKind === 'records');
  api.selectPart(tbl.id);
  const p = () => props(tbl.id, ls);
  setValue(side('[data-mt="row"][data-f="screen"]'), s2);
  assert.deepEqual(p().rowTo, { designId: '', screenId: s2 });
  assert.match(out(), /行移動先＝詳細の画面/);
  assert.deepEqual([...side('[data-mt="row-mode"]').closest('.seg').querySelectorAll('span')].map((e) => e.textContent), ['全行共通', '条件別']);
  // 条件別に切り替えると、今の全行共通の移動先を条件なしの行にする
  setValue(side('[data-mt="row-mode"][value="value"]'), 'value');
  assert.deepEqual(p().rowTo, [{ when: '', designId: '', screenId: s2 }]);
  setValue(side('[data-mt="row-route"][data-i="0"][data-f="when"]'), '法人');
  click(side('[data-action="mt-row-route-add"]'));
  setValue(side('[data-mt="row-route"][data-i="1"][data-f="when"]'), '個人');
  setValue(side('[data-mt="row-route"][data-i="1"][data-f="screen"]'), s3);
  assert.deepEqual(p().rowTo, [{ when: '法人', designId: '', screenId: s2 }, { when: '個人', designId: '', screenId: s3 }]);
  assert.match(out(), /行移動先＝「法人」→詳細の画面・「個人」→入力の画面/);
  click(side('[data-action="mt-row-route-del"][data-i="0"]'));
  assert.deepEqual(p().rowTo.map((r) => r.when), ['個人']);
  undo();
  assert.deepEqual(p().rowTo.map((r) => r.when), ['法人', '個人']);
  // 全行共通に戻すと、画面を選んだ最初の行の画面にする
  setValue(side('[data-mt="row-mode"][value="one"]'), 'one');
  assert.deepEqual(p().rowTo, { designId: '', screenId: s2 });
  void s1;
});

test('タブ移動先・タイル移動先: 1 つずつ選ぶ。名前を書き直すと、同じ名前の位置へ移る', async (t) => {
  const { api, s2, s3, side, add, props, out } = await boot(t);
  const tb = add('tabs');
  setValue(side('[data-mt="tab"][data-i="1"][data-f="screen"]'), s2);
  assert.deepEqual(props(tb).tabTargets, [null, { designId: '', screenId: s2 }, null, null]);
  assert.match(out(), /タブ移動先＝「明細」→詳細の画面/);
  api.actions.updatePart(api.currentDesign().id, api.currentScreen().id, tb, { props: { tabs: ['明細', '基本情報'] } });
  assert.deepEqual(props(tb).tabTargets, [{ designId: '', screenId: s2 }, null], '「明細」の移動先は 1 つ目へ移る');
  setValue(side('[data-mt="tab"][data-i="0"][data-f="screen"]'), '');
  assert.deepEqual(props(tb).tabTargets, [], '全部外すと空');

  const tl = add('tileMenu');
  setValue(side('[data-mt="tile"][data-i="1"][data-f="screen"]'), s3);
  assert.deepEqual(props(tl).tileTargets, [null, { designId: '', screenId: s3 }, null, null]);
  assert.match(out(), /タイル移動先＝「修理を申し込む」→入力の画面/);
  api.actions.updatePart(api.currentDesign().id, api.currentScreen().id, tl, { props: { tiles: '修理を申し込む, 訪問の日を選ぶ\nよくある質問, 直し方' } });
  assert.deepEqual(props(tl).tileTargets, [{ designId: '', screenId: s3 }, null]);
});

test('ツリーの行移動先: 行を選んで追加し、画面を選ぶ。✕ で外す', async (t) => {
  const { s2, side, add, props, out } = await boot(t);
  const tr = add('tree');
  setValue(side('[data-mt="line-add"]'), '契約書 > 2026年度（5）');
  assert.deepEqual(props(tr).lineTargets, { '契約書 > 2026年度（5）': { designId: '', screenId: '' } });
  setValue(side('[data-mt="line"][data-f="screen"]'), s2);
  assert.deepEqual(props(tr).lineTargets, { '契約書 > 2026年度（5）': { designId: '', screenId: s2 } });
  assert.match(out(), /行移動先＝「契約書 > 2026年度（5）」→詳細の画面/);
  click(side('[data-action="mt-line-del"]'));
  assert.deepEqual(props(tr).lineTargets, {});
});

test('ステータスの操作の実行後移動先: 操作のカードで選ぶと after に入り、外すと消える', async (t) => {
  const { api, s2, side, add } = await boot(t);
  add('status');
  const item = () => plain(api.currentDesign().items.find((x) => x.type === 'status'));
  const a = item().props.actions[0];
  setValue(side(`[data-mt="after"][data-id="${a.id}"][data-f="screen"]`), s2);
  assert.deepEqual(item().props.actions[0].after, { designId: '', screenId: s2 });
  setValue(side(`[data-mt="after"][data-id="${a.id}"][data-f="screen"]`), '');
  assert.equal('after' in item().props.actions[0], false);
});

// ── 掃除と複製 ──
test('画面を消すと、その画面を指す移動先の画面を外す（画面設計は残す）。確認のウィンドウに数を書く。画面設計を完全に削除すると両方外す', async (t) => {
  const { app, api, A, B, s1, s2, b1, d, add, props } = await boot(t);
  const b = add('button');
  api.actions.updatePart(A, s1, b, { props: { routes: [{ when: '国内出張', designId: '', screenId: s2 }, { when: '海外出張', designId: B, screenId: b1 }] } });
  const tb = add('tabs');
  api.actions.updatePart(A, s1, tb, { props: { tabTargets: [{ designId: '', screenId: s2 }] } });
  assert.deepEqual(plain(api.moveFieldRefsInto(api.store.state, A, s2).map((x) => [x.design.name, x.count])), [['顧客管理', 2]]);
  api.openScreen(s2);
  api.runCommand('deleteScreen');
  assert.match($(app, '#dialog-root .modal').textContent, /移動先の欄（条件別移動先・行移動先・タブ移動先・タイル移動先・実行後移動先）の 2 か所が、この画面を移動先にしています/);
  click($$(app, '#dialog-root .modal button').find((e) => /キャンセル/.test(e.textContent)));
  api.actions.deleteScreen(A, s2);
  assert.deepEqual(props(b).routes[0], { when: '国内出張', designId: '', screenId: '' });
  assert.deepEqual(props(tb).tabTargets[0], { designId: '', screenId: '' });
  api.actions.trashDesign(B);
  api.actions.deleteDesignForever(B);
  assert.deepEqual(props(b).routes[1], { when: '海外出張', designId: '', screenId: '' });
  void d;
});

test('画面と画面設計を複製すると、移動先を新しい画面に付け直す', async (t) => {
  const { api, A, s1, s2, d, add } = await boot(t);
  const b = add('button');
  api.actions.updatePart(A, s1, b, { props: { routes: [{ when: '自分', designId: '', screenId: s1 }, { when: '詳細', designId: '', screenId: s2 }] } });
  const c = api.actions.duplicateScreen(A, s1);
  const copy = plain(d(A).screens.find((s) => s.id === c).parts.find((p) => p.type === 'button').props.routes);
  assert.deepEqual(copy.map((r) => r.screenId), [c, s2], '元の画面を指す行だけ、新しい画面にする');
  const A2 = api.actions.duplicateDesign(A);
  const d2 = d(A2);
  const routes = plain(d2.screens[0].parts.find((p) => p.type === 'button').props.routes);
  assert.deepEqual(routes.map((r) => [r.designId, d2.screens.find((s) => s.id === r.screenId).name]), [['', '一覧'], ['', '詳細']]);
});

test('取り込んだステータスの項目の after は、元の画面設計の画面を名指しする（取り込んだ側の画面と読まない）。元を直すと同じ形でそろう', async (t) => {
  const { api, A, B, s2, s3, d } = await boot(t);
  // 顧客管理（元）にステータスの項目を作り、操作の after を「この画面設計」の詳細の画面にする
  const call = async (tool, args = {}) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'set_states', states: ['申請', '承認済み'] }, { op: 'add_action', name: '承認する', from: '申請', to: '承認済み', after: '詳細' }] }));
  const src = d(A).items.find((x) => x.type === 'status');
  assert.deepEqual(plain(src.props.actions[0].after), { designId: '', screenId: s2 });
  // 経費精算（取り込む側）に取り込む
  assert.equal(api.actions.importItems(B, A, [src.id]), 1);
  const linked = () => plain(d(B).items.find((x) => x.link && x.link.itemId === src.id));
  assert.deepEqual(linked().props.actions[0].after, { designId: A, screenId: s2 }, '元の画面設計を名指しする');
  // 元の after を入力の画面に直すと、取り込んだ項目も元の画面設計の入力の画面になる
  api.actions.updateProcessAction(A, src.id, src.props.actions[0].id, { after: { designId: '', screenId: s3 } });
  assert.deepEqual(linked().props.actions[0].after, { designId: A, screenId: s3 });
  // 読み込み直しても（正規化しても）、取り込んだ項目の名指しは消えない
  const json = JSON.stringify(api.store.state);
  const again = bootApp({ localStorage: { 'mockimagemaker.v1': json } });
  t.after(() => again.close());
  const api2 = await again.api();
  const l2 = plain(api2.store.state.designs.find((x) => x.id === B).items.find((x) => x.link && x.link.itemId === src.id));
  assert.deepEqual(l2.props.actions[0].after, { designId: A, screenId: s3 });
  const s2src = plain(api2.store.state.designs.find((x) => x.id === A).items.find((x) => x.id === src.id));
  assert.deepEqual(s2src.props.actions[0].after, { designId: '', screenId: s3 }, '元の項目は「この画面設計」のまま');
});

// ── AI のツール ──
test('AI: edit_parts で routes・tabTargets・tileTargets・lineTargets・表の rowTo・to の back を書き、get_screen と get_flow で読む', async (t) => {
  const { api, A, B, s1, add, call } = await boot(t);
  const b = add('button');
  const tb = add('tabs');
  const tl = add('tileMenu');
  const tr = add('tree');
  const ls = api.actions.addScreen(A, 'list', s1);
  const tbl = api.store.state.designs.find((x) => x.id === A).screens.find((s) => s.id === ls).parts.find((p) => p.type === 'table' && p.tableKind === 'records');
  ok(await call('edit_parts', {
    design: '顧客管理', screen: '一覧', ops: [
      { op: 'update', part: b, to: { back: true }, props: { routes: [{ when: '課長', screen: '詳細' }, { when: '50 万円以上', design: '経費精算', screen: '精算の入力' }] } },
      { op: 'update', part: tb, props: { tabTargets: { 明細: '詳細' } } },
      { op: 'update', part: tl, props: { tileTargets: [null, '入力'] } },
      { op: 'update', part: tr, props: { lineTargets: { '契約書 > 2026年度（5）': { screen: '詳細' } } } },
    ],
  }));
  ok(await call('edit_parts', { design: '顧客管理', screen: ls, ops: [{ op: 'update', part: tbl.id, props: { rowTo: [{ when: '法人', screen: '詳細' }, { when: '個人', screen: '入力' }] } }] }));
  const sc = ok(await call('get_screen', { design: '顧客管理', screen: '一覧' }));
  const part = (id) => sc.parts.find((p) => p.id === id);
  assert.deepEqual(part(b).to, { back: true });
  assert.deepEqual(part(b).routes.map((r) => [r.when, r.screen, r.design || null]), [['課長', '詳細', null], ['50 万円以上', '精算の入力', '経費精算']]);
  assert.deepEqual(Object.keys(part(tb).tabTargets), ['明細']);
  assert.deepEqual(Object.keys(part(tl).tileTargets), ['修理を申し込む']);
  assert.deepEqual(Object.keys(part(tr).lineTargets), ['契約書 > 2026年度（5）']);
  const flow = ok(await call('get_flow', { design: '顧客管理' }));
  const row = flow.moves.find((m) => m.part.id === tbl.id);
  assert.deepEqual(row.rowTo.map((r) => [r.when, r.screen]), [['法人', '詳細'], ['個人', '入力']]);
  assert.ok(flow.moves.some((m) => m.part.id === tb && m.tabTargets));
  // null で外す。ない画面・知らない欄・ない名前は断る
  ok(await call('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: tb, props: { tabTargets: null } }] }));
  assert.deepEqual(plain(api.store.state.designs.find((x) => x.id === A).screens[0].parts.find((p) => p.id === tb).props.tabTargets), []);
  ng(await call('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: b, props: { routes: [{ when: 'x', screen: 'ない画面' }] } }] }));
  ng(await call('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: b, props: { routes: [{ when: 'x', screen: '詳細', foo: 1 }] } }] }));
  ng(await call('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: tb, props: { tabTargets: { ないタブ: '詳細' } } }] }));
  ng(await call('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: b, to: { back: false } }] }));
  void B;
});

test('AI: edit_process の after（実行後移動先）と、テーブルの項目の rowTo（edit_items）を書いて読む', async (t) => {
  const { api, A, call } = await boot(t);
  ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'set_states', states: ['申請', '承認済み'] }, { op: 'add_action', name: '承認する', from: '申請', to: '承認済み', after: '一覧' }] }));
  let flow = ok(await call('get_flow', { design: '顧客管理' }));
  assert.equal(flow.actions[0].after.screen, '一覧');
  const r = ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'update_action', action: '承認する', after: null }] }));
  assert.equal('after' in r.actions[0], false);
  ok(await call('edit_items', { design: '顧客管理', ops: [{ op: 'add', type: 'table', name: '明細', props: { columns: [{ name: '品名', type: 'text1' }] } }] }));
  ok(await call('edit_items', { design: '顧客管理', ops: [{ op: 'update', item: '明細', props: { rowTo: '詳細' } }] }));
  const it = plain(api.store.state.designs.find((x) => x.id === A).items.find((x) => x.name === '明細'));
  assert.equal(it.props.columns.length, 1, '列はそのまま');
  assert.equal(api.store.state.designs.find((x) => x.id === A).screens.find((s) => s.id === it.props.rowTo.screenId).name, '詳細');
  const g = ok(await call('get_design', { design: '顧客管理' }));
  const gi = g.items.find((x) => x.name === '明細');
  assert.equal(gi.rowTo.screen, '詳細');
  flow = null;
});

test('スキーマ: to に { back: true }、add_action・update_action に after、props に移動先の欄を書ける。ツールの数は 45（v2.2.0 段階 4 で check_design を追加した）', () => {
  const { TOOLS } = require('../mcp-tools');
  const SC = require('../mcp-schemas');
  assert.equal(TOOLS.length, 45);
  const tool = (n) => TOOLS.find((x) => x.name === n);
  const parse = (n, v) => tool(n).input.safeParse(v).success;
  assert.equal(SC.S.to.safeParse({ back: true }).success, true);
  assert.equal(SC.S.to.safeParse({ back: false }).success, false);
  assert.equal(SC.S.screenRef.safeParse({ design: '経費精算', screen: '精算の入力' }).success, true);
  assert.equal(SC.S.screenRef.safeParse(null).success, true);
  assert.equal(parse('edit_process', { design: '顧客管理', ops: [{ op: 'add_action', name: '承認する', from: '申請', to: '承認済み', after: { screen: '一覧' } }] }), true);
  assert.equal(parse('edit_process', { design: '顧客管理', ops: [{ op: 'update_action', action: '承認する', after: null }] }), true);
  assert.equal(parse('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: 'p1', to: { back: true }, props: { routes: [{ when: '課長', screen: '詳細' }] } }] }), true);
});

// ── v2.1.0 の再検査の N4・N5 ──
test('N4: 移動先の欄だけで移る画面設計でも、左のアイコン「画面遷移図」の吹き出しと PDF の画面遷移図のページの副題に「移動先 N つ」と書く（画面遷移図の線と同じ数え方）', async (t) => {
  const { app, api, A, s1, s2, s3, d } = await boot(t);
  const entry = () => /（(移動先[^（]*)）$/.exec($(app, '#ed-rail [data-action="open-flow"]').title)[1];
  const flowSub = () => api.exportDocument(d(A), api.store.state, { paper: 'A4', orient: 'landscape', flow: true }).pages.find((h) => /<h2>画面遷移図<\/h2>/.test(h));
  assert.equal(entry(), '移動先なし');
  const b = api.actions.addPart(A, s1, 'button', { x: 32, y: 80 });
  api.actions.updatePart(A, s1, b, { props: { routes: [{ when: '法人', designId: '', screenId: s2 }, { when: '個人', designId: '', screenId: s3 }, { when: '自分', designId: '', screenId: s1 }] } });
  const tb = api.actions.addPart(A, s2, 'tabs', { x: 32, y: 80 });
  api.actions.updatePart(A, s2, tb, { props: { tabTargets: [{ designId: '', screenId: s3 }] } });
  api.openScreen(s1);
  // 自分の画面への移動先（「自分」）は線を描かないので数えない
  assert.equal(entry(), '移動先 3 つ');
  assert.match(flowSub(), /画面 3 つ・移動先 3 つ/);
  assert.equal(plain(api.flowModel(api.store.state, d(A)).edges).length, 3, '画面遷移図の線も 3 本');
});

test('N5: 項目の表示が「値だけ表示」の画面（詳細の画面）のテーブルには、行の追加・削除の［＋］［－］を描かない（編集の画面と操作確認モードの描画）', async (t) => {
  const { app, api, A, s1, d, add } = await boot(t);
  const id = add('table');
  const ops = () => $(app, `[data-part-id="${id}"] .ptbl-ops`);
  const html = () => api.screenHtml(d(A), d(A).screens.find((s) => s.id === s1));
  assert.ok(ops(), '入力欄で表示の画面では描く');
  assert.match(html(), /ptbl-ops/);
  api.actions.updateScreen(A, s1, { itemView: 'show' });
  assert.equal(ops(), null, '値だけ表示の画面では描かない');
  assert.doesNotMatch(html(), /ptbl-ops/, '操作確認モードと PDF で使う screenHtml でも描かない');
});

// ── ステータスの操作のボタン名（button。v2.1.0）──
test('ボタン名: 右のパネルで書くと操作の button に入り、設定一覧に「ボタン名＝」を書く。空にすると外す。元に戻すで戻る', async (t) => {
  const { api, A, side, add, out, undo, d } = await boot(t);
  add('status');
  const item = () => plain(api.currentDesign().items.find((x) => x.type === 'status'));
  const a = item().props.actions[0];
  const el = side(`[data-pa="${a.id}"][data-k="button"]`);
  assert.equal(el.placeholder, a.name, '空の時の薄い字は操作の名前');
  setValue(el, ' 申請する ');
  assert.equal(item().props.actions[0].button, '申請する');
  void out;
  const doc = api.exportDocument(d(A), api.store.state, { paper: 'A4', orient: 'landscape', items: true }).html;
  assert.match(doc, /ボタン名＝申請する/, 'PDF・HTML の項目一覧と設定一覧にも書く');
  undo();
  assert.equal('button' in item().props.actions[0], false, '元に戻すで外れる');
  setValue(side(`[data-pa="${a.id}"][data-k="button"]`), '申請する');
  setValue(side(`[data-pa="${a.id}"][data-k="button"]`), '');
  assert.equal('button' in item().props.actions[0], false, '空にすると外す');
});

test('ボタン名: AI の edit_process で書き、get_flow・edit_process の返事と get_design の設定の文で読む。"" で外す。読み込み直しても残る', async (t) => {
  const { api, A, call } = await boot(t);
  ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'set_states', states: ['未処理', '課長確認中', '部長確認中'] },
    { op: 'add_action', name: '申請する', from: '未処理', to: '課長確認中', cond: '課長あり' },
    { op: 'add_action', name: '申請する（課長省略）', from: '未処理', to: '部長確認中', cond: '課長なし', button: '申請する' }] }));
  const flow = ok(await call('get_flow', { design: '顧客管理' }));
  assert.deepEqual(flow.actions.map((x) => x.button || null), [null, '申請する']);
  const g = ok(await call('get_design', { design: '顧客管理' }));
  assert.match(g.items.find((x) => x.type === 'status').setting, /操作「申請する（課長省略）」＝未処理から部長確認中へ・課長なし・ボタン名＝申請する/);
  // 保存した形を読み込み直しても残る（normalizeActions）
  const app2 = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify(api.store.state) } });
  t.after(() => app2.close());
  const api2 = await app2.api();
  assert.equal(api2.store.state.designs.find((x) => x.id === A).items.find((x) => x.type === 'status').props.actions[1].button, '申請する', '読み込み直しても残る');
  const r = ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'update_action', action: '申請する（課長省略）', button: '' }] }));
  assert.equal('button' in r.actions[1], false);
});

// ── ステータスの操作の自動実行（auto。v2.1.0）──
test('自動実行: 右のパネルのチェックボックスで操作の auto を付け外しし、設定一覧と PDF に「・自動実行」を書く', async (t) => {
  const { api, A, side, add, undo, d } = await boot(t);
  add('status');
  const item = () => plain(api.currentDesign().items.find((x) => x.type === 'status'));
  const a = item().props.actions[0];
  const box = () => side(`[data-pa="${a.id}"][data-k="auto"]`);
  assert.equal(box().checked, false);
  box().checked = true; box().dispatchEvent(new (box().ownerDocument.defaultView.Event)('change', { bubbles: true }));
  assert.equal(item().props.actions[0].auto, true);
  const doc = api.exportDocument(d(A), api.store.state, { paper: 'A4', orient: 'landscape', items: true }).html;
  assert.match(doc, new RegExp(`操作「${a.name}」＝[^<]*・自動実行`));
  undo();
  assert.equal('auto' in item().props.actions[0], false, '元に戻すで外れる');
});

test('自動実行: AI の edit_process で auto を書き、get_flow で読む。false で外す', async (t) => {
  const { call } = await boot(t);
  ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'set_states', states: ['申請', '入金確認済み'] },
    { op: 'add_action', name: '入金を確認する', from: '申請', to: '入金確認済み', auto: true }] }));
  const flow = ok(await call('get_flow', { design: '顧客管理' }));
  assert.equal(flow.actions[0].auto, true);
  const g = ok(await call('get_design', { design: '顧客管理' }));
  assert.match(g.items.find((x) => x.type === 'status').setting, /操作「入金を確認する」＝申請から入金確認済みへ・自動実行/);
  const r = ok(await call('edit_process', { design: '顧客管理', ops: [{ op: 'update_action', action: '入金を確認する', auto: false }] }));
  assert.equal('auto' in r.actions[0], false);
});

// ── ボタン・リンクの「ステータスを進めない」（props.noAction。v2.1.0）──
test('ステータスを進めない: 右のパネルのチェックボックスでボタンとリンクの props.noAction を付け外しし、設定一覧に書く', async (t) => {
  const { add, side, props, out, undo } = await boot(t);
  for (const type of ['button', 'link']) {
    const pid = add(type);
    assert.equal('noAction' in props(pid), false, '最初は持たない');
    const box = side('input[data-pf="props.noAction"]');
    assert.ok(box, `${type} にチェックボックスがある`);
    box.checked = true;
    box.dispatchEvent(new (box.ownerDocument.defaultView.Event)('change', { bubbles: true }));
    assert.equal(props(pid).noAction, true);
    assert.match(out(), /ステータスを進めない/);
    undo();
    assert.equal('noAction' in props(pid), false, '元に戻すで外れる');
    for (const on of [true, false]) { // 付けてから外すと、欄そのものを消す（false を書かない）
      const b = side('input[data-pf="props.noAction"]');
      b.checked = on;
      b.dispatchEvent(new (b.ownerDocument.defaultView.Event)('change', { bubbles: true }));
    }
    assert.equal('noAction' in props(pid), false, '外すと欄を消す');
  }
});

test('ステータスを進めない: AI の edit_parts・layout_screen の props.noAction で書き、get_screen の返事の noAction と setting で読む', async (t) => {
  const { call } = await boot(t);
  ok(await call('layout_screen', { design: '顧客管理', screen: '一覧', layout: { rows: [[{ type: 'button', label: '経費精算を申請する', props: { noAction: true }, to: '入力' }]] } }));
  let sc = ok(await call('get_screen', { design: '顧客管理', screen: '一覧' }));
  let b = sc.parts.find((p) => p.label === '経費精算を申請する');
  assert.equal(b.noAction, true);
  assert.match(b.setting, /ステータスを進めない/);
  ok(await call('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'update', part: b.id, props: { noAction: false } }] }));
  sc = ok(await call('get_screen', { design: '顧客管理', screen: '一覧' }));
  b = sc.parts.find((p) => p.label === '経費精算を申請する');
  assert.equal('noAction' in b, false);
  const cat = ok(await call('get_catalog', {}));
  assert.ok(cat.parts.find((p) => p.type === 'link').props.noAction, 'get_catalog に説明がある');
});
