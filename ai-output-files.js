// ai-output-files.js — AI の出力のファイルの保存と「旧版」（v2.2.2 のフォルダ作成ルールの見直し）
//  - 最新版を番号のない名前で保存し、前のファイルを、同じフォルダの「旧版」へ「名前_年月日-時分秒.拡張子」（前のファイルを書いた日時）で移す
//  - 「旧版」へ移すのは、記録（ai-output-record.js）で、同じ画面設計・アプリ・システムの同じ種類の出力で、書いた時の中身のままだと確かめたファイルだけ。
//    確かめられないファイル（別の画面設計の出力・利用者が置いたファイル・書き換えたファイル）と、開かれていて移せないファイルには触れず、番号を付けて保存する
//  - 番号は、空いている名前か、同じ出力元の前のファイルの名前のうち、いちばん小さいものにする（出力し直しても番号は増えない）。
//    同じ出力元のほかの名前のファイル（開かれていた時に番号を付けたもの・名前を変える前のもの）も「旧版」へ移す
//  - 順序: 新しい中身を一時ファイルに全部書く → 前のファイルを移す → 一時ファイルに新しい名前を付ける。途中で失敗したら、前のファイルを元の名前に戻す
'use strict';

const path = require('path');
const crypto = require('crypto');
const fsp = require('fs').promises;
const F = require('./data-folder');
const N = require('./ai-output-names');
const R = require('./ai-output-record');
const { placeNew, moveNew, moveUnderFreeName } = require('./ai-output-move');
const { appFolderIn } = require('./data-ai-output');
const { recordOld, expireOld } = require('./ai-output-old');

const NUMBER_MAX = 999;
const timing = { LOCKED_LIMIT_MS: 1500 }; // 開かれているファイルを移せるまで待つ時間（過ぎたら番号を付ける）

const lstatOrNull = (p) => fsp.lstat(p).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
const pad = (n, len = 2) => String(n).padStart(len, '0');
const stampOf = (d) => `${pad(d.getFullYear(), 4)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

// 「旧版」へ入れる時の名前「名前_年月日-時分秒.拡張子」。date は前のファイルを書いた日時
function stampedName(name, date) {
  const ext = path.extname(name);
  return `${name.slice(0, name.length - ext.length)}_${stampOf(date)}${ext}`;
}

// 書くフォルダを作る。リンク（ジャンクション）のフォルダは、AI の出力の外を指すおそれがあるので断る
async function makeFolder(dir) {
  await fsp.mkdir(dir, { recursive: true });
  if ((await fsp.lstat(dir)).isSymbolicLink()) throw new Error(`フォルダ（${dir}）は、ほかの場所を指すリンクです`);
}

// 前のファイルを「旧版」へ移し、record の old に記録する（保存期限の判定に使う。v2.3.0）。entry は前のファイルの記録。戻り値は移した場所。移せない時（開かれている・「旧版」を作れない）は null
async function moveToOld(dir, name, record, entry) {
  const file = path.join(dir, name);
  const oldDir = path.join(dir, N.OLD_FOLDER);
  let old = null;
  try {
    await makeFolder(oldDir);
    const stamped = stampedName(name, (await fsp.stat(file)).mtime);
    old = path.join(oldDir, await moveUnderFreeName({ file, dir: oldDir, name: stamped, limitMs: timing.LOCKED_LIMIT_MS }));
  } catch (err) {
    console.warn('前の出力を「旧版」へ移せませんでした（番号を付けて保存します）:', err);
    return null;
  }
  await recordOld(record, entry, old).catch((err) => console.warn('「旧版」へ移したファイルを記録できませんでした（自動では削除しません）:', err));
  return old;
}

// name か、番号を付けた名前で保存する。戻り値 { name, locked（移せなかったファイルの名前） }
async function saveAtFreeName({ dir, name, tmp, record, source, written }) {
  const locked = [];
  for (let n = 1; n <= NUMBER_MAX; n += 1) {
    const candidate = N.numberedName(name, n);
    const file = path.join(dir, candidate);
    let old = null;
    if (await lstatOrNull(file)) {
      const entry = R.findEntry(record, candidate);
      const own = !!source && !!entry && entry.source === source && !written.some((w) => R.sameName(w, candidate)) && (await R.isUnchanged(dir, entry));
      if (!own) continue;
      old = await moveToOld(dir, candidate, record, entry);
      if (!old) { locked.push(candidate); continue; }
    }
    try {
      await placeNew(tmp, file);
      return { name: candidate, locked };
    } catch (err) {
      if (err.code === 'EEXIST') continue; // 確かめた後に、ほかのアプリが同じ名前のファイルを作った
      if (old) await moveNew(old, file).catch((e) => console.warn(`前の出力を元の場所に戻せませんでした（${old} に残っています）:`, e));
      throw err;
    }
  }
  throw new Error(`同じ名前のファイルが多すぎて書けません: ${name}`);
}

// 同じ出力元のほかの名前のファイルを「旧版」へ移す。中身が変わったファイルには触れない
async function moveOtherNames({ dir, record, source, part, saved }) {
  const others = record.files.filter((f) => f.source === source && (f.part || '') === part && !R.sameName(f.name, saved.name) && !saved.locked.includes(f.name));
  for (const f of others) {
    if (!(await R.isUnchanged(dir, f))) continue;
    if (await moveToOld(dir, f.name, record, f)) R.removeEntry(record, f.name);
  }
}

// data を dir に保存し、書いたファイルの場所を返す。source は出力元の文字（ない時は、どのファイルも「旧版」へ移さず、記録もしない）、
// part は 1 回の出力の中の区別（PNG の画面の id）、written は同じ依頼で書いたファイルの名前（「旧版」へ移さない）。
// onExpired(件数) は、「旧版」の期限を過ぎたファイルを自動で削除した時だけ呼ぶ（v2.3.1 の D4）
function writeOutputFile(dir, name, data, { source = null, part = '', written = [], onExpired = null } = {}) {
  return R.withFolderLock(dir, async () => {
    await makeFolder(dir);
    const tmp = path.join(dir, `.mim-output-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
      await fsp.writeFile(tmp, data, { flag: 'wx' });
      const { size, mtimeMs } = await fsp.stat(tmp); // 置いた後のファイルと同じ値（ai-output-move.js の placeNew）
      const record = await R.readRecord(dir);
      const saved = await saveAtFreeName({ dir, name, tmp, record, source, written });
      if (source) {
        await moveOtherNames({ dir, record, source, part, saved });
        R.putEntry(record, { name: saved.name, source, part, hash: R.hashOf(data), size, mtimeMs });
        const expired = await expireOld(dir, record);
        await R.writeRecord(dir, record);
        if (expired && onExpired) onExpired(expired);
      }
      return path.join(dir, saved.name);
    } finally {
      await F.retryBusy(() => fsp.unlink(tmp), 3000).catch((err) => { if (err.code !== 'ENOENT') console.warn('一時ファイルを削除できませんでした:', tmp, err); });
    }
  });
}

// ページの出力元 { kind, id, output } を、記録に書く文字にする。id がない時は null
const sourceText = (s) => (s && [s.kind, s.id, s.output].every((v) => typeof v === 'string' && v) ? `${s.kind}:${s.id}:${s.output}` : null);

// 1 回の出力（render）を書く受け口を作る。root は AI の出力の置き場所（データの保存先か、ドキュメントの AI の出力）。戻り値 { folder, files, expired, write(name, data, fallback, part) }。
// expired は、この出力で、「旧版」から自動で削除したファイルの数（v2.3.1 の D4）
// listFolder は、root がデータの保存先の時。出力フォルダを data-ai-output.js の appFolderIn で用意する（一覧〔ai-output-folders.js〕に書き、
// 同じ名前の利用者のフォルダがある時は「名前 (2)」にする。v2.2.3 の点検の指摘 重要 3）。folder は、最初に書いた後は、実際に書いたフォルダ
function createOutputWriter(root, { place, source } = {}, { listFolder = false } = {}) {
  let folder = path.join(root, N.outputFolderName(place, source && source.kind, root));
  const files = [];
  let ready = null; // 書くフォルダを用意したか。最初に書く前に 1 回だけ用意する（v2.2.3）
  let expired = 0;
  const prepare = async () => { folder = await appFolderIn(root, path.basename(folder)); };
  async function write(name, data, fallback, part) {
    if (listFolder) await (ready = ready || prepare());
    const written = files.map((f) => path.basename(f));
    const file = await writeOutputFile(folder, N.outputFileName(name, fallback, folder.length), data, { source: sourceText(source), part: part || '', written, onExpired: (n) => { expired += n; } });
    files.push(file);
    return file;
  }
  return { get folder() { return folder; }, get expired() { return expired; }, files, write };
}

module.exports = { createOutputWriter, writeOutputFile, stampedName, makeFolder, sourceText, timing };
