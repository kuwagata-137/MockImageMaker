'use strict';
// v2.0.0 #v2-6「AI サイドバー」の通しのテスト: ページ（jsdom）→ preload の代わりの窓口 → main の受け口（ai-sidebar-main.js）→ 身代わりの Claude Code（node の台本）
// → 進み具合と返事 → ページの表示。本物の Claude Code は起動しない。画面設計の名前は架空の業務（顧客管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, bootApp, waitFor } = require('./harness');
const { sampleState, STORAGE_KEY, tick } = require('./ai-fixtures');
const { initAiSidebar } = require('../ai-sidebar-main');

const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

// main の受け口を、Electron の代わりの ipcMain と webContents で始め、ページの aiSidebarAPI につなぐ
function wire(t, { found = true, env = {} } = {}) {
  const base = path.join(ROOT, '.devdata', 'test-tmp');
  fs.mkdirSync(base, { recursive: true });
  const userData = fs.mkdtempSync(path.join(base, 'ais-flow-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const handlers = {};
  let pageCb = null;
  const wc = { isDestroyed: () => false, send: (ch, ev) => { if (ch === 'aiSidebar:event' && pageCb) pageCb(JSON.parse(JSON.stringify(ev))); }, once() {}, removeListener() {} };
  const quitters = [];
  initAiSidebar({
    app: { getPath: () => userData, on: (ev, fn) => { if (ev === 'before-quit') quitters.push(fn); } },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    where: { packaged: false, root: ROOT },
    locate: async () => (found ? { found: true, version: '2.1.0', launch: { command: process.execPath, prefix: [FAKE] } } : { found: false, tried: [] }),
    env: { ...process.env, ...env },
  });
  t.after(() => quitters.forEach((fn) => fn()));
  const call = (ch, req) => handlers[ch]({ sender: wc }, JSON.parse(JSON.stringify(req == null ? null : req)));
  return {
    userData,
    api: {
      status: (req) => call('aiSidebar:status', { refresh: !!(req && req.refresh) }),
      send: (req) => call('aiSidebar:send', req),
      stop: (runId) => call('aiSidebar:stop', { runId }),
      onEvent: (cb) => { pageCb = cb; },
    },
  };
}
async function boot(t, opts) {
  const w = wire(t, opts);
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()), 'mockimagemaker.panels.v1': '{"aiOpen":true}' }, aiSidebarAPI: w.api });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  const $ = (sel) => app.document.querySelector(sel);
  await waitFor(() => $('#ais-form') && !$('#ais-form').hidden, { label: 'Claude Code の確認' });
  const send = (value) => {
    const area = $('#ais-text');
    area.value = value;
    area.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    $('#ais-send').click();
  };
  return { app, T, $, send, w };
}

test('通し: 送信すると、身代わりの Claude Code に開いている画面設計と画面を添えた指示が届き、返事と完了の印をサイドバーに表示する', async (t) => {
  const log = path.join(ROOT, '.devdata', 'test-tmp', `ais-flow-log-${process.pid}.json`);
  t.after(() => { if (fs.existsSync(log)) fs.unlinkSync(log); });
  const { $, send } = await boot(t, { env: { FAKE_CLAUDE_LOG: log } });
  assert.match($('#ais-target-row [data-action="ai-side-recheck"]').title, /を使用できます。/);
  send('この画面に、項目「電話番号」を追加して');
  await waitFor(() => $('#ais-log .ais-msg.ai'), { label: '返事', timeout: 15000 });
  assert.equal(text($('#ais-log .ais-msg.user')), 'この画面に、項目「電話番号」を追加して');
  assert.equal(text($('#ais-log .ais-msg.ai')), '項目「電話番号」を追加しました。');
  assert.equal(text($('#ais-log .ais-badge')), '回答', '身代わりは画面設計を変えない');
  assert.equal(text($('#ais-log .ais-card .ais-sub')), '画面設計は変更していません。');
  assert.equal($('#ais-log .ais-run'), null);
  const got = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.match(got.input, /開いている画面設計: 名前 "顧客管理"・id "d1"\n開いている画面: 名前 "新規登録"・id "s1"/);
  assert.match(got.input, /指示:\nこの画面に、項目「電話番号」を追加して$/);
  assert.equal(got.args.includes('--strict-mcp-config'), true);
  assert.equal(got.args.includes('--resume'), false);
  // 続けて指示すると、身代わりが返した session_id で --resume する
  send('電話番号を必須にして');
  await waitFor(() => $('#ais-log').querySelectorAll('.ais-msg.ai').length === 2, { label: '2 つ目の返事', timeout: 15000 });
  const got2 = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.deepEqual(got2.args.slice(-2), ['--resume', '11111111-2222-3333-4444-555555555555']);
});

test('通し: 作業中に［作業を中止する］を押すと、Claude Code を止め、中止したことを表示する', async (t) => {
  const { T, $, send } = await boot(t, { env: { FAKE_CLAUDE_MODE: 'hang', FAKE_CLAUDE_MCP: 'failed' } });
  send('画面を 3 つ追加して');
  await waitFor(() => $('#ais-log .ais-steps li'), { label: '進み具合', timeout: 15000 });
  assert.equal(text($('#ais-log .ais-steps li')), 'モックイメージメーカーのツールに接続できませんでした（状態: failed）。');
  $('#ais-stop').click();
  await waitFor(() => $('#ais-log .ais-card.stop'), { label: '中止', timeout: 15000 });
  assert.equal(text($('#ais-log .ais-card.stop')), '中止しました画面設計は変わっていません。');
  assert.equal($('#ais-text').disabled, false);
  assert.match(String(T.aiSide.convs.get('d1').sessionId), /^[0-9a-f-]{36}$/, '中止した後も、起動の直後に受け取った番号で会話を続けられる');
});

test('通し: ログインの期限が切れた時は、Claude Code の英文の前に、ログインし直す手順を表示する', async (t) => {
  const expired = 'Failed to authenticate: OAuth session expired and could not be refreshed';
  const { $, send } = await boot(t, { env: { FAKE_CLAUDE_MODE: 'error', FAKE_CLAUDE_RESULT: expired } });
  send('この画面に、項目「電話番号」を追加して');
  await waitFor(() => $('#ais-log .ais-msg.ai'), { label: '返事', timeout: 15000 });
  const msg = $('#ais-log .ais-msg.ai.err');
  assert.equal(text(msg.querySelector('.ais-login')), 'Claude Code のログインが期限切れになっているか、ログインしていません。PowerShell などの端末で claude を起動し、/login でログインし直してから、もう一度送信してください。');
  assert.ok(text(msg).endsWith(expired), '英文は、案内の下にそのまま残す');
  assert.equal(text($('#ais-log .ais-badge')), '失敗しました');
});

test('通し: Claude Code が見つからない時は、入れ方の案内を表示する', async (t) => {
  const w = wire(t, { found: false });
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()), 'mockimagemaker.panels.v1': '{"aiOpen":true}' }, aiSidebarAPI: w.api });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  await waitFor(() => text(app.document.querySelector('#ais-state .ais-chip')) === 'Claude Code が見つかりません', { label: '見つからない' });
  assert.equal(app.document.querySelector('#ais-form').hidden, true);
  await tick();
});
