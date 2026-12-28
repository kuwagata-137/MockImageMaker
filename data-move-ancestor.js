// data-move-ancestor.js — 今のデータの保存先を含むフォルダ（上のフォルダ）を選んで、データを移す時の処理（v2.2.3）
// 例: 「共有\業務\モックイメージメーカー」から「共有」へ移す。前のフォルダは残るので、1 段上へ移す時（data-move-up.js）と同じく、
//  - 移す前に、ほかのパソコンが前のフォルダを使っていないかを確かめる（使っている時は断る）
//  - 移した後に、前のフォルダに「移動済み」の印（data-moved-mark.js）を書く。ほかのパソコンは、次の起動で移した先への切り替えを案内される
//    （v2.2.2 のパソコンが読めるのは 1 段上の印だけ。2 段以上上へ移した時は、全部のパソコンを v2.2.3 に更新してもらう。data-move.js の keptNotice）
'use strict';

const path = require('path');
const L = require('./data-location');
const Moved = require('./data-moved-mark');
const { knownFilesOf } = require('./data-moved-files');
const { readStateFiles } = require('./storage-read');
const { hashOf } = require('./storage-rescue');
const { usedByOthers } = require('./data-move-up');
const { dropMissingOutputs } = require('./data-moved-outputs');
const { DataLocationError } = require('./data-move');

// target が current を含む上のフォルダか
const isAncestorMove = (current, target) => !L.samePath(current, target) && L.isInsidePath(target, current);

// 移す前の確かめ。ほかのパソコンが使っている時は断る。戻り値は、移す前のファイルの一覧（印に書く。後から追加されたファイルを見つけるため）。
// aiDir は、v2.2.2 で別に選んだ AI の出力の保存先（ない時は null）。ある時は、1 段上へ移す時（data-move-up.js）と同じく、
// 今の AI の出力の保存先に同じ中身がない出力を一覧から外す（外した出力は、後から追加された出力として、切り替えた後にコピーされる）
async function prepareAncestorMove(current, me, aiDir = null) {
  await assertNotUsed(current, me);
  const files = await knownFilesOf(current);
  return aiDir ? dropMissingOutputs({ from: current, to: aiDir, files }) : files;
}
// ほかのパソコンが current を使っている時は断る（コピーの前と、コピーの後に印を書く前の 2 回確かめる）
async function assertNotUsed(current, me) {
  const reason = await usedByOthers(current, me);
  if (reason) throw new DataLocationError('in_use', reason);
}

// 移した後に、前のフォルダに「移動済み」の印を書く。stateHash は、移した先の画面設計のデータから計算する
async function markMovedToAncestor({ current, target, me, files }) {
  const stateHash = await readStateFiles(target).then((s) => (s.source === 'broken' ? null : hashOf(s.text)), () => null);
  const to = path.relative(path.resolve(current), path.resolve(target)).split(path.sep).join('/');
  await Moved.writeMoved(current, { ...me, movedAt: undefined, stateHash, files, to });
}

module.exports = { isAncestorMove, prepareAncestorMove, assertNotUsed, markMovedToAncestor };
