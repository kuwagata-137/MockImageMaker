'use strict';
// テスト用の身代わりの Claude Code（test/ai-sidebar-main.test.js・test/ai-sidebar-flow.test.js）。本物の claude は起動しない。
// 環境変数 FAKE_CLAUDE_MODE で動きを選ぶ:
//   ok（既定）: 受け取った引数と標準入力を FAKE_CLAUDE_LOG（JSON）に書き、stream-json の行（init・考えた文・ツールの使用・ツールのエラー・result）を出して終わる
//   hang: init の行を出した後、止められるまで終わらない（中止と時間切れのテスト。60 秒で自分で終わる）
//   fail: 標準エラーに文を書いて、終了コード 3 で終わる（result の行を出さない）
//   lost: --resume の会話が残っていない時の、本物（2.1.263）と同じ出力（標準エラーの文と、result の欄がなく errors の欄がある result の行）
//   error: is_error の result を出して終わる（ログインしていない時など。result の文言は FAKE_CLAUDE_RESULT で変えられる）
// --version を付けて起動した時は、版の番号だけを出して終わる（FAKE_CLAUDE_VERSION が "none" なら、終了コード 1）。
const fs = require('fs');

const args = process.argv.slice(2);
if (args.includes('--version')) {
  if (process.env.FAKE_CLAUDE_VERSION === 'none') process.exit(1);
  process.stdout.write(`${process.env.FAKE_CLAUDE_VERSION || '2.1.0'} (Claude Code)\n`);
  process.exit(0);
}
const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
const session = process.env.FAKE_CLAUDE_SESSION || '11111111-2222-3333-4444-555555555555';
const line = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (s) => { input += s; });
process.stdin.on('end', () => {
  if (process.env.FAKE_CLAUDE_LOG) {
    fs.writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, input, pid: process.pid, cwd: process.cwd(), env: { ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE || null, CLAUDECODE: process.env.CLAUDECODE || null, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || null } }));
  }
  if (process.env.FAKE_CLAUDE_CALLS) fs.appendFileSync(process.env.FAKE_CLAUDE_CALLS, `${JSON.stringify({ args, input })}\n`); // 起動のたびに 1 行ずつ追加する
  if (mode === 'lost') {
    const id = args[args.indexOf('--resume') + 1];
    process.stderr.write(`No conversation found with session ID: ${id}\n`);
    line({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: id, errors: [`No conversation found with session ID: ${id}`] });
    process.exit(1);
  }
  line({ type: 'system', subtype: 'init', session_id: session, mcp_servers: [{ name: 'mockimagemaker', status: process.env.FAKE_CLAUDE_MCP || 'connected' }] });
  const noUserSettings = args[args.indexOf('--setting-sources') + 1] !== 'user';
  if (mode === 'hang' || (mode === 'login-hang' && !noUserSettings)) {
    setTimeout(() => process.exit(0), 60000);
    return;
  }
  if (mode === 'fail') {
    process.stderr.write('ログインしていません。/login を実行してください\n');
    process.exit(3);
  }
  // login: 認証の方法を利用者の設定ファイルに書いている人の動き。--setting-sources が user の時だけ、ログインできる（ok と同じ）。
  // login-hang: login と同じで、ログインできた後は止められるまで終わらない。login-never: どちらでもログインできない。
  // login-used: 途中までモデルを使った後に、認証の期限が切れた時
  if (mode === 'login-used') line({ type: 'assistant', message: { model: 'claude', content: [{ type: 'text', text: '画面設計を読みます。' }] }, session_id: session });
  if ((['login', 'login-hang'].includes(mode) && noUserSettings) || mode === 'login-used' || mode === 'login-never') {
    line({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] }, error: 'authentication_failed', session_id: session });
    line({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: session });
    process.exit(1);
  }
  if (mode === 'error') {
    line({ type: 'result', subtype: 'success', is_error: true, result: process.env.FAKE_CLAUDE_RESULT || 'Invalid API key · Please run /login', session_id: session });
    process.exit(1);
  }
  line({ type: 'assistant', message: { content: [{ type: 'text', text: '画面設計を読みます。' }, { type: 'tool_use', id: 't1', name: 'mcp__mockimagemaker__get_design', input: { design: 'd1' } }] }, session_id: session });
  line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"ok":true}', is_error: false }] }, session_id: session });
  line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'mcp__mockimagemaker__edit_items', input: {} }] }, session_id: session });
  line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: '前の版を見ているため、今は変更できません。' }], is_error: true }] }, session_id: session });
  // 1 行を 2 回に分けて書く（読む側が、行の途中で切れた書き込みをつなげるかを確かめる）
  const last = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '項目「電話番号」を追加しました。', session_id: session });
  process.stdout.write(last.slice(0, 20));
  setTimeout(() => {
    process.stdout.write(`${last.slice(20)}\n`);
    process.exit(0);
  }, 30);
});
