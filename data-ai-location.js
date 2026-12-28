// data-ai-location.js — AI の出力の保存先の変更（v2.2.2 のフォルダ作成ルールの見直し。質問 q219 の答え「案A データのフォルダの外に置く」）
//  - checkAiTarget: 選んだフォルダから出力先を決める。中に「AI の出力」を作る（選んだフォルダの名前が「AI の出力」の時は、そのフォルダ）。
//    「AI の出力」の名前は、ほかのアプリが出力ファイルを受け取る時の目印なので、必ず残す
//  - changeAiDir: 今ある出力のうち、新しい場所に同じ中身がないファイルをコピーし、照らし合わせて統合してから、設定（data-location.json の aiDir）を書く。
//    前の場所から削除するのは、ドキュメントの既定の場所の時だけ。ほかの場所は、ほかのパソコンも使う可能性があるため残す（data-move.js の keepReason と同じ）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const L = require('./data-location');
const F = require('./data-folder');
const D = require('./data-ai-output');
const { DataLocationError, STAGING_SUFFIX } = require('./data-move');
const { fileErrorText } = require('./data-folder');
const { outputsAlsoIn } = require('./ai-output-inbox');

const SETTING_UNREADABLE = 'データの保存先の設定ファイルを読み込めないため、AI の出力の保存先を変更できません。モックイメージメーカーを再起動してください。';

async function assertUsable(target, { from, dataDir, isDefault }) {
  if (L.samePath(target, from)) throw new DataLocationError('same', '今の AI の出力の保存先と同じフォルダです。');
  if (await D.foldersOverlap(target, from)) throw new DataLocationError('nested', '今の AI の出力の保存先の中のフォルダと、今の AI の出力の保存先を含むフォルダは選べません。');
  if (!isDefault && (await D.foldersOverlap(target, dataDir))) {
    throw new DataLocationError('nested', 'データの保存先の中のフォルダと、データの保存先を含むフォルダは選べません。');
  }
}

// 設定を読む。読めない時は例外（読めないまま書くと、データの保存先の dir を失うため）
function readSetting(userData) {
  const setting = L.readLocation(userData);
  if (setting.unreadable) throw new DataLocationError('unreadable', SETTING_UNREADABLE);
  return setting;
}

// place は { userData, dataDir, documentsDir }。戻り値 { target, isDefault, from, fromUnreachable, files, bytes, removesOld }
async function checkAiTarget(place, { chosen = null, useDefault = false }) {
  readSetting(place.userData);
  const preset = D.inboxDirOf(place); // 既定に戻す時は、受け入れのフォルダへ移し、出力ファイルの整理で直下のアプリごとのフォルダへ移す（v2.2.3）
  let target = preset;
  if (!useDefault) {
    if (!chosen || !path.isAbsolute(chosen)) throw new DataLocationError('bad_folder', 'フォルダを選んでください。');
    if (!(await F.isReachable(chosen))) throw new DataLocationError('unreachable', '選んだフォルダに接続できません。ネットワークの接続と、フォルダを開く権限を確認してください。');
    const folder = path.normalize(chosen).replace(/[\\/]+$/, '');
    if (path.basename(folder).endsWith(STAGING_SUFFIX)) throw new DataLocationError('bad_folder', `コピーの途中で止まったフォルダ（${chosen}）は選べません。`);
    target = path.basename(folder) === D.AI_OUTPUT_FOLDER ? folder : path.join(chosen, D.AI_OUTPUT_FOLDER);
  }
  const from = D.aiOutputDirOf(place);
  const isDefault = L.samePath(target, preset);
  await assertUsable(target, { from, dataDir: place.dataDir, isDefault });
  const fromUnreachable = !(await D.isOutputReachable(place, from));
  const now = fromUnreachable ? { files: 0, bytes: 0 } : await F.folderStats(from);
  const outputRoot = D.hasInbox(place) && L.samePath(target, D.inboxDirOf(place)) ? D.defaultAiDirOf(place) : null; // 整理した後の出力の置き場所
  return { target, isDefault, from, fromUnreachable, outputRoot, ...now, removesOld: now.files > 0 && L.samePath(from, D.documentsAiDir(place.documentsDir)) };
}

// 照らし合わせたファイルだけを from から削除し、空になったフォルダも削除する。戻り値は、全部削除できたか
async function removeCopied(from, files, onProgress) {
  const count = D.counter('remove', files.length, onProgress);
  try {
    await F.eachLimit(files, async (f) => { await F.retryBusy(() => fsp.unlink(path.join(from, f.rel)), 3000); count(); });
    await F.removeEmptyFolders(from);
    return !(await F.hasEntries(from));
  } catch (err) {
    console.warn('前の AI の出力を削除できませんでした:', err);
    return false;
  }
}

// checkAiTarget で決めた plan のとおりに変更する。戻り値 { files, bytes, skipped, removed }（skipped は、変更先に同じ中身があり、コピーしなかった数）
async function changeAiDir({ userData }, plan, onProgress = () => {}) {
  const { target, from, isDefault } = plan;
  readSetting(userData); // コピーを始める前に確かめる
  const made = !(await F.isReachable(target));
  try {
    const files = plan.fromUnreachable ? [] : await F.listFiles(from, undefined, (p) => onProgress({ step: 'list', ...p }));
    const alsoIn = plan.outputRoot ? await outputsAlsoIn(plan.outputRoot) : null; // 前に整理して直下へ移した出力も比べる（v2.2.3）
    const moved = files.length ? await D.moveAiOutput({ from, to: target, onProgress, keepSource: true, verify: plan.removesOld, mine: files, alsoIn }) : await D.makeWritable(target);
    if (!files.length && made) await fsp.rmdir(target).catch(() => {}); // 書けると確かめるために作った空のフォルダは残さない（v2.2.3。「AI の出力」を作らない）
    L.writeLocation(userData, { ...readSetting(userData), aiDir: isDefault ? null : target });
    const removed = plan.removesOld && files.length ? await removeCopied(from, files, onProgress) : false;
    return { files: moved.files, bytes: moved.bytes, skipped: moved.skipped || 0, removed };
  } catch (err) {
    if (made) await fsp.rmdir(target).catch(() => {}); // 作ったフォルダが空のまま残らないように
    if (err instanceof DataLocationError) throw err;
    throw new DataLocationError('copy_failed', `AI の出力の保存先を変更できませんでした（${F.fileErrorText(err)}）。今の AI の出力の保存先は変わっていません。`);
  }
}

module.exports = { checkAiTarget, changeAiDir };
