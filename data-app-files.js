// data-app-files.js — データの保存先の中で、モックイメージメーカーが作るファイルとフォルダの判定（v2.2.2）
// v2.2.3 から、データの保存先には、利用者が選んだフォルダをそのまま使い（中に「モックイメージメーカー」を作らない）、
// 直下にアプリごとの出力フォルダ（「システム名_アプリ名」）を作る。保存先には、利用者のほかのファイルもある。
// 保存先を移す時のコピー・移した後の削除・大きさの集計は、ここで判定したものだけを対象にする。
// 保存先に新しいファイルを作る機能を追加した時は、ここにも追加する（追加しないと、保存先を移した時にコピーされない）
//  - isAppRel・skipCopy（同期）: アプリの出力フォルダを含まない判定。出力フォルダの名前を渡すと、それも含める
//  - appFilesOf（非同期）: 保存先の出力フォルダ（ai-output-folders.js）を調べて、出力フォルダを含む判定を返す
'use strict';

const { AI_OUTPUT_FOLDER } = require('./data-ai-output');
const { isMarkFile } = require('./data-in-use');
const { MOVED_FILE } = require('./data-moved-mark');
const { FOLDERS_FILE, outputFoldersOf } = require('./ai-output-folders');
const { HISTORY_FOLDER } = require('./storage-history');

// 資料（materials-main.js）・AI メモリ（ai-memory-files.js）・履歴ファイル（storage-history.js）・v2.2.2 までの AI の出力（受け入れのフォルダ）と、そこへ移す途中のコピーのフォルダ（data-ai-output.js の moveAiOutput）
const APP_FOLDERS = ['files', 'ai-memory', HISTORY_FOLDER, AI_OUTPUT_FOLDER, `${AI_OUTPUT_FOLDER}（コピー中）`];
const APP_FILES = [
  /^designs\.json(\..+)?$/i, // 保存データと、.bak・.tmp・読めなかった時の写し（storage.js）
  /^designs-not-loaded-.*\.json(\..+)?$/i, // 読み込まなかった保存データ（storage-rescue.js）
  /^writing-rules\.json(\..+)?$/i, // 追加ルール（mcp-writing-rules.js）
  /^output-folders\.json(\..+)?$/i, // AI の出力のフォルダの一覧（ai-output-folders.js）
];
// Windows などがフォルダに自動で作るファイル。混ざっている物に数えない
const isSystemFile = (name) => /^(desktop\.ini|thumbs\.db|\.ds_store)$/i.test(name);

const topOf = (rel) => rel.split(/[\\/]/)[0];
const keyOf = (name) => name.toLowerCase();
// 保存先ごとの印（使用中の印と「移動済み」の印）。ほかの保存先へコピーしない
const isMark = (rel) => isMarkFile(topOf(rel)) || topOf(rel) === MOVED_FILE;
// 保存先からの相対の名前 rel が、モックイメージメーカーのファイルか。outputs は出力フォルダの名前（小文字の Set）
function isAppRel(rel, outputs = null) {
  const top = topOf(rel);
  return APP_FOLDERS.some((n) => keyOf(n) === keyOf(top)) || APP_FILES.some((re) => re.test(top)) || isMark(rel) || (!!outputs && outputs.has(keyOf(top)));
}
// 保存先を移す時にコピーしないもの（利用者が置いたファイルと、保存先ごとの印）
const skipCopy = (rel, outputs = null) => !isAppRel(rel, outputs) || isMark(rel);
// AI の出力か（アプリの出力フォルダ・v2.2.2 までの「AI の出力」・フォルダの一覧）
const isOutputRel = (rel, outputs) => {
  const top = keyOf(topOf(rel));
  return outputs.has(top) || top === keyOf(AI_OUTPUT_FOLDER) || top === keyOf(FOLDERS_FILE);
};

// 保存先 dir の判定。戻り値 { outputs（出力フォルダの名前の配列）, isAppRel, skipCopy, isOutputRel }
async function appFilesOf(dir) {
  const names = await outputFoldersOf(dir);
  const outputs = new Set(names.map(keyOf));
  return {
    outputs: names,
    isAppRel: (rel) => isAppRel(rel, outputs),
    skipCopy: (rel) => skipCopy(rel, outputs),
    isOutputRel: (rel) => isOutputRel(rel, outputs),
  };
}

// 直下の名前のうち、アプリの物の名前（保存先ごとの印を除く）。skip はコピーしないもの
const appEntryNames = (names, skip) => names.filter((n) => !skip(n));

module.exports = { isAppRel, isSystemFile, skipCopy, appFilesOf, appEntryNames, topOf };
