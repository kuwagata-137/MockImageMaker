// ai-output-folders.js — AI の出力のアプリごとのフォルダの一覧（v2.2.3。ユーザー指示 2026-12-28「直下に各アプリのフォルダを作ってほしい。」）
// v2.2.3 から、データの保存先が既定の場所でない時は、データの保存先の直下に「システム名_アプリ名」のフォルダを作って出力する。
// 保存先の直下には、利用者のほかのファイルとフォルダもあるため、データを移す時にコピーと削除の対象をアプリの物だけに限るよう、
// アプリが作ったフォルダの名前を、出力の置き場所の直下の一覧ファイル（output-folders.json）に書く。
//  - アプリの出力フォルダとみなすのは、一覧に載っているフォルダと、出力の記録ファイル（ai-output-record.js）があるフォルダ（名前の形だけでは見分けない）
//  - 一覧を書けない時は、出力は続ける（記録ファイルのあるフォルダは、一覧がなくても見分けられる）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const R = require('./ai-output-record');

const FOLDERS_FILE = 'output-folders.json';
const FOLDERS_VERSION = 1;
const BASE_NAMES = ['files', 'ai-memory', 'ai の出力']; // アプリのほかのフォルダ（data-app-files.js）。出力フォルダに数えない
const keyOf = (name) => name.toLowerCase();
const isPlainName = (n) => typeof n === 'string' && n !== '' && path.win32.basename(n) === n && n !== '.' && n !== '..';

// 一覧を読む。戻り値は名前の配列（ない・壊れている時は空）
async function readFolderList(root) {
  try {
    const data = JSON.parse(await fsp.readFile(path.join(root, FOLDERS_FILE), 'utf8'));
    return data && Array.isArray(data.folders) ? data.folders.filter(isPlainName) : [];
  } catch (_) {
    return [];
  }
}

// 一覧に names を加える（一時ファイルに書いてから置き換える）。書けない時は警告だけ
function addFolders(root, names) {
  const adding = names.filter(isPlainName);
  if (!adding.length) return Promise.resolve();
  return R.withFolderLock(path.join(root, FOLDERS_FILE), async () => {
    const now = await readFolderList(root);
    const keys = new Set(now.map(keyOf));
    const next = [...now, ...adding.filter((n) => !keys.has(keyOf(n)) && keys.add(keyOf(n)))];
    if (next.length === now.length) return;
    const file = path.join(root, FOLDERS_FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fsp.mkdir(root, { recursive: true });
      await fsp.writeFile(tmp, JSON.stringify({ version: FOLDERS_VERSION, folders: next }, null, 2), 'utf8');
      await F.retryBusy(() => fsp.rename(tmp, file), 3000);
    } catch (err) {
      console.warn('AI の出力のフォルダの一覧を書けませんでした:', err);
      await fsp.unlink(tmp).catch(() => {});
    }
  });
}

// 出力の置き場所 root の直下の、アプリの出力フォルダの名前（一覧に載っていて今あるフォルダと、記録ファイルがあるフォルダ）
async function outputFoldersOf(root) {
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  const listed = new Set((await readFolderList(root)).map(keyOf));
  const dirs = entries.filter((e) => e.isDirectory() && !BASE_NAMES.includes(keyOf(e.name)));
  const found = await Promise.all(dirs.map(async (e) => {
    if (listed.has(keyOf(e.name))) return e.name;
    const hasRecord = await fsp.stat(path.join(root, e.name, R.RECORD_FILE)).then(() => true, () => false);
    return hasRecord ? e.name : null;
  }));
  return found.filter(Boolean);
}

module.exports = { FOLDERS_FILE, readFolderList, addFolders, outputFoldersOf };
