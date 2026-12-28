// storage-own-copy.js — この起動の間に残した「保存できなかった変更のコピー」（storage-rescue.js）の管理（v2.2.2 に storage.js から分けた）
//  - 終了の時（storage.js の flushRescue）と、データが移動済みか、見つからないために保存しなかった時（refuseMoved・refuseGone）に、同じ 1 つのコピーを書き直す
//  - 全部の変更を保存できた後に、コピーを削除する
'use strict';

const { writeRescue, removeCopy } = require('./storage-rescue');
const { goneHead, SWITCH_STEPS } = require('./storage-folder-gone');

// dataHashes() はデータの保存先のデータのハッシュの並び、loadedFile() は起動の時に読み込んだコピーの場所か null
function createOwnCopy({ userData, dir, dataHashes, loadedFile }) {
  let own = null; // { file, json }
  // 戻り値はコピーの場所か null（残せなかった）
  async function keep(json) {
    if (own && own.json === json) return own.file;
    try {
      own = { file: await writeRescue(userData, { dir, json, dataHashes: dataHashes(), loadedFile: own ? own.file : loadedFile() }), json };
      return own.file;
    } catch (err) {
      console.warn('保存できなかった変更のコピーを残せませんでした:', err);
      return null;
    }
  }
  async function remove() {
    if (!own) return;
    const { file } = own;
    own = null;
    await removeCopy(file);
  }
  return { keep, remove };
}

const keptText = (kept) => (kept ? '変更は、このパソコンにコピーを残しました。' : '変更のコピーを、このパソコンに残せませんでした。先に、変更した画面設計を HTML で出力してください。');

// ほかのパソコンがデータを 1 段上のフォルダ target へ移した後の、保存の失敗。kept は残したコピーの場所か null
function movedError(dir, target, kept) {
  return Object.assign(new Error(`データの保存先（${dir}）のデータは、${target} へ移動済みのため、保存していません。${keptText(kept)}`
    + 'モックイメージメーカーを再起動すると、移した先のデータの保存先に切り替えられます。'), { moved: true });
}

// 一度使ったデータの保存先が見つからない時の、保存の失敗（moved は、ページがこの文だけを表示する印）
function goneError(dir, { isDefaultDir, kept }) {
  const next = isDefaultDir
    ? (kept ? 'モックイメージメーカーを再起動すると、コピーから読み込めます。' : '')
    : SWITCH_STEPS;
  return Object.assign(new Error(`${goneHead(dir)}${keptText(kept)}フォルダを元の場所に戻すと、自動で保存します。${next}`), { moved: true });
}

module.exports = { createOwnCopy, movedError, goneError };
