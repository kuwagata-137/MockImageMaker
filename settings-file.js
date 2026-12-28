// settings-file.js — 小さい設定ファイル（データの保存先の設定 data-location.json・追加ルール writing-rules.json）の、同期の読み書き（v2.2.2）
//  - ウイルス対策ソフトなどがファイルを開いている間は、EPERM・EBUSY・EACCES で失敗するので、少し待ってやり直す（待つのは合わせて約 0.8 秒）
//  - 一時ファイルに書いてから置き換える。置き換えられない時は、前のファイルを残し、一時ファイルを削除して例外にする
// Node の標準の部品だけを使う（AI の入口 mcp-server.js も使う）。
'use strict';

const fs = require('fs');
const path = require('path');

const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const WAITS = [50, 100, 200, 400];
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function retrySync(fn) {
  for (let i = 0; ; i += 1) {
    try {
      return fn();
    } catch (err) {
      if (!BUSY_CODES.has(err && err.code) || i >= WAITS.length) throw err;
      pause(WAITS[i]);
    }
  }
}

const readSettings = (file) => retrySync(() => fs.readFileSync(file, 'utf8'));

function writeSettings(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  try {
    retrySync(() => fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8'));
    retrySync(() => fs.renameSync(tmp, file));
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch (_) { /* 一時ファイルがないか、使用中。次の保存で上書きする */ }
    throw err;
  }
}

function removeSettings(file) {
  if (fs.existsSync(file)) retrySync(() => fs.unlinkSync(file));
}

module.exports = { readSettings, writeSettings, removeSettings };
