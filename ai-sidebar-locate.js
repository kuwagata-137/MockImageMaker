// ai-sidebar-locate.js — AI サイドバー（v2.0.0 #v2-6）: 使う人のパソコンに入っている Claude Code（claude）を探す
// 探す順:
//  1. PATH の各フォルダ（where claude と同じ順。Windows は claude.exe・claude.cmd、ほかは claude）
//  2. %USERPROFILE%\.local\bin\claude.exe（ネイティブのインストーラの置き場）
//  3. %APPDATA%\npm\claude.cmd（npm のグローバル）
// あるファイルから順に `claude --version` を動かし、版の番号を返した最初のものを使う。
// PATH のうち、相対の場所（「.」など）は探さない（作業フォルダに置かれた別のファイルを起動しないため）。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { claudeLaunch, spawnClaude, killTree, envGet } = require('./ai-sidebar-spawn');

const VERSION_TIMEOUT_MS = 20000; // claude --version を待つ長さ

function claudeCandidates({ env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const names = win ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const dirs = String(envGet(env, 'PATH') || '').split(win ? ';' : ':')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter((d) => d && p.isAbsolute(d));
  const list = dirs.flatMap((d) => names.map((n) => p.join(d, n)));
  const home = (win && envGet(env, 'USERPROFILE')) || homedir;
  list.push(p.join(home, '.local', 'bin', win ? 'claude.exe' : 'claude'));
  if (win) list.push(p.join(envGet(env, 'APPDATA') || p.join(home, 'AppData', 'Roaming'), 'npm', 'claude.cmd'));
  // 同じ場所は 1 回だけ（Windows は大文字小文字を区別しない）
  const seen = new Set();
  return list.filter((f) => {
    const key = win ? f.toLowerCase() : f;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const isFile = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};

// 「2.1.0 (Claude Code)」のような出力から、版の番号を取り出す
const versionOf = (out) => {
  const m = /(\d+\.\d+\.\d+)/.exec(String(out || ''));
  return m ? m[1] : null;
};

// claude --version を動かし、版の番号を返す。動かない・時間切れ・版の番号がない時は null
function probeVersion(launch, { env = process.env, timeoutMs = VERSION_TIMEOUT_MS, platform = process.platform } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnClaude(launch, ['--version'], { env, stdio: ['ignore', 'pipe', 'ignore'], platform });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      killTree(child, { platform, env });
      finish(null);
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (s) => { out += s; });
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code === 0 ? versionOf(out) : null));
  });
}

// 戻り値は { found: true, file, version, launch } か { found: false, tried: [版の番号を返さなかったファイル] }
async function locateClaude({ env = process.env, platform = process.platform, homedir = os.homedir(), exists = isFile, probe = probeVersion } = {}) {
  const tried = [];
  for (const file of claudeCandidates({ env, platform, homedir })) {
    if (!exists(file)) continue;
    const launch = claudeLaunch(file, { platform, env });
    const version = await probe(launch, { env, platform });
    if (version) return { found: true, file, version, launch };
    tried.push(file);
  }
  return { found: false, tried };
}

module.exports = { claudeCandidates, probeVersion, locateClaude, versionOf, VERSION_TIMEOUT_MS };
