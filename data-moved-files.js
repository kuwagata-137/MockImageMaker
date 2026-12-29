// data-moved-files.js — 1 段上のフォルダへ移した後に、前のフォルダへ追加・変更されたファイルを、移した先へコピーする（v2.2.2）
// v2.2.1 までのパソコンと、休止していたパソコンは、移した後も前のフォルダに資料・AI メモリ・AI の出力を書くことがある。
//  - 移した時のファイルの一覧（knownFilesOf）を「移動済み」の印に書き、今の一覧と違うものだけを対象にする
//    （移した先で利用者が削除したファイルを、元に戻さないため）。資料と履歴ファイル（v2.3.0）は、前のフォルダのデータを残す時に、移した先にないものを全部コピーする
//    （移した先で、参照されないため削除されていることがある。使わない物は、移した先の起動時の削除で消える）
//  - 移した先のファイルは上書きしない。中身が違うファイルはコピーせずに名前を返す（conflicts）
//  - 一時ファイルにコピーし、中身を照らし合わせてから名前を変える（途中で止まっても、書きかけのファイルを残さない）
// 画面設計のデータ（designs.json）は data-moved-follow.js、AI の出力は data-moved-outputs.js（ウィンドウを表示した後にコピーする）が扱う。
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const R = require('./ai-output-record');
const { skipCopy } = require('./data-app-files');

const STATE_FILES = /^designs\.json(\.(bak|tmp))?$/i;
const TEMP_FILES = /(^\.lock|\.tmp|\.copying)$/i; // 書き込み中の印と、書きかけのファイル
const isMaterial = (rel) => /^files[\\/]/i.test(rel);
const isHistory = (rel) => /^history[\\/]/i.test(rel);
const isTarget = (rel) => !STATE_FILES.test(rel) && !TEMP_FILES.test(path.basename(rel)) && path.basename(rel) !== R.RECORD_FILE;

const keyOf = (rel) => rel.split(path.sep).join('/');
// 今のファイルの一覧 { 相対の名前: '大きさ:更新日時' }。skip は一覧に入れないもの
async function knownFilesOf(dir, skip = skipCopy) {
  const files = await F.listFiles(dir, skip);
  return Object.fromEntries(files.filter((f) => isTarget(f.rel)).map((f) => [keyOf(f.rel), `${f.size}:${Math.round(f.mtimeMs)}`]));
}

const exists = (p) => fsp.lstat(p).then(() => true, (err) => { if (err.code === 'ENOENT') return false; throw err; });

// from を to へコピーする。移した先に to がない時だけ呼ぶ
async function copyChecked(from, to) {
  const tmp = `${to}.copying`;
  await fsp.mkdir(path.dirname(to), { recursive: true });
  try {
    await F.retryBusy(() => fsp.copyFile(from, tmp));
    if (!(await F.sameContent(from, tmp))) throw new Error(`${path.basename(from)} をコピーした後の中身が、元のファイルと違います`);
    await F.retryBusy(() => fsp.rename(tmp, to));
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

// AI の出力を入れる名前。同じ中身のファイルがすでにあれば same: true（やり直した時に、同じ出力を増やさない）
async function outputPlace(from, to) {
  const ext = path.extname(to);
  const base = to.slice(0, to.length - ext.length);
  for (let n = 1; ; n += 1) {
    const next = n === 1 ? to : `${base} (${n})${ext}`;
    if (!(await exists(next))) return { to: next, same: false };
    if (await F.sameContent(from, next)) return { to: next, same: true };
  }
}

// 戻り値 { copied: [コピーした相対の名前], conflicts: [中身が違うためコピーしなかった相対の名前] }。
// known は移した時の一覧、now は今の一覧（knownFilesOf。AI の出力を除いたもの）、allMaterials は、移した先にない資料と履歴ファイルを全部コピーするか
async function copyLateFiles({ from, to, known, now, allMaterials }) {
  const result = { copied: [], conflicts: [] };
  for (const [key, stamp] of Object.entries(now)) {
    const rel = key.split('/').join(path.sep);
    const late = known[key] !== stamp;
    if (!late && !(allMaterials && (isMaterial(rel) || isHistory(rel)))) continue;
    const src = path.join(from, rel);
    const dst = path.join(to, rel);
    if (await exists(dst)) { // 履歴ファイルは、名前が同じなら写しも同じ（名前が中身のハッシュ）
      if (late && !isHistory(rel) && !(await F.sameContent(src, dst))) result.conflicts.push(rel);
      continue;
    }
    await copyChecked(src, dst);
    result.copied.push(rel);
  }
  return result;
}

module.exports = { knownFilesOf, copyLateFiles, outputPlace, copyChecked, isMaterial, isHistory };
