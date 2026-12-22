'use strict';
// AI サイドバーの変更の記録と、指示 1 回分の［元に戻す］のテスト（v2.2.0 段階 6。ページの側）。
// 人の変更が消えないことが、いちばん大事な確認。AI の変更は、テスト用の窓口の aiDispatch に runId（main が付ける送信の番号）を付けて送る。
// 画面設計とアプリの名前は架空の業務（顧客管理・受注管理・営業管理システム）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { systemState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

async function boot(t, state = systemState()) {
  const sidebar = {
    sent: [], cb: null,
    status: async () => ({ found: true, version: '2.1.0' }),
    send: async (req) => { sidebar.sent.push(plain(req)); return { ok: true }; },
    stop: async () => ({ ok: true }),
    onEvent: (cb) => { sidebar.cb = cb; },
  };
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state), 'mockimagemaker.panels.v1': '{"aiOpen":true}' }, aiSidebarAPI: sidebar });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  T.openDesign('d1');
  await tick();
  await tick();
  const env = { app, T, $, $$, sidebar };
  // 指示を送信し、番号を返す
  env.send = async (value = '変更して') => {
    const area = $('#ais-text');
    area.value = value;
    area.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    $('#ais-send').click();
    await tick();
    await tick();
    return sidebar.sent.at(-1).runId;
  };
  // AI の変更。runId を省くと、別に接続した AI の変更になる
  env.ai = async (tool, args, runId = null) => {
    const r = plain(await T.aiDispatch(tool, args, { session: runId ? `s-${runId}` : 'other', client: runId ? 'claude-code' : 'cursor', runId }));
    assert.equal(r.ok, true, JSON.stringify(r.error));
    return r.result;
  };
  env.end = (runId, type = 'done', extra = {}) => sidebar.cb({ runId, type, ok: true, text: '終わりました。', sessionId: null, results: [], ...extra });
  env.design = (id) => T.store.state.designs.find((d) => d.id === id);
  env.system = (id) => T.store.state.systems.find((y) => y.id === id);
  env.snap = () => JSON.stringify(plain(T.store.state));
  env.undoBtn = (runId) => $(`[data-action="ais-undo"][data-run="${runId}"]`);
  env.card = (runId) => $(`.ais-card[data-run="${runId}"]`);
  return env;
}
const addItem = (name) => ({ op: 'add', name, type: 'text1' });

test('ツールの複数回の変更を、指示の前の状態に 1 回で戻す。元に戻す（Ctrl+Z）で AI の変更の後に戻り、もう一度［元に戻す］を押せる', async (t) => {
  const env = await boot(t);
  const { T, $ } = env;
  const before = env.snap();
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  await env.ai('layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { columns: 2, rows: [[{ item: '電話番号' }]] } }, run);
  await env.ai('edit_items', { design: 'd1', ops: [{ op: 'update', item: '区分', required: true }] }, run);
  assert.equal(env.undoBtn(run), null, '作業中は、まだ表示しない');
  env.end(run);
  const after = env.snap();
  assert.deepEqual(env.$$('.ais-chg h4').map(text), ['項目「電話番号」', '項目「区分」', '画面「新規登録」']);
  assert.match(text(env.$$('.ais-chg')[1]), /^項目「区分」任意 → 必須$/);
  assert.match(text(env.$$('.ais-chg')[2]), /3 個 → 4 個（電話番号を配置）/);
  env.undoBtn(run).click();
  assert.equal(env.snap(), before, '改訂履歴の行と更新日時も、指示の前と同じ');
  assert.equal(text($('.ais-badge')), '元に戻しました（3 件）');
  assert.match(text($('.ais-card .ais-sub')), /元に戻す（Ctrl\+Z）を押すと、AI の変更の後の状態になります。/);
  assert.equal(env.undoBtn(run), null);
  T.runCommand('undo');
  assert.equal(env.snap(), after);
  assert.equal(text($('.ais-badge')), '変更を保存 3 件');
  assert.equal(env.undoBtn(run).disabled, false);
  env.undoBtn(run).click();
  assert.equal(env.snap(), before);
});

test('変更の一覧: 追加した数値の項目に単位を表示し、必須を任意に変えた時と単位を変えた時は、前と後を表示する', async (t) => {
  const env = await boot(t);
  const run1 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [{ op: 'add', name: '宿泊数', type: 'number', required: true, props: { unit: '泊' } }] }, run1);
  env.end(run1);
  assert.deepEqual(env.$$('.ais-chg').map(text), ['項目「宿泊数」なし → 追加（数値・必須・単位 泊）']);
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [{ op: 'update', item: '宿泊数', required: false, props: { unit: '日' } }] }, run2);
  env.end(run2);
  assert.match(text(env.card(run2).querySelector('.ais-chg')), /^項目「宿泊数」必須 → 任意.*泊 → 日/);
});

test('指示の後に人が変更した時:［元に戻す］を押せない。理由と改訂履歴の案内を表示し、人の変更は消えない', async (t) => {
  const env = await boot(t);
  const { T, $ } = env;
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.end(run);
  assert.equal(env.undoBtn(run).disabled, false);
  T.actions.updateDesignInfo('d1', { description: '人が書いた説明' });
  assert.equal(env.undoBtn(run).disabled, true);
  assert.match(text($('.ais-why')), /^画面設計「顧客管理」に、AI の作業の途中か後で、ほかの変更が入ったため、元に戻せません（その変更を残すためです）。戻す時は、画面設計「顧客管理」の改訂履歴の「AI が変更する前の状態」の行を使います。/);
  assert.equal(T.aiUndoRun(run), false, '関数を直接呼んでも戻さない');
  assert.equal(env.design('d1').description, '人が書いた説明');
  assert.ok(env.design('d1').items.some((i) => i.name === '電話番号'));
  // 人が自分の変更を元に戻すと、AI の変更の直後と同じなので、押せるようになる
  T.runCommand('undo');
  assert.equal(env.undoBtn(run).disabled, false);
  // 案内のボタンで、改訂履歴を開ける
  T.actions.updateDesignInfo('d1', { description: '人が書いた説明 2' });
  $('.ais-why [data-action="ai-open-revisions"]').click();
  await tick();
  assert.match(text($('#dialog-root .modal h2')), /改訂履歴/);
  $('[data-dlg="cancel"]').click();
});

test('作業の途中に人が変更した時: 後の変更まで含めて戻さない。変更の一覧には、AI の変更だけを表示する', async (t) => {
  const env = await boot(t);
  const { T } = env;
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  T.actions.updateDesignInfo('d1', { description: '作業中に人が書いた説明' });
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run);
  env.end(run);
  assert.equal(env.undoBtn(run).disabled, true);
  assert.equal(T.aiUndoRun(run), false);
  assert.equal(env.design('d1').description, '作業中に人が書いた説明');
  const list = env.$$('.ais-chg').map(text).join('\n');
  assert.match(list, /電話番号/);
  assert.match(list, /住所/);
  assert.doesNotMatch(list, /人が書いた説明/);
});

test('送信した後、AI が最初に変更する前の人の変更は、［元に戻す］の後も残る', async (t) => {
  const env = await boot(t);
  const { T } = env;
  const run = await env.send();
  T.actions.updateDesignInfo('d1', { description: '送信した後、AI の変更の前に人が書いた説明' });
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.end(run);
  env.undoBtn(run).click();
  assert.equal(env.design('d1').description, '送信した後、AI の変更の前に人が書いた説明');
  assert.equal(env.design('d1').items.some((i) => i.name === '電話番号'), false);
});

test('人がほかの画面設計を変更していても、その変更を残したまま戻す', async (t) => {
  const env = await boot(t);
  const { T } = env;
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  T.actions.updateDesignInfo('d2', { description: '人が書いた受注管理の説明' });
  env.end(run);
  env.undoBtn(run).click();
  assert.equal(env.design('d1').items.some((i) => i.name === '電話番号'), false);
  assert.equal(env.design('d2').description, '人が書いた受注管理の説明');
});

test('2 つの画面設計・アプリ・設計ノートを変更した時: 名前を付けて一覧に表示し、まとめて戻す', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [{ op: 'update', item: '顧客名', name: '取引先名' }] }, run); // 受注管理が取り込んでいる項目なので、受注管理も変わる
  await env.ai('update_design', { design: 'd2', description: '受注から請求まで' }, run);
  await env.ai('update_system', { system: 'y1', description: '営業の仕事をまとめる' }, run);
  await env.ai('update_notes', { system: 'y1', ops: [{ op: 'add_decision', stage: 'items', text: '確認したこと' }] }, run);
  env.end(run);
  env.$('[data-action="ais-more"]').click();
  const titles = env.$$('.ais-chg h4').map(text);
  // 何を変更したかを、アプリと設計ノートでも 1 件ずつ表示する
  const lines = env.$$('.ais-chg').map(text);
  assert.ok(lines.includes('アプリ「営業管理システム」説明 変更した'), lines.join('／'));
  assert.ok(lines.includes('設計ノート（アプリ「営業管理システム」）決めたこと「確認したこと」 なし → 追加'), lines.join('／'));
  assert.equal(badge(env, run), `変更を保存 ${lines.length} 件`);
  assert.ok(titles.includes('項目「取引先名」'), titles.join('・'));
  assert.ok(titles.includes('画面設計「受注管理」'), titles.join('・'));
  assert.ok(titles.includes('アプリ「営業管理システム」'), titles.join('・'));
  assert.ok(titles.includes('設計ノート（アプリ「営業管理システム」）'), titles.join('・'));
  env.undoBtn(run).click();
  assert.equal(env.snap(), before);
});

test('業務フロー図・アプリ相関図・スイムレーン図を変更した時: 対象の名前を表示し、まとめて戻す。人が業務フロー図を変更した後は、戻さない', async (t) => {
  const state = systemState();
  state.schemaVersion = 4;
  const y = state.systems.find((x) => x.id === 'y1');
  state.bizFlows = [{ id: 'bf-1', name: '受注から請求まで', description: '', createdAt: y.createdAt, updatedAt: y.updatedAt, trashedAt: null, roles: plain(y.roles), swimlane: plain(y.swimlane), revisions: [], source: null }];
  const env = await boot(t, state);
  const before = env.snap();
  const change = async (run) => {
    await env.ai('set_business_flow', { flow: 'bf-1', description: 'AI が書いた説明' }, run);
    await env.ai('set_app_relation', { target: 'kintone', steps: [{ role: '営業管理システム', text: '受注を登録する' }] }, run);
    await env.ai('set_swimlane', { system: 'y1', steps: [{ role: '営業', text: '見積を作成する' }] }, run);
  };
  const run = await env.send();
  await change(run);
  env.end(run);
  const list = env.$$('.ais-chg').map(text).join('\n');
  assert.match(list, /業務フロー図「受注から請求まで」/);
  assert.match(list, /アプリ相関図/);
  assert.match(list, /アプリ「営業管理システム」/);
  env.undoBtn(run).click();
  // アプリ相関図の入れ物（settings.targets）は、空のまま残る。空の入れ物は、ない時と同じに読む
  assert.equal(env.snap().replace(',"targets":{}', ''), before);
  const run2 = await env.send();
  await change(run2);
  env.end(run2);
  assert.equal(env.T.actions.updateBizFlow('bf-1', { name: '人が変えた名前' }), true);
  assert.equal(env.undoBtn(run2).disabled, true);
  assert.equal(env.T.aiUndoRun(run2), false);
  assert.equal(env.T.store.state.bizFlows[0].name, '人が変えた名前');
});

test('右のパネルで人が入力の途中に［元に戻す］を押した時: 入力を人の変更として先に確定し、戻さない', async (t) => {
  const env = await boot(t);
  const { app, T, $ } = env;
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.end(run);
  $('#side-tab-settings').click();
  T.selectPart('p2');
  const field = [...app.document.querySelectorAll('#side-panel input[type="text"], #side-panel input:not([type])')].find((el) => el.value === '顧客名');
  assert.ok(field, '項目名の欄');
  field.focus();
  field.value = '得意先の名前';
  field.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  assert.equal(T.aiUndoRun(run), false);
  assert.ok(env.design('d1').items.some((i) => i.name === '得意先の名前'), '入力した名前が残る');
});

test('AI が名前を変えた項目を、後から人がほかの画面設計に取り込んだ時: 戻すと人の画面設計まで変わるため、何も変えずに理由を表示する', async (t) => {
  const env = await boot(t);
  const { T, $ } = env;
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [{ op: 'update', item: '区分', name: '顧客区分' }] }, run);
  env.end(run);
  T.actions.importItems('d2', 'd1', ['i3']);
  assert.ok(env.design('d2').items.some((i) => i.name === '顧客区分'));
  const now = env.snap();
  const undoCount = T.store.undoStack.length;
  assert.equal(env.undoBtn(run).disabled, false);
  env.undoBtn(run).click();
  assert.equal(env.snap(), now, '途中まで戻った状態を残さない');
  assert.equal(T.store.undoStack.length, undoCount, '元に戻すの履歴にも残さない');
  assert.match(text($('.ais-why')), /^画面設計「受注管理」が、AI の追加または変更した内容を使っているため/);
  T.runCommand('undo');
  assert.equal(env.design('d2').items.some((i) => i.name === '顧客区分'), false, '人の変更を、今までどおり元に戻せる');
});

test('右のパネルで人が入力の途中に AI の変更が届いた時: 入力した文字は消えず、［元に戻す］の後も残る', async (t) => {
  const env = await boot(t);
  const { app, T, $ } = env;
  const run = await env.send();
  $('#side-tab-settings').click();
  T.selectPart('p2');
  const field = [...app.document.querySelectorAll('#side-panel input')].find((el) => el.value === '顧客名');
  field.focus();
  field.value = '得意先の名前';
  field.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  const r = plain(await T.aiDispatch('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, { session: 's', client: 'claude-code', runId: run }));
  if (!r.ok) { // 入力の確定を待つように断る作りでも、文字が残っていればよい
    field.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  }
  env.end(run);
  const names = () => env.design('d1').items.map((i) => i.name);
  assert.ok(names().includes('得意先の名前'), names().join('・'));
  if (T.aiUndoRun(run)) assert.equal(names().includes('電話番号'), false);
  assert.ok(names().includes('得意先の名前'), names().join('・'));
});

test('2 つの画面設計のうち 1 つを人が変更した時は、どちらも戻さない（片方だけ戻って食い違わないように）', async (t) => {
  const env = await boot(t);
  const run = await env.send();
  await env.ai('update_design', { design: 'd1', description: 'AI の説明 1' }, run);
  await env.ai('update_design', { design: 'd2', description: 'AI の説明 2' }, run);
  env.end(run);
  env.T.actions.updateDesignInfo('d2', { description: '人の説明' });
  assert.equal(env.undoBtn(run).disabled, true);
  assert.match(text(env.$('.ais-why')), /^画面設計「受注管理」に/);
  env.T.aiUndoRun(run);
  assert.equal(env.design('d1').description, 'AI の説明 1');
  assert.equal(env.design('d2').description, '人の説明');
});

test('AI が画面設計とアプリを作成した時: 一覧に「作成」と表示し、［元に戻す］でごみ箱へ移す（削除しない）', async (t) => {
  const env = await boot(t);
  const run = await env.send();
  const y = await env.ai('create_system', { name: '見積管理システム' }, run);
  const d = await env.ai('create_design', { name: '見積管理', system: y.id }, run);
  await env.ai('edit_items', { design: d.id, ops: [addItem('見積番号')] }, run);
  env.end(run);
  assert.match(text(env.$$('.ais-chg')[0]), /^画面設計「見積管理」なし → 作成（画面 1 個・項目 1 個）$/);
  assert.match(env.$$('.ais-chg').map(text).join('\n'), /アプリ「見積管理システム」作成した/);
  env.undoBtn(run).click();
  assert.ok(env.design(d.id).trashedAt, 'ごみ箱にある');
  assert.ok(env.system(y.id).trashedAt);
  assert.equal(env.design(d.id).items[0].name, '見積番号', '中身は残っている');
  assert.match(text(env.$('.ais-card .ais-sub')), /AI が作成したものは、ごみ箱にあります。/);
  // 人がごみ箱から戻して変更した物は、もう一度ごみ箱へ移さない
  env.T.actions.restoreDesign(d.id);
  env.T.actions.updateDesignInfo(d.id, { description: '人が使い始めた' });
  assert.equal(env.T.aiUndoRun(run), false);
  assert.equal(env.design(d.id).trashedAt, null);
});

test('AI が追加した画面や項目を、人がほかの画面設計で使っている時は、戻さずに理由を表示する', async (t) => {
  const env = await boot(t);
  const { T, $ } = env;
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.end(run);
  const it = env.design('d1').items.find((i) => i.name === '電話番号');
  T.actions.importItems('d2', 'd1', [it.id]);
  const linked = () => env.design('d2').items.find((i) => i.link && i.link.itemId === it.id);
  assert.ok(linked(), '人が受注管理に取り込んだ');
  const now = env.snap();
  env.undoBtn(run).click();
  assert.equal(env.snap(), now, '何も変えない');
  assert.match(text($('.ais-why')), /^画面設計「受注管理」が、AI の追加または変更した内容を使っているため、元に戻せません。/);
  // 人が使うのをやめた後は、戻せる
  T.actions.deleteItem('d2', linked().id);
  env.undoBtn(run).click();
  assert.equal(env.design('d1').items.some((i) => i.name === '電話番号'), false);
});

test('後の指示でも同じ画面設計を変更した時: 新しい指示から順に戻す', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run1 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run1);
  env.end(run1);
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run2);
  assert.equal(env.undoBtn(run1).disabled, true, '次の指示の作業中は押せない');
  env.end(run2);
  assert.equal(env.undoBtn(run1).disabled, true);
  assert.match(text(env.card(run1).querySelector('.ais-why')), /後の指示でも変更しているため、元に戻せません。新しい指示から順に［元に戻す］を押してください。/);
  assert.deepEqual([...env.card(run2).querySelectorAll('.ais-chg h4')].map(text), ['項目「住所」'], '指示ごとの変更だけを表示する');
  env.undoBtn(run2).click();
  assert.equal(env.undoBtn(run1).disabled, false);
  env.undoBtn(run1).click();
  assert.equal(env.snap(), before);
});

test('中止・失敗の時も、そこまでの変更を表示して戻せる。その後に届いた変更も加える', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.end(run, 'stopped');
  assert.equal(text(env.$('.ais-badge')), '中止しました（変更を保存 1 件）');
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run); // 中止の前に受け付けていた依頼が、後から終わった
  assert.equal(text(env.$('.ais-badge')), '中止しました（変更を保存 2 件）');
  env.undoBtn(run).click();
  assert.equal(env.snap(), before);
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run2);
  env.end(run2, 'error', { code: 'timeout', message: '時間がかかりすぎたため、中止しました。' });
  assert.equal(text(env.card(run2).querySelector('.ais-badge')), '失敗しました（変更を保存 1 件）');
  env.undoBtn(run2).click();
  assert.equal(env.snap(), before);
});

test('別に接続した AI の変更は、一覧に混ぜない。同じ画面設計を変更していた時は、戻さない', async (t) => {
  const env = await boot(t);
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  await env.ai('update_design', { design: 'd2', description: 'ほかの AI の説明' });
  env.end(run);
  assert.deepEqual(env.$$('.ais-chg h4').map(text), ['項目「電話番号」']);
  assert.equal(env.undoBtn(run).disabled, false, 'ほかの画面設計の変更は、関係しない');
  await env.ai('edit_items', { design: 'd1', ops: [addItem('ほかの AI の項目')] });
  assert.equal(env.undoBtn(run).disabled, true);
  env.T.aiUndoRun(run);
  assert.ok(env.design('d1').items.some((i) => i.name === 'ほかの AI の項目'));
});

// ── 2 回目の監査の直し（2026-12-22）──
const bandText = (env) => text(env.$('#ai-band'));
const bandBtn = (env) => env.$('#ai-band [data-action="ais-band-undo"]');
const badge = (env, run) => text(env.card(run).querySelector('.ais-badge'));
// ツールを 3 回使う指示
async function threeEdits(env, runId) {
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, runId);
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, runId);
  await env.ai('edit_items', { design: 'd1', ops: [{ op: 'update', item: '区分', required: true }] }, runId);
}

test('紫の帯の［元に戻す］: AI サイドバーの指示では、会話の［元に戻す］と同じく指示 1 回分を戻す。別に接続した AI では、今までどおり 1 回の変更を戻す', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run = await env.send();
  await threeEdits(env, run);
  assert.deepEqual(env.$$('#ai-band button').map(text), ['変更点を見る', '元に戻す', '✕'], '名前に（Ctrl+Z）を付けない');
  assert.equal(bandBtn(env).disabled, true, '作業中は押せない');
  assert.equal(bandBtn(env).title, 'AI の作業が終わってから押してください。');
  env.end(run);
  assert.equal(bandBtn(env).disabled, false);
  bandBtn(env).click();
  assert.equal(env.snap(), before, '3 回の変更を全部戻す');
  assert.equal(badge(env, run), '元に戻しました（3 件）');
  // 別に接続した AI
  await env.ai('edit_items', { design: 'd1', ops: [addItem('備考 1')] });
  await env.ai('edit_items', { design: 'd1', ops: [addItem('備考 2')] });
  assert.deepEqual(env.$$('#ai-band button').map(text), ['変更点を見る', '元に戻す（Ctrl+Z）', '✕']);
  env.$('#ai-band [data-action="undo"]').click();
  assert.ok(env.design('d1').items.some((i) => i.name === '備考 1'));
  assert.ok(!env.design('d1').items.some((i) => i.name === '備考 2'));
});

test('元に戻す（Ctrl+Z）で途中まで戻した時: 一部だけ戻していることを表示し、［元に戻す］で残りをまとめて戻せる。人が変更した後は戻さない', async (t) => {
  for (const n of [1, 2]) {
    const env = await boot(t);
    const { T } = env;
    const before = env.snap();
    const run = await env.send();
    await threeEdits(env, run);
    env.end(run);
    const after = env.snap();
    for (let i = 0; i < n; i++) T.runCommand('undo');
    const mid = env.snap();
    // やり直すで AI の変更の後へ戻ると、表示も戻る
    for (let i = 0; i < n; i++) T.runCommand('redo');
    assert.equal(env.snap(), after);
    assert.doesNotMatch(text(env.card(run)), /一部だけ/);
    for (let i = 0; i < n; i++) T.runCommand('undo');
    assert.equal(env.undoBtn(run).disabled, false, `${n} 回戻した後`);
    assert.match(text(env.card(run)), /元に戻す（Ctrl\+Z）で、一部だけ戻しています。［元に戻す］を押すと、残りの変更もまとめて、指示の前の状態に戻します。/);
    env.undoBtn(run).click();
    assert.equal(env.snap(), before);
    assert.equal(badge(env, run), '元に戻しました（3 件）');
    // 元に戻す（Ctrl+Z）で途中の状態に戻り、もう一度［元に戻す］を押せる
    T.runCommand('undo');
    assert.equal(env.snap(), mid);
    assert.match(text(env.card(run)), /一部だけ戻しています/);
    env.undoBtn(run).click();
    assert.equal(env.snap(), before);
  }
  // 途中まで戻した後に人が変更した時
  const env2 = await boot(t);
  const run2 = await env2.send();
  await threeEdits(env2, run2);
  env2.end(run2);
  env2.T.runCommand('undo');
  env2.T.actions.updateDesignInfo('d1', { description: '人が書いた説明' });
  assert.equal(env2.undoBtn(run2).disabled, true);
  assert.equal(env2.T.aiUndoRun(run2), false);
  assert.equal(env2.design('d1').description, '人が書いた説明');
});

test('途中まで戻した後の次の指示: 新しい指示から順に戻せる', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run1 = await env.send();
  await threeEdits(env, run1);
  env.end(run1);
  env.T.runCommand('undo');
  const mid = env.snap();
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('備考')] }, run2);
  env.end(run2);
  assert.equal(env.undoBtn(run1).disabled, true);
  assert.match(text(env.card(run1).querySelector('.ais-why')), /新しい指示から順に［元に戻す］を押してください。/);
  env.undoBtn(run2).click();
  assert.equal(env.snap(), mid);
  env.undoBtn(run1).click();
  assert.equal(env.snap(), before);
});

test('［元に戻す］の後に人が編集しても「元に戻しました」を保つ。改訂履歴から戻す案内は表示しない。やり直しで AI の変更の後に戻った時だけ「変更を保存」に戻す', async (t) => {
  const env = await boot(t);
  const { T } = env;
  const run = await env.send();
  await threeEdits(env, run);
  env.end(run);
  env.undoBtn(run).click();
  T.actions.updateDesignInfo('d1', { description: '戻した後に人が書いた説明' });
  assert.equal(badge(env, run), '元に戻しました（3 件）');
  assert.equal(env.undoBtn(run), null);
  assert.equal(env.card(run).querySelector('.ais-why'), null);
  assert.match(text(env.card(run)), /この指示の変更は、元に戻してあります。その後の変更は、残っています。/);
  assert.equal(T.aiUndoRun(run), false);
  assert.equal(env.design('d1').description, '戻した後に人が書いた説明');
  // 人の編集と［元に戻す］を、元に戻す（Ctrl+Z）で取り消すと、AI の変更の後の状態になる
  T.runCommand('undo');
  T.runCommand('undo');
  assert.equal(badge(env, run), '変更を保存 3 件');
  assert.equal(env.undoBtn(run).disabled, false);
  // Ctrl+Z だけで全部戻した後の編集でも、同じ
  const env2 = await boot(t);
  const run2 = await env2.send();
  await threeEdits(env2, run2);
  env2.end(run2);
  env2.app.document.querySelector('#ais-toggle').click(); // サイドバーを閉じている間も、状態を覚える
  for (let i = 0; i < 3; i++) env2.T.runCommand('undo');
  env2.T.actions.updateDesignInfo('d1', { description: '人が書いた説明' });
  env2.app.document.querySelector('#ais-toggle').click();
  assert.equal(badge(env2, run2), '元に戻しました（3 件）');
});

test('作業の途中に人が変更した指示を、元に戻す（Ctrl+Z）で全部戻した後にやり直した時: AI の変更があるのに「元に戻しました」と表示しない', async (t) => {
  const env = await boot(t);
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.T.actions.updateDesignInfo('d1', { description: '作業中に人が書いた説明' });
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run);
  env.end(run);
  for (let i = 0; i < 3; i++) env.T.runCommand('undo');
  assert.equal(badge(env, run), '元に戻しました（2 件）');
  for (let i = 0; i < 3; i++) {
    env.T.runCommand('redo');
    assert.equal(badge(env, run), '変更を保存 2 件', `${i + 1} 回やり直した後`);
    assert.equal(env.undoBtn(run).disabled, true);
  }
});

test('2 回の指示を両方戻した後に人が編集しても、どちらも「元に戻しました」を保つ', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run1 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run1);
  env.end(run1);
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run2);
  env.end(run2);
  env.undoBtn(run2).click();
  env.undoBtn(run1).click();
  assert.equal(env.snap(), before);
  const both = () => [badge(env, run1), badge(env, run2)];
  assert.deepEqual(both(), ['元に戻しました（1 件）', '元に戻しました（1 件）']);
  env.T.actions.updateDesignInfo('d1', { description: '人が書いた説明' });
  assert.deepEqual(both(), ['元に戻しました（1 件）', '元に戻しました（1 件）']);
  assert.equal(env.$('.ais-why'), null);
  for (let i = 0; i < 2; i++) env.T.runCommand('undo'); // 人の編集と、run1 の［元に戻す］
  assert.deepEqual(both(), ['変更を保存 1 件', '元に戻しました（1 件）']);
  env.T.runCommand('undo');
  assert.equal(badge(env, run2), '変更を保存 1 件');
});

test('件数: 紫の帯と、会話の「変更を保存 N 件」は同じ数。別に接続した AI の変更も、同じ数え方にする', async (t) => {
  const env = await boot(t);
  const count = () => Number(bandText(env).match(/変更点 (\d+) 件/)[1]);
  const edits = async (run) => {
    await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号'), { op: 'update', item: '区分', required: true, memo: '区分のメモ' }] }, run);
    await env.ai('layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { columns: 2, rows: [[{ item: '電話番号' }]] } }, run);
  };
  const run = await env.send();
  await edits(run);
  env.end(run);
  const n = env.$$('.ais-chg').length;
  assert.equal(badge(env, run), `変更を保存 ${n} 件`);
  assert.equal(count(), n);
  env.undoBtn(run).click();
  await edits(null);
  assert.equal(count(), n);
  // 続けて 2 回目の指示を送った時は、2 回目の指示の件数
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run2);
  env.end(run2);
  assert.deepEqual([badge(env, run2), count()], ['変更を保存 1 件', 1]);
});

// ── 再監査の直し（2026-12-22）──
const warnText = (env) => text(env.$('#ai-warn'));

test('次の指示がほかの対象を変更した時: 前の指示の帯を閉じる。何も変更しなかった時は残す。オレンジの帯は、会話の［元に戻す］を先に案内する', async (t) => {
  const changes = [
    ['アプリの説明', (env, run) => env.ai('update_system', { system: 'y1', description: '営業の仕事をまとめる' }, run)],
    ['設計ノート', (env, run) => env.ai('update_notes', { system: 'y1', ops: [{ op: 'add_decision', stage: 'items', text: '確認したこと' }] }, run)],
    ['ほかの画面設計', (env, run) => env.ai('update_design', { design: 'd2', description: '受注から請求まで' }, run)],
    ['アプリ相関図', (env, run) => env.ai('set_app_relation', { target: 'kintone', steps: [{ role: '営業管理システム', text: '受注を登録する' }] }, run)],
  ];
  for (const [name, change] of changes) {
    const env = await boot(t);
    const run1 = await env.send();
    await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run1);
    env.end(run1);
    const idle = await env.send('質問です');
    env.end(idle);
    assert.equal(bandBtn(env).dataset.run, run1, `${name}: 何も変更しない指示の後は残す`);
    const run2 = await env.send();
    await change(env, run2);
    env.end(run2);
    assert.equal(bandBtn(env), null, `${name}: 前の指示の［元に戻す］を残さない`);
    assert.doesNotMatch(bandText(env), /顧客管理」を変更しました/, name);
    assert.equal(env.$$('#stage .ai-tag').length, 0, `${name}: 前の指示の強調も消す`);
    if (name !== 'アプリ相関図') assert.match(warnText(env), /AI の変更を戻すときは、「AI に指示する」の会話の［元に戻す］を押してください。/, name);
    if (name === 'ほかの画面設計') assert.match(warnText(env), /会話の［元に戻す］を押してください。「受注管理」の改訂履歴の「Claude Code が変更する前の状態」からも戻せます。$|からも戻せます。/);
    env.undoBtn(run2).click();
    assert.match(badge(env, run2), /^元に戻しました/);
    assert.ok(env.design('d1').items.some((i) => i.name === '電話番号'), `${name}: 1 つ目の指示の変更は残る`);
    env.undoBtn(run1).click();
    assert.ok(!env.design('d1').items.some((i) => i.name === '電話番号'));
  }
});

test('オレンジの帯: 次の指示が開いている画面設計を変更したら、前の指示の案内を閉じる。別に接続した AI の案内は、今までどおり', async (t) => {
  const env = await boot(t);
  env.T.actions.updateDesignInfo('d1', { description: '人が書いた説明' }); // 元に戻すの履歴を作る
  const run1 = await env.send();
  await env.ai('update_system', { system: 'y1', description: '1 回目' }, run1);
  env.end(run1);
  assert.match(warnText(env), /履歴を消しました/);
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run2);
  env.end(run2);
  assert.equal(env.$('#ai-warn'), null);
  assert.equal(bandBtn(env).dataset.run, run2);
  await env.ai('update_system', { system: 'y1', description: 'ほかの AI' });
  assert.equal(bandBtn(env), null, '別に接続した AI が変更した時も、前の指示の帯を閉じる');
  assert.match(warnText(env), /AI の変更を戻すときは、「営業管理システム」の履歴の「cursor が変更する前の状態」から戻せます。/);
  assert.doesNotMatch(warnText(env), /会話の［元に戻す］/);
});

test('複数の対象を変更した指示の帯: 対象の数と、全部の件数を表示する。会話の件数と同じ', async (t) => {
  const env = await boot(t);
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号'), addItem('住所')] }, run);
  assert.match(bandText(env), /「顧客管理」を変更しました（変更点 2 件）。/);
  await env.ai('update_design', { design: 'd2', description: '受注から請求まで' }, run);
  await env.ai('update_system', { system: 'y1', description: '営業の仕事をまとめる' }, run);
  env.end(run);
  assert.equal(badge(env, run), '変更を保存 4 件');
  assert.match(bandText(env), /「顧客管理」ほか 2 つを変更しました（全部で 4 件）。/);
  assert.doesNotMatch(warnText(env), /開いている「顧客管理」は変わっていません/, 'この指示で変更した画面設計を、変わっていないと書かない');
  bandBtn(env).click();
  assert.equal(badge(env, run), '元に戻しました（4 件）');
});

// ── 本物の Claude Code での確認の直し（2026-12-22）──
test('並べ直した時: 同じ項目とボタンを置き直した分は、配置と削除ではなく、位置の変更として表示する。消した物と新しく置いた物は、今までどおり', async (t) => {
  const env = await boot(t);
  const layout = (rows) => ({ design: 'd1', screen: '新規登録', mode: 'replace', layout: { columns: 1, rows } });
  const run0 = await env.send();
  await env.ai('layout_screen', layout([[{ item: '顧客コード' }], [{ item: '顧客名' }], [{ item: '区分' }], { align: 'right', parts: [{ type: 'button', label: '登録する' }, { type: 'button', label: '取り消す' }] }]), run0);
  env.end(run0);
  const run1 = await env.send();
  await env.ai('layout_screen', layout([[{ item: '顧客名' }], [{ item: '顧客コード' }], [{ item: '区分' }], { align: 'right', parts: [{ type: 'button', label: '登録する' }, { type: 'button', label: '取り消す' }] }]), run1);
  env.end(run1);
  const card = text(env.card(run1).querySelector('.ais-changes'));
  assert.doesNotMatch(card, /を配置|を削除|個 → /, card);
  assert.match(card, /位置・大きさ・番号 2 個を変更した（(顧客名・顧客コード|顧客コード・顧客名)）/);
  assert.equal(badge(env, run1), '変更を保存 1 件');
  assert.match(bandText(env), /（変更点 1 件）/);
  const run2 = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run2);
  await env.ai('layout_screen', layout([[{ item: '顧客名' }], [{ item: '電話番号' }], [{ item: '区分' }], { align: 'right', parts: [{ type: 'button', label: '登録する' }] }]), run2);
  env.end(run2);
  assert.match(text(env.card(run2).querySelector('.ais-changes')), /5 個 → 4 個（電話番号を配置、(顧客コード・取り消す|取り消す・顧客コード)を削除）/);
  // 同じ並びで置き直しただけの時も、何をしたかを表示する
  const run3 = await env.send();
  await env.ai('layout_screen', layout([[{ item: '顧客名' }], [{ item: '電話番号' }], [{ item: '区分' }], { align: 'right', parts: [{ type: 'button', label: '登録する' }] }]), run3);
  env.end(run3);
  assert.match(text(env.card(run3).querySelector('.ais-changes')), /画面「新規登録」アイテムを同じ位置に置き直した/);
  env.undoBtn(run3).click();
  assert.match(badge(env, run3), /^元に戻しました/);
});

test('並べ直した時の画面の印: 位置が変わった同じアイテムは「AI が変更した」、新しく置いたアイテムは「AI が追加した」。［変更点を見る］も位置の変更として並べる', async (t) => {
  const env = await boot(t);
  const layout = (rows) => ({ design: 'd1', screen: '新規登録', mode: 'replace', layout: { columns: 1, rows } });
  const tags = () => Object.fromEntries(env.$$('#stage .screen .part').map((el) => {
    const part = env.design('d1').screens[0].parts.find((p) => p.id === el.dataset.partId);
    return [env.design('d1').items.find((i) => i.id === part.itemId).name, text(el.querySelector('.ai-tag'))];
  }));
  const run = await env.send();
  await env.ai('layout_screen', layout([[{ item: '顧客コード' }], [{ item: '区分' }], [{ item: '顧客名' }]]), run);
  assert.deepEqual(tags(), { 顧客コード: '', 区分: 'AI が変更した', 顧客名: 'AI が変更した' }, '位置も大きさも番号も同じアイテムには、会話の一覧と同じく印を付けない');
  // 同じ指示の 2 回目の並べ直し。印は、指示の前と比べた合計
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  await env.ai('layout_screen', layout([[{ item: '顧客名' }], [{ item: '電話番号' }], [{ item: '区分' }], [{ item: '顧客コード' }]]), run);
  env.end(run);
  assert.deepEqual(tags(), { 顧客名: 'AI が変更した', 電話番号: 'AI が追加した', 区分: 'AI が変更した', 顧客コード: 'AI が変更した' });
  assert.match(text(env.card(run).querySelector('.ais-changes')), /位置・大きさ・番号 3 個を変更した/);
  env.$('[data-action="ai-show-changes"]').click();
  await tick();
  const table = text(env.$('#dialog-root .cg-wrap'));
  assert.match(table, /位置変更/);
  assert.equal((table.match(/削除/g) || []).length, (table.match(/吹き出し.*?削除/g) || []).length, table);
});

test('［元に戻す］の後の指示: 元に戻した指示を、次の送信で 1 回だけ伝える。一部だけ戻した時と、失敗した送信の後も正しく伝える', async (t) => {
  const env = await boot(t);
  const SID = '0b6e3c2a-1111-2222-3333-444455556666';
  const last = () => env.sidebar.sent.at(-1).reverted;
  const run1 = await env.send('電話番号を追加して');
  assert.deepEqual(last(), []);
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run1);
  env.end(run1, 'done', { sessionId: SID });
  env.undoBtn(run1).click();
  const failed = await env.send('区分を必須にして');
  assert.deepEqual(last(), [{ text: '電話番号を追加して', part: false }]);
  env.end(failed, 'error', { ok: false, message: '失敗', sessionId: SID });
  const run2 = await env.send('住所とメモを追加して');
  assert.deepEqual(last(), [{ text: '電話番号を追加して', part: false }], '届いていないかもしれないので、もう一度伝える');
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run2);
  await env.ai('edit_items', { design: 'd1', ops: [addItem('メモ')] }, run2);
  env.end(run2, 'done', { sessionId: SID });
  env.T.runCommand('undo');
  const run3 = await env.send('続けて');
  assert.deepEqual(last(), [{ text: '住所とメモを追加して', part: true }], '伝えた分は、繰り返さない');
  env.end(run3, 'done', { sessionId: SID });
  const run4 = await env.send('続けて');
  assert.deepEqual(last(), []);
  env.end(run4, 'done', { sessionId: SID });
  // 一部だけ戻したことを伝えた後に、残りも戻した時は、改めて伝える
  env.undoBtn(run2).click();
  const run5 = await env.send('続けて');
  assert.deepEqual(last(), [{ text: '住所とメモを追加して', part: false }]);
  env.end(run5, 'done', { sessionId: SID });
  // やり直した後にもう一度戻した時も、改めて伝える
  env.T.runCommand('undo');
  env.undoBtn(run2).click();
  // 新しい会話の AI は前の指示を知らないので、伝えない
  env.$('[data-action="ais-new"]').click();
  await env.send('続けて');
  assert.deepEqual(last(), []);
});

test('この指示で変更した画面と項目の名前を、返事の touched に付ける（語の置き換えの登録で確かめる）。別に接続した AI の返事には付けない', async (t) => {
  const env = await boot(t);
  const call = async (args, runId) => plain(await env.T.aiDispatch('edit_items', args, { session: 's', client: 'claude-code', runId }));
  const run = await env.send();
  const r = await call({ design: 'd1', ops: [{ op: 'update', item: '区分', required: true }] }, run);
  assert.deepEqual(r.touched, ['区分']);
  await call({ design: 'd1', ops: [addItem('電話番号')] }, run);
  const p = plain(await env.T.aiDispatch('layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { columns: 2, rows: [[{ item: '電話番号' }]] } }, { session: 's', client: 'claude-code', runId: run }));
  assert.equal(p.ok, true, JSON.stringify(p.error));
  assert.deepEqual([...p.touched].sort(), ['新規登録', '電話番号'].sort());
  assert.equal('touched' in await call({ design: 'd1', ops: [addItem('住所')] }, null), false);
});

test('途中で人が元に戻す（Ctrl+Z）を使った時も、指示の前の状態を正しく覚えている', async (t) => {
  const env = await boot(t);
  const before = env.snap();
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.T.runCommand('undo');
  assert.equal(env.snap(), before);
  await env.ai('edit_items', { design: 'd1', ops: [addItem('住所')] }, run);
  env.end(run);
  assert.deepEqual(env.$$('.ais-chg h4').map(text), ['項目「住所」']);
  env.undoBtn(run).click();
  assert.equal(env.snap(), before);
});

test('前の版を見ている間は［元に戻す］を押せない。改訂履歴の版の写しは、戻した後も使える', async (t) => {
  const env = await boot(t);
  const { T } = env;
  T.actions.addRevision('d1', { note: '人が付けた版' });
  const before = env.snap();
  const run = await env.send();
  await env.ai('edit_items', { design: 'd1', ops: [addItem('電話番号')] }, run);
  env.end(run);
  const rev = env.design('d1').revisions.find((r) => r.note === '人が付けた版');
  assert.equal(T.startViewRevision(rev.id), true);
  assert.equal(env.undoBtn(run).disabled, true);
  assert.equal(env.undoBtn(run).title, '前の版を見ている間は、元に戻せません。');
  T.runCommand('undo');
  env.$('[data-action="rev-stop-view"]').click();
  env.undoBtn(run).click();
  assert.equal(env.snap(), before);
  assert.equal(T.startViewRevision(env.design('d1').revisions.find((r) => r.note === '人が付けた版').id), true, '版の写しを開ける');
  env.$('[data-action="rev-stop-view"]').click();
});
