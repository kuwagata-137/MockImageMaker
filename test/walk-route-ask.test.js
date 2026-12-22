'use strict';
// 試験役の実データの巡回で、check_walkthrough では 0 件なのに、巡回ツールでだけ見つかった外れ 2 種類の直し（2026-12-17。統括役の判断で、この版で直す）。
//   1. ステータスの操作のボタンに、画面で選ぶ値では決まらない条件（だれが・何人目に押したかなど）の条件別移動先と、移動先（指定なし）の両方がある時、
//      押すと移動先（指定なし）へ移り、条件別移動先の画面にたどり着けなかった。押した時に、条件ごとの移動先と「（指定なし）」を並べたウィンドウで選ばせる。
//      値で決まる条件は今までどおり（選んでいる値に合わない時は、移動先〔指定なし〕へ移る）。巡回ツールも、このウィンドウの選択肢を全部押す
//   2. 追加・編集の画面の帯の［保存］で、画面設計に詳細の画面がない時、押すと知らせて移らないのに、check_walkthrough の deadEnds に数えていなかった
// 画面設計の名前と値は架空の業務（申請管理・備品管理）だけを使う。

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
const screen = (id, name, kind, parts = []) => ({ id, name, kind, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts, callouts: [] });
const button = (id, label, y, props = {}) => ({ id, type: 'button', x: 40, y, w: 160, h: 40, no: null, label, props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '', ...props } });
const toScreen = (screenId) => ({ to: 'screen', designId: '', screenId });
const ref = (screenId) => ({ designId: '', screenId });
const design = (id, name, screens, items = []) => ({
  id, name, target: 'kintone', look: 'kintone', bandTabs: [], description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items,
  screens, mapPos: {}, processPos: {}, flowPos: {},
});
const STATES = [{ id: 't1', name: '申請前' }, { id: 't2', name: '承認待ち' }, { id: 't3', name: '完了' }];
const ACTIONS = [
  { id: 'a1', name: '申請する', from: 't1', to: 't2', role: '申請者', cond: '' },
  { id: 'a2', name: '承認する', from: 't1', to: 't3', role: '課長', cond: '' },
];
const status = { id: 'i-st', name: 'ステータス', type: 'status', required: false, memo: '', props: { states: STATES, actions: ACTIONS }, lookup: null, link: null };

// 申請管理: 一覧・申請の詳細（進捗バー・急ぎのドロップダウン・［申請する］〔値で決まらない条件別移動先〕・［承認する］〔値で決まる条件別移動先〕）・
// 途中の画面・完了の画面・至急の画面。備品管理: 一覧と追加の画面だけ（詳細の画面がない）
function state() {
  return plain({
    schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [],
    designs: [
      design('d-req', '申請管理', [
        screen('s-list', '申請の一覧', 'list', [button('b-open', '開く', 120, toScreen('s-det'))]),
        screen('s-det', '申請の詳細', 'detail', [
          { id: 'p-steps', type: 'steps', x: 40, y: 100, w: 900, h: 40, no: null, itemId: 'i-st', view: { current: 't1' } },
          { id: 'p-dd', type: 'dropdown', x: 40, y: 160, w: 320, h: 64, no: null, label: '急ぎ', required: false, props: { options: ['通常', '至急'], initial: '通常' } },
          button('b-apply', '申請する', 260, { ...toScreen('s-done'), notice: '申請しました。', routes: [{ when: '1 人目が申請した時', ...ref('s-mid') }] }),
          button('b-ok', '承認する', 320, { ...toScreen('s-done'), routes: [{ when: '至急', ...ref('s-urgent') }] }),
          // 操作のボタンでないボタン（通知文と、値で決まらない条件の条件別移動先。2026-12-21。検査役の B1）
          button('b-send', '送る', 380, { ...toScreen('s-done'), notice: '送りました。', routes: [{ when: '1 人目が押した時', ...ref('s-mid') }] }),
        ]),
        screen('s-mid', '途中の画面', 'other'),
        screen('s-done', '完了の画面', 'other'),
        screen('s-urgent', '至急の画面', 'other'),
      ], [status]),
      design('d-goods', '備品管理', [screen('s-g-list', '備品の一覧', 'list'), screen('s-g-add', '備品の追加', 'add')]),
    ],
  });
}
async function boot(t) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state()) } });
  t.after(() => a.close());
  return { a, api: await a.api() };
}
const where = (a) => norm(a.document.querySelector('#wk-band .wk-where').textContent);
const rows = (a) => [...a.document.querySelectorAll('#dialog-root .wk-pick')].map((el) => norm(el.textContent));
async function startAt(a, api, designId, screenId) {
  api.openDesign(designId);
  api.openScreen(screenId);
  api.runCommand('startWalkthrough');
  await settle();
}
const press = async (a, pid) => { click(a.document.querySelector(`#wk-stage .part[data-part-id="${pid}"]`)); await settle(); };
const choose = async (a, i) => {
  a.document.querySelectorAll('#dialog-root .wk-pick input')[i].checked = true;
  click(a.document.querySelector('#dialog-root [data-dlg="ok"]'));
  await settle();
};

test('操作のボタン: 値で決まらない条件の条件別移動先がある時は、押すと条件と「（指定なし）」のウィンドウを表示し、選んだ画面へ移ってステータスを進める', async (t) => {
  const { a, api } = await boot(t);
  await startAt(a, api, 'd-req', 's-det');
  await press(a, 'b-apply');
  assert.match(a.document.querySelector('#dialog-root').textContent, /画面で選ぶ値では決まらない条件/);
  assert.deepEqual(rows(a), ['1 人目が申請した時移動先: 途中の画面', '（指定なし）移動先: 完了の画面']);
  assert.match(where(a), /画面「申請の詳細」/, '選ぶまでは移らない');
  await choose(a, 0);
  assert.match(where(a), /画面「途中の画面」/);
  assert.equal(api.walkState().status['d-req'] || Object.values(api.walkState().status)[0], 't2', 'ステータスを進める');
  click(a.document.querySelector('#wk-band [data-walk="back"]'));
  await settle();
  await press(a, 'b-apply');
  await choose(a, 1);
  assert.match(where(a), /画面「完了の画面」/, '「（指定なし）」はボタンの移動先');
});

test('操作のボタン: キャンセルすると操作を実行しない。値で決まる条件は今までどおり（合わない時はウィンドウなしで移動先〔指定なし〕へ）', async (t) => {
  const { a, api } = await boot(t);
  await startAt(a, api, 'd-req', 's-det');
  await press(a, 'b-apply');
  click(a.document.querySelector('#dialog-root [data-dlg="cancel"]'));
  await settle();
  assert.match(where(a), /画面「申請の詳細」/);
  assert.deepEqual(plain(api.walkState().status), {}, 'キャンセルしたのでステータスは進めない');
  await press(a, 'b-ok');
  assert.equal(a.document.querySelector('#dialog-root .modal'), null, '値で決まる条件はウィンドウを表示しない');
  assert.match(where(a), /画面「完了の画面」/);
});

// 検査役の B1（2026-12-21）: 通知文は、ウィンドウで条件を選んで移った後に表示する（仕様「移動先がある時は、移った後に表示する」）
test('通知文: 条件を選ぶウィンドウで選んで移った後に、通知文を表示する（操作のボタンと、ふつうのボタン）', async (t) => {
  const { a, api } = await boot(t);
  const toast = () => norm((a.document.querySelector('#wk-stage .wk-save-toast') || {}).textContent);
  await startAt(a, api, 'd-req', 's-det');
  for (const [pid, text] of [['b-send', '送りました。'], ['b-apply', '申請しました。']]) {
    await press(a, pid);
    assert.equal(toast(), '', `${pid}: ウィンドウを開いている間は表示しない`);
    await choose(a, 0);
    assert.match(where(a), /画面「途中の画面」/, pid);
    assert.match(toast(), new RegExp(text), `${pid}: 移った後に通知文を表示する`);
    click(a.document.querySelector('#wk-band [data-walk="back"]'));
    await settle();
  }
  await press(a, 'b-send');
  click(a.document.querySelector('#dialog-root [data-dlg="cancel"]'));
  await settle();
  assert.equal(toast(), '', 'キャンセルした時は表示しない');
});

test('帯の［保存］: 詳細の画面がない画面設計の追加の画面では、check_walkthrough の deadEnds に数える（押すと知らせて移らない）', async (t) => {
  const { a, api } = await boot(t);
  const r = plain(await api.aiDispatch('check_walkthrough', { target: 'kintone' })).result;
  const save = r.deadEnds.filter((x) => x.place === '保存');
  assert.deepEqual(save.map((x) => `${x.design.name}／${x.screen.name}：${x.reason}`), ['備品管理／備品の追加：画面設計「備品管理」に、画面種別が詳細の画面がありません']);
  await startAt(a, api, 'd-goods', 's-g-add');
  click(a.document.querySelector('#wk-stage [data-wsave="1"]'));
  await settle();
  assert.match(a.document.querySelector('#wk-msg').textContent, /画面種別が詳細の画面がありません/, '押すと知らせる');
});

test('巡回ツール: 操作のボタンのウィンドウの選択肢を全部押して、条件別移動先の画面にたどり着く。帯の［保存］の外れは check_walkthrough と同じ件数', async (t) => {
  const { a, api } = await boot(t);
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  const check = plain(await api.aiDispatch('check_walkthrough', { target: 'kintone' })).result;
  a.close();
  const r = await crawler(html).run();
  assert.deepEqual(r.unreachable.filter((x) => /途中の画面|完了の画面|至急の画面/.test(x)), [], '条件別移動先の画面にたどり着く');
  assert.deepEqual([...new Set(r.deadEnds.filter((x) => x.label === '保存').map((x) => x.screen))], ['備品管理／備品の追加']);
  assert.deepEqual([r.deadEnds.length, r.pageErrors.length], [check.deadEnds.length, 0], r.deadEnds.map((x) => `${x.screen} ${x.kind} ${x.label}`).join(' / '));
});

// 試験役の報告（2026-12-21）: kintone のホーム画面（ポータル）の通知の行は、画面設計の詳細の画面へ移る。詳細の画面がない画面設計（備品管理）の行を押すと、
// 知らせて移らなかった。通知は、詳細の画面がある画面設計の行だけを表示する（統括役の判断。kintone の通知はレコードの詳細を開くため）
test('kintone のポータルの通知: 詳細の画面がない画面設計（備品管理）の行は表示しない。操作確認用 HTML も同じ', async (t) => {
  const { a, api } = await boot(t);
  const noteIds = (doc) => [...doc.querySelectorAll('#wk-stage .wkk-c-notice [data-wgo="design"]')].map((el) => el.dataset.id);
  api.startSystemWalk('kintone');
  await settle();
  assert.deepEqual(noteIds(a.document), ['d-req'], '申請管理（詳細の画面がある）だけ');
  assert.ok([...a.document.querySelectorAll('#wk-stage .wkk-c-app [data-wgo="design"]')].some((el) => el.dataset.id === 'd-goods'), 'アプリの一覧には、備品管理も表示する');
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  a.close();
  const w = bootApp({ html, url: 'https://localhost/vendor/kintone_操作確認.html' });
  t.after(() => w.close());
  await w.api();
  await settle();
  assert.ok(w.document.querySelector('#walk-root'), '操作確認用 HTML は、操作確認モードで開く');
  assert.deepEqual(noteIds(w.document), ['d-req'], '操作確認用 HTML のポータル');
});
