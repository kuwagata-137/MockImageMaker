// mcp-toolset.js — AI の入口（mcp-server.js）とアプリの間で受け渡す、ツールの一覧と手引き（ツールセット）（2026-12-15）
// アプリを入れ替えても、前から動いている AI のセッションの入口は、古いツールの一覧のまま動き続けた（2 回起きた）。その再発防止。
//  - アプリ（main）は、自分の mcp-tools.js・mcp-guide.js からツールセットを作り、hello の返事で入口に渡す（automation.js）
//  - 入口は、受け取ったツールセットが自分のものと違えば置き換え、AI のアプリに notifications/tools/list_changed を送る（mcp-server.js）
//  - 入口がアプリのツールセットで動いている間は、入口は入力を確かめずに送り、アプリが自分の形で確かめる（validateToolArgs）
// ツールの入力の形は、SDK（McpServer）が tools/list で返すものと同じ JSON Schema にする。prompts は関数を含むので渡さない（入口のものを使う）。
'use strict';

const { normalizeObjectSchema, safeParseAsync, getParseErrorMessage } = require('@modelcontextprotocol/sdk/server/zod-compat.js');
const { toJsonSchemaCompat } = require('@modelcontextprotocol/sdk/server/zod-json-schema-compat.js');
const { TOOLS } = require('./mcp-tools');
const { INSTRUCTIONS, GUIDES } = require('./mcp-guide');

const EMPTY_SCHEMA = { type: 'object', properties: {} };

// zod の入力の形を JSON Schema にする（SDK の McpServer の tools/list と同じ指定）
function jsonSchemaOf(input) {
  const obj = normalizeObjectSchema(input);
  return obj ? toJsonSchemaCompat(obj, { strictUnions: true, pipeStrategy: 'input' }) : EMPTY_SCHEMA;
}

function buildToolset(version) {
  return {
    version,
    instructions: INSTRUCTIONS,
    tools: TOOLS.map((t) => ({
      name: t.name, title: t.title, description: t.description, inputSchema: jsonSchemaOf(t.input),
      readOnly: !!t.readOnly, slow: !!t.slow, local: !!t.local,
    })),
    guides: Object.fromEntries(Object.entries(GUIDES).map(([topic, g]) => [topic, { title: g.title, text: g.text }])),
  };
}

// 自分のツールセット（作るのは 1 回だけ）
let own = null;
function ownToolset(version) {
  if (!own || own.version !== version) own = buildToolset(version);
  return own;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string';
const validTool = (t) => isObj(t) && isText(t.name) && t.name !== '' && isText(t.description) && isObj(t.inputSchema);
const validGuide = (g) => isObj(g) && isText(g.title) && isText(g.text);

// 受け取ったツールセットの形を確かめて写す。形が違えば null（入口は自分のツールセットのまま動く）
function readToolset(ts) {
  if (!isObj(ts) || !Array.isArray(ts.tools) || !ts.tools.length || !ts.tools.every(validTool)) return null;
  if (!isObj(ts.guides) || !Object.values(ts.guides).every(validGuide) || !isText(ts.instructions)) return null;
  return {
    version: isText(ts.version) ? ts.version : null,
    instructions: ts.instructions,
    tools: ts.tools.map((t) => ({
      name: t.name, title: isText(t.title) ? t.title : t.name, description: t.description, inputSchema: t.inputSchema,
      readOnly: t.readOnly === true, slow: t.slow === true, local: t.local === true,
    })),
    guides: Object.fromEntries(Object.entries(ts.guides).map(([topic, g]) => [topic, { title: g.title, text: g.text }])),
  };
}

// 2 つのツールセットの中身が同じか（版の文字は比べない）
const toolsetKey = (ts) => JSON.stringify([ts.tools, ts.guides, ts.instructions]);
const sameToolset = (a, b) => toolsetKey(a) === toolsetKey(b);

// ツールの入力を、自分の mcp-tools.js の形で確かめる。知らないツールは確かめない（ページの AI の窓口が断る）
async function validateToolArgs(name, args) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return { ok: true, args };
  const r = await safeParseAsync(normalizeObjectSchema(t.input), args == null ? {} : args);
  if (r.success) return { ok: true, args: r.data };
  return { ok: false, message: `Input validation error: Invalid arguments for tool ${name}: ${getParseErrorMessage(r.error)}` };
}

module.exports = { ownToolset, buildToolset, readToolset, sameToolset, validateToolArgs, jsonSchemaOf };
