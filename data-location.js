// data-location.js — データの保存先（画面設計のデータ designs.json・資料の files・追加ルールの writing-rules.json を置くフォルダ）の指し先
// （2026-12-21・v2.1.0 の計画外の追加。ユーザーの要望「現状ドライブCが圧迫されてしまっていて困っています。」）
//  - 指し先は <userData>/data-location.json の { dir, cleanup }。dir がなければ、今までどおり <userData>/data を使う（既定の場所）
//  - cleanup は、データを移した後に削除する元のフォルダ（再起動の後に data-move.js の finishCleanup が削除する）
//  - automation.json・window-state.json・AI サイドバーの作業フォルダは <userData> に残す（AI の入口が場所を決め打ちで読むため）
// Node の標準の部品だけを使う（AI の入口 mcp-server.js が、追加ルールの場所を決めるのにも使う）。
'use strict';

const fs = require('fs');
const path = require('path');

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
    data = JSON.parse(fs.readFileSync(locationFile(userData), 'utf8'));
  } catch (err) {
    return err && err.code === 'ENOENT' ? { dir: null, cleanup: null } : { dir: null, cleanup: null, unreadable: true };
  }
  const dir = cleanPath(data && data.dir);
  const cleanup = cleanPath(data && data.cleanup);
  const cleanupAi = cleanPath(data && data.cleanupAi); // 移した後に削除する、ドキュメントの AI の出力のフォルダ（data-ai-output.js）
  if (!data || typeof data !== 'object' || [['dir', dir], ['cleanup', cleanup], ['cleanupAi', cleanupAi]].some(([k, v]) => given(data[k]) && !v)) {
    return { dir: null, cleanup: null, unreadable: true };
  }
  return cleanupAi ? { dir, cleanup, cleanupAi } : { dir, cleanup };
}

// 読めない指し先を別の名前（data-location-unreadable-<日時>.json）で残し、既定の場所に戻す。戻り値は残したファイルの場所
function setAsideLocation(userData) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  const kept = path.join(userData, `data-location-unreadable-${stamp}.json`);
  fs.renameSync(locationFile(userData), kept);
  return kept;
}

// 指し先を書く（tmp に書いてから置き換える）。dir が既定の場所と同じ時は null にし、dir も cleanup も cleanupAi もない時はファイルを削除する
function writeLocation(userData, { dir = null, cleanup = null, cleanupAi = null } = {}) {
  const file = locationFile(userData);
  const own = cleanPath(dir);
  const next = { dir: own && !samePath(own, defaultDataDir(userData)) ? own : null, cleanup: cleanPath(cleanup) };
  if (cleanPath(cleanupAi)) next.cleanupAi = cleanPath(cleanupAi);
  if (!next.dir && !next.cleanup && !next.cleanupAi) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return next;
  }
  fs.mkdirSync(userData, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...next }, null, 2), 'utf8');
  fs.renameSync(tmp, file);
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
  LOCATION_FILE, DATA_FOLDER_NAME, defaultDataDir, locationFile, readLocation, writeLocation, setAsideLocation, dataDirOf, samePath, isInsidePath, isNetworkPath,
};
