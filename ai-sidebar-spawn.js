// ai-sidebar-spawn.js — AI サイドバー（v2.0.0 #v2-6）: Claude Code（claude）の起動の仕方と、止め方
// 役割:
//  - 見つけた claude のファイルから、起動の仕方を決める（claude.exe はそのまま。npm の claude.cmd は cmd.exe を通す）
//  - 子プロセスに渡す環境変数（Electron を Node として動かす印などを外す。ANTHROPIC_API_KEY はそのまま渡す）
//  - 子プロセスを、子の子（Claude Code が起動した MCP の入口など）まで止める
// 起動する claude は、使う人が入れたものをそのまま使う（改変しない・同梱しない）。
'use strict';

const path = require('path');
const { spawn } = require('child_process');

// 子プロセスに渡さない環境変数（大文字小文字を区別しない）。
// ELECTRON_RUN_AS_NODE: 付いたままだと、MCP の入口から起動するモックイメージメーカーも Node として動くため（automation-client.js の childEnv と同じ）。
// CLAUDECODE など: 開発版を Claude Code の端末から起動した時に、外側の Claude Code の印を子の Claude Code に渡さないため
const DROP_ENV = new Set(['ELECTRON_RUN_AS_NODE', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']);

const envGet = (env, name) => {
  const key = Object.keys(env || {}).find((k) => k.toUpperCase() === name.toUpperCase());
  return key ? env[key] : undefined;
};

function childEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !DROP_ENV.has(k.toUpperCase())));
}

// 起動の仕方。file: 見つけた claude の場所。
// テストでは { command, prefix } を直接渡し、node と偽の台本を claude の代わりに起動する
function claudeLaunch(file, { platform = process.platform, env = process.env } = {}) {
  const viaCmd = platform === 'win32' && /\.(cmd|bat)$/i.test(file);
  return { file, viaCmd, comspec: viaCmd ? envGet(env, 'ComSpec') || 'cmd.exe' : null };
}

// cmd.exe に渡す引数。空は ""、記号のない文字はそのまま、空白などを含む文字は " で囲む。
// " と % は囲んでも cmd.exe が読み替えるので、渡さずに断る（渡す値はアプリが決めた引数と場所だけで、指示の文は標準入力で渡す）
const CMD_PLAIN = /^[A-Za-z0-9_\-.:\\/=*@]+$/;
function cmdArg(value) {
  const s = String(value);
  if (s === '') return '""';
  if (/["%\r\n]/.test(s)) throw new Error(`cmd.exe に渡せない文字を含んでいます: ${s}`);
  return CMD_PLAIN.test(s) ? s : `"${s}"`;
}

// spawn に渡す { command, args, options }
function spawnParts(launch, argv) {
  if (launch.command) return { command: launch.command, args: [...(launch.prefix || []), ...argv], options: {} };
  if (!launch.viaCmd) return { command: launch.file, args: [...argv], options: {} };
  const line = [cmdArg(launch.file), ...argv.map(cmdArg)].join(' ');
  // /d: 自動実行の設定を読まない。/s /c: 前後の " を 1 組だけ外して実行する
  return { command: launch.comspec, args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

// 子プロセスを起動する（窓を出さない）。Windows 以外は、子の子までまとめて止められるように、新しいプロセスのまとまりにする
function spawnClaude(launch, argv, { cwd, env, stdio, platform = process.platform } = {}) {
  const parts = spawnParts(launch, argv);
  return spawn(parts.command, parts.args, { ...parts.options, cwd, env, stdio, windowsHide: true, detached: platform !== 'win32' });
}

// 子プロセスを、子の子まで止める（Windows は taskkill /T /F）。止まったかは、子の close で知る
function killTree(child, { platform = process.platform, env = process.env } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (platform === 'win32' && child.pid) {
    const taskkill = path.win32.join(envGet(env, 'SystemRoot') || 'C:\\Windows', 'System32', 'taskkill.exe');
    const k = spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    k.on('error', () => { try { child.kill(); } catch { /* もう止まっている */ } });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* もう止まっている */ }
  }
}

module.exports = { childEnv, claudeLaunch, cmdArg, spawnParts, spawnClaude, killTree, envGet, DROP_ENV };
