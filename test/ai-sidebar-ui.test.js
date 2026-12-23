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
  // 動いている指示（または runId で指した指示）の番号を付けて、AI の変更を送る（main が付ける番号と同じ）
  const ai = async (tool, args, runId = T.aiSide.run && T.aiSide.run.runId) => plain(await T.aiDispatch(tool, args, { session: 'side-1', client: 'claude-code', runId }));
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
  assert.equal($('#ais-state').hidden, true, 'Claude Code を使用できる時は、状態の行を表示しない（会話の範囲を広げる）');
  assert.equal(text($('#ais-log .ais-desc')), T.AI_SIDE_DESC);
  assert.equal(text($('#ais-target-row')), '対象新規登録変更再確認');
  assert.match($('#ais-target-row [data-action="ai-side-recheck"]').title, /^Claude Code 2\.1\.0 を使用できます。/);
  assert.equal($('#ais-send').disabled, false);
  assert.equal($('#ais-note').hidden, true);
  assert.equal($('#ais-toggle').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(sidebar.calls.status, [{ refresh: false }], 'Claude Code があるかを 1 回だけ聞く');
  // 画面を切り替えると対象も変わる。データベースの項目を開いた時は、画面設計を対象にする
  T.runCommand('nextScreen');
  assert.equal(text($('#ais-target')), '一覧');
  T.openItemsPanel();
  assert.equal(text($('#ais-target')), '画面設計「顧客管理」全体');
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
  assert.equal(text($('#ais-target')), '一覧');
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
  assert.equal($('#ais-state').hidden, true);
  assert.equal(text($('#ais-target-row [data-action="ai-side-recheck"]')), '再確認');
  assert.equal($('#ais-form').hidden, false);
});

test('送信: 開いている画面設計と画面を添えて送り、進み具合を表示する。AI の変更は紫で強調し、変更した内容と返答を表示する。続けて指示すると session_id を渡す', async (t) => {
  const env = await boot(t);
  const { T, $, $$, sidebar, ai } = env;
  const req = await send(env, '  この画面に、項目「電話番号」を追加して  ');
  assert.match(req.runId, /^r[\w]+$/);
  assert.deepEqual({ ...req, runId: 'x' }, { runId: 'x', text: 'この画面に、項目「電話番号」を追加して', design: { id: 'd1', name: '顧客管理' }, screen: { id: 's1', name: '新規登録' }, parts: [], reverted: [], mode:'auto', sessionId: null });
  assert.equal($('#ais-text').value, '', '送った指示は欄から消す');
  assert.equal($('#ais-text').disabled, true, 'AI の作業中は入力できない');
  assert.equal($('#ais-text').placeholder, '作業が終わるまで入力できません');
  assert.equal($('#ais-send').disabled, true);
  assert.equal($('#ais-send').hidden, true, '作業中は、送信のボタンの場所に［作業を中止する］を表示する');
  assert.equal($('#ais-stop').hidden, false);
  assert.equal($('#ais-note').hidden, true, '作業中の理由は、進み具合の欄に表示する');
  assert.equal(text($('#ais-log .ais-msg.user')), 'この画面に、項目「電話番号」を追加して');
  assert.equal(text($('#ais-log .ais-ask-sub')), '対象: 新規登録');
  assert.match(text($('#ais-log .ais-run-head')), /^AI が作業しています（\d+ 秒）$/);
  assert.equal(text($('#ais-stop')), '作業を中止する');
  assert.equal($('#ais-log .ais-examples'), null, '会話を始めたら例を隠す');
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
  assert.equal(text($('#ais-log .ais-badge')), '変更を保存 1 件');
  assert.deepEqual($$('#ais-log .ais-chg').map(text), ['項目「電話番号」なし → 追加（テキスト（1行））']);
  assert.equal(text($('#ais-log .ais-msg.ai')), '項目「電話番号」を追加しました。');
  assert.deepEqual($$('#ais-log .ais-btns button').map(text), ['元に戻す', '修正を指示する']);
  assert.equal($('#ais-text').disabled, false);
  assert.equal(text($('#ais-cont')), 'この会話の続きとして送信します新しい会話を始める');
  assert.equal($('#ais-send').disabled, false);
  // 続けて指示すると、同じ会話の続きとして session_id を渡す
  const req2 = await send(env, '電話番号を必須にして');
  assert.equal(req2.sessionId, SID);
  assert.notEqual(req2.runId, req.runId);
  sidebar.emit({ runId: req2.runId, type: 'done', ok: true, text: '変更する必要はありませんでした。', sessionId: SID });
  assert.equal(text($$('#ais-log .ais-badge').at(-1)), '回答');
  assert.match(text($$('#ais-log .ais-card').at(-1)), /画面設計は変更していません。$/);
  // 会話は画面設計ごと。ほかの画面設計を開くと、その画面設計の会話（なし）を表示し、戻すと元の会話を表示する
  T.openDesign('d2');
  await tick();
  assert.equal($('#ais-log .ais-card'), null);
  assert.ok($('#ais-log .ais-examples'), '会話がない画面設計では、例を表示する');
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
  assert.equal(text(env.$('#ais-log .ais-badge')), '失敗しました');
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
  assert.equal(text(env.$$('#ais-log .ais-msg.err').at(-1)), 'Claude Code が途中で終了しました（終了コード 3）。');
  // 途中の終了でも、Claude Code の出力にログインの失敗を表す語があれば、手順を表示する
  const req3 = await send(env, 'もう一度');
  env.sidebar.emit({ runId: req3.runId, type: 'error', code: 'exit', message: 'Claude Code が途中で終了しました（終了コード 1）。Claude Code の出力: Not logged in · Please run /login' });
  assert.equal(text(env.$$('#ais-log .ais-msg.err').at(-1)), `${login}Claude Code が途中で終了しました（終了コード 1）。Claude Code の出力: Not logged in · Please run /login`);
});

test('中止: ［作業を中止する］で main に中止を頼み、stopped の通知で、中止したことと AI が変更した内容が残ることを表示する', async (t) => {
  const env = await boot(t);
  const req = await send(env, '画面を 3 つ追加して');
  env.click('#ais-stop');
  await tick();
  assert.deepEqual(env.sidebar.calls.stop, [req.runId]);
  assert.equal(text(env.$('#ais-stop')), '作業を中止しています…');
  assert.equal(env.$('#ais-stop').disabled, true);
  env.sidebar.emit({ runId: req.runId, type: 'stopped' });
  assert.equal(text(env.$('#ais-log .ais-card.stop')), '中止しました画面設計は変わっていません。');
  const req2 = await send(env, '画面を追加して');
  await env.ai('add_screen', { design: 'd1', name: '詳細', template: 'blank' });
  env.sidebar.emit({ runId: req2.runId, type: 'stopped' });
  assert.equal(text(env.$$('#ais-log .ais-badge').at(-1)), '中止しました（変更を保存 1 件）');
  assert.deepEqual(env.$$('#ais-log .ais-chg').map(text), ['画面「詳細」なし → 追加（アイテム 0 個）'], '中止する前の変更も表示する');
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
  assert.equal(text(env.$('#ais-log .ais-msg.err')), '指示を送信できませんでした（AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。）。');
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
  assert.equal(env.$('#ais-log .ais-card'), null, '受注管理の会話はない');
  env.T.openDesign('d1');
  await tick();
  assert.equal(text(env.$('#ais-log .ais-msg.ai')), '追加しました。', '返事は指示を送った画面設計の会話に入る');
});

// ── v2.2.0 段階 6 の表示 ──
const doneEv = (req, extra = {}) => ({ runId: req.runId, type: 'done', ok: true, text: '終わりました。', sessionId: SID, results: [], memory: { used: [], learned: [], notLearned: [] }, ...extra });

test('対象: 選んだアイテムを自動で入れ、送信した時の対象を会話に残す。［変更］で画面設計全体か画面を選び直し、自動に戻せる', async (t) => {
  const env = await boot(t);
  const { T, $, $$ } = env;
  T.selectPart('p1');
  assert.equal(text($('#ais-target')), '新規登録 ＞ 1 顧客コード');
  T.runCommand('selectAll');
  assert.equal(text($('#ais-target')), '新規登録 ＞ 1 顧客コード ほか 2 個', '吹き出しは数えない');
  const req = await send(env, 'この 3 つを必須にして');
  assert.deepEqual(req.parts, [{ id: 'p1', name: '1 顧客コード' }, { id: 'p3', name: '3 区分' }, { id: 'p2', name: '2 顧客名' }], '画面の上から順');
  T.runCommand('nextScreen');
  assert.equal(text($('#ais-target')), '一覧', '上の行は、次に送る対象');
  assert.equal(text($('#ais-log .ais-ask-sub')), '対象: 新規登録 ＞ 1 顧客コード ほか 2 個', '送信した時の対象は変わらない');
  env.sidebar.emit(doneEv(req));
  // ［変更］
  env.click('#ais-target-btn');
  assert.deepEqual($$('.ais-target-item > span').map(text), ['開いている画面と選んだアイテム', '画面設計全体', '新規登録', '一覧']);
  assert.equal(text($('.ais-target-item[aria-checked="true"] > span')), '開いている画面と選んだアイテム');
  env.click('.ais-target-item[data-screen="s1"]');
  assert.equal($('.ais-target-menu'), null);
  assert.equal(text($('#ais-target')), '新規登録', '開いている画面（一覧）ではなく、選んだ画面');
  assert.deepEqual((await send(env, '入力欄を並べ直して')).screen, { id: 's1', name: '新規登録' });
  env.sidebar.emit(doneEv(env.sidebar.calls.send.at(-1)));
  env.click('#ais-target-btn');
  env.click('.ais-target-item[data-screen=""]');
  const all = await send(env, '項目を見直して');
  assert.equal(all.screen, null);
  env.sidebar.emit(doneEv(all));
  env.click('#ais-target-btn');
  $('#ais-target-btn').dispatchEvent(new env.app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal($('.ais-target-menu'), null, 'Esc で閉じる');
  env.click('#ais-target-btn');
  env.click('.ais-target-item[data-screen="auto"]');
  assert.equal(text($('#ais-target')), '一覧');
});

test('例を押すと入力欄に入る（送信しない）。入力途中の文字は消さずに、次の行に追加する。「質問だけ」は mode を ask で送る', async (t) => {
  const env = await boot(t);
  const { $, $$ } = env;
  assert.deepEqual($$('.ais-ex h4').map(text), ['質問の例', '指示の例', '作成の例']);
  assert.equal($$('.ais-ex-btn').length, 6);
  $$('.ais-ex-btn')[0].click();
  assert.equal($('#ais-text').value, '移動先のないボタンはどれですか');
  $$('.ais-ex-btn')[2].click();
  assert.equal($('#ais-text').value, '項目「電話番号」を追加して', 'ほかの例を押すと入れ替わる');
  env.type('途中の文字');
  $$('.ais-ex-btn')[1].click();
  assert.equal($('#ais-text').value, '途中の文字\n必須の項目を一覧にして');
  assert.equal(env.sidebar.calls.send.length, 0);
  $('#ais-mode').value = 'ask';
  $('#ais-mode').dispatchEvent(new env.app.window.Event('change', { bubbles: true }));
  const req = await send(env, '移動先のないボタンはどれですか');
  assert.equal(req.mode, 'ask');
  assert.equal(text($('.ais-ask-sub')), '対象: 新規登録・質問だけ');
  env.sidebar.emit(doneEv(req, { text: '1 件あります。' }));
  assert.equal(text($('.ais-card')), '回答1 件あります。画面設計は変更していません。');
  assert.equal($('#ais-mode').value, 'ask', '選んだ判定は、次の指示でも同じ');
});

test('会話の番号: 起動の直後の番号を覚え、中止した後も続きとして送る。前の会話が残っていない時は番号を消し、指示を欄に戻す。［新しい会話を始める］で番号を消す', async (t) => {
  const env = await boot(t);
  const { $, sidebar } = env;
  const req = await send(env, '画面を追加して');
  sidebar.emit({ runId: req.runId, type: 'session', sessionId: SID });
  sidebar.emit({ runId: req.runId, type: 'stopped', sessionId: SID });
  const req2 = await send(env, '続けて');
  assert.equal(req2.sessionId, SID);
  sidebar.emit({ runId: req2.runId, type: 'error', code: 'session_not_found', message: '前の会話が Claude Code に残っていません。もう一度送信すると、新しい会話で始めます。', sessionId: null });
  assert.equal($('#ais-text').value, '続けて', '指示を入力し直さずに送れる');
  assert.equal(text($('#ais-cont')), '新しい会話として送信します');
  const req3 = await send(env, '続けて');
  assert.equal(req3.sessionId, null);
  sidebar.emit(doneEv(req3));
  env.click('[data-action="ais-new"]');
  assert.equal(text($('.ais-sep')), 'ここから新しい会話');
  assert.ok($('.ais-examples'), '新しい会話の初めにも、例を表示する');
  assert.equal(env.$$('.ais-card').length, 3, '前の会話の表示は残す');
  assert.equal((await send(env, '項目を追加して')).sessionId, null);
});

test('AI の返答・指示への対応・学習した内容の文は、文字として表示する（HTML として解釈しない）', async (t) => {
  const env = await boot(t);
  const bad = '<img src=x onerror="window.__hit=1"><b>太字</b>';
  const req = await send(env, bad);
  env.sidebar.emit(doneEv(req, {
    text: bad,
    results: [{ instruction: bad, status: 'done', statusLabel: '対応済み', note: bad }, { instruction: '単位を付ける', status: 'impossible', statusLabel: '対応できない', note: '' }],
    memory: {
      used: [{ id: 'm1', scope: 'item', scopeLabel: 'データベースの項目', text: bad }],
      learned: [{ kind: 'rule', id: 'm2', scope: 'common', scopeLabel: '共通', text: bad, evidence: `${bad}。`, conflicts: [{ id: 'm3', scope: 'common', scopeLabel: '共通', text: bad }] }, { kind: 'word', id: 'w1', from: bad, to: bad }],
      notLearned: [{ kind: 'rule', text: bad, code: 'full', message: bad }],
    },
  }));
  assert.equal(env.$$('#ais-log img, #ais-log .ais-msg b').length, 0);
  assert.equal(env.app.window.__hit, undefined);
  assert.equal(env.$$('#ais-log .ais-msg.ai')[0].textContent, bad);
  assert.deepEqual(env.$$('.ais-answers li').map((li) => li.className), ['done', 'impossible']);
});

// AI メモリの窓口の身代わり。呼ばれた順に calls に控える。fail に入れた名前は失敗を返す
function fakeMemory() {
  const m = { calls: [], fail: new Set(), onChanged() {} };
  ['undo', 'resolve', 'setEnabled'].forEach((k) => { m[k] = async (req) => { m.calls.push([k, plain(req)]); return m.fail.has(k) ? { ok: false, error: { code: 'edited', message: '登録した後に修正されているため、取り消せません。' } } : (k === 'undo' && m.undoResult) || { ok: true }; }; });
  return m;
}
test('学習した内容の［取消］・使ったメモリの［無効にする］・矛盾する決まりの選択。失敗した時は理由を表示する。終了の後に届いた登録も追加する', async (t) => {
  const mem = fakeMemory();
  const env = await boot(t, { aiMemoryAPI: mem });
  const { $, $$, sidebar } = env;
  const req = await send(env, '「概算金額」の右に、項目「宿泊数」を追加して。これからは、数値の項目に単位を付けて');
  const rule = { kind: 'rule', id: 'm2', scope: 'item', scopeLabel: 'データベースの項目', text: '数値の項目に単位を付けて', evidence: 'これからは、数値の項目に単位を付けて', conflicts: [{ id: 'm9', scope: 'item', scopeLabel: 'データベースの項目', text: '数値の項目に単位を付けない' }] };
  sidebar.emit(doneEv(req, { memory: {
    used: [{ id: 'm1', scope: 'text', scopeLabel: '説明文', text: '文末は「です・ます」にする' }], learned: [rule],
    notLearned: [{ kind: 'rule', text: '', code: 'material_read', message: '資料を読んだ会話のため、登録しませんでした。' }],
  } }));
  assert.deepEqual($$('.ais-mem-head h4').map(text), ['学習した内容 1 件', '使ったメモリ 1 件（AI の申告）', '登録しなかった内容 1 件']);
  assert.match(text($('.ais-mem')), /数値の項目に単位を付けて ?指示文: これからは、数値の項目に単位を付けて ?適用範囲: データベースの項目/);
  sidebar.emit({ runId: req.runId, type: 'learned', learned: [{ kind: 'word', id: 'w1', from: '概算金額', to: '概算の金額' }, rule] });
  assert.equal(text($('.ais-mem-head h4')), '学習した内容 2 件', '後から届いた 1 件だけを追加する');
  // 矛盾
  assert.deepEqual($$('.ais-conf .ais-btns button').map(text), ['新しい決まりを残す', '今までの決まりを残す', '両方を残す']);
  $$('.ais-conf .ais-btns button')[1].click();
  await tick();
  assert.deepEqual(mem.calls.at(-1), ['resolve', { id: 'm2', otherId: 'm9', keep: 'old' }]);
  assert.equal(text($('.ais-conf')), '今までの決まりを残し、新しい決まりを無効にしました。');
  // 使ったメモリ
  env.click('[data-action="ais-mem-enable"]');
  await tick();
  assert.deepEqual(mem.calls.at(-1), ['setEnabled', { id: 'm1', enabled: false }]);
  assert.equal(text($('[data-action="ais-mem-enable"]')), '有効に戻す');
  env.click('[data-action="ais-mem-enable"]');
  await tick();
  assert.deepEqual(mem.calls.at(-1), ['setEnabled', { id: 'm1', enabled: true }]);
  // 取消（失敗 → 成功）
  mem.fail.add('undo');
  env.click('[data-action="ais-mem-undo"][data-id="w1"]');
  await tick();
  assert.equal(text($('.ais-mem-err')), '登録した後に修正されているため、取り消せません。');
  mem.fail.clear();
  env.click('[data-action="ais-mem-undo"][data-id="w1"]');
  await tick();
  assert.equal(text($('.ais-mem-done')), '取り消しました');
  assert.equal($('.ais-mem-err'), null);
  assert.equal($('[data-action="ais-mem-undo"][data-id="w1"]'), null);
});

test('［取消］で有効に戻した今までの決まりを表示する。無効の決まりと同じ内容の時は、［有効に戻す］を表示する', async (t) => {
  const mem = fakeMemory();
  const env = await boot(t, { aiMemoryAPI: mem });
  const { $ } = env;
  const req = await send(env, 'これからは、金額は税込にして');
  env.sidebar.emit(doneEv(req, { memory: {
    used: [], learned: [{ kind: 'rule', id: 'm2', scope: 'item', scopeLabel: 'データベースの項目', text: 'これからは、金額は税込にして', evidence: 'これからは、金額は税込にして', conflicts: [] }],
    notLearned: [
      { kind: 'rule', text: '日付は<b>必須</b>にして', code: 'duplicate_off', id: 'm7', message: '同じ決まりが、無効の状態で登録されています。使う時は、有効に戻してください。' },
      { kind: 'rule', text: '見出しは消して、今回だけ', code: 'one_time', message: 'その場限りを表す言葉がある文のため、登録しませんでした。' },
    ],
  } }));
  mem.undoResult = { ok: true, restored: [{ id: 'm9', scope: 'item', scopeLabel: 'データベースの項目', text: '金額は<i>税抜</i>にする' }] };
  env.click('[data-action="ais-mem-undo"]');
  await tick();
  assert.match(text($('.ais-mem')), /取り消しました/);
  assert.equal(text($('.ais-mem .ais-restored')), '今までの決まりを有効に戻しました。金額は<i>税抜</i>にする');
  // 無効の決まり
  const off = env.$$('.ais-mem').filter((x) => /無効の状態で登録されています/.test(text(x)));
  assert.equal(off.length, 1);
  assert.equal(env.$$('[data-action="ais-mem-enable"]').length, 1, 'ほかの理由の行には付けない');
  assert.equal(text(off[0].querySelector('button')), '有効に戻す');
  env.click('[data-action="ais-mem-enable"]');
  await tick();
  assert.deepEqual(mem.calls.at(-1), ['setEnabled', { id: 'm7', enabled: true }]);
  assert.equal($('[data-action="ais-mem-enable"]'), null);
  assert.match(text(env.$$('.ais-mem')[1]), /日付は<b>必須<\/b>にして.*有効に戻しました/);
  assert.equal($('.ais-mem b, .ais-mem i'), null, '文字として表示する');
});

test('［元に戻す］［修正を指示する］は「変更を保存 N 件」のすぐ下に置く。変更の一覧は 3 件を超えたら折りたたむ', async (t) => {
  const env = await boot(t);
  const { $, $$ } = env;
  const req = await send(env, '項目を 4 つ追加して');
  await env.ai('edit_items', { design: 'd1', ops: Array.from({ length: 4 }, (_, i) => ({ op: 'add', name: `予備${i + 1}`, type: 'text1' })) });
  env.sidebar.emit(doneEv(req, { text: '長い返事。\n'.repeat(40) }));
  assert.deepEqual([...$('.ais-card').children].slice(0, 4).map((el) => el.className), ['ais-badge', 'ais-btns', 'ais-changes', 'ais-msg ai']);
  assert.equal($$('.ais-chg').length, 3);
  assert.equal(text($('[data-action="ais-more"]')), 'ほか 1 件を表示する');
});

test('［修正を指示する］: 入力欄へ移り、同じ会話の続きとして送る。変更が多い時は、残りの件数を表示して開く', async (t) => {
  const env = await boot(t);
  const { $, $$, app } = env;
  const req = await send(env, '項目を 8 つ追加して');
  await env.ai('edit_items', { design: 'd1', ops: Array.from({ length: 8 }, (_, i) => ({ op: 'add', name: `予備${i + 1}`, type: 'text1' })) });
  env.sidebar.emit(doneEv(req));
  assert.equal(text($('.ais-badge')), '変更を保存 8 件');
  assert.equal($$('.ais-chg').length, 3);
  assert.equal(text($('[data-action="ais-more"]')), 'ほか 5 件を表示する');
  env.click('[data-action="ais-more"]');
  assert.equal($$('.ais-chg').length, 8);
  env.click('[data-action="ais-fix"]');
  assert.equal(app.document.activeElement, $('#ais-text'));
  assert.match($('#ais-text').placeholder, /^修正する内容を入力する/);
  assert.equal((await send(env, '予備1 を必須にして')).sessionId, SID);
});
