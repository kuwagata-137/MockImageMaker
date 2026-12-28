// 検証環境で、AI の入口（mcp-server.js）から MCP のツールを順に呼ぶ（2026-12-21）。ユーザーにインストールを頼まずに、作った版か開発版を確かめるために使う。
// 作った版（npm run dist の dist/win-unpacked）か開発版を、ウィンドウを表示せず（MIM_HEADLESS=1）、保存先を指定したフォルダ（MIM_USER_DATA）にして起動する
// （tools/check-mcp.js の --packaged と同じ方法。作った版は MockImageMaker.exe を ELECTRON_RUN_AS_NODE=1 で入口にし、resources\app.asar\mcp-server.js を渡す）。
// 保存データは tools/make-staging.js で作る。AI の出力（export_walkthrough・export_design など）は MIM_AI_EXPORT_DIR に書く。
// 使い方（リポジトリの直下で）:
//   node tools/staging-mcp.js <保存先のフォルダ> <呼び出しの JSON> <結果のフォルダ> [--packaged=<作った版のフォルダ（例 dist/win-unpacked）>] [--export=<AI の出力先。既定は <結果のフォルダ>/export>]
//   呼び出しの JSON: [{ "name": "check_walkthrough", "args": { "target": "kintone" }, "tag": "check_kintone" }, ...]（tag は結果のファイルの名前。省くと name）
//   結果: <結果のフォルダ>/<番号>_<tag>.txt（返事の文）と .png（返事の画像。2 枚目からは _1・_2 を付ける）。1 回の呼び出しごとに、1 行の要約を表示する
//   終了コード: 全部の呼び出しが通れば 0、断られた・例外になった呼び出しがあれば 1
// 終わりに、入口を閉じ、起動したアプリ（保存先の automation.json の pid）が終わるのを待つ。90 秒で終わらない時は、その pid だけを止める
// 実データの名前と場所は、このファイルに書かない（引数で受け取る）
'use strict';

const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const P = require('../automation-protocol');

const ROOT = path.resolve(__dirname, '..');
const CALL_TIMEOUT_MS = 600000; // 1 回の呼び出しを待つ上限（出力と画像は時間がかかる）
const QUIT_WAIT_MS = 90000; // 入口を閉じてから、アプリが終わるのを待つ上限
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };

// 入口を起動する文と環境変数（作った版か開発版）
function entryOf({ userData, exportDir, pkgDir }) {
  const env = { MIM_HEADLESS: '1', MIM_USER_DATA: userData, MIM_AI_EXPORT_DIR: exportDir, MIM_IDLE_QUIT_MS: '5000', MIM_TIMEOUT_MS: '120000' };
  if (process.env.MIM_DATA_ANSWERS) env.MIM_DATA_ANSWERS = process.env.MIM_DATA_ANSWERS; // 起動した時のウィンドウの答え（使用中の確認など）
  if (!pkgDir) {
    // 入口がアプリを起動する文（MIM_APP_CMD）を指定すると、アプリを黒い窓なしで起動する（automation-client.js の appTarget）
    return { command: process.execPath, args: [path.join(ROOT, 'mcp-server.js')], env: { ...env, MIM_APP_CMD: JSON.stringify([require('electron'), ROOT]) } };
  }
  const exe = path.join(pkgDir, 'MockImageMaker.exe');
  if (!fs.existsSync(exe)) throw new Error(`${exe} がありません（npm run dist で作った版のフォルダを指定してください）`);
  return { command: exe, args: [path.join(pkgDir, 'resources', 'app.asar', 'mcp-server.js')], env: { ...env, MIM_APP_CMD: JSON.stringify([exe]), ELECTRON_RUN_AS_NODE: '1' } };
}

// 1 回の呼び出しの結果を書き出し、1 行の要約を返す
function writeResult(outDir, i, call, r, ms) {
  const base = `${String(i).padStart(2, '0')}_${call.tag || call.name}`;
  const text = r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  fs.writeFileSync(path.join(outDir, `${base}.txt`), text, 'utf8');
  const images = r.content.filter((x) => x.type === 'image');
  images.forEach((x, k) => fs.writeFileSync(path.join(outDir, `${base}${k ? `_${k}` : ''}.png`), Buffer.from(x.data, 'base64')));
  return `#${i} ${call.name} ${JSON.stringify(call.args || {})} → ${r.isError ? '断られた' : 'OK'}・画像 ${images.length}・${ms}ms・${text.slice(0, 200).replace(/\s+/g, ' ')}`;
}

// 起動したアプリが終わるのを待つ。終わらない時は、その pid だけを止める
async function waitAppQuit(pid) {
  if (!pid) return;
  const t0 = Date.now();
  while (alive(pid) && Date.now() - t0 < QUIT_WAIT_MS) await sleep(500);
  if (!alive(pid)) { console.log(`アプリが終了しました（pid ${pid}・${Date.now() - t0}ms）`); return; }
  console.log(`アプリが ${QUIT_WAIT_MS / 1000} 秒で終わらないため、止めます（pid ${pid}）`);
  try { process.kill(pid); } catch (e) { console.log(`止められませんでした: ${e.message}`); }
}

async function runCalls({ userData, calls, outDir, exportDir, pkgDir }) {
  fs.mkdirSync(outDir, { recursive: true });
  const entry = entryOf({ userData, exportDir, pkgDir });
  const transport = new StdioClientTransport({ ...entry, stderr: 'pipe' });
  const client = new Client({ name: 'claude-code', version: 'staging' });
  await client.connect(transport);
  console.log(`${pkgDir ? `作った版（${pkgDir}）` : '開発版'}の入口につなぎました。ツールの数 ${(await client.listTools()).tools.length}`);
  let failed = 0;
  let appPid = null;
  try {
    for (const [i, call] of calls.entries()) {
      const t0 = Date.now();
      try {
        const r = await client.callTool({ name: call.name, arguments: call.args || {} }, undefined, { timeout: CALL_TIMEOUT_MS });
        if (r.isError) failed += 1;
        console.log(writeResult(outDir, i, call, r, Date.now() - t0));
      } catch (e) {
        failed += 1;
        console.log(`#${i} ${call.name} 例外: ${e.message}`);
      }
      if (!appPid) appPid = (P.readAutomationFile(userData) || {}).pid || null;
    }
  } finally {
    if (!appPid) appPid = (P.readAutomationFile(userData) || {}).pid || null;
    await client.close();
    await waitAppQuit(appPid);
  }
  return failed;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
  const [userData, callsFile, outDir] = args.filter((a) => !a.startsWith('--'));
  if (!userData || !callsFile || !outDir) {
    console.error('使い方: node tools/staging-mcp.js <保存先のフォルダ> <呼び出しの JSON> <結果のフォルダ> [--packaged=<作った版のフォルダ>] [--export=<AI の出力先>]');
    process.exitCode = 2;
    return;
  }
  const calls = JSON.parse(fs.readFileSync(path.resolve(callsFile), 'utf8'));
  if (!Array.isArray(calls)) throw new Error('呼び出しの JSON は、{ name, args, tag } の並びにしてください');
  const out = path.resolve(outDir);
  const failed = await runCalls({
    userData: path.resolve(userData), calls, outDir: out,
    exportDir: path.resolve(opt('export') || path.join(out, 'export')), pkgDir: opt('packaged') ? path.resolve(opt('packaged')) : null,
  });
  console.log(failed ? `断られた・例外になった呼び出し: ${failed} 件` : '全部の呼び出しが通りました');
  process.exitCode = failed ? 1 : 0;
}

if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });

module.exports = { entryOf, runCalls };
