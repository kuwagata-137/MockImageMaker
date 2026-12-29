// data-move.js — データの保存先の変更（移す・切り替える）と、再起動の後の元のフォルダの削除（2026-12-21・v2.1.0 の計画外の追加）
//  - checkTarget: 選んだフォルダを、そのまま保存先にする（v2.2.3。ユーザー指示 2026-12-28「保存先のディレクトリとして『モックイメージメーカー』ってディレクトリ作るのやめてほしい」。
//    v2.2.2 までは、ほかのファイルがあるフォルダの中に「モックイメージメーカー」を作っていた）。designs.json がない時は、ほかのファイルがあっても、そのフォルダへデータを移す。
//    ほかのファイルは動かさず、消さない。アプリのファイルと同じ名前の物がある時は、上書きせずに断る。今のデータの保存先を含むフォルダも選べる（データの保存先の中のフォルダは選べない）
//  - moveData: 今のデータのフォルダのアプリのファイル（data-app-files.js）を、コピーのフォルダ（「〇〇（コピー中）」）へコピーし、ファイルの数と大きさ・designs.json と履歴ファイルの中身を
//    照らし合わせてから、保存先に入れる。保存先がない・入れ替えられる空のフォルダの時は、隣のコピーのフォルダの名前を保存先の名前に変える。
//    ほかの時は、保存先の中にコピーのフォルダを作り、1 つずつ保存先へ移す（designs.json を最後に移す）。
//    途中で止まったコピーは、データのあるフォルダと判定しない（次に移す時に作り直す。2026-12-21 の検査の指摘 A1）。途中で失敗したら、コピーを消して例外を投げる（指し先は書かない）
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
const { HISTORY_FOLDER } = require('./storage-history');
const { otherUsers } = require('./data-in-use');
const { readMoved } = require('./data-moved-mark');
const { appFilesOf, isSystemFile } = require('./data-app-files'); // コピーと削除は、アプリのファイルだけを対象にする（v2.2.2）
const { AI_OUTPUT_FOLDER, foldersOverlap, maybeSameFolder } = require('./data-ai-output');

class DataLocationError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const STAGING_SUFFIX = '（コピー中）';
const stagingOf = (to) => path.join(path.dirname(to), path.basename(to) + STAGING_SUFFIX);
const INNER_STAGING = `モックイメージメーカーのデータ${STAGING_SUFFIX}`; // ほかのファイルがある保存先へ移す時の、保存先の中のコピーのフォルダ（v2.2.3）
const NAMES_SHOWN = 5;
const listNames = (names) => names.slice(0, NAMES_SHOWN).join('、') + (names.length > NAMES_SHOWN ? ` ほか ${names.length - NAMES_SHOWN} 件` : '');
const readNames = (dir) => fsp.readdir(dir).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
// コピーしないもの。outputs は、AI の出力（アプリの出力フォルダと「AI の出力」）をコピーしない時に true
async function skipOf(from, outputs) {
  const app = await appFilesOf(from);
  return outputs ? (rel) => app.skipCopy(rel) || app.isOutputRel(rel) : app.skipCopy;
}
// 保存先 to に、移す物（names）と同じ名前の物があれば、断る
async function assertNoSameNames(to, names) {
  const keys = new Set(names.map((n) => n.toLowerCase()));
  const same = (await readNames(to)).filter((n) => keys.has(n.toLowerCase()));
  if (same.length) {
    throw new DataLocationError('same_names', `保存先のフォルダ（${to}）に、モックイメージメーカーのファイルと同じ名前のファイルかフォルダがあるため、データを移せません（${listNames(same)}）。`
      + '別のフォルダを選ぶか、同じ名前の物を別のフォルダへ移してから、もう一度選んでください。');
  }
}
// 移す物の名前（from の直下のうち、コピーする物。aiFrom がある時は「AI の出力」も）
async function namesToMove(from, skip, aiFrom) {
  return [...(await readNames(from)).filter((n) => !skip(n)), ...(aiFrom ? [AI_OUTPUT_FOLDER] : [])];
}
const isStaging = (dir) => path.basename(path.normalize(dir).replace(/[\\/]+$/, '')).endsWith(STAGING_SUFFIX);
const hasState = (dir) => fs.existsSync(path.join(dir, STATE_FILE_NAME));

// moveData で、保存先を隣のコピーのフォルダと入れ替えるか（保存先がない時と、入れ替えられる空のフォルダの時）
async function replacesFolder(to) {
  if (!fs.existsSync(to)) return true;
  return !(await F.hasEntries(to)) && canReplaceEmptyFolder(to);
}

// 保存先を決める。chosen は選んだフォルダ、useDefault は既定の場所に戻す時。戻り値 { target, hasData, hasOthers }（hasOthers は、ほかのファイルがある時）。
// 選べない時は DataLocationError。aiDir は、データの保存先と別に選んだ AI の出力のフォルダ（ない時は null。v2.2.2）。
// aiFrom は、一緒に移すドキュメントの AI の出力（「AI の出力」の名前で入れる。ない時は null）
async function checkTarget({ current, chosen = null, useDefault = false, userData, aiDir = null, aiFrom = null }) {
  let target = L.defaultDataDir(userData);
  if (!useDefault) {
    if (!chosen || !path.isAbsolute(chosen)) throw new DataLocationError('bad_folder', 'フォルダを選んでください。');
    if (isStaging(chosen)) throw new DataLocationError('bad_folder', `コピーの途中で止まったフォルダ（${chosen}）は選べません。その上のフォルダを選んでください。`);
    if (!(await F.isReachable(chosen))) throw new DataLocationError('unreachable', '選んだフォルダに接続できません。ネットワークの接続と、フォルダを開く権限を確認してください。');
    target = path.normalize(chosen);
  }
  if (L.samePath(target, current)) throw new DataLocationError('same', '今のデータの保存先と同じフォルダです。');
  if (L.isInsidePath(current, target)) throw new DataLocationError('nested', '今のデータの保存先の中のフォルダは選べません。');
  // 今のデータの保存先を含むフォルダ（例: 「〇〇\モックイメージメーカー」から「〇〇」）は選べる（v2.2.3。アプリのファイルだけを移すため）。
  // 既定の場所を含むフォルダ（アプリの設定のフォルダとその上）は選べない
  if (!useDefault && L.isInsidePath(target, userData)) throw new DataLocationError('nested', 'モックイメージメーカーの設定のフォルダを含むフォルダは選べません。');
  if (aiDir && L.isInsidePath(aiDir, target)) throw new DataLocationError('nested', 'AI の出力の保存先の中のフォルダは選べません。');
  const hasData = hasState(target);
  const moved = hasData ? await readMoved(target) : null; // 1 段上へ移した後の、前のフォルダ（data-move-up.js）
  if (moved && hasState(moved.target)) throw new DataLocationError('moved', `選んだフォルダのデータは、${moved.target} へ移動済みです。移動先のフォルダを選んでください。`);
  if (hasData) return { target, hasData };
  const skip = await skipOf(current, useDefault || !!aiDir);
  await assertNoSameNames(target, await namesToMove(current, skip, aiFrom));
  const hasOthers = (await readNames(target)).some((n) => !isSystemFile(n));
  return { target, hasData, hasOthers };
}

// 名前の変更と空のフォルダの削除のやり直し（共有フォルダの EPERM・EBUSY。検査の指摘 N3）は data-folder.js の retryBusy
const { retryBusy, timing } = F;

async function verifyCopy(from, copy, skip) {
  const [a, b] = await Promise.all([F.folderStats(from, skip), F.folderStats(copy, skip)]);
  if (a.files !== b.files || a.bytes !== b.bytes) throw new Error(`ファイルの数と大きさが合いません（元 ${a.files} 件・${a.bytes} バイト、コピー ${b.files} 件・${b.bytes} バイト）`);
  if (!hasState(from)) return;
  const [x, y] = await Promise.all([fsp.readFile(path.join(from, STATE_FILE_NAME)), fsp.readFile(path.join(copy, STATE_FILE_NAME))]);
  if (!x.equals(y)) throw new Error(`${STATE_FILE_NAME} の中身が合いません`);
  await verifyHistoryCopy(path.join(from, HISTORY_FOLDER), path.join(copy, HISTORY_FOLDER));
}
// 履歴ファイルの中身を 1 件ずつ照合する（designs.json には参照しか残らず、壊れたコピーからは履歴を復元できないため。v2.3.0）
async function verifyHistoryCopy(from, copy) {
  await F.eachLimit(await F.listFiles(from), async ({ rel }) => {
    if (!(await F.sameContent(path.join(from, rel), path.join(copy, rel)))) throw new Error(`履歴ファイル ${rel} の中身が合いません`);
  });
}

// 移したコピーを片付ける（指し先を書けなかった時。先に「（コピー中）」の名前に戻し、消せずに残ってもデータのあるフォルダと判定させない）。
// entries は、ほかのファイルがある保存先へ 1 つずつ移した物の名前（moveData の戻り値。ある時は、その物だけを designs.json から削除する）
async function discardCopy(dir, entries = null) {
  if (entries) {
    const order = [...entries.filter((n) => n === STATE_FILE_NAME), ...entries.filter((n) => n !== STATE_FILE_NAME)];
    const remove = async (p) => ((await fsp.lstat(p)).isDirectory() ? F.removeFolder(p) : retryBusy(() => fsp.unlink(p)));
    for (const name of order) await remove(path.join(dir, name)).catch((e) => { if (e.code !== 'ENOENT') console.warn('移したコピーを片付けられませんでした:', name, e); });
    return;
  }
  const staging = stagingOf(dir);
  await fsp.rename(dir, staging).catch(() => {});
  await F.removeFolder(fs.existsSync(staging) ? staging : dir).catch((e) => console.warn('移したコピーを片付けられませんでした:', e));
}

// from（今のデータのフォルダ）のアプリのファイルを to（データのないフォルダ）へコピーして照らし合わせる。戻り値 { files, bytes, entries }
// （entries は、ほかのファイルがある保存先へ 1 つずつ移した物の名前。入れ替えた時は null）。
// aiFrom はドキュメントの AI の出力のフォルダ（既定の場所から移す時。to の中の「AI の出力」へ一緒にコピーし、起動の後の自動の整理で直下へ移す）。
// skipAi は、AI の出力をコピーしない時（既定の場所へ戻す時。既定の場所の AI の出力はドキュメントに書くため）
async function moveData({ from, to, onProgress, aiFrom = null, skipAi = false }) {
  const replace = await replacesFolder(to);
  const staging = replace ? stagingOf(to) : path.join(to, INNER_STAGING);
  const skipData = await skipOf(from, !!(aiFrom || skipAi));
  let placed = [];
  try {
    if (hasState(to)) throw new Error(`保存先のフォルダ（${to}）に、すでにデータがあります`);
    if (!replace) await assertNoSameNames(to, await namesToMove(from, skipData, aiFrom));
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
    if (!replace) {
      placed = await placeEntries(to, staging);
      return { ...copied, entries: placed };
    }
    if (fs.existsSync(to)) await retryBusy(() => fsp.rmdir(to)); // 空と確かめたフォルダ（中身があれば失敗する）
    await retryBusy(() => fsp.rename(staging, to));
    return { ...copied, entries: null };
  } catch (err) {
    console.warn('データを移せませんでした:', err);
    await takeBack(to, staging, err.placed || placed).catch((e) => console.warn('移した物を戻せませんでした:', e));
    await F.removeFolder(staging).catch((e) => console.warn('コピーの途中のフォルダを片付けられませんでした（次に移す時に作り直します）:', e));
    if (err instanceof DataLocationError) throw err;
    throw new DataLocationError('copy_failed', `データを移せませんでした（${F.fileErrorText(err)}）。今のデータの保存先は変わっていません。`);
  }
}

// コピーのフォルダの中身を、保存先 to へ 1 つずつ移す（designs.json を最後に移す。途中で止まった保存先を、データのあるフォルダと判定させない）。戻り値は移した物の名前
async function placeEntries(to, staging) {
  const names = await fsp.readdir(staging);
  const entries = [...names.filter((n) => n !== STATE_FILE_NAME), ...names.filter((n) => n === STATE_FILE_NAME)];
  await assertNoSameNames(to, entries);
  const placed = [];
  try {
    for (const name of entries) {
      await retryBusy(() => fsp.rename(path.join(staging, name), path.join(to, name)));
      placed.push(name);
    }
  } catch (err) {
    err.placed = placed;
    throw err;
  }
  // 全部を置いた後は、空のコピーのフォルダを削除できなくても失敗にしない（置いた物を戻さないため。v2.2.3 のセキュリティ点検の指摘）
  await retryBusy(() => fsp.rmdir(staging)).catch((e) => console.warn('空になったコピーのフォルダを削除できませんでした:', staging, e));
  return placed;
}
// 移した物を、コピーのフォルダへ戻す（designs.json から戻す）
async function takeBack(to, staging, placed) {
  for (const name of [...placed].reverse()) await retryBusy(() => fsp.rename(path.join(to, name), path.join(staging, name)));
}

// 移す前のフォルダを残す理由。'movedUp'（1 段上のフォルダへ移した。ほかのパソコンの切り替えが終わるまで残す）・'network'（ネットワークの共有フォルダ。ほかのパソコンも使う可能性がある）・
// 'notDefault'（既定の場所でない。ドライブ文字で開いた共有フォルダかもしれない）・'inUse'（ほかのパソコンの新しい印がある）・
// 'unchecked'（印を読めず、使用中かを確認できない）・null（削除してよい）
async function keepReason(old, me, userData) {
  const moved = await readMoved(old).catch(() => undefined); // undefined は、読めない時
  if (moved) return { reason: 'movedUp', target: moved.target };
  if (L.isNetworkPath(old)) return { reason: 'network' };
  if (!L.samePath(old, L.defaultDataDir(userData))) return { reason: 'notDefault' };
  const others = me ? await otherUsers(old, me, { strict: true }).catch(() => undefined) : [];
  if (moved === undefined || !others) return { reason: 'unchecked' };
  return others.length ? { reason: 'inUse', mark: others[0] } : null;
}

// 残した時の通知文（再起動の後の最初の画面の帯に表示する。storage.js の startNotice）
function keptNotice(old, kept) {
  // 別に選んだ AI の出力の保存先の注意（上のフォルダへ移した時の、どちらの文にも付ける）
  const aiNote = kept.aiDir ? `前のフォルダの「AI の出力」は、移していません。使う出力ファイルが、今の AI の出力の保存先（${kept.aiDir}）にあることを確認してから、削除してください。` : '';
  if (kept.reason === 'movedUp' && kept.target && !L.samePath(kept.target, path.dirname(path.resolve(old)))) { // 今の保存先を含むフォルダ（2 段以上上）へ移した時（v2.2.3）
    return `データを、前のデータの保存先を含むフォルダ（${kept.target}）へ移しました。前のフォルダ（${old}）は、削除せずに残しています。同じ保存先を使う全部のパソコンを v2.2.3 に更新し、保存先の切り替えが終わった後に、エクスプローラーで削除してください（v2.2.2 以前は、前のフォルダに保存を続けます）。${aiNote}`;
  }
  if (kept.reason === 'movedUp') return `データを 1 段上のフォルダへ移しました。前のフォルダ（${old}）は、削除せずに残しています。同じ保存先を使う全部のパソコンを v2.2.2 に更新し、保存先の切り替えが終わった後に、エクスプローラーで削除してください。${aiNote}`;
  if (kept.reason === 'network') return `移す前のデータの保存先（${old}）のデータは、ほかのパソコンでも使う可能性があるため、削除せずに残しました。使わない時は、エクスプローラーで削除してください。`;
  if (kept.reason === 'notDefault') return `移す前のデータの保存先（${old}）のデータは、削除せずに残しました（削除するのは、既定の場所から移した時だけです）。使わない時は、エクスプローラーで削除してください。`;
  if (kept.reason === 'unchecked') return `移す前のデータの保存先（${old}）は、ほかのパソコンが使用中かを確認できないため、削除せずに残しました。次に起動した時に、もう一度確認します。`;
  return `移す前のデータの保存先（${old}）は、${kept.mark.host} が使っているため、削除せずに残しました。`;
}

// フォルダ dir の中の、アプリのファイルだけを削除する。ほかのファイルがなければ、フォルダも削除する（v2.2.2）
async function removeAppFiles(dir) {
  const app = await appFilesOf(dir);
  for (const f of await F.listFiles(dir, (rel) => !app.isAppRel(rel))) await fsp.unlink(path.join(dir, f.rel));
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
