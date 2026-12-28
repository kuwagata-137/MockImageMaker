// storage-rescue-choice.js — 起動した時に、保存できなかった変更のコピー（storage-rescue.js）を読み込むかを決める（v2.2.2 の K1）
//  - 保存先が違うコピー: 読み込まずに残し、その保存先で最初に起動した時だけ通知する。前の保存先が移動か削除されていて、今の保存先がその移した先の時は、今の保存先のコピーに付け替える
//  - 今のデータと中身が同じコピー（実際には保存できていた）: 何も聞かずに削除する
//  - 保存先も、今のデータのハッシュも記録と同じコピー: 自動で読み込む
//  - 今のデータが記録と違う（ほかのパソコンが後から保存した時など）コピーと、記録のない旧版のコピー: ウィンドウで［今のデータで開く］［コピーで開く］を選ぶ。
//    選ばなかった方は、データの保存先のフォルダに別の名前で残す（資料の削除の対象から外すために、ほかのパソコンからも見える場所に置く）
//  - 今のデータを読めない時は、聞かずにコピーを残す（ページが保存を止める）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const L = require('./data-location');
const { isFolderGone } = require('./storage-folder-gone');
const { STATE_FILE_NAME, retryBusy, readStateFiles } = require('./storage-read');
const { inflateHistory } = require('./storage-history');
const { hashOf, rescueDir, removeCopy, keepNotLoaded, rebindCopy, readCopiesFor, unnotifiedCopies, markNotified } = require('./storage-rescue');

const SOURCE_SUFFIX = { main: '', tmp: '.tmp', bak: '.bak' };
const LOADED_NOTICE = '前回の終了の時に、データの保存先へ保存できなかった変更を、このパソコンに残したコピーから読み込みました。';

// 選ぶウィンドウに表示する、画面設計の件数（ごみ箱を除く）
function designCount(text) {
  if (text === null) return 0;
  const { designs } = JSON.parse(text);
  return Array.isArray(designs) ? designs.filter((d) => d && !d.trashedAt).length : 0;
}

async function askChoice(ask, dir, state, copy) {
  const file = path.join(dir, STATE_FILE_NAME + (SOURCE_SUFFIX[state.source] || ''));
  const at = await fsp.stat(file).then((s) => s.mtime.toISOString(), () => '');
  return ask('rescue', { dir, recorded: copy.recorded, current: { at, designs: designCount(state.text) }, copy: { at: copy.savedAt, designs: designCount(copy.text) } });
}

// コピーを読み込まずに、別の名前で残す。データの保存先に書けない時は、このパソコンに残す
async function setCopyAside(userData, dir, copy) {
  const kept = await keepNotLoaded(dir, copy.text).catch(() => keepNotLoaded(rescueDir(userData), copy.text));
  await removeCopy(copy.file);
  return kept;
}

// 今のデータを別の名前で残してから、コピーを読み込む。残せない時は、コピーを読み込まない
async function takeCopy(dir, state, copy) {
  if (state.text === null) return { use: copy, notice: LOADED_NOTICE };
  try {
    const kept = await keepNotLoaded(dir, state.text);
    return { use: copy, notice: `${LOADED_NOTICE}コピーを読み込む前のデータは ${kept} に残しました。` };
  } catch (err) {
    return { notice: `今のデータを別の名前で残せなかった（${F.fileErrorText(err)}）ため、保存できなかった変更のコピーを読み込みませんでした。コピーは ${copy.file} に残しています。次の起動の時に、もう一度選べます。` };
  }
}

// 今のデータとコピーの中身が同じか。コピーは写しを含み、今のデータは履歴ファイルへの参照なので、参照を写しに置き換えて比べる（v2.3.0）
const isSameContent = async (dir, stateText, copyText) => copyText === stateText || copyText === (await inflateHistory(dir, stateText)).text;

// コピー 1 つについて決める。戻り値 { use?（読み込むコピー）, notice? }
async function decide({ userData, dir, ask, state, copy }) {
  if (copy.unread) return { notice: `保存できなかった変更のコピー（${copy.file}）を読めません（${copy.error}）。` };
  if (copy.text === null) {
    const kept = path.join(path.dirname(copy.file), `designs-not-loaded-broken-${Date.now()}.json`);
    await retryBusy(() => fsp.rename(copy.file, kept));
    await removeCopy(copy.file);
    return { notice: `保存できなかった変更のコピーが壊れているため、読み込みませんでした。コピーは ${kept} に残しました。` };
  }
  if (await isSameContent(dir, state.text, copy.text)) {
    await removeCopy(copy.file);
    return {};
  }
  if (copy.dataHashes.includes(hashOf(state.text)) && state.main.status !== 'bad') return { use: copy, notice: LOADED_NOTICE };
  if (!ask) return { notice: `保存できなかった変更のコピーが ${copy.file} にあります。` };
  if ((await askChoice(ask, dir, state, copy)) === 'copy') return takeCopy(dir, state, copy);
  const kept = await setCopyAside(userData, dir, copy);
  return { notice: `今のデータで開きました。保存できなかった変更のコピーは ${kept} に残しました。` };
}

// 前の保存先が見つからず、今の保存先 dir が移した先の時に、コピーを今の保存先に付け替える。
// 移した先と判定するのは、dir が前の保存先（中のフォルダ「モックイメージメーカー」）の 1 段上の時と、dir のデータが、コピーの記録にある前の保存先のデータと同じ時
async function adoptMovedCopies(userData, dir, others, state) {
  const current = state.text === null || state.text === undefined ? null : hashOf(state.text);
  for (const { info } of others) {
    const isUpper = path.basename(info.dir) === L.DATA_FOLDER_NAME && L.samePath(path.dirname(info.dir), dir);
    if ((isUpper || info.dataHashes.includes(current)) && (await isFolderGone(info.dir))) await rebindCopy(userData, info.dir, dir);
  }
}

// ほかの保存先のコピーの通知文
async function noticesOfOthers(userData, dir) {
  const notices = [];
  for (const { file, info } of await unnotifiedCopies(userData, dir)) {
    notices.push(`別のデータの保存先（${info.dir}）へ保存できなかった変更のコピーがあります。今のデータの保存先と違うため、読み込みませんでした。`
      + `データの保存先を ${info.dir} に戻すと、このコピーを使用できます。コピーは ${file} に残しています。`);
    await markNotified(file, info, dir);
  }
  return notices;
}

// 戻り値 { use（読み込むコピー { file, text } か null）, notices }。ask(kind, info) は、選ぶウィンドウを表示して 'current' か 'copy' を返す関数。
// reachable は、データの保存先に接続できるか（接続できない時は、データがない時と区別できないので、何も決めずにコピーを残す）
async function chooseRescue({ userData, dir, ask, reachable = true }) {
  const others = await unnotifiedCopies(userData, dir);
  if (!others.length && !(await readCopiesFor(userData, dir)).length) return { use: null, notices: [] };
  const state = reachable ? await readStateFiles(dir).catch(() => ({ source: 'broken' })) : { source: 'broken' };
  if (reachable) await adoptMovedCopies(userData, dir, others, state);
  const notices = await noticesOfOthers(userData, dir);
  const copies = await readCopiesFor(userData, dir);
  if (!copies.length) return { use: null, notices };
  if (state.source === 'broken') return { use: null, notices: [...notices, ...copies.map((c) => `保存できなかった変更のコピーが ${c.file} にあります。`)] };
  for (const copy of copies) {
    const r = await decide({ userData, dir, ask, state, copy });
    if (r.notice) notices.push(r.notice);
    if (r.use) return { use: r.use, notices }; // 残りのコピーは、次の起動で決める
  }
  return { use: null, notices };
}

module.exports = { chooseRescue, designCount };
