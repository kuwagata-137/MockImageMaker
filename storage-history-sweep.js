// storage-history-sweep.js — どのデータからも参照されなくなった履歴ファイルの削除（v2.3.0）
// 履歴が変わるたびに別の名前の履歴ファイルを作る（storage-history.js）ため、前のファイルが残る。起動した時に 1 回だけ、次の条件を全部満たすファイルを削除する。
//  - 名前がモックイメージメーカーの履歴ファイルの形で、作成と更新から KEEP_MS を過ぎている
//  - designs.json・.bak・.tmp と、keptFiles（別の名前で残したデータ・保存できなかった変更のコピー・移行前の控え）のどれも参照していない
//  - ほかのモックイメージメーカーが、データの保存先を使用していない（削除の直前にも確認する）
// 参照元か使用中の印を 1 つでも読めない時は例外にし、1 件も削除しない（次の起動でやり直す）。
// 削除した後に、休止していたパソコンが同じ中身を保存する時は、そのパソコンが履歴ファイルを作り直す（writeHistoryFiles）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const { ownMark, otherUsers } = require('./data-in-use');
const { HISTORY_FOLDER, historyFilesIn } = require('./storage-history');
const { STATE_FILE_NAME, BUSY_WAITS, retryBusy, readJsonFile } = require('./storage-read');
const { readStateText } = require('./storage-migrate-v5');

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// 履歴ファイルと、強制終了で残った書きかけの一時ファイル
const OWN_PATTERN = /^(design|system|biz|relation)-[A-Za-z0-9_-]+\.json\.br(\.[0-9a-f]{8}\.tmp)?$/;

// KEEP_MS を過ぎた履歴ファイルの名前。コピーしたファイルは更新日時が元のままなので、作成日時も見る
async function oldNames(folder, now) {
  const names = await retryBusy(() => fsp.readdir(folder)).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  const old = [];
  for (const name of names.filter((n) => OWN_PATTERN.test(n))) {
    const s = await fsp.lstat(path.join(folder, name));
    if (s.isFile() && now - Math.max(s.mtimeMs, s.ctimeMs, s.birthtimeMs) > KEEP_MS) old.push(name);
  }
  return old;
}

// 参照されている履歴ファイルの名前
async function referencedNames(dir, keptFiles) {
  const used = new Set();
  const add = (text) => historyFilesIn(text).forEach((name) => used.add(name));
  const waits = [...BUSY_WAITS];
  for (const suffix of ['', '.bak', '.tmp']) {
    const r = await readJsonFile(path.join(dir, STATE_FILE_NAME + suffix), waits);
    if (r.status === 'ok') add(r.text);
    else if (r.status !== 'missing') throw new Error(`${STATE_FILE_NAME + suffix} を読めません（${r.error}）`);
    else if (!suffix) throw new Error(`${STATE_FILE_NAME} がありません`);
  }
  for (const file of keptFiles) add(await readStateText(file, waits));
  return used;
}

// 戻り値は削除した件数。now は試験で渡す
async function sweepHistory({ dir, listKept = async () => [], now = Date.now() }) {
  const folder = path.join(dir, HISTORY_FOLDER);
  const isUsedByOthers = async () => (await otherUsers(dir, ownMark(), { strict: true })).length > 0;
  const old = await oldNames(folder, now);
  if (!old.length || (await isUsedByOthers())) return 0;
  const used = await referencedNames(dir, await listKept());
  const unused = old.filter((name) => !used.has(name));
  if (!unused.length || (await isUsedByOthers())) return 0;
  for (const name of unused) await retryBusy(() => fsp.unlink(path.join(folder, name))).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  return unused.length;
}

module.exports = { sweepHistory, KEEP_MS };
