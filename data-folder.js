// data-folder.js — データの保存先を移す時の、フォルダの数え上げ・コピー・削除（2026-12-21・v2.1.0 の計画外の追加）
// Windows の Node v24 では、日本語の名前のファイルを fs.rmSync に渡すと Node ごと落ちた（2026-10-14。CLAUDE.md の「テストと確かめ」）。
// フォルダのコピーと削除は、fs.rm・fs.cp を使わず、readdir・copyFile・unlink・rmdir で 1 つずつ行う（保存先は日本語の名前のフォルダを含むため）。
// ネットワークの共有フォルダ（UNC）でも同じ関数で扱う（Node は長いパスを \\?\UNC\ の形に直して渡す）。
'use strict';

const path = require('path');
const fsp = require('fs').promises;

// フォルダの中のファイルの一覧 [{ rel, size }]（rel は dir からの相対の名前）。skip(rel) が true の名前は数えない。dir がなければ空
async function listFiles(dir, skip = () => false) {
  const out = [];
  async function walk(rel) {
    let entries;
    try {
      entries = await fsp.readdir(path.join(dir, rel), { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT' && !rel) return;
      throw err;
    }
    for (const e of entries) {
      const childRel = rel ? path.join(rel, e.name) : e.name;
      if (skip(childRel)) continue;
      if (e.isDirectory()) await walk(childRel);
      else if (e.isFile()) out.push({ rel: childRel, size: (await fsp.stat(path.join(dir, childRel))).size });
    }
  }
  await walk('');
  return out;
}

// ファイルの数と大きさの合計
async function folderStats(dir, skip) {
  const files = await listFiles(dir, skip);
  return { files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) };
}

// src の中身を dst へコピーする（dst の中に同じ名前があれば上書き）。onProgress({ done, total, bytes, totalBytes }) を 1 ファイルごとに呼ぶ
async function copyFolder(src, dst, { skip, onProgress = () => {} } = {}) {
  const files = await listFiles(src, skip);
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  let bytes = 0;
  onProgress({ done: 0, total: files.length, bytes, totalBytes });
  for (let i = 0; i < files.length; i += 1) {
    const to = path.join(dst, files[i].rel);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.copyFile(path.join(src, files[i].rel), to);
    bytes += files[i].size;
    onProgress({ done: i + 1, total: files.length, bytes, totalBytes });
  }
  await fsp.mkdir(dst, { recursive: true }); // 空のフォルダをコピーした時も、コピー先のフォルダは作る
  return { files: files.length, bytes };
}

// フォルダを中身ごと削除する（ないフォルダは何もしない）。消せなかったファイルがあれば例外
async function removeFolder(dir) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await removeFolder(p);
    else await fsp.unlink(p);
  }
  await fsp.rmdir(dir);
}

// フォルダの中に何かあるか（ないフォルダは false）
async function hasEntries(dir) {
  try {
    return (await fsp.readdir(dir)).length > 0;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

// ms たっても答えない時は false（ネットワークの共有フォルダに接続できない時、stat は数十秒待つことがあるため）
function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(timer));
}
// フォルダがあって読めるか
const isReachable = (dir, ms = 15000) => withTimeout(fsp.stat(dir).then((s) => s.isDirectory(), () => false), ms, false);

module.exports = { listFiles, folderStats, copyFolder, removeFolder, hasEntries, isReachable };
