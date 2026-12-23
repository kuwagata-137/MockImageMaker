// mcp-entry-tools.js — AI の入口（mcp-server.js）の、ツールの一覧（tools/list）と呼び出し（tools/call）と、手引きの resources（2026-12-15）
// 一覧は、つないだモックイメージメーカーから受け取ったツールセット（mcp-toolset.js）に合わせて置き換え、AI のアプリに
// notifications/tools/list_changed を送る（モックイメージメーカーを入れ替えても、セッションを始め直さずに新しいツールを使えるように）。
//  - 自分のツールセットで動いている間は、今までの McpServer と同じく、入力を自分の zod の形で確かめてから送る
//  - モックイメージメーカーのツールセットで動いている間は、入力を確かめずに送り（validate: true）、モックイメージメーカーが確かめる
//  - モックイメージメーカーが動いていない時と、ツールセットを渡さない古いモックイメージメーカーの時は、自分のツールセットのまま動く
// prompts は関数を含むので受け取らない（入口のものを使う）。instructions は、入口を始める前につないだ時だけ合わせられる（mcp-server.js）。
'use strict';

const { ListToolsRequestSchema, CallToolRequestSchema, McpError, ErrorCode } = require('@modelcontextprotocol/sdk/types.js');
const { GUIDES } = require('./mcp-guide');
const { readToolset, sameToolset, validateToolArgs } = require('./mcp-toolset');
const { writingSection, memorySection, SIDEBAR_MEMORY_NOTE } = require('./ai-memory-text');

// own: 自分のツールセット。current: 今 AI に見せているツールセット。fromApp: current がモックイメージメーカーから受け取ったものか。
// accepted: 最後につないだ時に、ツールセットを受け取れたか（受け取れない時だけ、版が違えば注意文を付ける）。
// listStale: list_changed を送った後、AI のアプリが tools/list をまだ呼び直していないか（呼び直さないアプリには、返事に注意文を付ける）
const createToolsetState = (own) => ({ own, current: own, fromApp: false, accepted: false, listStale: false });

// list_changed を送った後に、AI のアプリが tools/list を呼び直さないまま tools/call を送ってきた時に、返事の先頭に付ける注意文
const LIST_STALE_NOTICE = '注意: モックイメージメーカーの版に合わせて、AI の入口がツールの一覧を更新しましたが、AI のアプリが、新しいツールの一覧を読み込んでいません。'
  + '今のセッションでは、使えるツールが古いままです。AI のアプリで新しいセッション（会話）を始めてください。';

// hello の返事のツールセットに合わせる。AI に見せる一覧が変わったら true
function applyHello(state, msg) {
  const got = readToolset(msg && msg.toolset);
  state.accepted = !!got;
  const next = got && !sameToolset(got, state.own) ? got : state.own;
  const changed = !sameToolset(next, state.current);
  state.current = next;
  state.fromApp = next !== state.own;
  return changed;
}

// 手引きの本文。"memory"（利用者の決まり）と "writing"（説明文の書き方）は、AI メモリの決まりを最後に追加する（"writing" は適用範囲「説明文」、
// "memory" はほかの適用範囲。v2.2.0）。決まりはファイルから直接読む（アプリを起動しない。v1.05 段階 E・質問 q179）。
// sidebar: AI サイドバーから起動した時は、指示文に決まりを添えてあるので、手引きには並べない
function guideText(topic, userData, guides = GUIDES, { sidebar = false } = {}) {
  const text = guides[topic] ? guides[topic].text : '';
  if (!text) return text;
  if (topic === 'writing') return sidebar ? text : text + writingSection(userData);
  if (topic === 'memory') return text + (sidebar ? SIDEBAR_MEMORY_NOTE : memorySection(userData));
  return text;
}

const toolDef = (t) => ({
  name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
  annotations: { title: t.title, readOnlyHint: t.readOnly, openWorldHint: false },
});
// 入力の誤り（今までの McpServer と同じ形のメッセージ。MCP error -32602: …）
const invalidParams = (message) => ({ content: [{ type: 'text', text: new McpError(ErrorCode.InvalidParams, message).message }], isError: true });

// 入力を確かめる。モックイメージメーカーのツールセットの時は、read_guide の topic だけを確かめ、ほかはモックイメージメーカーに任せる
async function checkArgs(state, t, args) {
  if (!state.fromApp) return validateToolArgs(t.name, args);
  if (!t.local) return { ok: true, args: args || {} };
  const topics = Object.keys(state.current.guides);
  return args && topics.includes(args.topic)
    ? { ok: true, args }
    : { ok: false, message: `Input validation error: Invalid arguments for tool ${t.name}: topic は ${topics.map((x) => `"${x}"`).join('・')} のどれかにしてください。` };
}

// ツールの一覧と呼び出しの受け口を付ける。ctx: { state, userData, sidebar, run(t, args), notice() }。
// run はモックイメージメーカーに送る処理（mcp-server.js）、notice は返事の先頭に付ける注意文（空なら付けない）。
// tools/list を受けたら、読み直し待ちの印（listStale）を消す。tools/call は、届いた時に印があれば、返事の先頭に LIST_STALE_NOTICE を付ける
// （届いた時に見るのは、list_changed を送るきっかけになった依頼〔つないだ時の hello〕に付けないため）
function registerToolHandlers(server, ctx) {
  const { state } = ctx;
  server.server.setRequestHandler(ListToolsRequestSchema, () => {
    state.listStale = false;
    return { tools: state.current.tools.map(toolDef) };
  });
  server.server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const staleList = state.listStale;
    const name = req.params.name;
    const t = state.current.tools.find((x) => x.name === name);
    let result;
    if (!t) {
      result = invalidParams(`Tool ${name} not found`);
    } else {
      const checked = await checkArgs(state, t, req.params.arguments);
      if (!checked.ok) result = invalidParams(checked.message);
      else if (t.local) result = { content: [{ type: 'text', text: guideText(checked.args.topic, ctx.userData, state.current.guides, ctx) }] };
      else result = await ctx.run(t, checked.args);
    }
    const notice = [staleList ? LIST_STALE_NOTICE : '', ctx.notice()].filter(Boolean).join('\n');
    return notice ? { ...result, content: [{ type: 'text', text: notice }, ...result.content] } : result;
  });
}

// 手引きの resources（mim://guide/<topic>）を、今のツールセットの手引きに合わせる（追加・削除・題名の変更。McpServer が list_changed を送る）
function syncGuideResources(server, ctx, registered) {
  const guides = ctx.state.current.guides;
  for (const [topic, res] of registered) {
    if (guides[topic]) continue;
    res.remove();
    registered.delete(topic);
  }
  for (const [topic, g] of Object.entries(guides)) {
    const meta = { title: g.title, description: `手引き: ${g.title}（read_guide の "${topic}" と同じ）`, mimeType: 'text/markdown' };
    const res = registered.get(topic);
    if (res) {
      if (res.title !== g.title) res.update({ title: g.title, metadata: meta });
      continue;
    }
    const uri = `mim://guide/${topic}`;
    registered.set(topic, server.registerResource(`guide-${topic}`, uri, meta,
      async () => ({ contents: [{ uri, mimeType: 'text/markdown', text: guideText(topic, ctx.userData, ctx.state.current.guides, ctx) }] })));
  }
}

// ツールの一覧と手引きの resources を付け、一覧が変わった時に呼ぶ関数を返す（resources を合わせ、AI のアプリに list_changed を送る。
// 送った時は、AI のアプリが tools/list を呼び直すまで、読み直し待ちの印を付ける。AI のアプリとつながる前は送らないので、印も付けない）
function registerEntryTools(server, ctx) {
  registerToolHandlers(server, ctx);
  const registered = new Map();
  syncGuideResources(server, ctx, registered);
  return () => {
    syncGuideResources(server, ctx, registered);
    if (!server.isConnected()) return;
    server.sendToolListChanged();
    ctx.state.listStale = true;
  };
}

module.exports = { createToolsetState, applyHello, guideText, registerEntryTools, LIST_STALE_NOTICE };
