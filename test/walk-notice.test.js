'use strict';
// v2.1.0 の受入修正: ボタン・リンクの通知文（props.notice）。押した時に、画面を移らずに表示する文（製品で、印刷のウィンドウ・ダウンロード・
// 「送信しました」の通知だけが表示されるボタン）。操作確認モードの表示・check_walkthrough の deadEnds・右のパネル・設定一覧・AI の読み書き。
// 画面設計の名前は架空の業務（見積管理）だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (a, sel) => a.document.querySelector(sel);
const settle = () => new Promise((r) => setTimeout(r, 0));

const screen = (id, name, parts = [], extra = {}) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [], ...extra });
const at = (x, y, w, h) => ({ x, y, w, h, no: null });
const button = (id, label, y, props = {}) => ({ id, type: 'button', ...at(40, y, 160, 40), label, props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '', ...props } });
const STATES = [{ id: 't1', name: '作成中' }, { id: 't2', name: '送信済み' }];
const status = { id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', props: { states: STATES, actions: [{ id: 'a1', name: '見積書を送信する', from: 't1', to: 't2', role: '営業', cond: '' }] }, lookup: null, link: null };

function sampleState(look) {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [{
      id: 'd-q', name: '見積管理', target: look, look, bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [status],
      mapPos: {}, processPos: {}, flowPos: {},
      screens: [
        screen('s-det', '見積の詳細', [
          { id: 'p-st', type: 'status', itemId: 'i-st', ...at(40, 40, 400, 40), label: 'ステータス', props: {}, view: { current: 't1' } },
          button('b-print', '一式印刷', 100, { notice: '印刷のウィンドウが開きます' }),
          button('b-send', '見積書を送信する', 160, { notice: '見積書を送信しました。' }),
          button('b-go', '一覧へ', 220, { to: 'screen', screenId: 's-list', notice: '一覧へ移りました。' }),
          button('b-dead', '役に立った', 280),
          { id: 'l-dl', type: 'link', ...at(40, 340, 200, 24), label: '料金明細ダウンロード', props: { to: '', designId: '', screenId: '', url: '', notice: 'ダウンロードしました。' } },
        ], { kind: 'detail' }),
        screen('s-list', '見積の一覧', [], { kind: 'list' }),
      ],
    }],
  });
}
async function boot(t, look = 'kintone') {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState(look)) } });
  t.after(() => a.close());
  const api = await a.api();
  api.openDesign('d-q');
  api.openScreen('s-det');
  api.runCommand('startWalkthrough');
  return { app: a, api };
}
const press = (a, id) => click($(a, `#wk-stage .part[data-part-id="${id}"]`));
const toast = (a) => { const el = $(a, '#wk-stage .wk-save-toast'); return el ? { cls: el.className, text: el.textContent } : null; };
const message = (a) => ($(a, '#wk-msg').hidden ? '' : $(a, '#wk-msg').textContent);

test('通知文: 移動先のないボタンとリンクを押すと、画面を移らずに保存の後と同じ区画に通知文を表示する（kintone は緑の帯）', async (t) => {
  const { app, api } = await boot(t);
  press(app, 'b-print');
  await settle();
  assert.equal(api.walkState().screenId, 's-det', '画面は移らない');
  assert.match(toast(app).text, /印刷のウィンドウが開きます/);
  assert.match(toast(app).cls, /\bkt\b/);
  assert.doesNotMatch(message(app), /移動先がありません/, '「移動先がありません」は表示しない');
  press(app, 'l-dl');
  await settle();
  assert.match(toast(app).text, /ダウンロードしました。/, '文字のリンクも同じ');
  press(app, 'b-dead');
  await settle();
  assert.match(message(app), /このボタンには移動先がありません/, '通知文のないボタンは今までどおり');
});

test('通知文: 移動先がある時は移った後に、ステータスの操作がある時は実行した後に表示する。Salesforce は緑のトースト', async (t) => {
  const { app, api } = await boot(t, 'salesforce');
  press(app, 'b-send');
  await settle();
  assert.match(message(app), /ステータスが「送信済み」になりました。/, '操作を実行する');
  assert.match(toast(app).text, /見積書を送信しました。/);
  assert.match(toast(app).cls, /\bsf\b/);
  press(app, 'b-go');
  await settle();
  assert.equal(api.walkState().screenId, 's-list', '移動先を優先する');
  assert.match(toast(app).text, /一覧へ移りました。/, '移った後に表示する');
});

test('通知文: check_walkthrough の deadEnds に数えない（通知文のないボタンは数える）', async (t) => {
  const { api } = await boot(t);
  const r = plain(await api.aiDispatch('check_walkthrough', { target: 'kintone' }));
  const res = r && r.result !== undefined ? r.result : r;
  const labels = res.deadEnds.filter((x) => x.screen && (x.screen.id === 's-det' || x.screen === '見積の詳細')).map((x) => (x.part && x.part.label) || x.label || x.place);
  assert.ok(JSON.stringify(res.deadEnds).includes('役に立った'), '通知文のないボタンは数える');
  for (const l of ['一式印刷', '料金明細ダウンロード']) assert.equal(JSON.stringify(res.deadEnds).includes(l), false, `${l} は数えない`);
  void labels;
});

test('通知文: 右のパネルで書くと props.notice に入り、空にすると欄を消す。設定一覧と AI（edit_parts・layout_screen・get_screen・get_catalog）で読み書きする', async (t) => {
  const { app, api } = await boot(t);
  api.runCommand('endWalkthrough');
  api.openScreen('s-list');
  click($(app, '.pal-btn[data-type="button"]'));
  const parts = () => api.store.state.designs[0].screens.find((s) => s.id === 's-list').parts;
  const pid = parts()[parts().length - 1].id;
  const props = () => plain(parts().find((p) => p.id === pid).props);
  assert.equal('notice' in props(), false, '最初は持たない');
  const el = $(app, '#side-settings input[data-pf="props.notice"]');
  assert.ok(el, '通知文の欄がある');
  el.value = ' 見積書を送信しました。 ';
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
  assert.equal(props().notice, '見積書を送信しました。');
  assert.match($(app, '#side-settings #pf-out').textContent, /通知文＝見積書を送信しました。/, '設定一覧に書く');
  const doc = api.exportDocument(api.store.state.designs[0], api.store.state, { paper: 'A4', orient: 'landscape', items: true }).html;
  assert.match(doc, /通知文＝見積書を送信しました。/, 'PDF・HTML の出力にも書く');
  const el2 = $(app, '#side-settings input[data-pf="props.notice"]');
  el2.value = '';
  el2.dispatchEvent(new el2.ownerDocument.defaultView.Event('change', { bubbles: true }));
  assert.equal('notice' in props(), false, '空にすると欄を消す');

  const call = async (tool, args) => { const r = plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' })); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
  await call('layout_screen', { design: '見積管理', screen: '見積の一覧', layout: { rows: [[{ type: 'button', label: '一覧を印刷', props: { notice: '印刷のウィンドウが開きます' } }]] } });
  let sc = await call('get_screen', { design: '見積管理', screen: '見積の一覧' });
  const b = sc.parts.find((p) => p.label === '一覧を印刷');
  assert.equal(b.notice, '印刷のウィンドウが開きます');
  assert.match(b.setting, /通知文＝印刷のウィンドウが開きます/);
  await call('edit_parts', { design: '見積管理', screen: '見積の一覧', ops: [{ op: 'update', part: b.id, props: { notice: '' } }] });
  sc = await call('get_screen', { design: '見積管理', screen: '見積の一覧' });
  assert.equal('notice' in sc.parts.find((p) => p.id === b.id), false, '"" で外す');
  const cat = await call('get_catalog', {});
  assert.ok(cat.parts.find((p) => p.type === 'button').props.notice, 'get_catalog に説明がある');
});

// ── ホーム画面（Salesforce のアプリのホームにした、画面種別がホームの画面）と URL の移動先（2026-12-17 の確かめの追加）──
const sfApp = (id, name, designIds) => ({ id, name, target: 'salesforce', description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [] });
function homeState() {
  const st = sampleState('salesforce');
  st.designs.push(plain({
    id: 'd-home', name: '営業ホーム', target: 'salesforce', look: 'salesforce', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
    mapPos: {}, processPos: {}, flowPos: {},
    screens: [screen('s-home', '営業ホーム', [
      button('h-print', '今月の実績を印刷', 120, { notice: '印刷のウィンドウが開きます' }),
      button('h-url', '料金表を開く', 180, { to: 'url', url: 'https://example.com/price', notice: '料金表を別のタブで開きます。' }),
    ], { kind: 'home' })],
  }));
  st.systems = [sfApp('y-sales', '営業支援', ['d-home', 'd-q'])];
  return st;
}

test('通知文: ホーム画面のボタンは、帯の下の通知に通知文を表示する（ホーム画面のまま）。URL の移動先があるボタンは、URL の通知を表示して通知文は表示しない', async (t) => {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(homeState()) } });
  t.after(() => a.close());
  const api = await a.api();
  api.startSystemWalk('salesforce');
  assert.equal(api.walkState().page, 'home', 'アプリのホームから始める');
  assert.ok($(a, '#wk-stage .wsf-homescr'), 'ホームの画面に、画面種別がホームの画面の中身を表示する');
  press(a, 'h-print');
  await settle();
  assert.equal(api.walkState().page, 'home', 'ホーム画面のまま');
  assert.equal(message(a), '印刷のウィンドウが開きます', '帯の下の通知');
  press(a, 'h-url');
  await settle();
  assert.equal(api.walkState().page, 'home', 'URL へは移らない');
  assert.match(message(a), /URL「https:\/\/example\.com\/price」へ移ります/, 'URL の通知は今までどおり');
  assert.equal(toast(a), null, '通知文は表示しない（画面を描き直さないため）');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.walkState().saveToast, null, '表示しなかった通知文は捨てる');
});
