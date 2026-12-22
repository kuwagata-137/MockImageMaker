// tools/shoot-app.js の AI サイドバーの場面（--only=ai-sidebar。v2.0.0 #v2-6。見本はたたき台 4）。
// preload の aiSidebarAPI と aiAPI の身代わりを入れてアプリを開く。本物の Claude Code は起動しない。
// Claude Code の変更は、テスト用の窓口の aiDispatch で送り、main からの知らせ（進み具合・返事）は身代わりから送る。中身は架空の業務（顧客管理）だけ。
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { sampleState } = require('../test/ai-fixtures');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GLOW_PEAK_MS = 450; // 紫の枠がいちばん強く光るころ
const ASK = 'この画面に、項目「電話番号」（テキスト（1行））を追加して、顧客名の下に置いて';
const SID = '11111111-2222-3333-4444-555555555555';

async function openSidebarApp(browser, { ROOT, HTML_NAME }, { found = true, width = 1400, height = 860 } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((data, ok) => {
    window.__test__ = {};
    window.__aisClients = [];
    window.aiAPI = {
      onRequest() {},
      ready() {},
      onStatus(cb) { window.__aiStatus = cb; },
      connectInfo: async () => ({ claudeCommand: '', json: '{}', dev: false }),
      copyText: async () => true,
      writingRules: async () => [],
      saveWritingRules: async () => ({ ok: true, rules: [] }),
    };
    window.aiSidebarAPI = {
      status: async () => (ok ? { found: true, version: '2.1.263' } : { found: false }),
      send: async (req) => { window.__aisReq = req; return { ok: true }; },
      stop: async () => ({ ok: true }),
      onEvent: (cb) => { window.__aisEmit = cb; },
    };
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
    localStorage.setItem('mockimagemaker.panels.v1', '{"aiOpen":true}'); // ［AI に指示する］のタブを表示して始める（v2.2.0）
  }, JSON.stringify(sampleState()), found);
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  await page.evaluate(() => window.__test__.openDesign('d1'));
  await sleep(80);
  await page.evaluate(() => window.__test__.runCommand('zoomFit'));
  await sleep(80);
  return page;
}
const typeAsk = (page) => page.evaluate((v) => {
  const area = document.querySelector('#ais-text');
  area.value = v;
  area.dispatchEvent(new Event('input', { bubbles: true }));
}, ASK);
const emit = (page, ev) => page.evaluate((e) => window.__aisEmit({ runId: window.__aisReq.runId, ...e }), ev);
const ai = async (page, tool, args) => {
  const r = await page.evaluate((t, a) => window.__test__.aiDispatch(t, a, { session: 'side-1', client: 'claude-code', runId: window.__aisReq && window.__aisReq.runId }), tool, args);
  if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
};
// 指示を送り、Claude Code が MCP でつながって、項目を追加して画面に並べ、返事を返すまで
async function sendAndAnswer(page) {
  await typeAsk(page);
  await page.click('#ais-send');
  await sleep(50);
  await page.evaluate(() => window.__aiStatus({ clients: [{ session: 'side-1', client: 'claude-code' }] }));
  await emit(page, { type: 'progress', text: '画面設計を読んでいます（get_design）' });
  await emit(page, { type: 'progress', text: '項目を変更しています（edit_items）' });
  await ai(page, 'edit_items', { design: 'd1', ops: [{ op: 'add', name: '電話番号', type: 'text1' }] });
  await emit(page, { type: 'progress', text: 'アイテムを並べています（layout_screen）' });
  await ai(page, 'layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { columns: 2, rows: [[{ item: '電話番号' }]] } });
  await emit(page, { type: 'done', ok: true, text: '画面「新規登録」に、項目「電話番号」（テキスト（1行））を追加し、顧客名の下に置きました。', sessionId: SID });
  await page.evaluate(() => window.__aiStatus({ clients: [] }));
}

module.exports = async function shootAiSidebar(browser, env) {
  const { shot } = env;
  // 01: 送る前（指示を入力した状態）
  let page = await openSidebarApp(browser, env);
  await typeAsk(page);
  await shot(page, 'AIサイドバー_01_送る前');
  // 02: 送った後、AI が作業している間（進み具合と［作業を中止する］）
  await page.click('#ais-send');
  await sleep(50);
  await page.evaluate(() => window.__aiStatus({ clients: [{ session: 'side-1', client: 'claude-code' }] }));
  await emit(page, { type: 'progress', text: '画面設計を読みます。' });
  await emit(page, { type: 'progress', text: '画面設計を読んでいます（get_design）' });
  await emit(page, { type: 'progress', text: '項目を変更しています（edit_items）' });
  await page.evaluate(() => { window.__test__.aiSide.run.startedAt = Date.now() - 14000; });
  await sleep(1100);
  await shot(page, 'AIサイドバー_02_作業中');
  await page.close();

  // 03: 送った後（AI の返事と、変更したアイテムの紫の強調）
  page = await openSidebarApp(browser, env);
  await sendAndAnswer(page);
  await sleep(GLOW_PEAK_MS);
  await shot(page, 'AIサイドバー_03_送った後_返事と紫の強調');
  await page.close();

  // 04: Claude Code が見つからない時
  page = await openSidebarApp(browser, env, { found: false });
  await shot(page, 'AIサイドバー_04_ClaudeCodeが見つからない時');
  await page.close();

  // 05: 前の版を見ている時（送信できない理由を表示する）
  page = await openSidebarApp(browser, env);
  await sendAndAnswer(page);
  await page.evaluate(() => {
    const T = window.__test__;
    const row = T.store.state.designs.find((d) => d.id === 'd1').revisions.find((r) => r.kind === 'ai');
    T.startViewRevision(row.id);
  });
  await sleep(100);
  await typeAsk(page);
  await shot(page, 'AIサイドバー_05_前の版を見ている時');
  await page.close();

  // 06・07: ウィンドウの幅 1280（送った後と、閉じた時）
  page = await openSidebarApp(browser, env, { width: 1280, height: 800 });
  await sendAndAnswer(page);
  await sleep(GLOW_PEAK_MS);
  await shot(page, 'AIサイドバー_06_幅1280_送った後');
  await page.click('#side-tab-settings');
  await page.evaluate(() => window.__test__.runCommand('zoomFit'));
  await sleep(80);
  await shot(page, 'AIサイドバー_07_幅1280_閉じた時');
  await page.close();

  // 08: ログインの期限が切れた時（Claude Code の英文の前に、ログインし直す手順を表示する。検査の後の直し）
  page = await openSidebarApp(browser, env);
  await typeAsk(page);
  await page.click('#ais-send');
  await sleep(50);
  await emit(page, { type: 'done', ok: false, text: 'Failed to authenticate: OAuth session expired and could not be refreshed', sessionId: null });
  await sleep(80);
  await shot(page, 'AIサイドバー_08_ログインの期限が切れた時');
  await page.close();

  // 会話の結果・［元に戻す］・ウィンドウ「AI メモリ」（v2.2.0 段階 6）
  await require('./shoot-app-ai-memory')(browser, env);
};
