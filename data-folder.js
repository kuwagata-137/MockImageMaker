// data-folder.js — データの保存先を移す時の、フォルダの数え上げ・コピー・削除（2026-12-21・v2.1.0 の計画外の追加）
// Windows の Node v24 では、日本語の名前のファイルを fs.rmSync に渡すと Node ごと落ちた（2026-10-14。CLAUDE.md の「テストと確かめ」）。
// フォルダのコピーと削除は、fs.rm・fs.cp を使わず、readdir・copyFile・unlink・rmdir で 1 つずつ行う（保存先は日本語の名前のフォルダを含むため）。
// ネットワークの共有フォルダ（UNC）でも同じ関数で扱う（Node は長いパスを \\?\UNC\ の形に直して渡す）。
'use strict';

const path = require('path');
const fsp = require('fs').promises;

// 共有フォルダは 1 回の操作ごとに通信を待つので、互いに関係しない操作は同時に行う（v2.2.2）。Node が同時に行うファイルの操作は、既定で 4 つまで
const AT_ONCE = 4;
// items を limit 個ずつ同時に処理する。失敗したら新しい物を始めず、始めた物が全部終わってから、最初の例外を投げる
async function eachLimit(items, fn, limit = AT_ONCE) {
  const queue = items[Symbol.iterator]();
  let failed = null;
  async function work() {
    for (let next = queue.next(); !failed && !next.done; next = queue.next()) {
      try { await fn(next.value); } catch (err) { failed = failed || { err }; }
    }
  }
  await Promise.all(Array.from({ length: limit }, work));
  if (failed) throw failed.err;
}

// 更新日時が同じか。コピーは更新日時（100 ナノ秒の単位）を保つ。数値に直す時の誤差だけを許す
const sameTime = (a, b) => Math.abs(a - b) < 0.01;

// フォルダの中のファイルの一覧 [{ rel, size, mtimeMs }]（rel は dir からの相対の名前）。skip(rel) が true の名前は数えない。dir がなければ空。
// onProgress({ done, total }) は、大きさと更新日時を 1 件調べるごとに呼ぶ
async function listFiles(dir, skip = () => false, onProgress = () => {}) {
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
      else if (e.isFile()) out.push({ rel: childRel });
    }
  }
  await walk('');
  let done = 0;
  await eachLimit(out, async (f) => {
    const s = await fsp.stat(path.join(dir, f.rel));
    Object.assign(f, { size: s.size, mtimeMs: s.mtimeMs });
    done += 1;
    onProgress({ done, total: out.length });
  });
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
  let done = 0;
  onProgress({ done, total: files.length, bytes, totalBytes });
  for (const folder of new Set(files.map((f) => path.dirname(f.rel)))) await fsp.mkdir(path.join(dst, folder), { recursive: true });
  await eachLimit(files, async (f) => {
    await retryBusy(() => fsp.copyFile(path.join(src, f.rel), path.join(dst, f.rel)), FILE_BUSY_MS);
    bytes += f.size;
    done += 1;
    onProgress({ done, total: files.length, bytes, totalBytes });
  });
  await fsp.mkdir(dst, { recursive: true }); // 空のフォルダをコピーした時も、コピー先のフォルダは作る
  return { files: files.length, bytes };
}

// フォルダを中身ごと削除する（ないフォルダは何もしない）。消せなかったファイルがあれば例外。onRemoved() は、ファイルを 1 つ削除するごとに呼ぶ
async function removeFolder(dir, onRemoved = () => {}) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const e of entries) if (e.isDirectory()) await removeFolder(path.join(dir, e.name), onRemoved);
  await eachLimit(entries.filter((e) => !e.isDirectory()), async (e) => {
    await retryBusy(() => fsp.unlink(path.join(dir, e.name)), FILE_BUSY_MS);
    onRemoved();
  });
  await retryBusy(() => fsp.rmdir(dir), FILE_BUSY_MS);
}

// 名前の変更と空のフォルダの削除は、共有フォルダ（SMB）では、書いたばかりのファイルをウイルス対策ソフトや SMB の仕組みがつかんでいて、
// EPERM・EBUSY・EACCES で失敗することがある。待ちを延ばしながら、合わせて BUSY_LIMIT_MS（30 秒）までやり直す（検査の指摘 N3）
const BUSY_CODES = ['EPERM', 'EBUSY', 'EACCES'];
const timing = { BUSY_LIMIT_MS: 30000 };
const FILE_BUSY_MS = 3000; // 1 つのファイルのコピーと削除をやり直す時間の上限（v2.2.2）
const isBusy = (err) => BUSY_CODES.includes(err && err.code);
async function retryBusy(fn, limitMs = timing.BUSY_LIMIT_MS) {
  const deadline = Date.now() + limitMs;
  for (let wait = 200; ; wait = Math.min(wait * 2, 3000)) {
    try {
      return await fn();
    } catch (err) {
      if (!isBusy(err) || Date.now() + wait > deadline) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

// 2 つのファイルの中身（バイト）が同じか。大きさが違う時・どちらかがファイルでない時・読めない時は false（データを失わない側に倒す）
async function sameContent(a, b) {
  const sizeOf = (p) => fsp.stat(p).then((s) => (s.isFile() ? s.size : null), () => null);
  const [x, y] = await Promise.all([sizeOf(a), sizeOf(b)]);
  if (x === null || x !== y) return false;
  const CHUNK = 1 << 20;
  const [ba, bb] = [Buffer.alloc(CHUNK), Buffer.alloc(CHUNK)];
  let fa = null;
  let fb = null;
  try {
    fa = await fsp.open(a, 'r');
    fb = await fsp.open(b, 'r');
    for (let pos = 0; pos < x; pos += CHUNK) {
      const [ra, rb] = await Promise.all([fa.read(ba, 0, CHUNK, pos), fb.read(bb, 0, CHUNK, pos)]);
      if (!ra.bytesRead || ra.bytesRead !== rb.bytesRead || !ba.subarray(0, ra.bytesRead).equals(bb.subarray(0, rb.bytesRead))) return false;
    }
    return true;
  } catch (_) {
    return false;
  } finally {
    if (fa) await fa.close().catch(() => {});
    if (fb) await fb.close().catch(() => {});
  }
}

// src の中のファイルのうち、copy の同じ相対の名前に中身が同じファイルがあるもの（複製して照らし合わせたもの）だけを削除し、
// 空になったフォルダも削除する。戻り値 { removed, left }（left は、複製にないか中身が違うため残したファイルの数）
async function removeCopiedFiles(src, copy) {
  const files = await listFiles(src);
  let removed = 0;
  for (const f of files) {
    if (!(await sameContent(path.join(src, f.rel), path.join(copy, f.rel)))) continue;
    await retryBusy(() => fsp.unlink(path.join(src, f.rel)), FILE_BUSY_MS);
    removed += 1;
  }
  await removeEmptyFolders(src);
  return { removed, left: files.length - removed };
}

// 空のフォルダを、中から順に削除する（ファイルが残っているフォルダは残す。ないフォルダは何もしない）
async function removeEmptyFolders(dir) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const e of entries) if (e.isDirectory()) await removeEmptyFolders(path.join(dir, e.name));
  if (!(await fsp.readdir(dir)).length) await retryBusy(() => fsp.rmdir(dir), FILE_BUSY_MS);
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

const FILE_ERRORS = { ENOSPC: '保存先の空き容量が足りません', EDQUOT: '保存先の空き容量が足りません', ENOENT: 'ファイルかフォルダが見つかりません', ENAMETOOLONG: 'ファイルの場所の名前が長すぎます' };
// 利用者に見せる、ファイルの読み書きの失敗の理由（Node のエラーの文は英語なので、そのまま見せない）
function fileErrorText(err) {
  if (!err || !err.code) return (err && err.message) || String(err);
  if (isBusy(err)) return 'ほかのアプリで開かれているか、書き込む権限がありません';
  return FILE_ERRORS[err.code] || `ファイルを読み書きできません。エラー番号 ${err.code}`;
}

module.exports = { fileErrorText, eachLimit, sameTime, listFiles, folderStats, copyFolder, removeFolder, sameContent, removeCopiedFiles, removeEmptyFolders, retryBusy, isBusy, timing, hasEntries, isReachable };
