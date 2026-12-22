// ai-sidebar-main.js — AI サイドバー（v2.0.0 #v2-6）の main の側。編集の画面の「AI に指示する」欄と、使う人の Claude Code をつなぐ
// IPC（preload.js の aiSidebarAPI）:
//  - aiSidebar:status { refresh? } → { found: true, version } か { found: false }。Claude Code を探した結果は、アプリを閉じるまで覚える
//  - aiSidebar:send { runId, text, design: { id, name }, screen: { id, name } | null, parts?: [{ id, name }], mode?: 'auto'|'ask', sessionId, reverted?: [{ text, part }] } → { ok: true } か { ok: false, error }
//    reverted は、この会話の前の指示のうち、利用者が元に戻したもの（part は一部だけ。指示文に書いて AI に伝える）。
//    mode 'ask' は「質問だけ」（書き込むツールと AI メモリの登録を使わせない）。通知は aiSidebar:event でページへ送る:
//    { runId, type: 'session', sessionId } … 起動の直後。中止した後も、この番号で会話を続けられる
//    { runId, type: 'progress', kind, text }
//    { runId, type: 'done', ok, text, sessionId, results, memory } ・{ type: 'stopped', sessionId, results: [], memory } ・{ type: 'error', code, message, sessionId, results: [], memory }
//      results: 指示ごとの対応 [{ instruction, status: 'done'|'partial'|'impossible'|'confirm', statusLabel, note }]（AI の申告。読めない時は空）
//      memory: { used: [{ id, scope, scopeLabel, text }]（使ったメモリ。AI の申告）, learned: [{ kind: 'rule', id, scope, scopeLabel, text（指示文の原文）, evidence（text を含む一文。200 字まで）, conflicts } か { kind: 'word', id, from, to }],
//        notLearned: [{ kind, text, code, message }]（上限などで登録しなかったものの全部。kind 'rule' の text は指示文の原文。指示文にない部分を AI が渡した時は空） }
//    { runId, type: 'learned', learned: [item] } … 終了時の通知の後に、登録が済んだ時（中止した時など）。item は memory.learned の 1 件と同じ形。会話に追加して［取消］を表示する
//      code 'session_not_found' は、前の会話が Claude Code に残っていない時。ページは覚えている sessionId を消し、新しい会話で送信し直す
//  - aiSidebar:stop { runId } → { ok }。子プロセスを、子の子まで止める
// 同時に動かす Claude Code は 1 つだけ。ページを読み込み直した時・ウィンドウを閉じた時・アプリを終了する時は止める。
// Claude Code の作業フォルダは <userData>/ai-sidebar/work（空のフォルダ）。MCP の設定は <userData>/ai-sidebar/mcp-config.json。
// モックイメージメーカーは、claude.ai のログインの情報やトークンを、集めない・保存しない・中継しない（ログインは Claude Code の側で使う人が行う）。
'use strict';

const fs = require('fs');
const path = require('path');
const { locateClaude } = require('./ai-sidebar-locate');
const { childEnv } = require('./ai-sidebar-spawn');
const { sidebarMcpConfig, claudeArgs, sidebarPrompt, runClaude, validSession, RUN_TIMEOUT_MS } = require('./ai-sidebar-run');
const { splitReport, plainReply, hideToolCalls } = require('./ai-sidebar-reply');
const { createRuns } = require('./ai-memory-runs');
const { SCOPES } = require('./ai-memory-rules');

const TEXT_MAX = 4000; // 指示の字数の上限（ページの欄と同じ）
const PARTS_MAX = 30; // 指示文に書く、選んだアイテムの数の上限
const MEMORY_WAIT_MS = 5000; // AI メモリを読むのを待つ上限（接続が切れた共有フォルダで、送信が止まらないように）
const SESSION_LOST_RE = /No conversation found/i; // --resume の会話が残っていない時に Claude Code が返すエラーメッセージ
const fail = (code, message) => ({ ok: false, error: { code, message } });
const cleanText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const cleanRef = (v) => (v && typeof v === 'object' && cleanText(v.id, 200) ? { id: cleanText(v.id, 200), name: cleanText(v.name, 200) } : null);
const REVERTED_MAX = 5; // 指示文に書く、元に戻した指示の数の上限（新しい順）
const cleanReverted = (v) => (Array.isArray(v) ? v : []).filter((x) => x && cleanText(x.text, 200)).slice(-REVERTED_MAX).map((x) => ({ text: cleanText(x.text, 200), part: !!x.part }));

// where: { packaged, execPath, resourcesPath, root }（MCP の入口の場所。automation-connect.js の mcpServerEntry と同じ）。
// runs: 送信の記録（ai-memory-runs.js。automation-main.js と同じもの）。memory: AI メモリ（ai-memory-main.js の createMemory。ない時は、決まりを添えない）。
// locate・timeoutMs はテストで差し替える
function initAiSidebar({ app, ipcMain, headless = false, where, runs = createRuns(), memory = null, locate = locateClaude, timeoutMs = RUN_TIMEOUT_MS, env = process.env }) {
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

  function prepareFolder({ runKey, readOnly }) {
    const base = path.join(app.getPath('userData'), 'ai-sidebar');
    const work = path.join(base, 'work');
    fs.mkdirSync(work, { recursive: true });
    const configPath = path.join(base, 'mcp-config.json');
    const config = sidebarMcpConfig(where, { userData: app.getPath('userData'), headless, runKey, readOnly });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return { work, configPath };
  }

  // 指示文に添える決まりと語の置き換え。読めない時は、添えずに送信し、進み具合の行で知らせる
  async function loadMemory(query) {
    if (!memory) return { rules: [], words: [] };
    let timer;
    try {
      const limit = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('時間内に読めませんでした')), MEMORY_WAIT_MS); });
      return await Promise.race([memory.forPrompt(query), limit]);
    } catch (err) {
      return { rules: [], words: [], warning: `AI メモリを読めないため、利用者の決まりを添えずに送信しました（${(err && err.message) || err}）。` };
    } finally {
      clearTimeout(timer);
    }
  }

  // 終了時の通知に、指示ごとの対応・使ったメモリ・学習した内容を加える
  function finalEvent(event, run, { rules, resumed }) {
    const ev = { ...event, sessionId: event.sessionId || resumed }; // 起動直後の通知の前に終わった時は、前の会話の番号のままにする
    const memoryPart = { used: [], learned: [...run.learned], notLearned: [...run.notLearned] };
    const failed = ev.type === 'error' || (ev.type === 'done' && !ev.ok);
    if (resumed && failed && SESSION_LOST_RE.test(ev.message || ev.text || '')) {
      return { type: 'error', code: 'session_not_found', message: '前の会話が Claude Code に残っていないため、会話の続きから始められませんでした。もう一度送信すると、新しい会話で始めます。', sessionId: null, results: [], memory: memoryPart };
    }
    if (ev.type !== 'done' || !ev.ok) return { ...ev, results: [], memory: memoryPart };
    const { text, report } = splitReport(ev.text);
    const shown = plainReply(hideToolCalls(text)).trim(); // 表示する文章だけ、Markdown の記号を外す
    if (!report) return { ...ev, text: shown, results: [], memory: memoryPart };
    const results = report.results.map((r) => ({ ...r, instruction: plainReply(r.instruction), note: plainReply(r.note) }));
    // 指示文に添えた決まりの id だけを、使ったメモリとして扱う
    memoryPart.used = rules.filter((r) => report.usedMemory.includes(r.id)).map((r) => ({ id: r.id, scope: r.scope, scopeLabel: SCOPES[r.scope], text: r.text }));
    if (memory && memoryPart.used.length) memory.touch(memoryPart.used.map((r) => r.id)).catch((err) => console.warn('決まりの最終使用日を保存できませんでした:', err));
    return { ...ev, text: shown, results, memory: memoryPart };
  }

  async function send(wc, req) {
    const runId = cleanText(req && req.runId, 64);
    const text = cleanText(req && req.text, TEXT_MAX);
    const design = cleanRef(req && req.design);
    const mode = (req && req.mode) || 'auto';
    if (!/^[\w-]+$/.test(runId) || !text || !design || !['auto', 'ask'].includes(mode)) return fail('bad_request', '指示の形式が正しくありません。');
    if (current) return fail('busy', 'AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。');
    const f = await findClaude(false);
    if (!f || !f.found) return fail('not_found', 'Claude Code が見つかりません。');
    if (current) return fail('busy', 'AI が作業しています。終わるまで待つか、［作業を中止する］を押してから送信してください。');
    const readOnly = mode === 'ask';
    const sessionId = validSession(req.sessionId);
    const parts = (Array.isArray(req.parts) ? req.parts : []).map(cleanRef).filter(Boolean).slice(0, PARTS_MAX);
    // AI メモリを読んでいる間に、次の送信と中止が来ても取り違えないように、先に current に置く
    let child = null;
    let stopped = false;
    const stopRun = () => {
      stopped = true;
      if (child) child.stop();
    };
    const unwatch = watchPage(wc, stopRun);
    const slot = { runId, stop: stopRun, wc, unwatch };
    current = slot;
    const run = runs.start({ runId, text, designId: design.id, readOnly, sessionId, onLate: (item) => tell(wc, { runId, type: 'learned', learned: [item] }) }); // 資料を読んだ会話の続きでは、最初から登録を断る
    const finish = (ev, rules = []) => {
      unwatch();
      runs.noteSession(run, ev.sessionId);
      runs.end(run); // この後に届いた登録の依頼は断る。変更の依頼には、続けて runId を付ける
      if (current === slot) current = null;
      tell(wc, { runId, ...finalEvent(ev, run, { rules, resumed: sessionId }) });
    };
    const mem = await loadMemory({ designId: design.id, text });
    if (stopped) {
      finish({ type: 'stopped', sessionId });
      return { ok: true };
    }
    const prompt = sidebarPrompt({ text, design, screen: cleanRef(req.screen), parts, readOnly, rules: mem.rules, words: mem.words, reverted: cleanReverted(req.reverted) });
    const launch = (userSettings) => {
      const { work, configPath } = prepareFolder({ runKey: run.key, readOnly });
      return runClaude({
        launch: f.launch,
        args: claudeArgs({ mcpConfigPath: configPath, sessionId, readOnly, userSettings }),
        prompt,
        cwd: work,
        env: childEnv(env),
        timeoutMs,
        onEvent: (ev) => tell(wc, { runId, ...ev }),
        onSession: (id) => {
          runs.noteSession(run, id);
          tell(wc, { runId, type: 'session', sessionId: id });
        },
      });
    };
    // 認証の方法を利用者の設定ファイルに書いている人は、設定を読まないとログインできない。モデルを使う前に失敗した時だけ、設定を読んで 1 回だけ起動し直す
    const retryLogin = (ev) => {
      if (stopped || !child.loginMissing(ev)) return ev;
      tell(wc, { runId, type: 'progress', kind: 'warn', text: 'ログインを確認できなかったため、Claude Code の利用者の設定を読み込んで、起動し直しています。' });
      try {
        child = launch(true);
      } catch (e) {
        console.warn('Claude Code を起動し直せませんでした:', e);
        return ev;
      }
      return child.done;
    };
    try {
      child = launch(false);
    } catch (e) {
      unwatch();
      runs.end(run);
      current = null;
      return fail('spawn', `Claude Code を起動できませんでした（${(e && e.message) || e}）。`);
    }
    if (mem.warning) tell(wc, { runId, type: 'progress', kind: 'warn', text: mem.warning });
    child.done.then(retryLogin).then((ev) => finish(ev, mem.rules));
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
