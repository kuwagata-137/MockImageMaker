'use strict';
// テスト用の身代わりの Claude Code（test/ai-memory-sidebar.test.js）。本物の claude は起動しない。
// --mcp-config の設定のとおりに AI の入口（mcp-server.js）を起動し、環境変数 FAKE_STEPS（[{ name, args }] の JSON）のツールを順に呼び、
// 引数・指示文・ツールの返事を FAKE_LOG に書いて、FAKE_RESULT を返事にして終わる。FAKE_SESSION は会話の番号、FAKE_FAIL は返事を書かずに失敗する印。
const fs = require('fs');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const args = process.argv.slice(2);
const session = process.env.FAKE_SESSION || '11111111-2222-3333-4444-555555555555';
const line = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

async function main(input) {
  const config = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.mockimagemaker;
  line({ type: 'system', subtype: 'init', session_id: session, mcp_servers: [{ name: 'mockimagemaker', status: 'connected' }] });
  const client = new Client({ name: 'claude-code', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: config.args, env: { ...config.env, MIM_APP_CMD: JSON.stringify([process.execPath, '-e', '0', '--']), MIM_TIMEOUT_MS: '3000' } }));
  const replies = [];
  for (const s of JSON.parse(process.env.FAKE_STEPS || '[]')) {
    const r = await client.callTool({ name: s.name, arguments: s.args });
    replies.push({ name: s.name, isError: !!r.isError, text: r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') });
  }
  await client.close();
  fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args, input, config, replies }));
  if (process.env.FAKE_FAIL) throw new Error('途中で失敗しました');
  line({ type: 'result', subtype: 'success', is_error: false, result: process.env.FAKE_RESULT || '終わりました。', session_id: session });
}
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (s) => { input += s; });
process.stdin.on('end', () => main(input).then(() => process.exit(0), (e) => { process.stderr.write(String(e.stack || e)); process.exit(3); }));
