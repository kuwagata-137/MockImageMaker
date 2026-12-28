// ai-output-inbox.js — データの保存先の中の「AI の出力」（v2.2.2 までの出力の置き場所・ほかの場所から移してきた出力の受け入れのフォルダ）を、
// データの保存先の直下のアプリごとのフォルダへ整理する（v2.2.3。ユーザー指示 2026-12-28「フォルダ整理もしてしまってください。時間のかからない方法を選んでください。」）
//  1. 「AI の出力」の中のアプリごとのフォルダ（「旧版」を含む）を、直下の同じ名前のフォルダへ移す（mergeFolder。同じ名前のフォルダは統合し、
//     同じ名前のファイルは「名前 (2)」にする。ファイルの名前の変更だけで移すので、共有フォルダでも短い時間で終わる）
//  2. 「AI の出力」の直下のファイルを、判別できる物だけアプリごとのフォルダへ分ける（ai-output-organize.js）。判別できない物は「AI の出力」に残す
//  3. 空になった「AI の出力」を削除する
// 起動の後の自動の整理（autoOrganize）と、ウィンドウ「データの保存先」の［出力ファイルを整理する…］が使う
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const N = require('./ai-output-names');
const R = require('./ai-output-record');
const D = require('./data-ai-output');
const { planOrganize, organize, looseFiles } = require('./ai-output-organize');
const { FOLDERS_FILE, readFolderList, addFolders, outputFoldersOf } = require('./ai-output-folders');
const { isSystemFile } = require('./data-app-files');

class LinkedFolder extends Error {}
const LINKED_REASON = '移す先の同じ名前のフォルダが、ほかの場所を指すリンクのため、移していません';
const isSkipped = (name) => name === N.OLD_FOLDER || name.endsWith('（コピー中）');
// 受け入れのフォルダ inbox の中の、アプリごとのフォルダの名前（リンクのフォルダと「旧版」とコピーの途中のフォルダは除く）
async function inboxFolders(inbox) {
  const entries = await fsp.readdir(inbox, { withFileTypes: true }).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  return entries.filter((e) => e.isDirectory() && !isSkipped(e.name)).map((e) => e.name);
}

// 整理する物の数（アプリごとのフォルダの数と、直下のファイルの数）。0 の時は、整理する物がない
async function inboxCount(inbox) {
  const [folders, loose] = await Promise.all([inboxFolders(inbox), looseFiles(inbox)]);
  return folders.length + loose.length;
}

// フォルダ dir の中の出力ファイルの数（記録ファイルを数えない）
const outputCount = async (dir) => (await F.listFiles(dir)).filter((f) => path.basename(f.rel) !== R.RECORD_FILE).length;

// 分け先として調べるフォルダ（出力フォルダと、これから移すフォルダ）
async function folderFilterOf(root, more = []) {
  const names = new Set([...(await outputFoldersOf(root)), ...more].map((n) => n.toLowerCase()));
  return (name) => names.has(name.toLowerCase());
}

// 一覧を作る（動かさない）。戻り値 { merges: [{ folder, files }], folders, left }（folders と left は planOrganize と同じ）
async function planInbox({ root, inbox, catalog, onProgress = () => {} }) {
  const names = await inboxFolders(inbox);
  const merges = await Promise.all(names.map(async (folder) => ({ folder, files: await outputCount(path.join(inbox, folder)) })));
  const plan = await planOrganize({ root, looseRoot: inbox, catalog, folderFilter: await folderFilterOf(root, names), onProgress });
  return { merges, ...plan };
}

// アプリごとのフォルダを 1 つ移す。戻り値は移した出力ファイルの数（記録ファイルを数えない）。移した先のフォルダを、出力フォルダの一覧に書く
async function mergeOne(root, inbox, name) {
  const src = path.join(inbox, name);
  const same = await fsp.lstat(path.join(root, name)).catch(() => null);
  if (same && same.isSymbolicLink()) throw new LinkedFolder(); // 移す先がリンク（ジャンクションを含む）の時は、保存先の外へ書かないように、統合しない（v2.2.3 のセキュリティ点検の指摘）
  const count = await outputCount(src);
  const dst = await D.folderIn(root, name);
  await addFolders(root, [path.basename(dst)]);
  await D.mergeFolder(src, dst);
  return count;
}

// 「AI の出力」に、整理の印のファイル（記録・一覧・Windows のファイル）しか残っていなければ、それも削除してフォルダを削除する。戻り値は削除したか
async function removeInboxIfEmpty(inbox) {
  const names = await fsp.readdir(inbox).catch(() => null);
  if (!names) return true; // もうない
  const own = (n) => n === R.RECORD_FILE || n.startsWith(FOLDERS_FILE) || isSystemFile(n);
  if (names.some((n) => !own(n))) return false;
  const record = await R.readRecord(inbox);
  if (record.files.length) return false; // 記録に残っている出力がある（読めない記録も、削除しない側に倒す）
  if (names.includes(FOLDERS_FILE) && (await readFolderList(inbox)).length) await addFolders(path.dirname(inbox), await readFolderList(inbox));
  try {
    for (const n of names) await F.retryBusy(() => fsp.unlink(path.join(inbox, n)), 3000);
    await F.retryBusy(() => fsp.rmdir(inbox));
    return true;
  } catch (err) {
    console.warn('空になった「AI の出力」を削除できませんでした:', err);
    return false;
  }
}

// 整理する。catalog はページが今のデータから作った出力の名前の一覧（直下のファイルの判別に使う）。
// 戻り値 { merged, latest, old, failed: [{ name, reason }], left: [{ name, reason }], removed }
async function applyInbox({ root, inbox, catalog, onProgress = () => {} }) {
  const result = { merged: 0, latest: 0, old: 0, failed: [], left: [], removed: false };
  for (const name of await inboxFolders(inbox)) {
    try {
      result.merged += await mergeOne(root, inbox, name);
    } catch (err) {
      console.warn(`「AI の出力」の中のフォルダを移せませんでした（${name}）:`, err);
      result.failed.push({ name: path.win32.join(D.AI_OUTPUT_FOLDER, name), reason: err instanceof LinkedFolder ? LINKED_REASON : F.isBusy(err) ? 'ほかのアプリで開かれているファイルがあるか、移す権限がないため、一部を移せませんでした' : `移せませんでした（${F.fileErrorText(err)}）` });
    }
    onProgress({ step: 'merge', done: result.merged, total: result.merged });
  }
  const plan = await planOrganize({ root, looseRoot: inbox, catalog, folderFilter: await folderFilterOf(root), onProgress });
  const r = await organize({ root, looseRoot: inbox, plan, onProgress });
  result.latest = r.latest;
  result.old = r.old;
  result.failed.push(...r.failed);
  result.left = plan.left;
  result.removed = await removeInboxIfEmpty(inbox);
  return result;
}

const movedCount = (r) => r.merged + r.latest + r.old;

// 受け入れのフォルダへ移す時に、同じ中身を探すほかの場所（データの保存先 root の直下のアプリごとのフォルダ。moveAiOutput の alsoIn）
async function outputsAlsoIn(root) {
  const names = new Set((await outputFoldersOf(root)).map((n) => n.toLowerCase()));
  return { dir: root, skip: (rel) => !names.has(rel.split(/[\\/]/)[0].toLowerCase()) };
}

module.exports = { inboxFolders, inboxCount, planInbox, applyInbox, movedCount, outputsAlsoIn };
