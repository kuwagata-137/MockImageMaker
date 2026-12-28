// ai-output-move.js — AI の出力のファイルを、上書きせずに置く・移す（v2.2.2）
// Windows の名前の変更（rename）は、同じ名前のファイルがあると上書きする。名前の空きを確かめてから移しても、その間に、同じ保存先を使う
// ほかのパソコンがファイルを作ると失うので、同じ名前がある時に必ず失敗する方法（ハードリンク。使えない保存先では、新しいファイルへのコピー）で置く
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const N = require('./ai-output-names');

// src と同じ中身を、dst の名前で置く。同じ名前のファイルがあれば EEXIST
async function placeNew(src, dst) {
  try {
    await fsp.link(src, dst);
  } catch (err) {
    if (err.code === 'EEXIST') throw err;
    await copyNew(src, dst);
  }
}
async function copyNew(src, dst) {
  const handle = await fsp.open(dst, 'wx'); // 自分で作ったファイルだけを、失敗した時に削除する
  await handle.close();
  try {
    await fsp.copyFile(src, dst);
    if (!(await F.sameContent(src, dst))) throw new Error('コピーした後の中身が、元のファイルと違います');
    const { atimeMs, mtimeMs } = await fsp.stat(src);
    await fsp.utimes(dst, atimeMs / 1000, mtimeMs / 1000); // 秒の数値で渡すと、1 ミリ秒より細かい部分も保つ（保存先の変更で、更新日時を比べるため）
  } catch (err) {
    await fsp.unlink(dst).catch(() => {});
    throw err;
  }
}

// file を to へ移す。同じ名前のファイルがあれば EEXIST。移せない時は、元のファイルを残して例外。limitMs は、開かれているファイルを待つ時間
async function moveNew(file, to, limitMs) {
  await F.retryBusy(() => fsp.rename(file, file), limitMs); // ほかのアプリが開いているファイルは、ここで失敗する（リンクは、開かれていても作れる）
  await placeNew(file, to);
  try {
    await F.retryBusy(() => fsp.unlink(file), limitMs);
  } catch (err) {
    if (err.code === 'ENOENT') return; // 同時に整理したほかのパソコンが、先に移した
    if (await fsp.stat(file).then(() => true, () => false)) await fsp.unlink(to).catch(() => {});
    throw err;
  }
}

// file を、フォルダ dir の name か、番号を付けた名前へ移す。戻り値は付けた名前
async function moveUnderFreeName({ file, dir, name, limitMs }) {
  for (let n = 1; ; n += 1) {
    const candidate = N.numberedName(name, n);
    try {
      await moveNew(file, path.join(dir, candidate), limitMs);
      return candidate;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

module.exports = { placeNew, moveNew, moveUnderFreeName };
