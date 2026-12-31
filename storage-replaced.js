// storage-replaced.js — ほかのパソコンが保存した内容を、このパソコンの保存で置き換える時に、置き換える前の内容を残す（v2.3.1 の D2。質問 q224 の案B）
// 同じデータの保存先を複数のパソコンで使用し、片方を開いたまま（休止を含む）にすると、開いたままのパソコンの保存が、ほかのパソコンが後から保存した内容を置き換える。
// 「保存は止めない」決定（v2.2.2 の K2）のとおり、保存は止めずに、次のようにする。
//  - 保存の前に、designs.json の大きさと更新日時を、このアプリが最後に読み書きした時の値と比べる（storage.js の writeState。共有フォルダでも、追加の読み取りは stat 1 回）
//  - 違う時だけ中身を読み、このアプリが書いた内容（結果を確認できなかった書き込みを含む）でなければ、designs.json.other-<日時> の名前でコピーを残してから保存する
//  - ページが、帯で通知し、ウィンドウ「ほかのパソコンが保存した内容」で 2 つの内容を比べる（compareKept）。［ほかのパソコンの内容に切り替える］の時は、
//    このパソコンの内容を designs.json.own-<日時> の名前で残してから、残したファイルの内容を designs.json にする（storage.js の switchToKept）
//  - 残したファイルは、新しい KEEP_COUNT 件を残し、残してから KEEP_MS を過ぎたものを、起動の後の片付けで削除する（「旧版」のファイルと同じ決まり）
// 残したファイルは、履歴ファイルへの参照を持つ。参照先の履歴ファイルは、storage-rescue.js の keptStateFiles に入れて、削除の対象から外す（storage-history-sweep.js）。
// 2 つの内容を 1 つにまとめる機能は作らない。確認と置き換えの間に、ほかのパソコンが書いた時は検出できない（同時に操作する場合は、今までどおり、使用中の印で通知する）
'use strict';

const fs = require('fs');
const path = require('path');
const fsp = fs.promises;
const { STATE_FILE_NAME, retryBusy } = require('./storage-read');

const KEEP_COUNT = 3;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const NAMES_SHOWN = 20; // ウィンドウに表示する、内容が違う画面設計の数の上限
// 残したファイルの名前。other はほかのパソコンが保存した内容、own は切り替える前のこのパソコンの内容（storage-rescue.js の REPLACED_PATTERN と同じ形）
const KEPT_PATTERN = /^designs\.json\.(other|own)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(-\d+)?$/;
const isKeptName = (name, kind) => { const m = KEPT_PATTERN.exec(String(name)); return !!m && (!kind || m[1] === kind); };
const stampOf = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
// 名前の日時（残した時刻。ミリ秒）
const keptAtOf = (name) => { const m = KEPT_PATTERN.exec(name); return m ? Date.UTC(+m[2], +m[3] - 1, +m[4], +m[5], +m[6], +m[7]) : NaN; };

// ファイルの大きさと更新日時 { size, mtimeMs }。ファイルがない時は null
const statOf = (file) => retryBusy(() => fsp.stat(file)).then(({ size, mtimeMs }) => ({ size, mtimeMs }), (err) => { if (err.code === 'ENOENT') return null; throw err; });
const sameStat = (a, b) => !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs;

// file（designs.json）を、同じフォルダに designs.json.<kind>-<日時> の名前でコピーする。更新日時は元のファイルと同じにする（「最後に保存した時刻」に使う）。戻り値は残したファイルの名前
async function keepCopy(file, kind, now = Date.now()) {
  const dir = path.dirname(file);
  const names = new Set(await retryBusy(() => fsp.readdir(dir)));
  const base = `${STATE_FILE_NAME}.${kind}-${stampOf(now)}`;
  let name = base;
  for (let n = 2; names.has(name); n += 1) name = `${base}-${n}`;
  const copy = path.join(dir, name);
  try {
    const { atime, mtime } = await retryBusy(() => fsp.stat(file));
    await retryBusy(() => fsp.copyFile(file, copy, fs.constants.COPYFILE_EXCL));
    await fsp.utimes(copy, atime, mtime).catch(() => {});
  } catch (err) {
    await fsp.unlink(copy).catch(() => {});
    throw err;
  }
  return name;
}

// 残したファイルの場所の並び
async function keptReplacedFiles(dir) {
  const names = await fsp.readdir(dir).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  return names.filter((n) => isKeptName(n)).map((n) => path.join(dir, n));
}
// 期限を過ぎた、残したファイルを削除する（新しい KEEP_COUNT 件は、期限を過ぎても残す）。戻り値は削除した件数
async function removeOldKept(dir, now = Date.now()) {
  const names = (await keptReplacedFiles(dir)).map((f) => path.basename(f)).sort((a, b) => keptAtOf(b) - keptAtOf(a) || b.localeCompare(a));
  let removed = 0;
  for (const name of names.slice(KEEP_COUNT).filter((n) => now - keptAtOf(n) > KEEP_MS)) {
    await retryBusy(() => fsp.unlink(path.join(dir, name))).then(() => { removed += 1; }, (err) => { if (err.code !== 'ENOENT') throw err; });
  }
  return removed;
}

// ── 2 つの内容を比べる（ウィンドウ「ほかのパソコンが保存した内容」）──
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const designsOf = (state) => (isObj(state) && Array.isArray(state.designs) ? state.designs.filter((d) => isObj(d) && typeof d.id === 'string') : []);
// 比べる時は、履歴の行の写しを除く（版 4 のデータは写しが中に入り、版 5 のデータは履歴ファイルへの参照のため、同じ履歴でも文字が違う）
const contentOf = (d) => JSON.stringify({ ...d, revisions: Array.isArray(d.revisions) ? d.revisions.map((r) => (isObj(r) ? { ...r, snapshot: null } : r)) : d.revisions });
const briefOf = (d) => ({ name: String(d.name || ''), updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '' });
const versionOf = (state) => (isObj(state) && state.schemaVersion !== undefined ? Number(state.schemaVersion) : 1);
// 片方の内容の要約 { savedAt, designs（ごみ箱の中を除いた数）, version, different: [{ name, updatedAt, only }], more }。
// different は、相手と内容が違う画面設計（only は、こちらだけにある時 true）。NAMES_SHOWN 件まで。more は、表示しなかった数
function sideOf(state, other, savedAt) {
  const theirs = new Map(designsOf(other).map((d) => [d.id, d]));
  const diff = designsOf(state).filter((d) => !theirs.has(d.id) || contentOf(theirs.get(d.id)) !== contentOf(d))
    .map((d) => ({ ...briefOf(d), only: !theirs.has(d.id) }));
  return { savedAt, designs: designsOf(state).filter((d) => !d.trashedAt).length, version: versionOf(state), different: diff.slice(0, NAMES_SHOWN), more: Math.max(0, diff.length - NAMES_SHOWN) };
}
// 今の designs.json と、残したファイル name を比べる。戻り値 { file, own, other, sameDesigns（画面設計が全部同じか）, same（全体が同じか）}。読めない時は例外
async function compareKept(dir, name) {
  if (!isKeptName(name, 'other')) throw new Error('残したファイルの名前が正しくありません。');
  const read = async (file) => {
    const [text, s] = await Promise.all([retryBusy(() => fsp.readFile(file, 'utf8')), fsp.stat(file)]);
    return { text, state: JSON.parse(text), savedAt: s.mtime.toISOString() };
  };
  const [own, other] = [await read(path.join(dir, STATE_FILE_NAME)), await read(path.join(dir, name))];
  const a = sideOf(own.state, other.state, own.savedAt);
  const b = sideOf(other.state, own.state, other.savedAt);
  return { file: name, own: a, other: b, sameDesigns: !a.different.length && !b.different.length, same: own.text === other.text };
}

module.exports = { KEEP_COUNT, KEEP_MS, KEPT_PATTERN, isKeptName, statOf, sameStat, keepCopy, keptReplacedFiles, removeOldKept, compareKept, keptAtOf };
