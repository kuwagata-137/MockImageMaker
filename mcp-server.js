// mcp-server.js — AI の入口（MCP サーバー・stdio）（第 7 段階）
// AI のアプリ（Claude Code など）が起動する。道具の頼みを名前付きパイプでモックイメージメーカーへ渡し、返事を MCP の形に直して返す。
// 道具の中身は持たない（ページの「AI の窓口」にある）。手引き（read_guide・resources）と prompts（第 10 段階の前半）だけは、アプリが動いていなくても返す。
// 起動のしかた:
//  - インストールした版: MockImageMaker.exe を環境変数 ELECTRON_RUN_AS_NODE=1 で起動し、resources\app.asar\mcp-server.js を渡す（設計書 12 章）
//  - 開発版: node mcp-server.js（app.asar の外から動くと開発版とみなす。保存先は npm start と同じ .devdata/userData。MIM_USER_DATA で変えられる）
// 登録の文は「AI とつなぐ」の窓に出す（automation-connect.js）
// 標準出力は MCP のやりとりだけに使う（console.log は標準エラーへ回す）。設計は AI設計基盤_設計書.md の 7・9 章。
// 版のずれの対策（2026-12-15）: つないだモックイメージメーカーのツールセット（ツールの一覧と手引き）に合わせて、ツールの一覧を置き換え、
// AI のアプリに list_changed を送る（mcp-entry-tools.js・mcp-toolset.js）。ツールセットを受け取れず版が違う時だけ、返事の先頭に注意文を付ける
'use strict';

console.log = (...a) => console.error(...a); // ほかの部品が console.log を使っても、やりとりを壊さないように

const crypto = require('crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { PROMPTS } = require('./mcp-guide');
const { promptArgs } = require('./mcp-schemas');
const { appTarget, createAppLink, sidebarRun } = require('./automation-client');
const { readAutomationFile } = require('./automation-protocol');
const { versionNotice, entryVersionState } = require('./automation-version');
const { SERVER_NAME } = require('./automation-connect');
const { ownToolset } = require('./mcp-toolset');
const { createToolsetState, applyHello, guideText, registerEntryTools } = require('./mcp-entry-tools');
const { version } = require('./package.json');

const errorResult = (code, message, candidates) => ({
  isError: true,
  content: [{ type: 'text', text: `${message}\n${JSON.stringify({ code, ...(candidates ? { candidates } : {}) })}` }],
});

// アプリの返事 { ok, result?, image?, images?, error? } を、MCP の道具の返事にする（画像は PNG の image、ほかは JSON の文字）。
// image（画面・図の画像 1 枚）は先頭に、images（資料の画像の並び。read_material）は JSON の文の後に並べる（資料の断り書き notice が先に読まれるように）
function toToolResult(res) {
  if (!res || res.ok !== true) {
    const e = (res && res.error) || {};
    return errorResult(e.code || 'internal', e.message || 'モックイメージメーカーからの返事の形が正しくありません。', e.candidates);
  }
  const png = (data) => ({ type: 'image', data, mimeType: 'image/png' });
  const content = [];
  if (typeof res.image === 'string' && res.image) content.push(png(res.image));
  content.push({ type: 'text', text: JSON.stringify(res.result === undefined ? null : res.result) });
  if (Array.isArray(res.images)) res.images.filter((x) => typeof x === 'string' && x).forEach((x) => content.push(png(x)));
  return { content };
}

// 注意文。最後につないだモックイメージメーカーがツールセットを渡さず（古いモックイメージメーカー）、版が違う時だけ作る。
// ツールセットを受け取れた時は、一覧を置き換えているので出さない
function noticeFor(link, state, serverName) {
  const hello = link.lastHello ? link.lastHello() : null;
  if (!hello || state.accepted || typeof hello.appVersion !== 'string') return '';
  return versionNotice({ entryVersion: version, appVersion: hello.appVersion, serverName });
}

// モックイメージメーカーに送る。モックイメージメーカーのツールセットで動いている間は、入力を確かめてもらう（validate）
async function sendTool(link, state, t, args) {
  try {
    return toToolResult(await link.call(t.name, args, { slow: t.slow, write: !t.readOnly, validate: state.fromApp }));
  } catch (err) {
    return errorResult(err.code || 'internal', err.message || String(err));
  }
}

// serverName: AI のアプリに登録した名前（注意文に入れる。開発版は mockimagemaker-dev）。state: ツールセットの状態（mcp-entry-tools.js）。
// sidebar: AI サイドバーから起動した入口か（利用者の決まりは指示文に添えてあるので、手引きには並べない）
function createServer({ link, userData, sidebar = false, serverName = SERVER_NAME, state = createToolsetState(ownToolset(version)) }) {
  const server = new McpServer({ name: 'mockimagemaker', version }, { instructions: state.current.instructions, capabilities: { tools: { listChanged: true } } });
  server.toolsetChanged = registerEntryTools(server, {
    state,
    userData,
    sidebar,
    run: (t, args) => sendTool(link, state, t, args),
    notice: () => noticeFor(link, state, serverName),
  });
  // prompts（設計書の 9-4）。文は mcp-guide.js の PROMPTS にあり、ここでは引数の値を入れた頼みの文を、人の 1 つの文として返すだけ
  for (const [name, p] of Object.entries(PROMPTS)) {
    server.registerPrompt(name, { title: p.title, description: p.description, argsSchema: promptArgs(p.args) },
      async (args) => ({ messages: [{ role: 'user', content: { type: 'text', text: p.text(args) } }] }));
  }
  return server;
}

// 動いているモックイメージメーカーの版（automation.json）が入口と違う時は、入口を始める前に、起動しないでつないでツールセットを受け取る
// （AI のアプリが最初に読むツールの一覧と instructions を合わせるため）。受け取った後は切る（紫の札は、今までどおり最初の依頼から表示する）
async function prefetchToolset(link, userData) {
  const info = readAutomationFile(userData);
  if (!info || entryVersionState(version, info.appVersion) === 'same') return;
  if (await link.tryConnect()) link.close();
}

async function main() {
  const session = crypto.randomUUID(); // 「AI が直す前の状態」の行を残す単位（設計書 8-3）
  let server = null;
  const target = appTarget();
  const state = createToolsetState(ownToolset(version));
  const run = sidebarRun();
  const link = createAppLink({
    target,
    run,
    session,
    clientName: () => (server && server.server.getClientVersion() || {}).name || '',
    launchWaitMs: Number(process.env.MIM_TIMEOUT_MS) > 0 ? Number(process.env.MIM_TIMEOUT_MS) : undefined,
    entry: { version, execPath: process.execPath, script: __filename }, // hello に入れる入口の版と場所
    onHello: (msg) => {
      if (applyHello(state, msg) && server) server.toolsetChanged();
    },
  });
  await prefetchToolset(link, target.userData);
  server = createServer({ link, userData: target.userData, sidebar: !!run.runKey, serverName: target.mode === 'installed' ? SERVER_NAME : `${SERVER_NAME}-dev`, state });
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    link.close();
    process.exit(0);
  };
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  server.server.onclose = shutdown;
  await server.connect(new StdioServerTransport());
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[mcp-server] 始められませんでした:', err);
    process.exit(1);
  });
}

module.exports = { createServer, toToolResult, guideText, noticeFor };
