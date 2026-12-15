// automation-connect.js — AI のアプリに、このアプリの入口（mcp-server.js）を登録する文（第 7 段階。画像 q49・設計書 12 章）
// 「AI とつなぐ」の窓（ページ）に出す。インストール先の実際の場所を入れる。開発版（npm start）では開発版の文にする。
//  - インストールした版: MockImageMaker.exe を環境変数 ELECTRON_RUN_AS_NODE=1 で Node として動かし、resources\app.asar\mcp-server.js を渡す
//  - 開発版: node で作業フォルダの mcp-server.js を動かす（入口は app.asar の外にいることから開発版だと分かる。automation-client.js）
'use strict';

const path = require('path');

const SERVER_NAME = 'mockimagemaker';

// 場所は、動いている OS でなく、渡された場所の形でつなぐ（ドライブ名か \\ で始まれば Windows の「\」、ほかは「/」）。
// CI（Linux）のテストで Windows の場所を渡したときに「/」でつながれて崩れたため
const joinLike = (base, ...parts) => (/^[A-Za-z]:[\\/]|^\\\\/.test(String(base)) ? path.win32 : path.posix).join(base, ...parts);

// packaged: インストールした版か。execPath・resourcesPath: Electron の process の値。root: 作業フォルダ（main.js のあるフォルダ）
function mcpServerEntry({ packaged, execPath, resourcesPath, root }) {
  if (packaged) {
    return { name: SERVER_NAME, command: execPath, args: [joinLike(resourcesPath, 'app.asar', 'mcp-server.js')], env: { ELECTRON_RUN_AS_NODE: '1' } };
  }
  return { name: `${SERVER_NAME}-dev`, command: 'node', args: [joinLike(root, 'mcp-server.js')], env: {} };
}

// PowerShell の文字（' で囲み、中の ' は '' にする）
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Claude Code に登録する文（PowerShell）。--env は後ろの値をいくつでも受け取るので、--scope の前に置き、サーバーの名前を
// --env の値と取られないようにする。「--」は使わない（PowerShell では、claude の呼び方によって「--」が消えることがあるため）
// 先に今の登録を削除してから登録する（2026-12-15）。登録が古い版のファイルを指したままだと、入口だけが古いツールの一覧で動くため、
// 何回実行しても、今動いているモックイメージメーカーを指すようにする。登録がない時の remove の失敗は 2>$null で隠し、「;」で add へ進む
function claudeAddCommand(entry) {
  const env = Object.entries(entry.env).map(([k, v]) => `--env ${k}=${v} `).join('');
  const command = entry.command === 'node' ? 'node' : psQuote(entry.command);
  return `${claudeRemoveCommand(entry)} 2>$null; claude mcp add ${env}--scope user ${entry.name} ${command} ${entry.args.map(psQuote).join(' ')}`;
}

// Claude Code の連携を解除する文（PowerShell。「AI と連携」のウィンドウの「連携を解除する」。2026-12-15）
function claudeRemoveCommand(entry) {
  return `claude mcp remove --scope user ${entry.name}`;
}

// ほかの AI のアプリ（MCP に対応したもの）の設定に書く JSON
function mcpConfigJson(entry) {
  const server = { command: entry.command, args: entry.args, ...(Object.keys(entry.env).length ? { env: entry.env } : {}) };
  return JSON.stringify({ mcpServers: { [entry.name]: server } }, null, 2);
}

// 「AI とつなぐ」の窓に渡す中身 { dev, serverName, claudeCommand, claudeRemoveCommand, json }
function connectInfo(where) {
  const entry = mcpServerEntry(where);
  return { dev: !where.packaged, serverName: entry.name, claudeCommand: claudeAddCommand(entry), claudeRemoveCommand: claudeRemoveCommand(entry), json: mcpConfigJson(entry) };
}

module.exports = { connectInfo, mcpServerEntry, claudeAddCommand, claudeRemoveCommand, mcpConfigJson, SERVER_NAME };
