// ai-sidebar-main.js — AI サイドバー（v2.0.0 #v2-6）の main の側。編集の画面の「AI に指示する」欄と、使う人の Claude Code をつなぐ
// IPC（preload.js の aiSidebarAPI）:
//  - aiSidebar:status { refresh? } → { found: true, version } か { found: false }。Claude Code を探した結果は、アプリを閉じるまで覚える
//  - aiSidebar:send { runId, text, design: { id, name }, screen: { id, name } | null, sessionId } → { ok: true } か { ok: false, error }
//    進み具合と終わりの知らせは aiSidebar:event（{ runId, type: 'progress'|'done'|'stopped'|'error', … }）でページへ送る
//  - aiSidebar:stop { runId } → { ok }。子プロセスを、子の子まで止める
// 同時に動かす Claude Code は 1 つだけ。ページを読み込み直した時・ウィンドウを閉じた時・アプリを終了する時は止める。
// Claude Code の作業フォルダは <userData>/ai-sidebar/work（空のフォルダ）。MCP の設定は <userData>/ai-sidebar/mcp-config.json。
// モックイメージメーカーは、claude.ai のログインの情報やトークンを、集めない・保存しない・中継しない（ログインは Claude Code の側で使う人が行う）。
'use strict';

const fs = require('fs');
const path = require('path');
const { locateClaude } = require('./ai-sidebar-locate');
const { childEnv } = require('./ai-sidebar-spawn');
const { sidebarMcpConfig, claudeArgs, sidebarPrompt, runClaude, RUN_TIMEOUT_MS } = require('./ai-sidebar-run');

const TEXT_MAX = 4000; // 指示の字数の上限（ページの欄と同じ）
const fail = (code, message) => ({ ok: false, error: { code, message } });
const cleanText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const cleanRef = (v) => (v && typeof v === 'object' && cleanText(v.id, 200) ? { id: cleanText(v.id, 200), name: cleanText(v.name, 200) } : null);

// where: { packaged, execPath, resourcesPath, root }（MCP の入口の場所。automation-connect.js の mcpServerEntry と同じ）。
// locate・timeoutMs はテストで差し替える
function initAiSidebar({ app, ipcMain, headless = false, where, locate = locateClaude, timeoutMs = RUN_TIMEOUT_MS, env = process.env }) {
  let found = null; // locate の結果
  let locating = null;
  let current = null; // 動いている Claude Code { runId, stop, wc, unwatch }

  async function findClaude(refresh) {
    if (refresh && !locating) found = null;
    if (found) return found;
    if (!locating) locating = Promise.resolve().then(() => locate()).catch(() => ({ found: false })).finally(() => { locating = null; });
    found = await locating;
    return found;
  }
  async function status(req) {
    const f = await findClaude(!!(req && req.refresh));
    return f && f.found ? { found: true, version: f.version } : { found: false };
  }

  const tell = (wc, ev) => {
    if (wc && !wc.isDestroyed()) wc.send('aiSidebar:event', ev);
  };
  // ページを読み込み直した時・ウィンドウを閉じた時は、動いている Claude Code を止める（知らせる先がなくなるため）
  function watchPage(wc, stop) {
    if (!wc || typeof wc.once !== 'function') return () => {};
    wc.once('did-start-loading', stop);
    wc.once('destroyed', stop);
    return () => {
      wc.removeListener('did-start-loading', stop);
      wc.removeListener('destroyed', stop);
    };
  }

  function prepareFolder() {
    const base = path.join(app.getPath('userData'), 'ai-sidebar');
    const work = path.join(base, 'work');
    fs.mkdirSync(work, { recursive: true });
    const configPath = path.join(base, 'mcp-config.json');
    const config = sidebarMcpConfig(where, { userData: app.getPath('userData'), headless });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return { work, configPath };
  }

  async function send(wc, req) {
    const runId = cleanText(req && req.runId, 64);
    const text = cleanText(req && req.text, TEXT_MAX);
    const design = cleanRef(req && req.design);
    if (!/^[\w-]+$/.test(runId) || !text || !design) return fail('bad_request', '指示の形式が正しくありません。');
    if (current) return fail('busy', 'AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。');
    const f = await findClaude(false);
    if (!f || !f.found) return fail('not_found', 'Claude Code が見つかりません。');
    if (current) return fail('busy', 'AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。');
    let run;
    try {
      const { work, configPath } = prepareFolder();
      run = runClaude({
        launch: f.launch,
        args: claudeArgs({ mcpConfigPath: configPath, sessionId: req.sessionId }),
        prompt: sidebarPrompt({ text, design, screen: cleanRef(req.screen) }),
        cwd: work,
        env: childEnv(env),
        timeoutMs,
        onEvent: (ev) => tell(wc, { runId, ...ev }),
      });
    } catch (e) {
      return fail('spawn', `Claude Code を起動できませんでした（${(e && e.message) || e}）。`);
    }
    const unwatch = watchPage(wc, () => run.stop());
    current = { runId, stop: run.stop, wc, unwatch };
    run.done.then((ev) => {
      unwatch();
      if (current && current.runId === runId) current = null;
      tell(wc, { runId, ...ev });
    });
    return { ok: true };
  }

  function stop(req) {
    const runId = req && req.runId;
    if (!current || (runId && current.runId !== runId)) return { ok: false };
    current.stop();
    return { ok: true };
  }

  ipcMain.handle('aiSidebar:status', (_e, req) => status(req));
  ipcMain.handle('aiSidebar:send', (e, req) => send(e && e.sender, req));
  ipcMain.handle('aiSidebar:stop', (_e, req) => stop(req));
  app.on('before-quit', () => { if (current) current.stop(); });

  return { status, send, stop, running: () => !!current };
}

module.exports = { initAiSidebar, TEXT_MAX };
