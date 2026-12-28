// data-moved-mark.js — 前のデータの保存先に置く「移動済み」の印（v2.2.2）
// データを 1 段上のフォルダへ移した後（data-move-up.js）も、前のフォルダは残る。ほかのパソコンが前のフォルダのデータを使い続けて、
// データが 2 つに分かれるのを防ぐため、印 data-moved.json を置く。起動の確認（data-moved-follow.js）が、新しい保存先への切り替えを案内し、
// 保存の処理（storage.js）は、印のあるフォルダに書かない。
//  - 共有フォルダのパスは、パソコンによって違う（ドライブの割り当てと \\サーバー名\…）ため、移した先は前のフォルダからの相対の場所で書く（1 段上だけ）
//  - stateHash は移した画面設計のデータのハッシュ、files は移したファイルの一覧（data-moved-files.js の knownFilesOf）。
//    v2.2.1 までは印を見ないので、移した後に前のフォルダへ書かれた変更を、この 2 つと比べて見つける。変更を移した先に残した後は、残した時の値に書き直す
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const { retryBusy } = require('./storage-read');

const MOVED_FILE = 'data-moved.json';
const ONE_UP = '..';
const markFile = (dir) => path.join(dir, MOVED_FILE);

// 印を読む。戻り値 { target, movedAt, host, appVersion, stateHash, files } か null（ない・壊れている・形が違う）。
// 使用中などで読めない時は、約 3 秒まで読み直し、それでも読めなければ例外（「印がない」とみなすと、前のフォルダに書いてしまうため）
async function readMoved(dir) {
  let text;
  try {
    text = await retryBusy(() => fsp.readFile(markFile(dir), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let m;
  try {
    m = JSON.parse(text);
  } catch (_) {
    return null;
  }
  if (!m || m.to !== ONE_UP) return null;
  return {
    target: path.dirname(path.resolve(dir)), movedAt: String(m.movedAt || ''), host: String(m.host || ''), appVersion: String(m.appVersion || ''),
    stateHash: typeof m.stateHash === 'string' ? m.stateHash : null, files: m.files && typeof m.files === 'object' ? m.files : {},
  };
}

// 印を書く（一時ファイルに書いてから置き換える）
async function writeMoved(dir, { movedAt = new Date().toISOString(), host, appVersion = '', stateHash = null, files = {} }) {
  const tmp = `${markFile(dir)}.tmp`;
  await retryBusy(() => fsp.writeFile(tmp, JSON.stringify({ version: 1, to: ONE_UP, movedAt, host, appVersion, stateHash, files }), 'utf8'));
  await retryBusy(() => fsp.rename(tmp, markFile(dir)));
}
const removeMoved = (dir) => retryBusy(() => fsp.unlink(markFile(dir))).catch((err) => { if (err.code !== 'ENOENT') throw err; });

module.exports = { MOVED_FILE, readMoved, writeMoved, removeMoved };
