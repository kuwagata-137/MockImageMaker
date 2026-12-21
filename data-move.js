// data-move.js — データの保存先の変更（移す・切り替える）と、再起動の後の元のフォルダの削除（2026-12-21・v2.1.0 の計画外の追加）
//  - checkTarget: 選んだフォルダから保存先を決める（中に designs.json があれば、そのフォルダ。なければ中に「モックイメージメーカー」を作る）
//  - moveData: 今のデータのフォルダを、保存先の隣の「〇〇（コピー中）」フォルダへコピーし、ファイルの数と大きさ・designs.json の中身を
//    照らし合わせてから、保存先の名前に変える。途中で止まったコピーは「（コピー中）」の名前のまま残るので、データのあるフォルダと判定しない
//    （次に移す時に作り直す。2026-12-21 の検査の指摘 A1）。途中で失敗したら、コピーを消して例外を投げる（指し先は書かない）
//  - finishCleanup: 再起動の後に、移す前のフォルダを削除する（今の保存先に designs.json がある時だけ）。
//    削除するのは、移す前のフォルダが既定の場所（<userData>/data）の時だけ。ほかの場所（ネットワークの共有フォルダ・ドライブ文字で開いた共有フォルダ・
//    別のドライブ）と、ほかのパソコンが使っているフォルダは残す（keepReason。質問 q210 の答えと検査の指摘 A2・N2。目的は C ドライブの空きを作ること）
// 指し先の読み書きは data-location.js、フォルダのコピーと削除は data-folder.js。
'use strict';

const fs = require('fs');
const path = require('path');
const fsp = fs.promises;
const L = require('./data-location');
const F = require('./data-folder');
const { STATE_FILE_NAME } = require('./storage');
const { IN_USE_FILE, readMark, otherUserOf } = require('./data-in-use');

class DataLocationError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const STAGING_SUFFIX = '（コピー中）';
const stagingOf = (to) => path.join(path.dirname(to), path.basename(to) + STAGING_SUFFIX);
const isStaging = (dir) => path.basename(path.normalize(dir).replace(/[\\/]+$/, '')).endsWith(STAGING_SUFFIX);
const hasState = (dir) => fs.existsSync(path.join(dir, STATE_FILE_NAME));
// コピーしないファイル（使っている印は、保存先ごとに作り直す）
const skipCopy = (rel) => rel === IN_USE_FILE;

// 保存先を決める。chosen は選んだフォルダ、useDefault は既定の場所に戻す時。戻り値 { target, hasData }。選べない時は DataLocationError
async function checkTarget({ current, chosen = null, useDefault = false, userData }) {
  let target = L.defaultDataDir(userData);
  if (!useDefault) {
    if (!chosen || !path.isAbsolute(chosen)) throw new DataLocationError('bad_folder', 'フォルダを選んでください。');
    if (isStaging(chosen)) throw new DataLocationError('bad_folder', `コピーの途中で止まったフォルダ（${chosen}）は選べません。その上のフォルダを選んでください。`);
    if (!(await F.isReachable(chosen))) throw new DataLocationError('unreachable', '選んだフォルダに接続できません。ネットワークの接続と、フォルダを開く権限を確認してください。');
    target = hasState(chosen) ? path.normalize(chosen) : path.join(chosen, L.DATA_FOLDER_NAME);
  }
  if (L.samePath(target, current)) throw new DataLocationError('same', '今のデータの保存先と同じフォルダです。');
  if (L.isInsidePath(current, target) || L.isInsidePath(target, current)) {
    throw new DataLocationError('nested', '今のデータの保存先の中のフォルダと、今のデータの保存先を含むフォルダは選べません。');
  }
  const hasData = hasState(target);
  if (!hasData && (await F.hasEntries(target))) {
    throw new DataLocationError('not_empty', `保存先のフォルダ（${target}）に、モックイメージメーカーのデータでないファイルがあります。別のフォルダを選んでください。`);
  }
  return { target, hasData };
}

// 名前の変更と空のフォルダの削除は、共有フォルダ（SMB）では、書いたばかりのファイルをウイルス対策ソフトや SMB の仕組みがつかんでいて、
// EPERM・EBUSY・EACCES で失敗することがある。待ちを延ばしながら、合わせて BUSY_LIMIT_MS（30 秒）までやり直す（検査の指摘 N3）
const BUSY_CODES = ['EPERM', 'EBUSY', 'EACCES'];
const timing = { BUSY_LIMIT_MS: 30000 };
async function retryBusy(fn) {
  const deadline = Date.now() + timing.BUSY_LIMIT_MS;
  for (let wait = 200; ; wait = Math.min(wait * 2, 3000)) {
    try {
      return await fn();
    } catch (err) {
      if (!BUSY_CODES.includes(err && err.code) || Date.now() + wait > deadline) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

async function verifyCopy(from, copy) {
  const [a, b] = await Promise.all([F.folderStats(from, skipCopy), F.folderStats(copy, skipCopy)]);
  if (a.files !== b.files || a.bytes !== b.bytes) throw new Error(`ファイルの数と大きさが合いません（元 ${a.files} 件・${a.bytes} バイト、コピー ${b.files} 件・${b.bytes} バイト）`);
  if (!hasState(from)) return;
  const [x, y] = await Promise.all([fsp.readFile(path.join(from, STATE_FILE_NAME)), fsp.readFile(path.join(copy, STATE_FILE_NAME))]);
  if (!x.equals(y)) throw new Error(`${STATE_FILE_NAME} の中身が合いません`);
}

// 移したコピーを片付ける（指し先を書けなかった時。先に「（コピー中）」の名前に戻し、消せずに残ってもデータのあるフォルダと判定させない）
async function discardCopy(dir) {
  const staging = stagingOf(dir);
  await fsp.rename(dir, staging).catch(() => {});
  await F.removeFolder(fs.existsSync(staging) ? staging : dir).catch((e) => console.warn('移したコピーを片付けられませんでした:', e));
}

// from（今のデータのフォルダ）を to（空か、まだないフォルダ）へコピーして照らし合わせる。戻り値 { files, bytes }
async function moveData({ from, to, onProgress }) {
  const staging = stagingOf(to);
  try {
    if (hasState(to)) throw new Error(`保存先のフォルダ（${to}）に、すでにデータがあります`);
    await F.removeFolder(staging); // 前に途中で止まったコピーは作り直す
    await fsp.mkdir(staging, { recursive: true });
    const copied = await F.copyFolder(from, staging, { skip: skipCopy, onProgress });
    await verifyCopy(from, staging);
    if (fs.existsSync(to)) await retryBusy(() => fsp.rmdir(to)); // checkTarget で空と確かめたフォルダ（中身があれば失敗する）
    await retryBusy(() => fsp.rename(staging, to));
    return copied;
  } catch (err) {
    console.warn('データを移せませんでした:', err);
    await F.removeFolder(staging).catch((e) => console.warn('コピーの途中のフォルダを片付けられませんでした（次に移す時に作り直します）:', e));
    throw new DataLocationError('copy_failed', `データを移せませんでした（${(err && err.message) || err}）。今のデータの保存先は変わっていません。`);
  }
}

// 移す前のフォルダを残す理由。'network'（ネットワークの共有フォルダ。ほかのパソコンも使う可能性がある）・
// 'notDefault'（既定の場所でない。ドライブ文字で開いた共有フォルダかもしれない）・'inUse'（ほかのパソコンの新しい印がある）・null（削除してよい）
async function keepReason(old, me, userData) {
  if (L.isNetworkPath(old)) return { reason: 'network' };
  if (!L.samePath(old, L.defaultDataDir(userData))) return { reason: 'notDefault' };
  const other = me ? otherUserOf(await readMark(old), me) : null;
  return other ? { reason: 'inUse', mark: other } : null;
}

// 残した時の通知文（再起動の後の最初の画面の帯に表示する。storage.js の startNotice）
function keptNotice(old, kept) {
  if (kept.reason === 'network') return `移す前のデータの保存先（${old}）のデータは、ほかのパソコンでも使う可能性があるため、削除せずに残しました。使わない時は、エクスプローラーで削除してください。`;
  if (kept.reason === 'notDefault') return `移す前のデータの保存先（${old}）のデータは、削除せずに残しました（削除するのは、既定の場所から移した時だけです）。使わない時は、エクスプローラーで削除してください。`;
  return `移す前のデータの保存先（${old}）は、${kept.mark.host} が使っているため、削除せずに残しました。`;
}

// 再起動の後に、移す前のフォルダ（指し先の cleanup）を削除する。今の保存先に designs.json がない時は、削除しない（次の起動でやり直す）。
// 既定の場所でないフォルダと、ほかのパソコンが使っているフォルダは残す。戻り値 { removed } か { kept, reason } か null（失敗は次の起動でやり直す）
async function finishCleanup({ userData, currentDir, me = null }) {
  const loc = L.readLocation(userData);
  if (!loc.cleanup) return null;
  const old = loc.cleanup;
  const keepPointer = () => L.writeLocation(userData, { dir: loc.dir, cleanup: null });
  if (L.isInsidePath(old, currentDir) || L.isInsidePath(currentDir, old)) { keepPointer(); return null; }
  const kept = await keepReason(old, me, userData);
  if (kept) { keepPointer(); return { kept: old, reason: kept.reason }; }
  if (!hasState(currentDir)) return null;
  try {
    await F.removeFolder(old);
  } catch (err) {
    console.warn('移す前のデータのフォルダを削除できませんでした（次の起動でやり直します）:', err);
    return null;
  }
  keepPointer();
  return { removed: old };
}

module.exports = { checkTarget, moveData, discardCopy, finishCleanup, keepReason, keptNotice, stagingOf, retryBusy, timing, STAGING_SUFFIX, DataLocationError };
