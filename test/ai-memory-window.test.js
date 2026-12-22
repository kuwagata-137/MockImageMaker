'use strict';
// ウィンドウ「AI メモリ」のテスト（v2.2.0 段階 6。画像 q217_2）。保存は、main の本物の部品（ai-memory-main.js の createMemory）を一時フォルダで動かし、
// ページの aiMemoryAPI につなぐ。画面設計・人・決まりの文は架空のものだけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, bootApp, waitFor } = require('./harness');
const { sampleState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');
const { initAiMemory, createMemory } = require('../ai-memory-main');

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

// 本物の保存の部品を、一時フォルダで動かす。戻り値の api は preload の aiMemoryAPI と同じ形
function wire(t) {
  const base = path.join(ROOT, '.devdata', 'test-tmp');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'aim-win-'));
  fs.writeFileSync(path.join(dir, 'designs.json'), JSON.stringify(sampleState()));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let cb = () => {};
  const memory = createMemory({ dataDir: dir, onChange: (kind) => cb({ kind }) });
  const handlers = {};
  initAiMemory({ ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, memory });
  const call = async (name, req) => plain(await handlers[`aiMemory:${name}`]({}, plain(req || {})));
  const api = {
    list: () => call('list'), add: (r) => call('add', r), update: (r) => call('update', r), setEnabled: (r) => call('setEnabled', r), remove: (r) => call('remove', r),
    removeBroken: (id) => call('removeBroken', { id }), undo: (id) => call('undo', { id }), resolve: (r) => call('resolve', r),
    words: (designId) => call('words', { designId }), addWord: (r) => call('addWord', r), removeWord: (id) => call('removeWord', { id }),
    onChanged: (fn) => { cb = fn; },
  };
  return { dir, memory, api };
}
async function boot(t, { api, open = null, ...opts }) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) }, aiMemoryAPI: api, ...opts });
  const T = await app.api();
  t.after(() => app.close());
  if (open) T.openDesign(open);
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const env = { app, T, $, $$ };
  env.open = async () => { T.runCommand('openAiMemory'); await env.idle(); };
  env.idle = () => waitFor(() => $('#aim') && T.aiMem.data && !T.aiMem.busy && !$('#aim-notes .aim-empty'), { label: 'AI メモリの読み込み' });
  env.input = (sel, v, type = 'input') => { const el = $(sel); el.value = v; el.dispatchEvent(new app.window.Event(type, { bubbles: true })); };
  env.click = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.click(); };
  env.rows = () => $$('#aim-list .aim-table tbody tr').map((tr) => [...tr.children].slice(0, 2).map(text).join('｜'));
  env.key = (key, target) => (target || app.document.activeElement).dispatchEvent(new app.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  env.until = (cond, label) => waitFor(cond, { label });
  return env;
}

test('決まりの追加・修正・無効・削除。最初からある 5 項目を表示する。画面設計のデータは変わらない', async (t) => {
  const { api } = wire(t);
  const env = await boot(t, { api });
  const { $, $$, T } = env;
  const state = JSON.stringify(plain(T.store.state));
  await env.open();
  assert.equal(text($('.aim-tab.on')), '決まり 0 件');
  assert.equal($$('.aim-builtin li').length, 5);
  assert.match(text($('#aim-list')), /決まりはまだありません。/);
  assert.deepEqual($$('.modal-actions button:not([hidden])').map(text), ['このウィンドウを閉じる']);
  // 追加
  env.click('[data-mem="add"]');
  assert.equal($('[data-mem="save"]').disabled, true, '空では押せない');
  assert.deepEqual($$('#aim-scope option').map(text), ['共通', '画面', 'データベースの項目', '図', '説明文']);
  assert.deepEqual($$('.aim-form .aim-btns button').map(text), ['追加する', 'キャンセル'], '肯定が左');
  env.input('#aim-scope', 'item', 'change');
  env.input('#aim-text', '数値の項目には、単位を付ける');
  assert.equal(text($('#aim-count')), '14／200 字');
  env.click('[data-mem="save"]');
  await env.until(() => env.rows().length === 1, '追加');
  assert.deepEqual(env.rows(), ['データベースの項目｜数値の項目には、単位を付ける']);
  assert.equal($('.aim-form'), null);
  assert.equal(text($$('.aim-table tbody td')[2]), '手入力');
  // 修正（Esc で取りやめた時は、ウィンドウは閉じずに入力だけをやめる）
  env.click('[data-mem="edit"]');
  assert.equal($('#aim-text').value, '数値の項目には、単位を付ける');
  env.input('#aim-text', '途中');
  env.key('Escape', $('#aim-text'));
  assert.ok($('#aim'));
  assert.equal($('.aim-form'), null);
  env.click('[data-mem="edit"]');
  env.input('#aim-text', '数値の項目には、必ず単位を付ける');
  env.click('[data-mem="save"]');
  await env.until(() => /必ず単位/.test(env.rows()[0]), '修正');
  // 無効と有効
  assert.equal($('.aim-switch').getAttribute('aria-checked'), 'true');
  env.click('.aim-switch');
  await env.until(() => $('.aim-switch').getAttribute('aria-checked') === 'false', '無効');
  assert.equal((await api.list()).rules[0].enabled, false);
  env.click('.aim-switch');
  await env.until(() => $('.aim-switch').getAttribute('aria-checked') === 'true', '有効');
  // 削除は確かめてから行う。フォーカスは［キャンセル］に置く
  $('[data-mem="ask"]').focus();
  env.click('[data-mem="ask"]');
  assert.deepEqual($$('.aim-ask button').map(text), ['削除する', 'キャンセル']);
  assert.equal(text(env.app.document.activeElement), 'キャンセル');
  env.click('[data-mem="ask-cancel"]');
  assert.equal(env.rows().length, 1);
  env.click('[data-mem="ask"]');
  env.click('[data-mem="delete"]');
  await env.until(() => env.rows().length === 0, '削除');
  assert.equal((await api.list()).rules.length, 0);
  assert.equal(JSON.stringify(plain(T.store.state)), state, '画面設計のデータには何も入れない');
  env.click('[data-mem="close"]');
  assert.equal($('#aim'), null);
});

test('開いている間も AI の変更を断らない。AI が登録した決まりは自動で表示し、入力途中の文字は残す', async (t) => {
  const { api } = wire(t);
  const env = await boot(t, { api, open: 'd1' });
  const { T, $ } = env;
  await env.open();
  env.click('[data-mem="add"]');
  env.input('#aim-text', '入力の途中');
  const area = $('#aim-text');
  area.focus();
  area.dispatchEvent(new env.app.window.Event('compositionstart', { bubbles: true })); // 日本語の変換中
  const r = plain(await T.aiDispatch('update_design', { design: 'd1', description: 'AI が書いた説明' }, { session: 's', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  await api.add({ scope: 'common', text: '別の場所で登録した決まり' });
  await env.until(() => env.rows().length === 1, '自動の読み直し');
  assert.equal($('#aim-text'), area, '入力欄を作り直さない');
  assert.equal(area.value, '入力の途中');
  // 閉じて開き直しても、入力途中の文字は残る
  env.click('[data-dlg="cancel"]');
  await tick();
  await env.open();
  assert.equal($('#aim-text').value, '入力の途中');
});

test('ほかのパソコンで先に変更された決まり: 理由と今の内容を表示し、入力した文字は残る。もう一度押すと保存できる', async (t) => {
  const { api } = wire(t);
  await api.add({ scope: 'common', text: '見出しは短くする' });
  const env = await boot(t, { api });
  const { $ } = env;
  await env.open();
  env.click('[data-mem="edit"]');
  env.input('#aim-text', '見出しは 10 字までにする');
  const [rule] = (await api.list()).rules;
  assert.equal((await api.update({ id: rule.id, rev: rule.rev, text: 'ほかの人が直した決まり' })).ok, true);
  await env.until(() => /ほかの人/.test(env.rows()[0]), '読み直し');
  env.click('[data-mem="save"]');
  await env.until(() => !$(".modal-error").hidden && !env.T.aiMem.busy, "失敗の理由");
  assert.ok(text($('.modal-error')).length > 5);
  assert.equal($('#aim-text').value, '見出しは 10 字までにする');
  assert.match(env.rows()[0], /ほかの人が直した決まり/);
  env.click('[data-mem="save"]');
  await env.until(() => /10 字まで/.test(env.rows()[0]), '2 回目の保存');
  assert.equal($('.modal-error').hidden, true);
});

test('矛盾する決まり: 並べて表示し、残す方を選ぶ', async (t) => {
  const { api } = wire(t);
  const list = {
    ok: true, notice: '', broken: 0, brokenFiles: [], brokenWritingFile: null, limits: { rules: 100, ruleChars: 200 }, scopes: [{ id: 'screen', label: '画面' }],
    rules: [
      { id: 'm-new', scope: 'screen', scopeLabel: '画面', text: '登録する画面の入力欄は、1 列に並べる', origin: 'auto', createdAt: '2026-12-22T00:00:00.000Z', lastUsedAt: null, enabled: true, author: '設計 太郎', evidence: '', rev: 1, status: 'active' },
      { id: 'm-old', scope: 'screen', scopeLabel: '画面', text: '登録する画面の入力欄は、2 列に並べる', origin: 'manual', createdAt: '2026-12-20T00:00:00.000Z', lastUsedAt: null, enabled: true, author: '設計 花子', evidence: '', rev: 1, status: 'suspended', suspendedBy: 'm-new' },
    ],
  };
  const ref = (r) => ({ id: r.id, scope: r.scope, scopeLabel: r.scopeLabel, text: r.text });
  list.conflicts = [{ newer: ref(list.rules[0]), older: ref(list.rules[1]) }];
  const calls = [];
  const env = await boot(t, { api: { ...api, list: async () => list, resolve: async (r) => { calls.push(plain(r)); list.conflicts = []; list.rules[1].enabled = false; list.rules[1].status = 'disabled'; return { ok: true }; } } });
  const { $, $$ } = env;
  await env.open();
  assert.deepEqual($$('.aim-conf-one > div').map(text), ['登録する画面の入力欄は、2 列に並べる', '登録する画面の入力欄は、1 列に並べる'], '左が今までの決まり、右が新しい決まり');
  assert.deepEqual($$('.aim-conf .aim-btns button').map(text), ['新しい決まりを残す', '今までの決まりを残す', '両方を残す']);
  assert.match(env.rows()[1], /矛盾する新しい決まりがあるため、使っていません/);
  env.click('.aim-conf [data-keep="new"]');
  await env.until(() => !$('.aim-conf'), '解決');
  assert.deepEqual(calls, [{ id: 'm-new', otherId: 'm-old', keep: 'new' }]);
});

test('上限の 100 件・読めないファイル・読み込みの失敗を表示する', async (t) => {
  const { api, dir } = wire(t);
  for (let i = 1; i <= 100; i++) assert.equal((await api.add({ scope: 'common', text: `架空の決まりその${i}を守る` })).ok, true);
  const env = await boot(t, { api });
  const { $, $$ } = env;
  await env.open();
  assert.equal(text($('.aim-tab.on')), '決まり 100 件');
  assert.equal($$('.aim-table tbody tr').length, 100);
  assert.equal($('[data-mem="add"]').disabled, true);
  assert.match(text($('.aim-box.warn')), /^決まりが上限の 100 件になっています。/);
  env.click('[data-dlg="cancel"]');
  await tick();
  // 読めないファイル（決まりのファイル 1 つの中身を壊す）
  const files = fs.readdirSync(dir, { recursive: true }).map(String).filter((n) => /\.json$/.test(n) && n !== 'designs.json' && /m-|rule/i.test(n));
  assert.ok(files.length >= 100, `決まりのファイル ${files.length} 個`);
  fs.writeFileSync(path.join(dir, files[0]), '{こわれた');
  await env.open();
  await env.until(() => $('.aim-box.err'), '読めないファイル');
  assert.match(text($('.aim-box.err')), /読めない決まりのファイルがあります/);
  env.click('.aim-box.err [data-mem="ask"]');
  env.click('.aim-box.err [data-mem="delete"]');
  await env.until(() => !$('.aim-box.err'), 'ファイルの削除');
  assert.equal(fs.existsSync(path.join(dir, files[0])), false);
  assert.equal($$('.aim-table tbody tr').length, 99);
  env.click('[data-dlg="cancel"]');
  await tick();
  // 読み込みの失敗
  const list = api.list;
  api.list = async () => ({ ok: false, error: { code: 'unreachable', message: 'データの保存先に接続できません。ネットワークの接続を確認してください。' } });
  env.T.runCommand('openAiMemory');
  await env.until(() => $('.aim-box.err'), '失敗の表示');
  assert.match(text($('.aim-box.err')), /^データの保存先に接続できません。/);
  assert.equal($('[data-mem="add"]').disabled, true);
  api.list = list;
  env.click('[data-mem="reload"]');
  await env.until(() => $$('.aim-table tbody tr').length === 99, 'もう一度読み込む');
});

test('語の置き換え: 画面設計ごとに表示し、追加（Enter でも追加）と削除ができる', async (t) => {
  const { api } = wire(t);
  const env = await boot(t, { api, open: 'd2' });
  const { $, $$ } = env;
  await env.open();
  env.click('[data-mem="tab"][data-tab="words"]');
  assert.deepEqual($$('#aim-design option').map(text), ['顧客管理', '受注管理'], 'ごみ箱の画面設計は出さない');
  assert.equal($('#aim-design').value, 'd2', '開いている画面設計を選んでおく');
  env.input('#aim-design', 'd1', 'change');
  await env.until(() => env.T.aiMem.words, '画面設計の切り替え');
  env.click('[data-mem="add"]');
  env.input('#aim-from', '得意先名');
  env.input('#aim-to', '顧客名');
  $('#aim-to').focus();
  env.key('Enter', $('#aim-to'));
  await env.until(() => env.rows().length === 1, '追加');
  assert.deepEqual(env.rows(), ['得意先名｜顧客名']);
  assert.ok($('#aim'), 'Enter でウィンドウを閉じない');
  assert.equal(text($$('.aim-tab')[1]), '語の置き換え 1 件');
  env.input('#aim-design', 'd2', 'change');
  await env.until(() => env.T.aiMem.words && !env.rows().length, 'ほかの画面設計');
  env.input('#aim-design', 'd1', 'change');
  await env.until(() => env.rows().length === 1, '戻す');
  env.click('#aim-list [data-mem="ask"]');
  env.click('#aim-list [data-mem="delete"]');
  await env.until(() => env.rows().length === 0, '削除');
});

test('決まり・語・登録者の文は、文字として表示する（HTML として解釈しない）', async (t) => {
  const { api } = wire(t);
  const bad = '<img src=x onerror="window.__hit=1"><b>太字</b>';
  await api.add({ scope: 'common', text: bad });
  const env = await boot(t, { api });
  await env.open();
  assert.equal(env.$$('#aim-list img, #aim-list b').length, 0);
  assert.match(env.rows()[0], /<img src=x/);
  env.click('[data-mem="edit"]');
  assert.equal(env.$('#aim-text').value, bad);
  assert.equal(env.app.window.__hit, undefined);
});

test('フォーカス: 決まりと語を追加した後は［＋ 決まりを追加する］へ、ウィンドウを閉じた後は開いたボタンへ戻す', async (t) => {
  const { api } = wire(t);
  const aiSidebarAPI = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent() {} };
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()), 'mockimagemaker.panels.v1': '{"aiOpen":true}' }, aiMemoryAPI: api, aiSidebarAPI });
  t.after(() => app.close());
  const T = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const active = () => app.document.activeElement;
  T.openDesign('d1');
  await waitFor(() => $('#ais-target-row [data-action="ais-memory"]'), { label: '［AI メモリ］' });
  $('#ais-target-row [data-action="ais-memory"]').focus();
  active().click();
  await waitFor(() => $('#aim') && T.aiMem.data, { label: '読み込み' });
  const type = (sel, v) => { $(sel).value = v; $(sel).dispatchEvent(new app.window.Event('input', { bubbles: true })); };
  const add = async (fill) => {
    $('#aim-head [data-mem="add"]').click();
    fill();
    $('#aim-form [data-mem="save"]').focus();
    $('#aim-form [data-mem="save"]').click();
    await waitFor(() => !$('.aim-form') && !T.aiMem.busy, { label: '追加' });
    await tick();
    assert.equal(active(), $('#aim-head [data-mem="add"]'));
  };
  await add(() => type('#aim-text', '数値の項目には、単位を付ける'));
  assert.equal(text(active()), '＋ 決まりを追加する');
  $('[data-mem="tab"][data-tab="words"]').click();
  await add(() => { type('#aim-from', '顧各名'); type('#aim-to', '顧客名'); });
  T.refreshAiSide(); // 開いている間に、サイドバーが描き直される
  $('[data-mem="close"]').click();
  await tick();
  assert.equal(active(), $('#ais-target-row [data-action="ais-memory"]'));
});

test('「AI と連携」のウィンドウの［AI メモリを開く］から開く。ブラウザと、窓口がない時は開かない', async (t) => {
  const { api } = wire(t);
  const aiAPI = { onRequest() {}, ready() {}, onStatus() {}, connectInfo: async () => ({ claudeCommand: 'x', json: '{}', dev: false }), copyText: async () => true };
  const env = await boot(t, { api, aiAPI });
  env.T.runCommand('aiConnect');
  await tick();
  await tick();
  assert.match(text(env.$('.aic-rules')), /今までの説明文ルールの追加ルールは、適用範囲「説明文」の決まりとして引き継いでいます。/);
  env.click('#aic-memory');
  await env.until(() => env.$('#aim'), 'AI メモリのウィンドウ');
  assert.match(text(env.$('#dialog-root h2')), /^AI メモリ/);
  const none = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) } });
  t.after(() => none.close());
  const T2 = await none.api();
  T2.runCommand('openAiMemory');
  await tick();
  assert.equal(none.document.querySelector('#aim'), null);
});
