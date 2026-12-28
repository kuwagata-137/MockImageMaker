// data-app-files.js — データの保存先の中で、モックイメージメーカーが作るファイルとフォルダの判定（v2.2.2）
// 1 段上のフォルダへ移した後（data-move-up.js）は、保存先のフォルダに、利用者がほかのファイルを置く可能性がある。
// 保存先を移す時のコピー・移した後の削除・大きさの集計は、ここで判定したものだけを対象にする。
// 保存先に新しいファイルを作る機能を追加した時は、ここにも追加する（追加しないと、保存先を移した時にコピーされない）
'use strict';

const path = require('path');
const { AI_OUTPUT_FOLDER } = require('./data-ai-output');
const { isMarkFile } = require('./data-in-use');
const { MOVED_FILE } = require('./data-moved-mark');

const APP_FOLDERS = ['files', 'ai-memory', AI_OUTPUT_FOLDER]; // 資料（materials-main.js）・AI メモリ（ai-memory-files.js）・AI の出力
const APP_FILES = [
  /^designs\.json(\..+)?$/i, // 保存データと、.bak・.tmp・読めなかった時の写し（storage.js）
  /^designs-not-loaded-.*\.json(\..+)?$/i, // 読み込まなかった保存データ（storage-rescue.js）
  /^writing-rules\.json(\..+)?$/i, // 追加ルール（mcp-writing-rules.js）
];
// Windows などがフォルダに自動で作るファイル。混ざっている物に数えない
const isSystemFile = (name) => /^(desktop\.ini|thumbs\.db|\.ds_store)$/i.test(name);

const topOf = (rel) => rel.split(/[\\/]/)[0];
// 保存先ごとの印（使用中の印と「移動済み」の印）。ほかの保存先へコピーしない
const isMark = (rel) => isMarkFile(topOf(rel)) || topOf(rel) === MOVED_FILE;
// 保存先からの相対の名前 rel が、モックイメージメーカーのファイルか
function isAppRel(rel) {
  const top = topOf(rel);
  return APP_FOLDERS.some((n) => n.toLowerCase() === top.toLowerCase()) || APP_FILES.some((re) => re.test(top)) || isMark(rel);
}
// 保存先を移す時にコピーしないもの（利用者が置いたファイルと、保存先ごとの印）
const skipCopy = (rel) => !isAppRel(rel) || isMark(rel);

module.exports = { isAppRel, isSystemFile, skipCopy };
