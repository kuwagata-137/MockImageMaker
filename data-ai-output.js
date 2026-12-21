// data-ai-output.js — AI の出力のフォルダ（export_design などで AI が書くファイルの保存先）とデータの保存先（2026-12-21・v2.1.0 の計画外の追加）
// ユーザーの言葉（2026-12-21）「ここにデータ入れるんじゃねーよって話なんだけど」。C ドライブを圧迫していたのは、ドキュメントの AI の出力のフォルダだった。
//  - データの保存先が既定の場所の時は、今までどおり ドキュメント\モックイメージメーカー\AI の出力 に書く
//  - データの保存先が既定の場所でない時は、<データの保存先>\AI の出力 に書く（データと一緒に移る）
//  - moveAiOutput: 既定の場所でない保存先へ移した後に、ドキュメントに残った AI の出力を <データの保存先>\AI の出力 へ移す
//    （「（コピー中）」のフォルダへコピーし、数と大きさを照らし合わせてから入れる。同じ名前のファイルは「名前 (2).拡張子」にする。最後に元を削除する）
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const fsp = fs.promises;
const L = require('./data-location');
const F = require('./data-folder');

const AI_OUTPUT_FOLDER = 'AI の出力';
const documentsAiDir = (documentsDir) => path.join(documentsDir, 'モックイメージメーカー', AI_OUTPUT_FOLDER);
// データの保存先 dataDir の時の、AI の出力のフォルダ
function aiOutputDirOf({ userData, dataDir, documentsDir }) {
  return L.samePath(dataDir, L.defaultDataDir(userData)) ? documentsAiDir(documentsDir) : path.join(dataDir, AI_OUTPUT_FOLDER);
}
// データのフォルダの中の相対の名前 rel が、AI の出力のフォルダの中か
const isAiRel = (rel) => rel === AI_OUTPUT_FOLDER || rel.startsWith(AI_OUTPUT_FOLDER + path.sep);
// フォルダの実際の場所（ジャンクション・シンボリックリンク・割り当てたドライブを解決した道。fs.promises.realpath は realpath.native と同じ）。
// まだないフォルダは、あるフォルダまで上って解決し、残りの名前を付け直す。解決できない時は文字のまま
async function realPathOf(p) {
  const rest = [];
  for (let dir = path.resolve(p); ; dir = path.dirname(dir)) {
    try {
      return path.join(await fsp.realpath(dir), ...rest.reverse());
    } catch (_) {
      if (path.dirname(dir) === dir) return path.resolve(p);
      rest.push(path.basename(dir));
    }
  }
}
// 2 つのフォルダが同じか、一方がもう一方の中にあるか（文字と、実際の場所の両方で比べる）。重なる時は、AI の出力を移さない・削除しない
// （データの保存先を ドキュメント\モックイメージメーカー にすると、2 つの AI の出力のフォルダが同じになる。検査の指摘 A1。
// 別の道〔ジャンクション・割り当てたドライブ・ドキュメントのリダイレクト〕で同じフォルダを指す時も見分ける。検査の指摘 N-C1）
async function foldersOverlap(a, b) {
  const overlap = (x, y) => L.isInsidePath(x, y) || L.isInsidePath(y, x);
  if (overlap(a, b)) return true;
  const [ra, rb] = await Promise.all([realPathOf(a), realPathOf(b)]);
  return overlap(ra, rb);
}
// 削除前の最終確認: a に名前のぶつからない一時ファイルを書き、b の同じ名前の場所に見えたら、a と b は同じフォルダ（検査の指摘 N-C1。
// 実際の場所を解決できない別の道でも見分ける）。一時ファイルは必ず削除する。
// 結果は 'same'（同じフォルダ）・'different'（別のフォルダ）・'unwritable'（a に一時ファイルを書けない）。
// maybeSameFolder は 'different' の時だけ false（書けない時は、同じフォルダでないと確かめられないので true。削除しない側に倒す）
async function sameFolderCheck(a, b) {
  const name = `.mim-same-folder-check-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const probe = path.join(a, name);
  try {
    await fsp.writeFile(probe, '', { flag: 'wx' });
  } catch (_) {
    return 'unwritable';
  }
  try {
    return await fsp.stat(path.join(b, name)).then(() => 'same', () => 'different');
  } finally {
    await F.retryBusy(() => fsp.unlink(probe)).catch((err) => console.warn('確かめの一時ファイルを削除できませんでした:', probe, err));
  }
}
const maybeSameFolder = async (a, b) => (await sameFolderCheck(a, b)) !== 'different';
const SAME_FOLDER_MESSAGE = '移す元と移す先が、同じフォルダか、一方がもう一方の中にあります。何も削除していません';
// 移す先 to と移す元 from が別のフォルダだと確かめる。同じ時と、to に書き込めない時は、原因を分けた例外を投げる（どちらも何も削除しない。検査の指摘 B-C1）
async function assertDifferentFolder(to, from) {
  const r = await sameFolderCheck(to, from);
  if (r === 'unwritable') throw new Error(`移す先のフォルダ（${to}）に書き込めません。何も削除していません`);
  if (r === 'same') throw new Error(SAME_FOLDER_MESSAGE);
}

// 同じ名前があれば「名前 (2).拡張子」「名前 (3).拡張子」…（automation.js の writeUnique と同じ付け方）
function uniqueName(dir, name) {
  if (!fs.existsSync(path.join(dir, name))) return name;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let n = 2; ; n += 1) {
    const next = `${base} (${n})${ext}`;
    if (!fs.existsSync(path.join(dir, next))) return next;
  }
}

// from（ドキュメントの AI の出力）を to（<データの保存先>\AI の出力）へ移す。戻り値 { files, bytes, removed }。
// 照らし合わせまでに失敗したら「（コピー中）」を消して例外（元はそのまま）。元の削除に失敗した時は removed: false。
// 共有フォルダの名前の変更は、つかまれて失敗することがあるので retryBusy でやり直す。前に途中で失敗して入れ終わったファイル
// （to に同じ名前で中身〔バイト〕も同じファイルがある）は、入れ直さずにコピーを削除する（「(2)」の複製を作らない。検査の指摘 B1）。
// 同じ名前で中身が違うファイルは、今までどおり「名前 (2)」で入れる（大きさだけで同じとみなすと、元のファイルを失うため）
async function moveAiOutput({ from, to, onProgress }) {
  if (await foldersOverlap(from, to)) throw new Error(SAME_FOLDER_MESSAGE);
  await fsp.mkdir(to, { recursive: true });
  await assertDifferentFolder(to, from);
  const staging = to + '（コピー中）';
  try {
    await F.removeFolder(staging);
    const copied = await F.copyFolder(from, staging, { onProgress });
    const [a, b] = await Promise.all([F.folderStats(from), F.folderStats(staging)]);
    if (a.files !== b.files || a.bytes !== b.bytes) throw new Error(`ファイルの数と大きさが合いません（元 ${a.files} 件・${a.bytes} バイト、コピー ${b.files} 件・${b.bytes} バイト）`);
    await fsp.mkdir(to, { recursive: true });
    for (const name of await fsp.readdir(staging)) {
      const src = path.join(staging, name);
      if (await F.sameContent(src, path.join(to, name))) await F.retryBusy(() => fsp.unlink(src));
      else await F.retryBusy(() => fsp.rename(src, path.join(to, uniqueName(to, name))));
    }
    await F.retryBusy(() => fsp.rmdir(staging));
    await assertDifferentFolder(to, from); // 元を削除する前の最終確認
    const removed = await F.removeFolder(from).then(() => true, (err) => { console.warn('ドキュメントの AI の出力を削除できませんでした:', err); return false; });
    return { ...copied, removed };
  } catch (err) {
    await F.removeFolder(staging).catch(() => {});
    throw err;
  }
}

module.exports = { AI_OUTPUT_FOLDER, documentsAiDir, aiOutputDirOf, isAiRel, foldersOverlap, maybeSameFolder, moveAiOutput };
