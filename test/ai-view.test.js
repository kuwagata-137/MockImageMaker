'use strict';
// AI の見た目（第 7 段階の T10。仕様_細かい決めごと.md の「AI の見た目の細かい決めごと」・画像 q48〜q51）のテスト。
// 紫の札・紫の帯（AI が直した・作った）・オレンジの帯（元に戻すの履歴を消した）・光らせ方と札・画面の一覧の「AI」の印・
// 一覧の画面のカードの札・「AI が直す前の状態」の行の上限・「AI とつなぐ」の窓。タスクトレイは test/automation-tray.test.js。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

// preload の aiAPI の身代わり。onStatus で受け取った関数を statusCb に控え、copyText で写した文を copied に残す
function fakeAiAPI(info = { claudeCommand: "claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user mockimagemaker 'C:\\x\\MockImageMaker.exe' 'C:\\x\\mcp-server.js'", json: '{ "mcpServers": {} }', dev: false }) {
  const f = {
    statusCb: null,
    copied: [],
    onRequest() {},
    ready() {},
    onStatus(cb) { f.statusCb = cb; },
    connectInfo: async () => info,
    copyText: async (t) => { f.copied.push(t); return true; },
  };
  return f;
}
async function boot({ state = sampleState(), ai = fakeAiAPI() } = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state) }, aiAPI: ai });
  const T = await app.api();
  const call = async (tool, args = {}, session = 's-1', client = 'claude-code') => plain(await T.aiDispatch(tool, args, { session, client }));
  const $ = (sel) => app.document.querySelector(sel);
  const $$ = (sel) => [...app.document.querySelectorAll(sel)];
  const click = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.click(); };
  return { app, T, call, $, $$, click, ai };
}
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

test('紫の札: AI がつながっている間だけ、いちばん上の帯の右に出す（一覧の画面と編集の画面）。押すと「AI と連携」の窓', async () => {
  const { app, T, $, click, ai } = await boot();
  assert.equal($('#ai-chip').hidden, true);
  ai.statusCb({ clients: [{ session: 's-1', client: 'claude-code' }] });
  assert.equal($('#ai-chip').hidden, false);
  assert.equal(text($('#ai-chip')), 'Claude Code と連携しています');
  T.openDesign('d1');
  assert.equal(text($('#ai-chip')), 'Claude Code と連携しています', '編集の画面にも出る');
  ai.statusCb({ clients: [{ session: 's-1', client: 'claude-code' }, { session: 's-2', client: 'cursor' }] });
  assert.equal(text($('#ai-chip')), '連携している AI が 2 つあります（Claude Code・cursor）');
  click('#ai-chip');
  await tick();
  assert.match(text($('#dialog-root .modal')), /AI と連携.*今連携している AI：Claude Code・cursor/);
  ai.statusCb({ clients: [] });
  assert.match(text($('#aic-status')), /今連携している AI はありません。/, '窓を開いている間も、つながりの数を描き直す');
  assert.equal($('#ai-chip').hidden, true);
  app.close();
});

test('版の違う AI の入口（2026-12-15）: 紫の札にオレンジの印を付け、「AI と連携」のウィンドウに入口の版と場所の一覧と対処方法を表示する', async () => {
  const { app, $, $$, click, ai } = await boot({ ai: fakeAiAPI({ claudeCommand: 'claude mcp remove --scope user mockimagemaker-dev 2>$null; claude mcp add --scope user mockimagemaker-dev node x', claudeRemoveCommand: 'claude mcp remove --scope user mockimagemaker-dev', json: '{}', dev: true, serverName: 'mockimagemaker-dev' }) });
  const good = { session: 's-1', client: 'claude-code', version: '2.1.0', execPath: 'C:\\p\\node.exe', script: 'C:\\r\\mcp-server.js', versionState: 'same', adapts: true };
  const adapted = { ...good, session: 's-3', version: '2.0.9', versionState: 'older' }; // 版が違っても、ツールの一覧を合わせた入口は知らせない
  ai.statusCb({ clients: [good, adapted] });
  assert.equal($('#ai-chip').classList.contains('stale'), false);
  assert.equal($('#ai-chip .ai-chip-warn'), null);
  ai.statusCb({ clients: [good, { session: 's-2', client: 'claude-code', version: null, execPath: null, script: null, versionState: 'unknown', adapts: false }, adapted] });
  assert.equal($('#ai-chip').classList.contains('stale'), true);
  assert.equal(text($('#ai-chip .ai-chip-warn')), '⚠ AI の入口の版が違います');
  assert.match($('#ai-chip').title, /押すと、対処方法を表示します/);
  click('#ai-chip');
  await tick();
  const rows = $$('.aic-entry-table tbody tr').map((tr) => [...tr.children].map(text));
  assert.deepEqual(rows, [
    ['Claude Code', 'v2.1.0', 'C:\\r\\mcp-server.jsC:\\p\\node.exe', '✓ 版一致'],
    ['Claude Code', '古い版', '不明（古い版の入口は、場所を知らせません）', '⚠ 入口が旧版'],
    ['Claude Code', 'v2.0.9', 'C:\\r\\mcp-server.jsC:\\p\\node.exe', '✓ ツールの一覧を更新済み'],
  ]);
  assert.deepEqual($$('.aic-entry-table tbody tr:first-child .aic-path').map(text), ['C:\\r\\mcp-server.js', 'C:\\p\\node.exe'], '入口の場所は mcp-server.js と、動かしているプログラムを 1 行ずつ');
  assert.deepEqual($$('.aic-entry-table tbody tr').map((tr) => tr.className), ['', 'stale', '']);
  assert.match(text($('.aic-entries h3')), /動いているモックイメージメーカー：v\d+\.\d+\.\d+/);
  assert.match(text($('.aic-fix')), /入口が旧版の時: ① AI のアプリで新しいセッション（会話）を始めます。Claude Code の端末版では、\/mcp から mockimagemaker-dev を接続し直しても直せます。② 新しいセッションでも直らない時は、下の「Claude Code に登録する」にある登録コマンドを PowerShell で実行してから/);
  assert.doesNotMatch(text($('.aic-fix')), /モックイメージメーカーが旧版の時/);
  assert.match(text($('#dialog-root .modal')), /何回実行してもかまいません。 ?インストールする場所を変えた時や、新しいセッションを始めても AI が使えるツールの数が合わない時は、この文を実行し直してください。/);
  // 「連携を解除する」の欄（登録のコマンドと同じ形）。コピーのボタンで解除のコマンドをコピーする
  assert.match(text($('#dialog-root .modal')), /連携を解除する下の文をコピーする PowerShell に下の文を貼り付けて実行すると、Claude Code からモックイメージメーカーの登録を削除します。/);
  assert.equal(text($('[data-code="remove"]')), 'claude mcp remove --scope user mockimagemaker-dev');
  $('[data-copy="remove"]').click();
  await tick();
  assert.deepEqual(ai.copied, ['claude mcp remove --scope user mockimagemaker-dev']);
  // ウィンドウを開いている間も描き直す。モックイメージメーカーの方が古い時は「起動し直す」
  ai.statusCb({ clients: [{ ...good, version: '9.0.0', versionState: 'newer', adapts: false }] });
  assert.equal(text($('.aic-entry-table tbody tr .aic-state')), '⚠ モックイメージメーカーが旧版');
  assert.match(text($('.aic-fix')), /^AI の入口の版が違います。.*モックイメージメーカーが旧版の時: モックイメージメーカーを終了して.*起動し直します。$/);
  ai.statusCb({ clients: [] });
  assert.equal($('.aic-entries'), null, 'AI が連携していない時は一覧を表示しない');
  assert.equal($('#ai-chip').hidden, true);
  app.close();
});

test('「AI と連携」の窓: main の登録の文を出し、コピーできる。ブラウザで開いたとき（aiAPI がない）は出さない。開いている間も AI の書く頼みは通る', async () => {
  const { app, T, call, $, $$, ai } = await boot();
  T.runCommand('aiConnect');
  await tick();
  const modal = $('#dialog-root .modal');
  assert.match(text(modal), /Claude Code に登録する.*PowerShell に下の文を貼り付けて/);
  // 使用説明書の 8 章と同じく「画面設計とシステム」。Claude のデスクトップアプリは、登録した後に終了して起動し直す（第 13 段階。q114 の ⑦）
  assert.match(text(modal), /モックイメージメーカーの画面設計とアプリを読んだり/);
  assert.match(text(modal), /Claude のデスクトップアプリに登録したときは、Claude のデスクトップアプリを完全に終了して/);
  assert.match(text(modal), /AI には、画面設計とアプリをごみ箱へ移すこと・完全に削除すること・改訂履歴の行を削除すること・資料を追加することと削除することはさせません。/);
  assert.match(text($('[data-code="claude"]')), /^claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user mockimagemaker/);
  assert.equal(text($('[data-code="json"]')), '{ "mcpServers": {} }');
  assert.equal($('.aic-dev'), null, 'インストールした版では開発版の断りを出さない');
  assert.deepEqual($$('.modal-actions button:not([hidden])').map((b) => b.textContent), ['このウィンドウを閉じる']);
  $('[data-copy="claude"]').click();
  await tick();
  assert.deepEqual(ai.copied, [ai.copied[0]]);
  assert.match(ai.copied[0], /^claude mcp add/);
  assert.equal(text($('[data-copy="claude"]')), '✓ コピーしました');
  // 見るだけの窓なので、開いている間も AI は直せる
  assert.equal((await call('update_design', { design: 'd1', description: '窓が開いている間' })).ok, true);
  $('[data-dlg="cancel"]').click();
  app.close();
  // 開発版の文には断りを付ける
  const dev = await boot({ ai: fakeAiAPI({ claudeCommand: 'claude mcp add --scope user mockimagemaker-dev node x', json: '{}', dev: true }) });
  dev.T.runCommand('aiConnect');
  await tick();
  assert.match(text(dev.$('.aic-dev')), /開発版/);
  dev.app.close();
  // ブラウザで開いたとき
  const web = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) } });
  const W = await web.api();
  W.runCommand('aiConnect');
  await tick();
  assert.equal(web.document.querySelector('#dialog-root .modal'), null);
  assert.equal(web.document.querySelector('#ai-chip').hidden, true);
  web.close();
});

test('開いている画面設計を AI が直すと、紫の帯（件数）・開いている画面のアイテムの札と光り方・ほかの画面の縮小画像の「AI」の印を出す', async () => {
  const { app, T, call, $, $$, click } = await boot();
  T.openDesign('d1');
  assert.equal($('#ai-band'), null);
  const r = await call('edit_items', { design: 'd1', ops: [{ op: 'update', item: '区分', name: '顧客区分' }, { op: 'add', name: '電話番号', type: 'text1' }] });
  assert.equal(r.ok, true);
  await call('layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { rows: [[{ item: '電話番号' }]] } });
  await call('layout_screen', { design: 'd1', screen: '一覧', layout: { rows: [[{ type: 'search' }]] } });
  const band = $('#ai-band');
  assert.match(text(band), /^✦Claude Code が「顧客管理」を変更しました（変更点 \d+ 件）。変更したアイテムを紫の枠で強調しています。/);
  assert.deepEqual($$('#ai-band button').map((b) => b.textContent), ['変更点を見る', '元に戻す（Ctrl+Z）', '✕']);
  // 開いている画面（新規登録）の、直した部品と足した部品に札。光り方は今始まった
  const tagOf = (id) => text($(`#stage .part[data-part-id="${id}"] .ai-tag`));
  assert.equal(tagOf('p3'), 'AI が変更した');
  assert.equal(tagOf('p1'), '');
  const added = $$('#stage .screen .part').find((el) => !['p1', 'p2', 'p3'].includes(el.dataset.partId));
  assert.equal(text(added.querySelector('.ai-tag')), 'AI が追加した');
  assert.ok(added.classList.contains('ai-glow'));
  // ほかの画面（一覧）は切り替えず、縮小画像に「AI」の印。開くと印が消えて光る
  assert.equal(T.ui.screenId, 's1');
  const dotOf = (id) => $(`#screen-list .sl-item[data-id="${id}"] .ai-dot`);
  assert.ok(dotOf('s2'));
  assert.equal(dotOf('s1'), null);
  click('#screen-list .sl-item[data-id="s2"]');
  assert.equal(dotOf('s2'), null);
  assert.ok($('#stage .screen .part.ai-glow'));
  // 変更内容を見る（AI が最初に直す前と今の違い）
  click('[data-action="ai-show-changes"]');
  await tick();
  assert.match(text($('#dialog-root .modal h2')), /Claude Code が「顧客管理」を変更した内容/);
  assert.match(text($('#dialog-root .modal')), /区分 → 顧客区分/);
  $('[data-dlg="cancel"]').click();
  app.close();
});

test('強調するのは、その 1 回の頼みで変わったアイテムだけ。札（AI が追加した・直した）は紫の帯が出ている間の合計。見ていない画面は、開いたときに見ていない間の分を強調する', async () => {
  const { app, T, call, $, $$, click } = await boot();
  T.openDesign('d1');
  const el = (id) => $(`#stage .part[data-part-id="${id}"]`);
  await call('edit_items', { design: 'd1', ops: [{ op: 'update', item: '区分', name: '顧客区分' }] });
  assert.ok(el('p3').classList.contains('ai-glow'));
  await call('edit_parts', { design: 'd1', screen: '新規登録', ops: [{ op: 'move', part: 'p1', x: 32, y: 240 }] });
  assert.equal(text(el('p3').querySelector('.ai-tag')), 'AI が変更した', '前の頼みで直したアイテムの札は残す');
  assert.equal(el('p3').classList.contains('ai-glow'), false, '前の頼みで直したアイテムは、強調し直さない');
  assert.equal(text(el('p1').querySelector('.ai-tag')), 'AI が変更した');
  assert.ok(el('p1').classList.contains('ai-glow'));
  // 見ていない画面（一覧）を 2 回直したら、開いたときに 2 回分を光らせる
  await call('layout_screen', { design: 'd1', screen: '一覧', layout: { rows: [[{ type: 'search' }]] } });
  await call('layout_screen', { design: 'd1', screen: '一覧', layout: { rows: [[{ type: 'pager' }]] } });
  assert.equal(el('p1').classList.contains('ai-glow'), true, 'ほかの画面を直しても、開いている画面の光り方は続く');
  click('#screen-list .sl-item[data-id="s2"]');
  const parts = $$('#stage .screen .part');
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => p.classList.contains('ai-glow')));
  app.close();
});

test('紫の帯は、AI が続けて直すと件数を足して出し直し、人が直す・✕ を押すと閉じる。「元に戻す」は AI の変更を 1 回戻す', async () => {
  const { app, T, call, $, click } = await boot();
  T.openDesign('d1');
  await call('update_design', { design: 'd1', description: 'AI の 1 回目' });
  const count = () => Number(text($('#ai-band')).match(/変更点 (\d+) 件/)[1]);
  assert.equal(count(), 1);
  await call('update_design', { design: 'd1', name: '顧客台帳' });
  assert.equal(count(), 1, '同じ行（画面設計の設定変更）にまとまる');
  assert.match(text($('#ai-band')), /「顧客台帳」を変更しました/);
  await call('edit_items', { design: 'd1', ops: [{ op: 'add', name: '備考', type: 'text2' }] });
  assert.equal(count(), 2);
  // 人が直すと閉じる
  T.actions.updateDesignInfo('d1', { description: '人の変更' });
  assert.equal($('#ai-band'), null);
  // ✕ で閉じる
  await call('update_design', { design: 'd1', description: 'AI の 2 回目' });
  click('[data-action="ai-band-close"]');
  assert.equal($('#ai-band'), null);
  // 「元に戻す」は AI の 1 回を戻し、帯は閉じる
  await call('update_design', { design: 'd1', description: 'AI の 3 回目' });
  click('#ai-band [data-action="undo"]');
  assert.equal(T.store.state.designs[0].description, 'AI の 2 回目');
  assert.equal($('#ai-band'), null);
  app.close();
});

test('オレンジの帯: AI がほかの画面設計を直して履歴を消したときは ✕ まで残す。その後の Ctrl+Z ではわけを知らせる', async () => {
  const { app, T, call, $, click } = await boot();
  T.openDesign('d1');
  T.actions.updateDesignInfo('d1', { description: '人の変更' });
  await call('update_design', { design: '受注管理', description: 'AI の変更' });
  const warn = $('#ai-warn');
  assert.match(text(warn), /Claude Code が「受注管理」を変更したので、元に戻す（Ctrl\+Z）の履歴を消しました。開いている「顧客管理」は変わっていません。/);
  assert.match(text(warn), /「受注管理」の改訂履歴の「Claude Code が変更する前の状態」から戻せます。/);
  assert.equal($('#ai-band'), null, '紫の帯は出さない');
  T.runCommand('undo');
  assert.equal(text($('#toast')), '元に戻せる操作はありません（AI が「受注管理」を変更したときに、履歴を消しました）。');
  T.actions.updateDesignInfo('d1', { description: '人の変更 2' });
  assert.ok($('#ai-warn'), '人が直しても残る');
  // 「受注管理」の改訂履歴を開く
  click('[data-action="ai-open-revisions"]');
  await tick();
  assert.equal(T.ui.designId, 'd2');
  assert.match(text($('#dialog-root .modal')), /改訂履歴/);
  assert.match(text($('#dialog-root .modal')), /Claude Code が変更する前の状態/);
  $('[data-dlg="cancel"]').click();
  assert.equal($('#ai-warn'), null, 'ほかの画面設計を開いたら片付ける');
  // ✕ で閉じる
  T.actions.updateDesignInfo('d2', { description: '人の変更 3' });
  await call('update_design', { design: '顧客管理', description: 'AI の変更 2' });
  click('[data-action="ai-warn-close"]');
  assert.equal($('#ai-warn'), null);
  app.close();
});

test('紫の帯の「元に戻す」は、その後に AI が元に戻すの履歴を消したら出さない（押しても戻らないため）', async () => {
  for (const next of [['create_design', { name: '経費精算' }], ['update_design', { design: '受注管理', description: 'AI がほかの画面設計を直す' }]]) {
    const { app, T, call, $, $$ } = await boot();
    T.openDesign('d1');
    await call('update_design', { design: 'd1', description: 'AI の変更' });
    assert.deepEqual($$('#ai-band button').map((b) => b.textContent), ['変更点を見る', '元に戻す（Ctrl+Z）', '✕']);
    assert.equal((await call(...next)).ok, true);
    assert.ok($('#ai-warn'), `${next[0]}: オレンジの帯で、履歴を消したことを知らせる`);
    assert.equal(T.store.canUndo(), false);
    assert.match(text($('#ai-band')), /Claude Code が「顧客管理」を変更しました（変更点 1 件）。/, `${next[0]}: 紫の帯は残す`);
    assert.deepEqual($$('#ai-band button').map((b) => b.textContent), ['変更点を見る', '✕'], `${next[0]}: 「元に戻す」は出さない`);
    app.close();
  }
});

test('前の版を見ている間は、画面の一覧の「AI」の印を出さず、開いても印と強調し方を使わない。見るのをやめると元どおり働く', async () => {
  const { app, T, call, $, click } = await boot();
  T.openDesign('d1');
  await call('layout_screen', { design: 'd1', screen: '一覧', layout: { rows: [[{ type: 'search' }]] } });
  const dotOf = (id) => $(`#screen-list .sl-item[data-id="${id}"] .ai-dot`);
  assert.ok(dotOf('s2'));
  const row = T.store.state.designs.find((d) => d.id === 'd1').revisions.find((r) => r.kind === 'ai');
  assert.equal(T.startViewRevision(row.id), true);
  assert.equal(T.store.isViewing, true);
  assert.equal(dotOf('s2'), null, '前の版の縮小画像には印を付けない');
  click('#screen-list .sl-item[data-id="s2"]');
  assert.equal(T.ui.screenId, 's2');
  assert.equal(T.aiView.unseen.has('s2'), true, '見ている間に開いても、印は消さない');
  assert.equal(T.aiView.glow.has('s2'), false, '見ている間に開いても、強調し始めない');
  click('[data-action="rev-stop-view"]');
  assert.equal(T.store.isViewing, false);
  assert.equal(T.ui.screenId, 's1');
  assert.ok(dotOf('s2'), '見るのをやめると、印が戻る');
  click('#screen-list .sl-item[data-id="s2"]');
  assert.equal(dotOf('s2'), null);
  assert.ok($('#stage .screen .part.ai-glow'), '開くと光る');
  app.close();
});

test('前の版を見ている間の Ctrl+Z では、「AI が履歴を消しました」の知らせを出さない（元に戻せないのは見ているため）', async () => {
  const { app, T, call, $, click } = await boot();
  T.openDesign('d1');
  T.actions.updateDesignInfo('d1', { description: '人の変更' });
  await call('update_design', { design: '受注管理', description: 'AI の変更' }); // 履歴を消す
  await call('update_design', { design: 'd1', description: 'AI の変更 2' }); // 見るための「AI が直す前の状態」の行
  T.actions.updateDesignInfo('d1', { description: '人の変更 2' }); // 消した後に、人がまた直した（元に戻せる）
  const row = T.store.state.designs.find((d) => d.id === 'd1').revisions.find((r) => r.kind === 'ai');
  assert.equal(T.startViewRevision(row.id), true);
  $('#toast').textContent = '';
  T.runCommand('undo');
  assert.doesNotMatch(text($('#toast')), /履歴を消しました/);
  click('[data-action="rev-stop-view"]');
  assert.equal(T.store.isViewing, false);
  T.runCommand('undo');
  assert.equal(T.store.state.designs.find((d) => d.id === 'd1').description, 'AI の変更 2', '見るのをやめた後は元に戻せる');
  app.close();
});

test('元に戻すの履歴がないときに AI がほかの画面設計を直したら、紫の帯で知らせ、その画面設計を開ける', async () => {
  const { app, T, call, $, click } = await boot();
  T.openDesign('d1');
  await call('update_design', { design: '受注管理', description: 'AI の変更' });
  assert.equal($('#ai-warn'), null);
  assert.match(text($('#ai-band')), /Claude Code が「受注管理」を変更しました。開いている「顧客管理」は変わっていません。.*「受注管理」を開く/);
  click('[data-action="ai-open-design"]');
  assert.equal(T.ui.designId, 'd2');
  assert.equal($('#ai-band'), null);
  app.close();
});

test('一覧の画面: AI が作った・直したカードに紫の枠と札、帯に「開く」。画面設計を開くと消え、編集中に AI が変更したカードは一覧に戻ったときに出す', async () => {
  const { app, T, call, $, click } = await boot();
  const c = await call('create_design', { name: '経費精算', target: 'kintone' });
  const card = (id) => $(`.card[data-id="${id}"]`);
  assert.ok(card(c.result.id).classList.contains('ai-mark'));
  assert.ok(card(c.result.id).classList.contains('ai-glow'));
  assert.equal(text(card(c.result.id).querySelector('.ai-card-tag')), 'AI が作った');
  assert.match(text($('#ai-band')), /Claude Code が「経費精算」を作りました。この画面設計を開く/);
  await call('update_design', { design: c.result.id, description: '立て替えた経費を申請する。' });
  assert.equal(text(card(c.result.id).querySelector('.ai-card-tag')), 'AI が作った', '作ったカードは「作った」のまま');
  await call('update_design', { design: 'd2', description: 'AI の変更' });
  assert.equal(text(card('d2').querySelector('.ai-card-tag')), 'AI が変更した');
  click('#ai-band [data-action="ai-open-design"]');
  assert.equal(T.ui.designId, 'd2');
  // 編集中に AI がほかの画面設計を直す → 一覧に戻ったときにカードに出す
  await call('update_design', { design: 'd1', description: '編集中の AI の変更' });
  T.goHome();
  assert.equal(card(c.result.id).querySelector('.ai-card-tag'), null, '前に一覧で見せた印は消えている');
  assert.equal(text(card('d1').querySelector('.ai-card-tag')), 'AI が変更した');
  assert.ok(card('d1').classList.contains('ai-glow'), '一覧に出したときに強調する');
  app.close();
});

test('改訂履歴に版を追加しただけのときは、お知らせ（黒い帯）で知らせる', async () => {
  const { app, T, call, $ } = await boot();
  T.openDesign('d1');
  await call('add_revision', { design: 'd1', note: '最初の版' });
  assert.equal(text($('#toast')), 'Claude Code が「顧客管理」を改訂しました（第 1 版）。');
  assert.equal($('#ai-band'), null);
  app.close();
});

test('「AI が変更する前の状態」の行は、画面設計ごとに新しい方から 10 行まで（人の付けた版の行は消さない）', async () => {
  const { app, T, call } = await boot();
  T.actions.addRevision('d1', { note: '人の第 1 版' });
  for (let i = 1; i <= 12; i++) assert.equal((await call('update_design', { design: 'd1', description: `接続 ${i} の変更` }, `s-${i}`)).ok, true);
  const d1 = T.store.state.designs.find((d) => d.id === 'd1');
  const ai = d1.revisions.filter((r) => r.kind === 'ai');
  assert.equal(ai.length, T.AI_ROWS_MAX);
  assert.equal(T.AI_ROWS_MAX, 10);
  assert.deepEqual(plain(ai.map((r) => r.aiSession)), Array.from({ length: 10 }, (_, k) => `s-${k + 3}`), '古い 2 行（接続 1・2）が消える');
  assert.equal(ai[0].snapshot.description, '接続 2 の変更', '残った行の写しは、その接続が直す前の中身');
  assert.equal(d1.revisions.filter((r) => r.kind === 'revision').length, 1);
  app.close();
});

test('アプリのページの AI_CLIENT_NAMES は、タスクトレイ（main）の名前の対応と同じ', async () => {
  const { app, T } = await boot();
  const { CLIENT_NAMES } = require('../automation-tray');
  assert.deepEqual(plain(T.AI_CLIENT_NAMES), CLIENT_NAMES);
  app.close();
});
