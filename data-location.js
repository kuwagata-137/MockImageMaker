// data-location.js — データの保存先（画面設計のデータ designs.json・資料の files・追加ルールの writing-rules.json を置くフォルダ）の指し先
// （2026-12-21・v2.1.0 の計画外の追加。ユーザーの要望「現状ドライブCが圧迫されてしまっていて困っています。」）
//  - 指し先は <userData>/data-location.json の { dir, cleanup }。dir がなければ、今までどおり <userData>/data を使う（既定の場所）
//  - cleanup は、データを移した後に削除する元のフォルダ（再起動の後に data-move.js の finishCleanup が削除する）
//  - aiDir は、AI の出力の保存先を、データの保存先と別に選んだ時の場所（v2.2.2。data-ai-location.js）。ない時は data-ai-output.js の既定の場所。
//    パソコンごとの設定。v2.2.1 以前のモックイメージメーカーがこのファイルを書き直すと消える
//  - lateAi は、1 段上のフォルダへ切り替えた後に、後から追加された AI の出力を調べる、前のデータのフォルダ（v2.2.2。data-moved-outputs.js が、調べ終わったら消す）
//  - automation.json・window-state.json・AI サイドバーの作業フォルダは <userData> に残す（AI の入口が場所を決め打ちで読むため）
// Node の標準の部品だけを使う（AI の入口 mcp-server.js が、追加ルールの場所を決めるのにも使う）。
'use strict';

const fs = require('fs');
const path = require('path');
const { readSettings, writeSettings, removeSettings } = require('./settings-file');

const LOCATION_FILE = 'data-location.json';
const DATA_FOLDER_NAME = 'モックイメージメーカー'; // 選んだフォルダの中に作るフォルダの名前

const defaultDataDir = (userData) => path.join(userData, 'data');
const locationFile = (userData) => path.join(userData, LOCATION_FILE);
// 絶対のパスか。Windows の形（ドライブ文字と UNC）は、動かす OS によらず絶対のパスとみなす（CI は Linux で試験を動かすため）
const isAbsolutePath = (v) => path.isAbsolute(v) || path.win32.isAbsolute(v);
const cleanPath = (v) => (typeof v === 'string' && v.trim() && isAbsolutePath(v.trim()) ? path.normalize(v.trim()) : null);

// 指し先を読む。ファイルがない時は { dir: null, cleanup: null }（既定の場所）。ファイルはあるが読めない・形が違う時は
// unreadable: true を付ける（起動の確認 data-location-startup.js が、既定の場所で黙って始めずに聞く。2026-12-21 の検査の指摘 B1）
const given = (v) => v !== undefined && v !== null;
function readLocation(userData) {
  let data;
  try {
    data = JSON.parse(readSettings(locationFile(userData)));
  } catch (err) {
    return err && err.code === 'ENOENT' ? { dir: null, cleanup: null } : { dir: null, cleanup: null, unreadable: true };
  }
  const dir = cleanPath(data && data.dir);
  const cleanup = cleanPath(data && data.cleanup);
  const cleanupAi = cleanPath(data && data.cleanupAi); // 移した後に削除する、ドキュメントの AI の出力のフォルダ（data-ai-output.js）
  const aiDir = cleanPath(data && data.aiDir);
  const lateAi = cleanPath(data && data.lateAi);
  if (!data || typeof data !== 'object' || [['dir', dir], ['cleanup', cleanup], ['cleanupAi', cleanupAi], ['aiDir', aiDir]].some(([k, v]) => given(data[k]) && !v)) {
    return { dir: null, cleanup: null, unreadable: true };
  }
  return { dir, cleanup, ...(cleanupAi ? { cleanupAi } : {}), ...(aiDir ? { aiDir } : {}), ...(lateAi ? { lateAi } : {}) };
}

// 読めない指し先を別の名前（data-location-unreadable-<日時>.json）で残し、既定の場所に戻す。戻り値は残したファイルの場所
function setAsideLocation(userData) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  const kept = path.join(userData, `data-location-unreadable-${stamp}.json`);
  fs.renameSync(locationFile(userData), kept);
  return kept;
}

// 指し先を書く（settings-file.js。書けない時は、前の指し先を残して例外）。dir が既定の場所と同じ時は null にし、dir も cleanup も cleanupAi もない時はファイルを削除する
// aiDir を渡さない時は、今の設定の aiDir を残す（データの保存先だけを書き直す呼び出しで、AI の出力の保存先が消えないように）。null を渡すと消す。lateAi も同じ
function writeLocation(userData, { dir = null, cleanup = null, cleanupAi = null, aiDir, lateAi } = {}) {
  const file = locationFile(userData);
  const own = cleanPath(dir);
  const next = { dir: own && !samePath(own, defaultDataDir(userData)) ? own : null, cleanup: cleanPath(cleanup) };
  if (cleanPath(cleanupAi)) next.cleanupAi = cleanPath(cleanupAi);
  // 今の設定を読めない時は書かない（渡されなかった aiDir などを「設定なし」とみなして消さないため）
  if (readLocation(userData).unreadable) throw new Error('データの保存先の設定ファイルを読めないため、書き直せません');
  const ai = aiDir === undefined ? readLocation(userData).aiDir : cleanPath(aiDir);
  if (ai) next.aiDir = ai;
  const late = lateAi === undefined ? readLocation(userData).lateAi : cleanPath(lateAi);
  if (late) next.lateAi = late;
  if (!next.dir && !next.cleanup && !next.cleanupAi && !next.aiDir && !next.lateAi) {
    removeSettings(file);
    return next;
  }
  writeSettings(file, { version: 1, ...next });
  return next;
}

// データのフォルダ（指し先がなければ既定の場所）
const dataDirOf = (userData) => readLocation(userData).dir || defaultDataDir(userData);

// Windows のパスは大文字と小文字を区別しないので、比べる時はそろえる
// アプリは Windows 用なので、比べる時は動かす OS によらず Windows の決まり（path.win32。\ と / を区切りとみなす）で比べる
const pathKey = (p) => path.win32.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
const samePath = (a, b) => pathKey(a) === pathKey(b);
// child が parent の中（同じフォルダを含む）か
function isInsidePath(parent, child) {
  const rel = path.win32.relative(pathKey(parent), pathKey(child));
  return rel === '' || (!rel.startsWith('..') && !path.win32.isAbsolute(rel));
}
// ネットワークの共有フォルダ（UNC。\\サーバー名\共有名\…）か
const isNetworkPath = (p) => /^[\\/]{2}[^\\/?.]/.test(String(p || ''));

module.exports = {
  LOCATION_FILE, DATA_FOLDER_NAME, defaultDataDir, locationFile, readLocation, writeLocation, setAsideLocation, dataDirOf, pathKey, samePath, isInsidePath, isNetworkPath,
};
