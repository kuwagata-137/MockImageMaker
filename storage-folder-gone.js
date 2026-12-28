// storage-folder-gone.js — 一度使ったデータの保存先が、移動か削除されたかの判定と、その時の案内文（v2.2.2）
// 使う所: 画面設計の保存と、資料・AI メモリの追加（storage.js の refuseGone・goneNotice）、使用中の印（data-in-use.js）、追加ルール（mcp-writing-rules.js）、起動時のコピーの選択（storage-rescue-choice.js）
//  - フォルダを作り直して保存すると、移した先のデータと 2 か所に分かれるため、保存する前に確認する
//  - 共有フォルダに接続できない時は、上のフォルダも全部見つからないので、移動か削除とは判定しない
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const { STATE_FILE_NAME } = require('./storage-read');

const STATE_FILES = [STATE_FILE_NAME, `${STATE_FILE_NAME}.tmp`, `${STATE_FILE_NAME}.bak`];
// 戻り値は 'found'・'missing'（見つからない）・'unknown'（接続できないなど、確認できない）
const look = (dir) => fsp.stat(dir).then(() => 'found', (err) => (err.code === 'ENOENT' ? 'missing' : 'unknown'));

// 一番近い、見つかる上のフォルダがあるか
async function hasUpperFolder(dir) {
  const upper = path.dirname(dir);
  if (upper === dir) return false;
  const seen = await look(upper);
  return seen === 'missing' ? hasUpperFolder(upper) : seen === 'found';
}

// フォルダが移動か削除されたか。上のフォルダが見つかった後に、もう一度フォルダを確認する（確認の間に接続が戻った時に、間違えないように）
async function isFolderGone(dir) {
  const full = path.resolve(dir);
  return (await look(full)) === 'missing' && (await hasUpperFolder(full)) && (await look(full)) === 'missing';
}

// フォルダはあるが、画面設計のデータが 1 つも残っていないか（ほかの処理がフォルダだけを作り直した時など）
async function isStateGone(dir) {
  const names = await fsp.readdir(dir).catch(() => null);
  return !!names && !STATE_FILES.some((n) => names.includes(n));
}

// 保存を断る時の案内文の初めと、移した先に切り替える操作
const goneHead = (dir) => `データの保存先（${dir}）が見つからないため、保存していません。フォルダが移動か削除された可能性があります。`;
const SWITCH_STEPS = 'フォルダを移した時は、モックイメージメーカーを再起動して［既定の場所に戻す］を押した後、［ファイル］の［データの保存先…］で移した先のフォルダを選んでください。';
// 資料・AI メモリ・追加ルール・使用中の印の案内文（画面設計の案内文は、コピーの説明が入る storage-own-copy.js の goneError）
const folderGoneText = (dir, isDefaultDir) => `${goneHead(dir)}フォルダを元の場所に戻してから、もう一度操作してください。`
  + (isDefaultDir ? '元の場所に戻せない時は、モックイメージメーカーを再起動してください。' : SWITCH_STEPS);

module.exports = { isFolderGone, isStateGone, goneHead, SWITCH_STEPS, folderGoneText };
