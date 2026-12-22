'use strict';
// v2.0.0 #v2-6「AI サイドバー」（編集の画面の右端の「AI に指示する」欄）のページの側のテスト。
// main の窓口（preload.js の aiSidebarAPI）は身代わり。AI の変更は、テスト用の窓口の aiDispatch で、Claude Code（client 'claude-code'）の頼みとして送る。
// 画面設計の名前は架空の業務（顧客管理・受注管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const SID = '11111111-2222-3333-4444-555555555555';
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

// preload の aiSidebarAPI の身代わり。呼ばれた引数を calls に控え、emit で main からの知らせを送る
function fakeSidebarAPI({ found = true } = {}) {
  const f = {
    found,
    calls: { status: [], send: [], stop: [] },
    sendResult: { ok: true },
    cb: null,
    status: async (req) => { f.calls.status.push(plain(req)); return f.found ? { found: true, version: '2.1.0' } : { found: false }; },
    send: async (req) => { f.calls.send.push(plain(req)); return f.sendResult; },
    stop: async (runId) => { f.calls.stop.push(runId); return { ok: true }; },
    onEvent: (cb) => { f.cb = cb; },
    emit: (ev) => f.cb(ev),
  };
  return f;
}

// prefs は、このパソコンの設定（右のパネルのタブなど。v2.2.0）。ふつうは［AI に指示する］を表示した状態で始める
async function boot(t, { sidebar = fakeSidebarAPI(), open = 'd1', prefs = { aiOpen: true }, ...opts } = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()), ...(prefs ? { 'mockimagemaker.panels.v1': JSON.stringify(prefs) } : {}) }, ...(sidebar ? { aiSidebarAPI: sidebar } : {}), ...opts });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const click = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.click(); };
  const type = (value) => {
    const area = $('#ais-text');
    area.value = value;
    area.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  };
  const ai = async (tool, args) => plain(await T.aiDispatch(tool, args, { session: 'side-1', client: 'claude-code' }));
  if (open) T.openDesign(open);
  await tick();
  await tick();
  return { app, T, $, $$, click, type, ai, sidebar };
}
// 送信して、main への頼みが届くのを待つ
async function send(env, value) {
  env.type(value);
  env.click('#ais-send');
  await tick();
  await tick();
  return env.sidebar.calls.send.at(-1);
}

test('ブラウザで開いた時（aiSidebarAPI がない時）は、AI サイドバーも［✦ AI に指示する］も表示しない', async (t) => {
  const { $ } = await boot(t, { sidebar: null });
  assert.equal($('#ai-side'), null);
  assert.equal($('#ais-toggle'), null);
});

test('出力した HTML では、aiSidebarAPI があっても表示しない', async (t) => {
  const out = [];
  const { app, T } = await boot(t, { sidebar: null, exportAPI: { saveHtml: async (p) => { out.push(p); return { ok: true, path: 'a.html' }; } } });
  const done = T.openExportDialog('d1');
  await tick();
  app.document.querySelector('[data-xkind="html"]').click();
  app.document.querySelector('[data-dlg="ok"]').click();
  await tick();
  await done;
  const v = bootApp({ html: out.pop().html, url: 'https://localhost/vendor/a.html', aiSidebarAPI: fakeSidebarAPI() });
  t.after(() => v.close());
  const T2 = await v.api();
  assert.ok(T2.standaloneInfo());
  assert.equal(T2.aiSideAvailable(), false);
  assert.equal(v.document.querySelector('#ai-side'), null);
  assert.equal(v.document.querySelector('#ais-toggle'), null);
});

test('デスクトップ版の編集の画面: 右のパネルの［AI に指示する］のタブに指示の欄を表示し、Claude Code を使用できることと、対象の画面を表示する。最初の画面には表示しない', async (t) => {
  const { T, $, sidebar } = await boot(t, { open: null });
  assert.equal($('#ai-side'), null, '最初の画面');
  T.openDesign('d1');
  await tick();
  await tick();
  assert.equal($('#ai-side').hidden, false);
  assert.ok($('.editor-body > #side-panel > #ai-side'), '右のパネルの中');
  assert.equal(text($('#side-panel .side-tab.on')), 'AI に指示する完了');
  assert.equal($('#side-ai-new').hidden, true, '「完了」の印は、作業が終わるまで表示しない');
  assert.equal($('#side-settings').hidden, true, '設定とは切り替えて表示する');
  assert.equal(text($('#ais-state .ais-chip')), 'Claude Code を使用できます');
  assert.equal(text($('#ais-state .ais-desc')), T.AI_SIDE_DESC);
  assert.equal($('#ais-log').hidden, true, '会話がない時は、会話の欄を表示しない');
  assert.equal(text($('#ais-target')), '対象: 開いている画面「新規登録」');
  assert.equal($('#ais-send').disabled, false);
  assert.equal($('#ais-note').hidden, true);
  assert.equal($('#ais-toggle').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(sidebar.calls.status, [{ refresh: false }], 'Claude Code があるかを 1 回だけ聞く');
  // 画面を切り替えると対象も変わる。データベースの項目を開いた時は、画面設計を対象にする
  T.runCommand('nextScreen');
  assert.equal(text($('#ais-target')), '対象: 開いている画面「一覧」');
  T.openItemsPanel();
  assert.equal(text($('#ais-target')), '対象: 開いている画面設計「顧客管理」');
  T.openDesign('d2');
  await tick();
  assert.equal(sidebar.calls.status.length, 1, '開き直しても聞き直さない');
});

test('開閉: いちばん上の帯の［✦ AI に指示する］と［設定］のタブで閉じて開く。閉じたことは、ほかの画面設計を開いても覚えている', async (t) => {
  const { T, $, click } = await boot(t);
  click('#side-tab-settings');
  assert.equal($('#ai-side').hidden, true);
  assert.equal($('#side-settings').hidden, false, '同じ場所に［設定］を表示する');
  assert.equal($('#ais-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal($('#ais-toggle').classList.contains('on'), false);
  T.openDesign('d2');
  await tick();
  assert.equal($('#ai-side').hidden, true, 'ほかの画面設計を開いても閉じたまま');
  click('#ais-toggle');
  assert.equal($('#ai-side').hidden, false);
  assert.equal(text($('#ais-target')), '対象: 開いている画面「一覧」');
  T.runCommand('toggleAiSidebar');
  assert.equal($('#ai-side').hidden, true, '命令 toggleAiSidebar でも切り替える');
});

test('Claude Code が見つからない時: 入れ方の案内を表示し、指示の欄を表示しない。［Claude Code を再確認する］で探し直す', async (t) => {
  const sidebar = fakeSidebarAPI({ found: false });
  const { T, $, click } = await boot(t, { sidebar });
  assert.equal(text($('#ais-state .ais-chip')), 'Claude Code が見つかりません');
  assert.match(text($('#ais-state .ais-desc')), /^AI に指示するには、このパソコンに Claude Code をインストールし、ご自分のアカウントでログインしてください。/);
  assert.match(text($('#ais-state .ais-desc')), /「Set up Claude Code」/);
  assert.equal($('#ais-state a'), null, 'URL を開くリンクは付けない');
  assert.equal($('#ais-form').hidden, true);
  assert.equal(T.aiSideBlockReason(), 'Claude Code が見つからないため、指示を送信できません。');
  T.runCommand('aiSideSend');
  await tick();
  assert.equal(sidebar.calls.send.length, 0);
  sidebar.found = true;
  click('[data-action="ai-side-recheck"]');
  assert.equal(text($('#ais-state .ais-chip')), 'Claude Code を確認しています…');
  await tick();
  await tick();
  assert.deepEqual(sidebar.calls.status.at(-1), { refresh: true });
  assert.equal(text($('#ais-state .ais-chip')), 'Claude Code を使用できます');
  assert.equal($('#ais-form').hidden, false);
});

test('送信: 開いている画面設計と画面を添えて送り、進み具合を表示する。AI の変更は紫で強調し、返事と「変更が完了しました」を表示する。続けて指示すると session_id を渡す', async (t) => {
  const env = await boot(t);
  const { T, $, $$, sidebar, ai } = env;
  const req = await send(env, '  この画面に、項目「電話番号」を追加して  ');
  assert.match(req.runId, /^r[\w]+$/);
  assert.deepEqual({ ...req, runId: 'x' }, { runId: 'x', text: 'この画面に、項目「電話番号」を追加して', design: { id: 'd1', name: '顧客管理' }, screen: { id: 's1', name: '新規登録' }, sessionId: null });
  assert.equal($('#ais-text').value, '', '送った指示は欄から消す');
  assert.equal($('#ais-text').disabled, true, 'AI の作業中は入力できない');
  assert.equal($('#ais-send').disabled, true);
  assert.equal($('#ais-note').hidden, true, '作業中の理由は、進み具合の欄に表示する');
  assert.deepEqual($$('#ais-log .ais-label').map(text), ['指示']);
  assert.equal(text($('#ais-log .ais-msg.user')), 'この画面に、項目「電話番号」を追加して');
  assert.match(text($('#ais-log .ais-run-head')), /^AI が作業しています（\d+ 秒）$/);
  assert.equal(text($('#ais-log .ais-stop')), '作業を中止する');
  assert.equal($('#ais-state .ais-desc'), null, '会話を始めたら説明を隠す');
  // 進み具合は新しい 6 行だけを並べる。ほかの runId の知らせは無視する
  for (let i = 1; i <= 8; i++) sidebar.emit({ runId: req.runId, type: 'progress', text: `手順 ${i}` });
  sidebar.emit({ runId: 'other', type: 'progress', text: 'ほかの指示' });
  assert.deepEqual($$('#ais-log .ais-steps li').map(text), ['手順 3', '手順 4', '手順 5', '手順 6', '手順 7', '手順 8']);
  // Claude Code が MCP で画面設計を変更する（今までどおり AI の窓口を通る）
  const r = await ai('edit_items', { design: 'd1', ops: [{ op: 'add', name: '電話番号', type: 'text1' }] });
  assert.equal(r.ok, true);
  assert.match(text($('#ai-band')), /^✦ ?Claude Code が「顧客管理」を変更しました（変更点 1 件）。/);
  assert.ok(T.store.state.designs.find((d) => d.id === 'd1').revisions.some((x) => x.kind === 'ai' && x.note === 'Claude Code が変更する前の状態'));
  sidebar.emit({ runId: req.runId, type: 'done', ok: true, text: '項目「電話番号」を追加しました。', sessionId: SID });
  assert.equal($('#ais-log .ais-run'), null);
  assert.deepEqual($$('#ais-log .ais-label').map(text), ['指示', 'AI（Claude Code）']);
  assert.equal(text($('#ais-log .ais-msg.ai')), '項目「電話番号」を追加しました。');
  assert.equal(text($('#ais-log .ais-done')), '✓ 変更が完了しました');
  assert.equal($('#ais-text').disabled, false);
  assert.equal($('#ais-send').disabled, false);
  // 続けて指示すると、同じ会話の続きとして session_id を渡す
  const req2 = await send(env, '電話番号を必須にして');
  assert.equal(req2.sessionId, SID);
  assert.notEqual(req2.runId, req.runId);
  sidebar.emit({ runId: req2.runId, type: 'done', ok: true, text: '変更する必要はありませんでした。', sessionId: SID });
  assert.equal(text($$('#ais-log .ais-done').at(-1)), '✓ 完了しました（画面設計は変わっていません）');
  // 会話は画面設計ごと。ほかの画面設計を開くと、その画面設計の会話（なし）を表示し、戻すと元の会話を表示する
  T.openDesign('d2');
  await tick();
  assert.equal($('#ais-log').hidden, true);
  assert.ok($('#ais-state .ais-desc'));
  assert.equal(sidebar.calls.send.length, 2);
  const req3 = await send(env, '画面を追加して');
  assert.equal(req3.sessionId, null, 'ほかの画面設計は新しい会話');
  assert.deepEqual(req3.design, { id: 'd2', name: '受注管理' });
  sidebar.emit({ runId: req3.runId, type: 'done', ok: true, text: 'x', sessionId: '99999999-2222-3333-4444-555555555555' });
  T.openDesign('d1');
  await tick();
  assert.equal($$('#ais-log .ais-msg.user').length, 2);
});

test('返事が失敗の時は、赤い枠でエラーの返事を表示し、完了の印を付けない。ログイン・認証の失敗の時は、英文の前にログインし直す手順を表示する', async (t) => {
  const env = await boot(t);
  const req = await send(env, '項目を追加して');
  env.sidebar.emit({ runId: req.runId, type: 'done', ok: false, text: 'Invalid API key · Please run /login', sessionId: null });
  const login = 'Claude Code のログインが期限切れになっているか、ログインしていません。PowerShell などの端末で claude を起動し、/login でログインし直してから、もう一度送信してください。';
  assert.equal(text(env.$('#ais-log .ais-msg.ai.err .ais-login')), login);
  assert.equal(text(env.$('#ais-log .ais-msg.ai.err')), `Claude Code からエラーが返りました。${login}Invalid API key · Please run /login`, '英文も残す');
  assert.equal(env.$('#ais-log .ais-done'), null);
  // ログインと関係のないエラーには、手順を表示しない
  const reqB = await send(env, 'もう一度');
  env.sidebar.emit({ runId: reqB.runId, type: 'done', ok: false, text: 'Credit balance is too low', sessionId: null });
  const last = env.$$('#ais-log .ais-msg.ai.err').at(-1);
  assert.equal(last.querySelector('.ais-login'), null);
  assert.equal(text(last), 'Claude Code からエラーが返りました。 Credit balance is too low');
  // error の知らせ（時間切れ・途中の終了）は、会話の欄に赤で表示する
  const req2 = await send(env, 'もう一度');
  assert.equal(req2.sessionId, null, 'session_id を受け取っていなければ、新しい会話');
  env.sidebar.emit({ runId: req2.runId, type: 'error', code: 'exit', message: 'Claude Code が途中で終了しました（終了コード 3）。' });
  assert.equal(text(env.$$('#ais-log .ais-sys.err').at(-1)), 'Claude Code が途中で終了しました（終了コード 3）。');
  // 途中の終了でも、Claude Code の出力にログインの失敗を表す語があれば、手順を表示する
  const req3 = await send(env, 'もう一度');
  env.sidebar.emit({ runId: req3.runId, type: 'error', code: 'exit', message: 'Claude Code が途中で終了しました（終了コード 1）。Claude Code の出力: Not logged in · Please run /login' });
  assert.equal(text(env.$$('#ais-log .ais-sys.err').at(-1)), `${login}Claude Code が途中で終了しました（終了コード 1）。Claude Code の出力: Not logged in · Please run /login`);
});

test('中止: ［作業を中止する］で main に中止を頼み、stopped の通知で、中止したことと AI が変更した内容が残ることを表示する', async (t) => {
  const env = await boot(t);
  const req = await send(env, '画面を 3 つ追加して');
  env.click('#ais-log .ais-stop');
  await tick();
  assert.deepEqual(env.sidebar.calls.stop, [req.runId]);
  assert.equal(text(env.$('#ais-log .ais-stop')), '作業を中止しています…');
  assert.equal(env.$('#ais-log .ais-stop').disabled, true);
  env.sidebar.emit({ runId: req.runId, type: 'stopped' });
  assert.equal(text(env.$('#ais-log .ais-sys')), '中止しました。画面設計は変わっていません。');
  const req2 = await send(env, '画面を追加して');
  await env.ai('add_screen', { design: 'd1', name: '詳細', template: 'blank' });
  env.sidebar.emit({ runId: req2.runId, type: 'stopped' });
  assert.equal(text(env.$$('#ais-log .ais-sys').at(-1)), '中止しました。中止する前に AI が変更した内容は、画面設計に残っています。');
  assert.equal(env.$('#ais-text').disabled, false);
});

test('前の版を見ている間は送信できない（理由を表示し、送信のボタンを押せない）。見るのをやめると送信できる', async (t) => {
  const env = await boot(t);
  const { T, $ } = env;
  await env.ai('layout_screen', { design: 'd1', screen: '一覧', layout: { rows: [[{ type: 'search' }]] } });
  const row = T.store.state.designs.find((d) => d.id === 'd1').revisions.find((r) => r.kind === 'ai');
  assert.equal(T.startViewRevision(row.id), true);
  const reason = '前の版を見ている間は、指示を送信できません。上の黄色いバーの「前の版を見るのをやめる」で、今の中身に戻ってから送信してください。';
  assert.equal(T.aiSideBlockReason(), reason);
  assert.equal(text($('#ais-note')), reason);
  assert.equal($('#ais-send').disabled, true);
  assert.equal($('#ais-text').disabled, false, '指示は入力できる');
  env.type('項目を追加して');
  T.runCommand('aiSideSend');
  await tick();
  assert.equal(env.sidebar.calls.send.length, 0);
  // 開く・閉じるは、前の版を見ている間もできる
  T.runCommand('toggleAiSidebar');
  assert.equal($('#ai-side').hidden, true);
  T.runCommand('toggleAiSidebar');
  env.click('[data-action="rev-stop-view"]');
  assert.equal($('#ais-send').disabled, false);
  assert.equal($('#ais-note').hidden, true);
  assert.equal($('#ais-text').value, '項目を追加して', '打った指示は残る');
});

test('操作確認モードの間は送信できない', async (t) => {
  const env = await boot(t);
  env.type('項目を追加して');
  env.T.startWalkthrough();
  assert.equal(env.T.aiSideBlockReason(), '操作確認モードの間は、指示を送信できません。［操作確認を終了する］で編集の画面に戻ってから送信してください。');
  env.T.runCommand('aiSideSend');
  await env.T.aiSideSend();
  assert.equal(env.sidebar.calls.send.length, 0);
  env.T.endWalkthrough();
  assert.equal(env.T.aiSideBlockReason(), '');
});

test('空の指示は送らずに「指示を入力してください。」を表示し、入力すると消す。Ctrl+Enter でも送信する（日本語の変換中は送らない）', async (t) => {
  const env = await boot(t);
  const { $, app, sidebar } = env;
  env.type('   ');
  env.click('#ais-send');
  await tick();
  assert.equal(sidebar.calls.send.length, 0);
  assert.equal(text($('#ais-note')), '指示を入力してください。');
  env.type('項');
  assert.equal($('#ais-note').hidden, true);
  const area = $('#ais-text');
  area.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true }));
  await tick();
  assert.equal(sidebar.calls.send.length, 0, '変換中は送らない');
  area.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick();
  assert.equal(sidebar.calls.send.length, 0, 'Enter だけでは送らない（改行）');
  area.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
  await tick();
  await tick();
  assert.equal(sidebar.calls.send.length, 1);
  assert.equal(sidebar.calls.send[0].text, '項');
});

test('main が断った時（作業中・見つからない）は、理由を会話の欄に表示し、指示の文を欄に戻す', async (t) => {
  const env = await boot(t);
  env.sidebar.sendResult = { ok: false, error: { code: 'busy', message: 'AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。' } };
  await send(env, '項目を追加して');
  assert.equal(text(env.$('#ais-log .ais-sys.err')), '指示を送信できませんでした（AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。）。');
  assert.equal(env.$('#ais-text').value, '項目を追加して');
  assert.equal(env.$('#ais-text').disabled, false);
  assert.equal(env.T.aiSide.run, null);
  env.sidebar.sendResult = { ok: false, error: { code: 'not_found', message: 'Claude Code が見つかりません。' } };
  await send(env, '項目を追加して');
  assert.equal(text(env.$('#ais-state .ais-chip')), 'Claude Code が見つかりません');
});

test('AI の作業中にほかの画面設計を開いても、進み具合と［作業を中止する］を表示し、送信はできない', async (t) => {
  const env = await boot(t);
  const req = await send(env, '項目を追加して');
  env.T.openDesign('d2');
  await tick();
  assert.equal(text(env.$('#ais-log .ais-run-other')), '画面設計「顧客管理」への指示を実行しています。');
  assert.equal(env.$('#ais-send').disabled, true);
  assert.equal(env.$('#ais-text').disabled, true);
  env.sidebar.emit({ runId: req.runId, type: 'done', ok: true, text: '追加しました。', sessionId: SID });
  assert.equal(env.$('#ais-log').hidden, true, '受注管理の会話はない');
  env.T.openDesign('d1');
  await tick();
  assert.equal(text(env.$('#ais-log .ais-msg.ai')), '追加しました。', '返事は指示を送った画面設計の会話に入る');
});
