'use strict';
// v2.0.0 #v2-2 階層再編の工程 2（最初の画面。たたき台 1）のテスト: 左の一覧のシステム → アプリ →（アプリ未登録）・▾ で畳む・
// 右の欄の「システムの名前 › アプリの名前」・［＋ 新しいシステム］・［＋ 新しいアプリ］の「システム」の欄・アプリの「…」の「システムを変更する…」・
// システムの名前で探す・新しい画面設計のウィンドウの「システム」の最初の値・アプリのメニュー。
// 名前は架空の業務（出張申請・顧客管理など）と架空のシステムの名前だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootApp, waitFor } = require('./harness');

const KEY = 'mockimagemaker.v1';
const OLD = '2026-10-01T00:00:00.000Z';
const CUSTOM = '社内ポータル基盤'; // 利用者が追加したシステム（架空）
const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
// 最初の画面の［追加・取り込み ▾］を開き、メニューのボタンを返す（ない時は null。v2.2.0）
const homeAdd = ($, action) => {
  if (!$('.home-add-pop')) click($('.ui-top [data-action="home-add-menu"]'));
  return $(`.home-add-pop [data-action="${action}"]`);
};
function setValue(el, value, type = 'input') {
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event(type, { bubbles: true }));
}

const screen = (id) => ({ id, name: '一覧', device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const design = (id, name, target, updatedAt = OLD, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt, trashedAt: null, revisions: [], items: [],
  screens: [screen('s-' + id)], mapPos: {}, processPos: {}, flowPos: {}, ...extra,
});
const app = (id, name, target, designIds, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] },
  materials: [], notes: {}, revisions: [], ...extra,
});
// kintone: 出張申請（出張申請・経費精算）・社員管理（社員マスタ）と（アプリ未登録）の日報・勤怠。Salesforce: 顧客管理（顧客・商談。商談の target は kintone）と
// （アプリ未登録）の問い合わせ。追加したシステム「社内ポータル基盤」は中身なし。Claude で作るアプリは中身がないので出さない
function sampleState() {
  return {
    schemaVersion: 4,
    settings: { customTargets: [CUSTOM], mapPos: {} },
    designs: [
      design('d-trip', '出張申請', 'kintone'),
      design('d-exp', '経費精算', 'kintone'),
      design('d-emp', '社員マスタ', 'kintone'),
      design('d-daily', '日報', 'kintone', '2026-10-03T00:00:00.000Z'),
      design('d-work', '勤怠', 'kintone', '2026-10-04T00:00:00.000Z'),
      design('d-cust', '顧客', 'salesforce'),
      design('d-deal', '商談', 'kintone'),
      design('d-case', '問い合わせ', 'salesforce'),
      design('d-gone', '古い申請', 'claude', OLD, { trashedAt: '2026-10-05T00:00:00.000Z' }),
    ],
    systems: [
      app('y-trip', '出張申請', 'kintone', ['d-trip', 'd-exp'], { roles: [{ id: 'l-1', name: '申請者', memo: '' }] }),
      app('y-emp', '社員管理', 'kintone', ['d-emp']),
      app('y-cust', '顧客管理', 'salesforce', ['d-cust', 'd-deal']),
      app('y-old', '古いアプリ', 'claude', ['d-gone'], { trashedAt: '2026-10-06T00:00:00.000Z' }),
    ],
  };
}

async function boot(t, state = sampleState()) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(state) } });
  t.after(() => a.close());
  const api = await a.api();
  const $ = (sel) => a.document.querySelector(sel);
  const $$ = (sel) => [...a.document.querySelectorAll(sel)];
  return {
    app: a, api, $, $$, S: () => api.store.state,
    sys: (id) => plain(api.store.state.systems.find((y) => y.id === id)),
    // 左の一覧を上から: システムの見出しは ['見出し', 名前, 件数, 開いているか]、行は [名前, 数, 選んでいるか]
    list: () => $$('.sys-list .sys-sec, .sys-list .sys-item').map((b) => (b.classList.contains('sys-sec')
      ? ['見出し', b.querySelector('.nm').textContent, b.querySelector('small').textContent, b.getAttribute('aria-expanded') === 'true']
      : [b.querySelector('.nm').textContent, b.querySelector('small').textContent, b.classList.contains('on')])),
    head: () => $('.sys-block .sys-head').textContent.replace(/\s+/g, ' ').trim(),
    cards: () => $$('.sys-block .card-name').map((e) => e.textContent),
    item: (group) => $(`.sys-list .sys-item[data-group="${group}"]`),
    sec: (target) => $(`.sys-list .sys-sec[data-target="${target}"]`),
  };
}
const dialogButtons = ($$) => $$('.modal-actions button').filter((b) => !b.hidden).map((b) => b.textContent);

test('左の一覧: システムごとの見出し（「システム」の札・名前・アプリ N 件）→ アプリの行 →（アプリ未登録）の行。並びは組み込みの順、続けて追加したシステム。中身のない組み込みのシステムは出さない', async (t) => {
  const { $, $$, list, head, cards } = await boot(t);
  assert.deepEqual(list(), [
    ['見出し', 'kintone', 'アプリ 2 件', true], ['出張申請', '2 つ', true], ['社員管理', '1 つ', false], ['（アプリ未登録）', '2 つ', false],
    ['見出し', 'Salesforce', 'アプリ 1 件', true], ['顧客管理', '2 つ', false], ['（アプリ未登録）', '1 つ', false],
    ['見出し', CUSTOM, 'アプリ 0 件', true],
  ]);
  assert.deepEqual($$('.sys-list .sys-sec .sys-tag').map((e) => e.textContent), ['システム', 'システム', 'システム']);
  assert.equal($(`.sys-list .sys-sec-box[data-target="${CUSTOM}"] .sys-none`).textContent, 'アプリはまだありません。');
  assert.equal($$('.sys-list hr').length, 2, 'システムの間に点線');
  // 最初はいちばん上のアプリ。右の見出しは「システムの名前 › アプリの名前　画面設計 N つ・役割 N つ」とボタン
  assert.equal(head(), 'kintone ›出張申請画面設計 2 つ・役割 1 つ このアプリを開く ＋ 画面設計を追加する ▾ …');
  assert.deepEqual(cards(), ['出張申請', '経費精算']);
});

test('アプリの行・（アプリ未登録）の行を選ぶと右の欄が変わる。アプリに入っている画面設計は、target がアプリと違ってもそのアプリに並ぶ。（アプリ未登録）は更新の新しい順', async (t) => {
  const { api, head, cards, item } = await boot(t);
  click(item('y-cust'));
  assert.equal(api.ui.homeGroup, 'y-cust');
  assert.match(head(), /^Salesforce ›顧客管理画面設計 2 つ・役割 0 つ/);
  assert.deepEqual(cards(), ['顧客', '商談'], '商談（kintone）も顧客管理に並ぶ');
  click(item('lone:kintone'));
  assert.equal(head(), 'kintone ›（アプリ未登録）画面設計 2 つ');
  assert.deepEqual(cards(), ['勤怠', '日報']);
  click(item('lone:salesforce'));
  assert.equal(head(), 'Salesforce ›（アプリ未登録）画面設計 1 つ');
  assert.deepEqual(cards(), ['問い合わせ']);
});

test('最初に選ぶ行: 最初のシステムにアプリがなく（アプリ未登録）だけのときも、いちばん上のアプリ（次のシステムの最初のアプリ）を選ぶ', async (t) => {
  const st = sampleState();
  st.systems = st.systems.filter((y) => y.id === 'y-cust');
  const { api, list, head } = await boot(t, st);
  assert.deepEqual(list().slice(0, 2), [['見出し', 'kintone', 'アプリ 0 件', true], ['（アプリ未登録）', '5 つ', false]]);
  assert.match(head(), /^Salesforce ›顧客管理/);
  assert.equal(api.ui.homeGroup, null, '選んだことは覚えない');
});

test('▾ で畳む: システムの見出しを押すと、そのシステムの行を隠し（▸・aria-expanded）、もう一度押すと開く。畳んだ状態は保存しない', async (t) => {
  const { app, api, $, list, sec, S } = await boot(t);
  click(sec('kintone'));
  assert.deepEqual(list().slice(0, 2), [['見出し', 'kintone', 'アプリ 2 件', false], ['見出し', 'Salesforce', 'アプリ 1 件', true]]);
  assert.equal(sec('kintone').querySelector('.fold').textContent, '▸');
  assert.match($('.sys-block .sys-head h2').textContent, /出張申請/, '選んでいた行は、畳んでも右の欄に出したまま');
  click(sec('kintone'));
  assert.equal(list()[1][0], '出張申請');
  assert.equal(sec('kintone').querySelector('.fold').textContent, '▾');
  click(sec('salesforce'));
  assert.equal(api.ui.homeFold.salesforce, true);
  assert.equal('homeFold' in S(), false);
  await waitFor(() => app.window.localStorage.getItem(KEY), { label: '保存' });
  assert.doesNotMatch(app.window.localStorage.getItem(KEY), /homeFold/);
});

test('名前で探す: システムの名前が当たれば、そのシステムのアプリと画面設計を全部出す。当たらないシステムの見出しは出さない', async (t) => {
  const { $, list, cards } = await boot(t);
  setValue($('#home-search'), 'sales');
  assert.deepEqual(list(), [['見出し', 'Salesforce', 'アプリ 1 件', true], ['顧客管理', '2 つ', true], ['（アプリ未登録）', '1 つ', false]]);
  assert.deepEqual(cards(), ['顧客', '商談']);
  setValue($('#home-search'), '勤怠');
  assert.deepEqual(list(), [['見出し', 'kintone', 'アプリ 2 件', true], ['（アプリ未登録）', '1 つ', true]]);
  setValue($('#home-search'), '在庫');
  // 当たらない時は、文の後に、全体検索を開くボタンを置く（v2.2.0）
  assert.equal($('#home-cards').textContent.trim(), '「在庫」に当たるシステム・アプリ・画面設計はありません。画面名・項目名・ボタンの文字も検索する');
  assert.equal($('#home-cards [data-action="global-search"]').dataset.query, '在庫');
});

test('［＋ 新しいシステム］: 名前を入れるウィンドウ（肯定のボタンが左）。組み込みと同じ名前・もうある名前は断る。追加すると見出しが並び、新しいアプリのウィンドウの「システム」の最初の値になる', async (t) => {
  const { api, $, $$, S, list } = await boot(t);
  click(homeAdd($, 'new-target'));
  await waitFor(() => $('.modal'));
  assert.equal($('.modal h2').textContent, '新しいシステム');
  assert.deepEqual(dialogButtons($$), ['システムを追加する', 'キャンセル']);
  for (const [name, msg] of [['', /名前を書いてください/], ['SALESFORCE', /「SALESFORCE」というシステムは、もうあります。/], ['Claude で作るアプリ', /もうあります/], [CUSTOM, /もうあります/]]) {
    setValue($('.modal [name=name]'), name);
    click($('[data-dlg="ok"]'));
    assert.match($('.modal-error').textContent, msg, name);
  }
  setValue($('.modal [name=name]'), '  勤怠の基盤 ');
  click($('[data-dlg="ok"]'));
  await waitFor(() => !$('.modal'), { label: 'ウィンドウが閉じる' });
  assert.deepEqual(plain(S().settings.customTargets), [CUSTOM, '勤怠の基盤']);
  assert.deepEqual(list().slice(-1), [['見出し', '勤怠の基盤', 'アプリ 0 件', true]]);
  assert.equal($('#toast').textContent, 'システム「勤怠の基盤」を追加しました。「追加・取り込み」の「新しいアプリ」でアプリを作ると、このシステムの下に並びます。');
  // 新しいアプリのウィンドウ: システムの最初の値は、追加したシステム
  click(homeAdd($, 'new-system'));
  await waitFor(() => $('.modal'));
  assert.equal($('.modal .target-select').value, 'c:勤怠の基盤');
  setValue($('.modal [name=name]'), '勤怠管理');
  click($('[data-dlg="ok"]'));
  await waitFor(() => !$('.modal'), { label: 'ウィンドウが閉じる' });
  const y = S().systems.at(-1);
  assert.deepEqual([y.name, y.target, api.ui.homeGroup], ['勤怠管理', '勤怠の基盤', y.id]);
  assert.deepEqual(list().slice(-2), [['見出し', '勤怠の基盤', 'アプリ 1 件', true], ['勤怠管理', '0 つ', true]]);
  // 元に戻す: アプリ → システムの順に消える
  api.runCommand('undo');
  api.runCommand('undo');
  assert.deepEqual(plain(S().settings.customTargets), [CUSTOM]);
});

test('アプリの「…」の「システムを変更する…」: 今のシステムを選んだウィンドウ。変えると左の一覧の新しいシステムの下に移り、選んだまま。画面設計の target は変えない。元に戻すで戻る', async (t) => {
  const { api, $, $$, S, sys, list, head } = await boot(t);
  click($('.sys-head [data-action="sys-menu"]'));
  click($('.sys-pop [data-action="sys-target"]'));
  await waitFor(() => $('.modal'));
  assert.equal($('.modal h2').textContent, '「出張申請」のシステムを変更する');
  assert.deepEqual(dialogButtons($$), ['システムを変更する', 'キャンセル']);
  assert.equal($('.modal .target-select').value, 'b:kintone');
  assert.match($('.modal .hint').textContent, /アプリに入っている画面設計の「システム」の欄は変わりません。/);
  setValue($('.modal .target-select'), '__other__', 'change');
  click($('[data-dlg="ok"]'));
  assert.match($('.modal-error').textContent, /「その他」を選んだときは、システムの名前を書いてください。/);
  setValue($('.modal .target-select'), 'b:salesforce', 'change');
  click($('[data-dlg="ok"]'));
  await waitFor(() => !$('.modal'), { label: 'ウィンドウが閉じる' });
  assert.equal(sys('y-trip').target, 'salesforce');
  assert.deepEqual(plain(S().designs.filter((d) => ['d-trip', 'd-exp'].includes(d.id)).map((d) => d.target)), ['kintone', 'kintone']);
  assert.deepEqual(list().slice(0, 3), [['見出し', 'kintone', 'アプリ 1 件', true], ['社員管理', '1 つ', false], ['（アプリ未登録）', '2 つ', false]]);
  assert.match(head(), /^Salesforce ›出張申請/);
  assert.equal($('#toast').textContent, '「出張申請」のシステムを「Salesforce」に変更しました。');
  api.runCommand('undo');
  assert.equal(sys('y-trip').target, 'kintone');
});

test('新しい画面設計のウィンドウ: 欄の名前は「システム」と「追加先のアプリ」。システムの最初の値は、追加先のアプリのシステム（（アプリ未登録）では、その行のシステム）', async (t) => {
  const { $, $$, item } = await boot(t);
  click(item('y-cust'));
  click($('.ui-top [data-action="new"]'));
  await waitFor(() => $('.modal'));
  assert.deepEqual($$('.modal .field > span:first-child').map((e) => e.textContent), ['名前（業務アプリの名前）', 'システム', '見た目', '追加先のアプリ']);
  assert.equal($('.modal .target-select').value, 'b:salesforce');
  assert.equal($('.modal [name=new-look]:checked').value, 'salesforce');
  assert.equal($('.modal [name=system]').value, 'y-cust');
  click($('[data-dlg="cancel"]'));
  await waitFor(() => !$('.modal'));
  click(item('lone:salesforce'));
  click($('.ui-top [data-action="new"]'));
  await waitFor(() => $('.modal'));
  assert.equal($('.modal .target-select').value, 'b:salesforce');
  assert.equal($('.modal [name=system]').value, '');
  setValue($('.modal .target-select'), '__other__', 'change');
  setValue($('.modal [name=name]'), '見積');
  click($('[data-dlg="ok"]'));
  assert.match($('.modal-error').textContent, /「その他」を選んだときは、システムの名前を書いてください。/);
  click($('[data-dlg="cancel"]'));
});

test('［＋ 新しいアプリ］のウィンドウ: 「システム」の欄（最初の値は左の一覧で選んでいるシステム）。作ったアプリは、そのシステムの下に並ぶ', async (t) => {
  const { $, $$, S, item, list } = await boot(t);
  click(item('lone:salesforce'));
  click(homeAdd($, 'new-system'));
  await waitFor(() => $('.modal'));
  assert.deepEqual($$('.modal .field > span:first-child').filter((e) => !e.closest('[hidden]')).map((e) => e.textContent), ['作り方', 'システム', '名前（アプリの名前）', '説明']);
  assert.equal($('.modal .target-select').value, 'b:salesforce');
  setValue($('.modal [name=name]'), '問い合わせ管理');
  click($('[data-dlg="ok"]'));
  await waitFor(() => !$('.modal'), { label: 'ウィンドウが閉じる' });
  assert.equal(S().systems.at(-1).target, 'salesforce');
  assert.deepEqual(list().slice(4, 8), [['見出し', 'Salesforce', 'アプリ 2 件', true], ['顧客管理', '2 つ', false], ['問い合わせ管理', '0 つ', true], ['（アプリ未登録）', '1 つ', false]]);
});

test('アプリ設計書（PDF）の表紙: 小見出し「アプリ設計書」・名前の下の行の頭にアプリのシステムの札・画面設計の一覧の列の見出し「システム」', async (t) => {
  const { app, api, sys } = await boot(t);
  const opts = { paper: 'A4', orient: 'landscape', systemCover: true, swimlane: true, notes: true, cover: true, map: true, items: true, process: true, flow: true };
  const doc = api.exportSystemDocument(api.store.state.systems.find((y) => y.id === 'y-cust'), api.store.state, opts, '2026-12-14T00:00:00.000Z');
  const box = app.document.createElement('div');
  box.innerHTML = doc.html.replace(/^[\s\S]*<body[^>]*>|<\/body>[\s\S]*$/g, '');
  const cover = box.querySelector('.pg');
  assert.equal(cover.querySelector('.cv-kicker').textContent, 'アプリ設計書');
  assert.equal(cover.querySelector('.cv-meta .chip').textContent, 'Salesforce');
  assert.equal(sys('y-cust').target, 'salesforce');
  assert.deepEqual([...cover.querySelectorAll('.cv-table th')].slice(0, 3).map((e) => e.textContent), ['画面設計', 'システム', 'ページ']);
  assert.match(doc.html, /<title>顧客管理_アプリ設計書<\/title>/);
});

test('メニューの命令: 「新しいアプリ…」（newSystem）と「新しいシステム…」（newTarget）。編集の画面からは一覧へ戻ってからウィンドウを開く', async (t) => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /commandItem\('新しい画面設計…', 'newDesign'\),\s*commandItem\('新しいアプリ…', 'newSystem'\),\s*commandItem\('新しいシステム…', 'newTarget'\),/);
  assert.doesNotMatch(main, /commandItem\('[^']*システム[^']*', 'newSystem'\)/);
  const { api, $ } = await boot(t);
  api.openDesign('d-trip');
  api.runCommand('newTarget');
  assert.equal(api.ui.view, 'home');
  await waitFor(() => $('.modal'));
  assert.equal($('.modal h2').textContent, '新しいシステム');
  click($('[data-dlg="cancel"]'));
});
