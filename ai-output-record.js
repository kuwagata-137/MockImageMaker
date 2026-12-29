// ai-output-record.js — AI の出力の記録ファイル（v2.2.2 のフォルダ作成ルールの見直し）
// 同じ名前の画面設計・アプリが 2 つある時に、別の物のファイルを「旧版」へ移さないための記録。「システム名_アプリ名」のフォルダごとに 1 つ置く
// （データの保存先を変えた時に、出力したファイルと一緒に移るため。フォルダごとに分けると、ほかのフォルダの出力と書き込みが重ならない）。
//  - 形: { version: 1, files: [{ name, source, part, hash, size, mtimeMs }] }。source は出力元（「design:画面設計の id:pdf」など）、part は PNG の画面の id。
//    利用者が置き換えたファイル・書き換えたファイルを、size（大きさ）と mtimeMs（更新日時）で見分ける。全文を読まないため（v2.2.2 の処理時間の短縮）。
//    更新日時だけが違う時は、hash（中身の SHA-256）で確かめる。出力ファイルの整理で書いた記録の hash は空で、更新日時が違えば確かめられない
//  - old: 「旧版」へ移したファイルの記録 [{ name, source, part, hash, size, mtimeMs, movedAt }]（v2.3.0。保存期限の判定に使う。ai-output-old.js）
//  - 記録がない・壊れている・読めない時は、どのファイルも確かめられないので、番号を付けて保存することになる（ai-output-files.js）
//  - 読めない時と、新しい版の記録の時は、書き換えない（writable: false）
'use strict';

const path = require('path');
const crypto = require('crypto');
const fsp = require('fs').promises;
const F = require('./data-folder');

const RECORD_FILE = 'output-records.json';
const RECORD_VERSION = 1;

const hashOf = (data) => crypto.createHash('sha256').update(data).digest('hex');
const nameKey = (name) => name.toLowerCase(); // Windows のファイル名は、大文字と小文字を区別しない
const sameName = (a, b) => nameKey(a) === nameKey(b);
const isEntry = (f) => !!f && ['name', 'source', 'hash'].every((k) => typeof f[k] === 'string') && path.win32.basename(f.name) === f.name;

// 記録を読む。戻り値 { files, old, writable }
async function readRecord(dir) {
  let text;
  try {
    text = await fsp.readFile(path.join(dir, RECORD_FILE), 'utf8');
  } catch (err) {
    return { files: [], old: [], writable: err.code === 'ENOENT' };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    return { files: [], old: [], writable: true }; // 壊れた記録は作り直す
  }
  if (data && data.version > RECORD_VERSION) return { files: [], old: [], writable: false };
  const entries = (key) => (data && Array.isArray(data[key]) ? data[key] : []).filter(isEntry);
  return { files: entries('files'), old: entries('old'), writable: true };
}

// 記録を書く（一時ファイルに書いてから置き換える）。書けない時は、次の出力で番号が付くだけなので、出力は続ける
async function writeRecord(dir, record) {
  if (!record.writable) return;
  const file = path.join(dir, RECORD_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  const old = record.old && record.old.length ? { old: record.old } : {};
  try {
    await fsp.writeFile(tmp, JSON.stringify({ version: RECORD_VERSION, files: record.files, ...old }, null, 2), 'utf8');
    await F.retryBusy(() => fsp.rename(tmp, file), 3000);
  } catch (err) {
    console.warn('AI の出力の記録を書けませんでした:', err);
    await fsp.unlink(tmp).catch(() => {});
  }
}

// 記録を読み直し、change(record) で変えて書く（ほかのパソコンが、その間に書いた記録を残すため）
async function updateRecord(dir, change) {
  const record = await readRecord(dir);
  change(record);
  await writeRecord(dir, record);
}

const findEntry = (record, name) => record.files.find((f) => sameName(f.name, name)) || null;
const removeEntry = (record, name) => { record.files = record.files.filter((f) => !sameName(f.name, name)); };
function putEntry(record, entry) {
  removeEntry(record, entry.name);
  record.files.push(entry);
}
const removeOldEntry = (record, name) => { record.old = record.old.filter((f) => !sameName(f.name, name)); };
function putOld(record, entry) {
  removeOldEntry(record, entry.name);
  record.old.push(entry);
}
// 記録したファイルが、書いた時の中身のまま残っているか。大きさと更新日時が記録と同じなら、中身を読まない
async function isUnchanged(dir, entry) {
  const file = path.join(dir, entry.name);
  if (typeof entry.size === 'number') {
    const s = await fsp.stat(file).catch(() => null);
    if (!s || s.size !== entry.size) return false;
    if (F.sameTime(s.mtimeMs, entry.mtimeMs)) return true;
  }
  return !!entry.hash && fsp.readFile(file).then((data) => hashOf(data) === entry.hash, () => false);
}

// フォルダ src の記録を、フォルダ dst の記録に入れる。names は、移したファイルの名前（Map。元の名前 → 移した後の名前）。
// src の old は引き継がない（「旧版」のファイルは統合で名前が変わることがあるため。記録がなければ、自動では削除しない。v2.3.0）。
// 戻り値は、src の記録を読めたか（読めない時と新しい版の記録の時は false。呼び出し側は、src の記録を削除しない）
async function mergeRecord(src, dst, names) {
  const from = await readRecord(src);
  const to = await readRecord(dst);
  from.files.forEach((f) => {
    const name = names.get(f.name);
    if (name && !findEntry(to, name)) putEntry(to, { ...f, name });
  });
  if (from.files.length) await writeRecord(dst, to);
  return from.writable;
}

// 同じフォルダへの書き込みを 1 つずつ行う（2 つの AI の接続が同時に出力する時・出力とフォルダの統合が重なる時）
const running = new Map();
function withFolderLock(dir, task) {
  const key = path.resolve(dir).toLowerCase();
  const done = (running.get(key) || Promise.resolve()).then(task);
  const settled = done.catch(() => {});
  running.set(key, settled);
  settled.then(() => { if (running.get(key) === settled) running.delete(key); });
  return done;
}

module.exports = { RECORD_FILE, hashOf, sameName, readRecord, writeRecord, updateRecord, findEntry, removeEntry, putEntry, putOld, removeOldEntry, isUnchanged, mergeRecord, withFolderLock };
