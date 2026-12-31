// storage-rescue.js — データの保存先に保存できなかった変更のコピーの読み書き（2026-12-21・v2.1.0 の計画外の追加。v2.2.2 の K1 で保存先ごとに分けた）
// データの保存先をネットワークの共有フォルダにすると、保存の途中で接続が切れることがある。保存に失敗したまま終了する時は、
// 最後の中身を、このパソコンの <userData>/unsaved-changes/ にコピーして残す（storage.js の flushRescue）。
//  - コピー designs-<保存先の番号>.json と、記録 designs-<保存先の番号>.info.json を、保存先ごとに 1 組置く（番号は、保存先のパスのハッシュ）
//  - 前のコピーが使用中で読めず、上書きできない時は、2 つ目のコピー（番号は、保存先のパスに「#2」を付けたハッシュ）に残す（v2.2.2）
//  - 記録は { version, dir, savedAt, copyHash, dataHashes, notifiedDirs }。dataHashes は、最後に読み書きしたデータのハッシュと、
//    結果を確認できなかった書き込みのハッシュ（接続が切れた書き込みは、失敗と返っても、実際には書けていることがある）
//  - v2.2.1 までのコピーは designs.json（記録がない）
//  - 読み込まないと決めたデータは、designs-not-loaded-<日時>.json の名前で残す（keepNotLoaded）
// 次の起動でコピーを読み込むかの判定は storage-rescue-choice.js。
'use strict';

const crypto = require('crypto');
const path = require('path');
const fsp = require('fs').promises;
const { pathKey } = require('./data-location');
const { STATE_FILE_NAME, retryBusy, readJsonFile } = require('./storage-read');

const RESCUE_DIR = 'unsaved-changes';
const COPY_FILE_PATTERN = /^designs(-[0-9a-f]{12})?\.json$/;
const NOT_LOADED_PATTERN = /^designs-not-loaded-.*\.json$/;
const UNREADABLE_PATTERN = /^designs\.json\.unreadable-/;
const REPLACED_PATTERN = /^designs\.json\.(other|own)-\d{8}T\d{6}(-\d+)?(\.checked)?$/; // ほかのパソコンが保存した内容と、切り替える前の内容（storage-replaced.js の KEPT_PATTERN と同じ形。v2.3.1 の D2）

const rescueDir = (userData) => path.join(userData, RESCUE_DIR);
const dirKey = (dir) => crypto.createHash('sha256').update(pathKey(dir)).digest('hex').slice(0, 12);
const copyFileOf = (userData, dir) => path.join(rescueDir(userData), `designs-${dirKey(dir)}.json`);
const dirKeyOfSecond = (dir) => crypto.createHash('sha256').update(`${pathKey(dir)}#2`).digest('hex').slice(0, 12);
const secondCopyOf = (userData, dir) => path.join(rescueDir(userData), `designs-${dirKeyOfSecond(dir)}.json`);
const infoFileOf = (copyFile) => copyFile.replace(/\.json$/, '.info.json');
const timeStamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
// データのハッシュ。データがない（初めての起動）時は 'none'
const hashOf = (text) => (text === null ? 'none' : crypto.createHash('sha256').update(text, 'utf8').digest('hex'));

// コピーの記録を読む。ファイルがない・形が違う時は null。使用中などで読めない時は例外
async function readInfoFile(file) {
  const text = await retryBusy(() => fsp.readFile(file, 'utf8')).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
  try {
    const info = JSON.parse(text);
    return info && typeof info.dir === 'string' && Array.isArray(info.dataHashes) ? info : null;
  } catch (_) {
    return null;
  }
}
const readInfo = (file) => readInfoFile(file).catch(() => null); // 記録がない時と同じに扱ってよい所（コピーを消さずに、選んでもらうか残す所）で使う
// tmp に書いてから置き換える（途中で停止しても、書きかけのファイルを読まないように）
async function writeWhole(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await retryBusy(() => fsp.writeFile(`${file}.tmp`, text, 'utf8'));
  await retryBusy(() => fsp.rename(`${file}.tmp`, file));
}
const writeInfo = (copyFile, info) => writeWhole(infoFileOf(copyFile), JSON.stringify(info, null, 2));

// folder に、読み込まなかったデータを別の名前で残す。戻り値は残したファイルの場所
async function keepNotLoaded(folder, text) {
  // 一覧を読めない時は例外にする（名前が空いているとみなすと、同じ秒に残したデータを上書きするため）。フォルダがない時は writeWhole が作る
  const names = new Set(await retryBusy(() => fsp.readdir(folder)).catch((err) => { if (err.code === 'ENOENT') return []; throw err; }));
  const base = `designs-not-loaded-${timeStamp()}`;
  let name = `${base}.json`;
  for (let n = 2; names.has(name); n += 1) name = `${base}-${n}.json`;
  await writeWhole(path.join(folder, name), text);
  return path.join(folder, name);
}

async function removeCopy(file) {
  await retryBusy(() => fsp.unlink(file)).catch(() => {});
  await fsp.unlink(infoFileOf(file)).catch(() => {});
}

// コピーを残す。dataHashes は、最後に読み書きしたデータと、結果を確認できなかった書き込みのハッシュ。
// loadedFile は、起動の時に読み込んだコピー（json に含まれるので、上書きか削除をしてよい）。読み込んでいないコピーは、先に別の名前で残す
async function writeRescue(userData, args) {
  const file = copyFileOf(userData, args.dir);
  return writeCopyTo(file, userData, args).catch((err) => {
    console.warn('保存できなかった変更のコピーを書けないため、2 つ目のコピーに残します:', file, err);
    return writeCopyTo(secondCopyOf(userData, args.dir), userData, args);
  });
}
async function writeCopyTo(file, userData, { dir, json, dataHashes, loadedFile = null }) {
  if (loadedFile !== file) {
    // 読めない時は例外にする（前のコピーがないとみなして上書きすると、前のコピーの変更が消えるため）
    const old = await retryBusy(() => fsp.readFile(file, 'utf8')).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
    if (old !== null && old !== json) await keepNotLoaded(rescueDir(userData), old);
  }
  // 記録を先に書く。コピーを書く前に停止した時は、copyHash とコピーが合わないので、自動では読み込まない
  await writeInfo(file, { version: 1, dir, savedAt: new Date().toISOString(), copyHash: hashOf(json), dataHashes });
  await writeWhole(file, json);
  if (loadedFile && loadedFile !== file) await removeCopy(loadedFile); // v2.2.1 までのコピー
  return file;
}

// コピーを 1 つ読む。戻り値は null（コピーがない）か { file, text, error, unread, recorded, dataHashes, savedAt }
async function readCopy(file) {
  const r = await readJsonFile(file);
  if (r.status === 'missing') return null;
  const info = await readInfo(infoFileOf(file));
  const text = r.status === 'ok' ? r.text : null;
  const dataHashes = info && text !== null && info.copyHash === hashOf(text) ? info.dataHashes : [];
  const savedAt = info ? info.savedAt : await fsp.stat(file).then((s) => s.mtime.toISOString(), () => '');
  return { file, text, error: r.error || null, unread: !!r.unread, recorded: !!info, dataHashes, savedAt };
}

// データを移した時に、前の保存先 from のコピーを、移した先 to のコピーに付け替える（data-move-up.js と、起動時の切り替え。中身は同じデータなので、
// 記録のハッシュはそのまま使える）。付け替えないと、別の保存先のコピーと判定され、「移動済み」の from には戻せないため、読み込めなくなる
async function rebindCopy(userData, from, to) {
  const [oldFile, newFile] = [copyFileOf(userData, from), copyFileOf(userData, to)];
  try {
    const names = await fsp.readdir(rescueDir(userData)).catch(() => []);
    if (!names.includes(path.basename(oldFile)) || names.includes(path.basename(newFile))) return;
    const info = await readInfoFile(infoFileOf(oldFile)); // 読めない時は付け替えない（最後に、前の記録を削除するため）
    if (info) await writeInfo(newFile, { ...info, dir: to, notifiedDirs: [] });
    await retryBusy(() => fsp.rename(oldFile, newFile));
    await fsp.unlink(infoFileOf(oldFile)).catch(() => {});
  } catch (err) {
    console.warn('保存できなかった変更のコピーを、移した先に付け替えられませんでした:', oldFile, err);
  }
}

// 今の保存先 dir で読み込む候補（2 つ目のコピー〔1 つ目より新しい〕と、この保存先のコピーと、記録のない v2.2.1 までのコピー）
async function readCopiesFor(userData, dir) {
  const files = [secondCopyOf(userData, dir), copyFileOf(userData, dir), path.join(rescueDir(userData), STATE_FILE_NAME)];
  return (await Promise.all(files.map(readCopy))).filter(Boolean);
}

// ほかの保存先のコピーのうち、今の保存先 dir でまだ通知していないもの [{ file, info }]
async function unnotifiedCopies(userData, dir) {
  const names = await fsp.readdir(rescueDir(userData)).catch(() => []);
  const own = [copyFileOf(userData, dir), secondCopyOf(userData, dir), STATE_FILE_NAME].map((f) => path.basename(f));
  const found = [];
  for (const name of names.filter((n) => COPY_FILE_PATTERN.test(n) && !own.includes(n))) {
    const file = path.join(rescueDir(userData), name);
    const info = await readInfo(infoFileOf(file));
    if (info && !(info.notifiedDirs || []).includes(dirKey(dir))) found.push({ file, info });
  }
  return found;
}
const markNotified = (file, info, dir) => writeInfo(file, { ...info, notifiedDirs: [...(info.notifiedDirs || []), dirKey(dir)] })
  .catch((err) => console.warn('保存できなかった変更のコピーの記録を書けませんでした:', err));

// 別の名前で残したデータと、残っているコピーのファイルの一覧（起動時の資料の削除で、使用中の資料として数える。materials-main.js）
async function keptStateFiles(userData, dir) {
  const listed = async (folder, patterns) => (await fsp.readdir(folder).catch((err) => { if (err.code === 'ENOENT') return []; throw err; }))
    .filter((n) => patterns.some((re) => re.test(n))).map((n) => path.join(folder, n));
  return [...(await listed(dir, [NOT_LOADED_PATTERN, UNREADABLE_PATTERN, REPLACED_PATTERN])), ...(await listed(rescueDir(userData), [COPY_FILE_PATTERN, NOT_LOADED_PATTERN]))];
}

module.exports = { hashOf, rescueDir, writeRescue, removeCopy, keepNotLoaded, rebindCopy, readCopiesFor, unnotifiedCopies, markNotified, keptStateFiles };
