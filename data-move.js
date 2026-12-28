// data-move.js — データの保存先の変更（移す・切り替える）と、再起動の後の元のフォルダの削除（2026-12-21・v2.1.0 の計画外の追加）
//  - checkTarget: 選んだフォルダから保存先を決める（designs.json があるフォルダと、空のフォルダは、そのフォルダ。
//    ほかのファイルがあるフォルダと、入れ替えられない空のフォルダは、中に「モックイメージメーカー」を作る。v2.2.2）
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
const { canReplaceEmptyFolder } = require('./data-folder-replace');
const { STATE_FILE_NAME } = require('./storage');
const { otherUsers } = require('./data-in-use');
const { readMoved } = require('./data-moved-mark');
const { isAppRel, skipCopy } = require('./data-app-files'); // コピーと削除は、アプリのファイルだけを対象にする（v2.2.2）
const { AI_OUTPUT_FOLDER, isAiRel, foldersOverlap, maybeSameFolder } = require('./data-ai-output');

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

// 選んだフォルダ chosen をそのまま保存先にするか（v2.2.2）。データのあるフォルダと、moveData で入れ替えられる空のフォルダは true。
// 今の保存先の中のフォルダは、この後で断るので、入れ替えを試さない
async function usesChosenFolder(chosen, current) {
  if (hasState(chosen)) return true;
  if (L.isInsidePath(current, chosen) || (await F.hasEntries(chosen))) return false;
  return canReplaceEmptyFolder(chosen);
}

// 保存先を決める。chosen は選んだフォルダ、useDefault は既定の場所に戻す時。戻り値 { target, hasData }。選べない時は DataLocationError
// aiDir は、データの保存先と別に選んだ AI の出力のフォルダ（ない時は null。v2.2.2）
async function checkTarget({ current, chosen = null, useDefault = false, userData, aiDir = null }) {
  let target = L.defaultDataDir(userData);
  if (!useDefault) {
    if (!chosen || !path.isAbsolute(chosen)) throw new DataLocationError('bad_folder', 'フォルダを選んでください。');
    if (isStaging(chosen)) throw new DataLocationError('bad_folder', `コピーの途中で止まったフォルダ（${chosen}）は選べません。その上のフォルダを選んでください。`);
    if (!(await F.isReachable(chosen))) throw new DataLocationError('unreachable', '選んだフォルダに接続できません。ネットワークの接続と、フォルダを開く権限を確認してください。');
    target = (await usesChosenFolder(chosen, current)) ? path.normalize(chosen) : path.join(chosen, L.DATA_FOLDER_NAME);
  }
  if (L.samePath(target, current)) throw new DataLocationError('same', '今のデータの保存先と同じフォルダです。');
  // 「〇〇\モックイメージメーカー」から、すでにデータがある「〇〇」への切り替えは許す（1 段上へ移した後と同じ配置。data-move-up.js の案内）
  const isUpperData = hasState(target) && path.basename(path.resolve(current)) === L.DATA_FOLDER_NAME && L.samePath(path.dirname(path.resolve(current)), target);
  if (!isUpperData && (L.isInsidePath(current, target) || L.isInsidePath(target, current))) {
    throw new DataLocationError('nested', '今のデータの保存先の中のフォルダと、今のデータの保存先を含むフォルダは選べません。');
  }
  if (aiDir && L.isInsidePath(aiDir, target)) throw new DataLocationError('nested', 'AI の出力の保存先の中のフォルダは選べません。');
  const hasData = hasState(target);
  const moved = hasData ? await readMoved(target) : null; // 1 段上へ移した後の、前のフォルダ（data-move-up.js）
  if (moved && hasState(moved.target)) throw new DataLocationError('moved', `選んだフォルダのデータは、${moved.target} へ移動済みです。移動先のフォルダを選んでください。`);
  if (!hasData && (await F.hasEntries(target))) {
    throw new DataLocationError('not_empty', `保存先のフォルダ（${target}）に、モックイメージメーカーのデータでないファイルがあります。別のフォルダを選んでください。`);
  }
  return { target, hasData };
}

// 名前の変更と空のフォルダの削除のやり直し（共有フォルダの EPERM・EBUSY。検査の指摘 N3）は data-folder.js の retryBusy
const { retryBusy, timing } = F;

async function verifyCopy(from, copy, skip = skipCopy) {
  const [a, b] = await Promise.all([F.folderStats(from, skip), F.folderStats(copy, skip)]);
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

// from（今のデータのフォルダ）を to（空か、まだないフォルダ）へコピーして照らし合わせる。戻り値 { files, bytes }。
// aiFrom はドキュメントの AI の出力のフォルダ（既定の場所から移す時。to の中の「AI の出力」へ一緒にコピーする）。
// skipAi は、データのフォルダの中の「AI の出力」をコピーしない時（既定の場所へ戻す時。既定の場所の AI の出力はドキュメントに書くため）
async function moveData({ from, to, onProgress, aiFrom = null, skipAi = false }) {
  const staging = stagingOf(to);
  const skipData = aiFrom || skipAi ? (rel) => skipCopy(rel) || isAiRel(rel) : skipCopy;
  try {
    if (hasState(to)) throw new Error(`保存先のフォルダ（${to}）に、すでにデータがあります`);
    await F.removeFolder(staging); // 前に途中で止まったコピーは作り直す
    await fsp.mkdir(staging, { recursive: true });
    const [a, b] = await Promise.all([F.folderStats(from, skipData), aiFrom ? F.folderStats(aiFrom) : { files: 0, bytes: 0 }]);
    const sum = { files: a.files + b.files, bytes: a.bytes + b.bytes };
    const progress = (base) => (p) => { if (onProgress) onProgress({ done: base.files + p.done, total: sum.files, bytes: base.bytes + p.bytes, totalBytes: sum.bytes }); };
    await F.copyFolder(from, staging, { skip: skipData, onProgress: progress({ files: 0, bytes: 0 }) });
    if (aiFrom) await F.copyFolder(aiFrom, path.join(staging, AI_OUTPUT_FOLDER), { onProgress: progress(a) });
    await verifyCopy(from, staging, skipData);
    if (aiFrom) await verifyCopy(aiFrom, path.join(staging, AI_OUTPUT_FOLDER), () => false);
    const copied = sum;
    if (fs.existsSync(to)) await retryBusy(() => fsp.rmdir(to)); // checkTarget で空と確かめたフォルダ（中身があれば失敗する）
    await retryBusy(() => fsp.rename(staging, to));
    return copied;
  } catch (err) {
    console.warn('データを移せませんでした:', err);
    await F.removeFolder(staging).catch((e) => console.warn('コピーの途中のフォルダを片付けられませんでした（次に移す時に作り直します）:', e));
    throw new DataLocationError('copy_failed', `データを移せませんでした（${F.fileErrorText(err)}）。今のデータの保存先は変わっていません。`);
  }
}

// 移す前のフォルダを残す理由。'movedUp'（1 段上のフォルダへ移した。ほかのパソコンの切り替えが終わるまで残す）・'network'（ネットワークの共有フォルダ。ほかのパソコンも使う可能性がある）・
// 'notDefault'（既定の場所でない。ドライブ文字で開いた共有フォルダかもしれない）・'inUse'（ほかのパソコンの新しい印がある）・
// 'unchecked'（印を読めず、使用中かを確認できない）・null（削除してよい）
async function keepReason(old, me, userData) {
  const moved = await readMoved(old).catch(() => undefined); // undefined は、読めない時
  if (moved) return { reason: 'movedUp' };
  if (L.isNetworkPath(old)) return { reason: 'network' };
  if (!L.samePath(old, L.defaultDataDir(userData))) return { reason: 'notDefault' };
  const others = me ? await otherUsers(old, me, { strict: true }).catch(() => undefined) : [];
  if (moved === undefined || !others) return { reason: 'unchecked' };
  return others.length ? { reason: 'inUse', mark: others[0] } : null;
}

// 残した時の通知文（再起動の後の最初の画面の帯に表示する。storage.js の startNotice）
function keptNotice(old, kept) {
  if (kept.reason === 'movedUp') return `データを 1 段上のフォルダへ移しました。前のフォルダ（${old}）は、削除せずに残しています。同じ保存先を使う全部のパソコンを v2.2.2 に更新し、保存先の切り替えが終わった後に、エクスプローラーで削除してください。`
    + (kept.aiDir ? `前のフォルダの「AI の出力」は、移していません。使う出力ファイルが、今の AI の出力の保存先（${kept.aiDir}）にあることを確認してから、削除してください。` : '');
  if (kept.reason === 'network') return `移す前のデータの保存先（${old}）のデータは、ほかのパソコンでも使う可能性があるため、削除せずに残しました。使わない時は、エクスプローラーで削除してください。`;
  if (kept.reason === 'notDefault') return `移す前のデータの保存先（${old}）のデータは、削除せずに残しました（削除するのは、既定の場所から移した時だけです）。使わない時は、エクスプローラーで削除してください。`;
  if (kept.reason === 'unchecked') return `移す前のデータの保存先（${old}）は、ほかのパソコンが使用中かを確認できないため、削除せずに残しました。次に起動した時に、もう一度確認します。`;
  return `移す前のデータの保存先（${old}）は、${kept.mark.host} が使っているため、削除せずに残しました。`;
}

// フォルダ dir の中の、アプリのファイルだけを削除する。ほかのファイルがなければ、フォルダも削除する（v2.2.2）
async function removeAppFiles(dir) {
  for (const f of await F.listFiles(dir, (rel) => !isAppRel(rel))) await fsp.unlink(path.join(dir, f.rel));
  await F.removeEmptyFolders(dir);
}

// 再起動の後に、移す前のフォルダ（指し先の cleanup）を削除する。今の保存先に designs.json がない時は、削除しない（次の起動でやり直す）。
// 既定の場所でないフォルダと、ほかのパソコンが使っているフォルダは残す。戻り値 { removed } か { kept, reason } か null（失敗は次の起動でやり直す）
async function finishCleanup({ userData, currentDir, me = null }) {
  const loc = L.readLocation(userData);
  if (!loc.cleanup && !loc.cleanupAi) return null;
  const old = loc.cleanup;
  const keepPointer = (cleanupAi = null) => L.writeLocation(userData, { dir: loc.dir, cleanup: null, cleanupAi });
  if (!old) return removeAiLeft(loc, keepPointer, currentDir);
  if (L.isInsidePath(old, currentDir) || L.isInsidePath(currentDir, old)) { keepPointer(); return null; }
  const kept = await keepReason(old, me, userData);
  if (kept && kept.reason === 'unchecked') return null;
  if (kept) { keepPointer(); return { kept: old, reason: kept.reason }; }
  if (!hasState(currentDir)) return null;
  try {
    await removeAppFiles(old);
  } catch (err) {
    console.warn('移す前のデータのフォルダを削除できませんでした（次の起動でやり直します）:', err);
    return null;
  }
  if (loc.cleanupAi) return { removed: old, ...(await removeAiLeft(loc, keepPointer, currentDir)) };
  keepPointer();
  return { removed: old };
}

// 移す前の、ドキュメントの AI の出力のフォルダ（指し先の cleanupAi）から、複製して照らし合わせたファイル（今の保存先の AI の出力に、
// 同じ名前で中身〔バイト〕も同じファイルがあるもの）だけを削除する。照らし合わせの後に AI が書いたファイルは残し、ウィンドウ「データの保存先」の
// ［AI の出力を保存先へ移す…］で移せるようにする（検査の指摘 B2）。cleanupAi と今の保存先が重なる時は、何も削除しない（検査の指摘 A1）。
// 失敗したら次の起動でやり直す
async function removeAiLeft(loc, keepPointer, currentDir) {
  if (!hasState(currentDir)) return null;
  const copyDir = path.join(currentDir, AI_OUTPUT_FOLDER);
  // 削除前の最終確認: 別の道（ジャンクション・割り当てたドライブ）で同じフォルダを指す時は、ファイルが自分自身と照らし合って全部消えるので、何も削除しない（検査の指摘 N-C1）
  if ((await foldersOverlap(loc.cleanupAi, currentDir)) || (await maybeSameFolder(copyDir, loc.cleanupAi))) { keepPointer(); return { aiRemoved: null }; }
  let r;
  try {
    r = await F.removeCopiedFiles(loc.cleanupAi, copyDir);
  } catch (err) {
    console.warn('移す前の AI の出力のフォルダを削除できませんでした（次の起動でやり直します）:', err);
    keepPointer(loc.cleanupAi);
    return { aiRemoved: null };
  }
  keepPointer();
  return r.left ? { aiRemoved: null, aiLeft: r.left } : { aiRemoved: loc.cleanupAi };
}

module.exports = { checkTarget, moveData, verifyCopy, discardCopy, finishCleanup, keepReason, keptNotice, stagingOf, retryBusy, timing, STAGING_SUFFIX, DataLocationError };
