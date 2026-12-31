// ai-output-old.js — 「旧版」フォルダのファイルの保存期限と削除（v2.3.0）
//  - 自動の削除（expireOld）: 出力元が同じファイルを新しい方から KEEP_COUNT 件残し、残りのうち、「旧版」へ移して KEEP_MS を過ぎたものを、次の出力の時に削除する。
//    対象は、記録（output-records.json の old。ai-output-record.js）があり、書いた時の中身のままだと確かめたファイルだけ。
//    v2.2.3 までに移したファイルと、整理で移したファイルには記録がないため、自動では削除しない
//  - 手動の削除（listOld・removeOld）: ウィンドウ「データの保存先」の［旧版を削除する…］。「旧版」へ移した時の名前（日時付き）のファイルだけを一覧にし、
//    一覧を作った後に変わったファイルは削除しない
// どちらも、リンクの「旧版」フォルダ（ほかの場所を指すフォルダ）の中には触れない。共有フォルダにはごみ箱がないため、削除したファイルは戻せない
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const N = require('./ai-output-names');
const R = require('./ai-output-record');
const { outputFoldersOf } = require('./ai-output-folders');

const KEEP_COUNT = 3;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const BUSY_MS = 1500; // 開かれているファイルを待つ時間
const STAMPED = /_\d{8}-\d{6}(?: \(\d+\))?(?:\.[^.]+)?$/; // ai-output-files.js の stampedName と、番号

const oldDirOf = (dir) => path.join(dir, N.OLD_FOLDER);
const isRealFolder = (dir) => fsp.lstat(dir).then((s) => s.isDirectory(), (err) => { if (err.code === 'ENOENT') return false; throw err; });
const unlinkOld = (dir, name) => F.retryBusy(() => fsp.unlink(path.join(oldDirOf(dir), name)), BUSY_MS).catch((err) => { if (err.code !== 'ENOENT') throw err; });

// ── 自動の削除 ──
// 「旧版」へ移したファイル file（移した後の場所）を記録する。entry は移す前の記録
async function recordOld(record, entry, file, now = Date.now()) {
  const { size, mtimeMs } = await fsp.stat(file);
  const { source, part = '', hash } = entry;
  R.putOld(record, { name: path.basename(file), source, part, hash, size, mtimeMs, movedAt: new Date(now).toISOString() });
}

// 出力元が同じファイル group のうち、期限を過ぎたもの
function dueOf(group, now) {
  const at = (e) => Date.parse(e.movedAt) || Infinity; // 日時を読めない記録は、期限を過ぎていないとみなす
  return [...group].sort((a, b) => at(b) - at(a)).slice(KEEP_COUNT).filter((e) => now - at(e) > KEEP_MS);
}

// 出力フォルダ dir の「旧版」から、期限を過ぎたファイルを削除し、record の old を直す（記録ファイルは、呼び出し側が書く）。
// 削除できないファイルは記録に残し、次の出力の時にやり直す。失敗しても出力は続ける。
// 戻り値は、削除した件数（利用者に通知する。v2.3.1 の D4。利用者が先に削除していて、記録から外しただけのファイルは数えない）
async function expireOld(dir, record, now = Date.now()) {
  const groups = Object.values(Object.groupBy(record.old, (e) => `${e.source}\n${e.part || ''}`)).filter((g) => dueOf(g, now).length);
  if (!groups.length) return 0;
  let removed = 0;
  try {
    if (!(await isRealFolder(oldDirOf(dir)))) return 0;
    for (const group of groups) {
      const own = [];
      for (const e of group) { // 利用者が削除・変更・移動したファイルは、記録から外す（残す 3 件にも数えない）
        if (await R.isUnchanged(oldDirOf(dir), e)) own.push(e);
        else R.removeOldEntry(record, e.name);
      }
      for (const e of dueOf(own, now)) {
        await unlinkOld(dir, e.name);
        R.removeOldEntry(record, e.name);
        removed += 1;
      }
    }
  } catch (err) {
    console.warn('期限を過ぎた「旧版」のファイルを削除できませんでした（次の出力の時にやり直します）:', err);
  }
  return removed;
}

// ── 手動の削除 ──
// AI の出力の置き場所 root の、アプリごとのフォルダの「旧版」にあるファイル。
// 戻り値 [{ folder, files: [{ name, size, mtimeMs }]（新しい順）, others（日時付きの名前でないため、対象にしない数） }]
async function listOld(root) {
  const out = [];
  for (const folder of await outputFoldersOf(root)) {
    const dir = oldDirOf(path.join(root, folder));
    if (!(await isRealFolder(dir))) continue;
    const all = await F.listFiles(dir, (rel) => /^(desktop\.ini|thumbs\.db)$/i.test(rel));
    const files = all.filter((f) => STAMPED.test(f.rel) && path.basename(f.rel) === f.rel).map((f) => ({ name: f.rel, size: f.size, mtimeMs: f.mtimeMs }));
    if (all.length) out.push({ folder, files: files.sort((a, b) => b.mtimeMs - a.mtimeMs), others: all.length - files.length });
  }
  return out.sort((a, b) => a.folder.localeCompare(b.folder, 'ja'));
}

class NotRemoved extends Error {}
async function removeListed(dir, f) {
  const s = await fsp.stat(path.join(oldDirOf(dir), f.name)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
  if (!s) return false; // ほかのパソコンが先に削除した
  if (s.size !== f.size || !F.sameTime(s.mtimeMs, f.mtimeMs)) throw new NotRemoved('一覧を表示した後に、ファイルが変わったため、削除していません');
  await unlinkOld(dir, f.name);
  return true;
}
// 一覧 list（listOld の戻り値のうち、選んだフォルダ）のファイルを削除する。戻り値 { files, bytes, failed: [{ name, reason }] }
async function removeOld(root, list, onProgress = () => {}) {
  const total = list.reduce((n, { files }) => n + files.length, 0);
  const result = { files: 0, bytes: 0, failed: [] };
  let done = 0;
  for (const { folder, files } of list) {
    const dir = path.join(root, folder);
    await R.withFolderLock(dir, async () => {
      if (!(await isRealFolder(oldDirOf(dir)))) return;
      const gone = [];
      await F.eachLimit(files, async (f) => {
        try {
          if (await removeListed(dir, f)) { result.files += 1; result.bytes += f.size; }
          gone.push(f.name);
        } catch (err) {
          const reason = err instanceof NotRemoved ? err.message : `削除できませんでした（${F.fileErrorText(err)}）`;
          result.failed.push({ name: path.win32.join(folder, N.OLD_FOLDER, f.name), reason });
        }
        done += 1;
        onProgress({ done, total });
      });
      if ((await R.readRecord(dir)).old.length) await R.updateRecord(dir, (record) => gone.forEach((name) => R.removeOldEntry(record, name)));
      await fsp.rmdir(oldDirOf(dir)).catch(() => {}); // 空になった時だけ削除できる
    });
  }
  result.failed.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  return result;
}

module.exports = { recordOld, expireOld, listOld, removeOld, KEEP_COUNT, KEEP_MS };
