// data-in-use.js — データの保存先を使っている印（2026-12-21・v2.1.0 の計画外の追加）
// ネットワークの共有フォルダを保存先にすると、ほかのパソコンのモックイメージメーカーも同じ designs.json を読み書きできる。
// 同時に使うと、後から保存した方が前の変更を消すため、保存先に印 in-use-<番号>.json（パソコンの名前・ユーザー名・pid・始めた時刻・最後に書いた時刻。
// 番号は、パソコンの名前・ユーザー名・pid のハッシュ）を置き、起動した時に、ほかのモックイメージメーカーの新しい印があれば確認のウィンドウを表示する
// （data-location-startup.js）。印は、v2.2.2 の K2 で、パソコンごとのファイルに分けた（1 つの時は、後から開いたパソコンが前の印を上書きし、終了の時に削除していた）。
//  - 印は 10 分ごとに書き直し、その時に、新しく開いたほかのパソコンを確認して通知する（onJoined。保存は止めない）
//  - 30 分より前に書いた、ほかのパソコンの印は、終了できなかった時の古い印とみなす
//  - 同じパソコン・同じユーザーの印は、その pid のプロセスが動いている時だけ、使っているとみなす。終わったプロセスの印は、起動した時に削除する
//  - 終了する時に、自分の印だけを削除する
//  - 保存先のフォルダが移動か削除された時は、印を書かずに知らせる（onFolder。フォルダは作り直さない）
//  - v2.2.1 までが読み書きする in-use.json も書く（旧版でも警告が表示されるように）。ほかのパソコンの新しい印が入っている時は、上書きしない
'use strict';

const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fsp = require('fs').promises;
const { retryBusy } = require('./data-folder');
const { isFolderGone } = require('./storage-folder-gone');

const IN_USE_FILE = 'in-use.json'; // v2.2.1 までの印
const MARK_PATTERN = /^in-use(-[0-9a-f]{12})?\.json$/;
const ACTIVE_MS = 30 * 60 * 1000;
const REFRESH_MS = Number(process.env.MIM_IN_USE_REFRESH_MS) || 10 * 60 * 1000; // 環境変数は、tools/check-electron-data-location.js の確認用
const STOP_LIMIT_MS = 5000; // 印の削除を待つ上限（接続が切れた共有フォルダで、再起動と終了が止まらないように。検査の指摘 N3）
const READ_WAITS = [100, 200, 300]; // 印を読めない時（ほかのパソコンが書いている途中など）に、読み直すまで待つ時間

const BUSY_MS = 1500; // 印を書けない時（ほかのソフトが開いている）に、やり直す時間の上限（起動が遅くならないように短くする）

const markFile = (dir) => path.join(dir, IN_USE_FILE);

// 自分の印
function ownMark(appVersion = '') {
  const now = new Date().toISOString();
  let user = '';
  try {
    user = os.userInfo().username;
  } catch (_) { /* ユーザー名を読めない時は空 */ }
  return { host: os.hostname(), user, pid: process.pid, appVersion, startedAt: now, updatedAt: now };
}

// 使っている印のファイルか（rel はデータのフォルダからの相対の道。コピーと大きさの計算から外す）
const isMarkFile = (rel) => MARK_PATTERN.test(rel);
const idOf = (m) => `${m.host}\n${m.user}\n${m.pid}`;
const ownFileOf = (dir, me) => path.join(dir, `in-use-${crypto.createHash('sha256').update(idOf(me)).digest('hex').slice(0, 12)}.json`);

// 印のファイルを 1 つ読む。ファイルがない時と、中身が印の形でない時は null。使用中などで、読み直しても読めない時は例外
async function readMarkOrThrow(file) {
  for (const wait of [...READ_WAITS, null]) {
    try {
      const m = JSON.parse(await fsp.readFile(file, 'utf8'));
      return m && typeof m.host === 'string' ? m : null;
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      if (wait === null) {
        if (err instanceof SyntaxError) return null;
        throw err;
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  return null;
}
const readMark = (dir) => readMarkOrThrow(markFile(dir)).catch(() => null); // in-use.json

// パソコンごとの印 [{ file, mark }]（in-use.json を除く）。読めない印がある時と、フォルダを一覧できない時（ない時を除く）は例外
async function readOwnedOrThrow(dir) {
  const names = (await fsp.readdir(dir).catch((err) => { if (err.code === 'ENOENT') return []; throw err; })).filter((n) => isMarkFile(n) && n !== IN_USE_FILE);
  const marks = await Promise.all(names.map(async (n) => ({ file: path.join(dir, n), mark: await readMarkOrThrow(path.join(dir, n)) })));
  return marks.filter((m) => m.mark);
}
// 読めない印を除いた並び（通知に使う。印が読めないだけで、起動と通知を止めないため）
async function readOwnedMarks(dir) {
  const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => isMarkFile(n) && n !== IN_USE_FILE);
  const marks = await Promise.all(names.map(async (n) => ({ file: path.join(dir, n), mark: await readMarkOrThrow(path.join(dir, n)).catch(() => null) })));
  return marks.filter((m) => m.mark);
}

const writeMarkFile = (file, mark) => retryBusy(() => fsp.writeFile(file, JSON.stringify(mark, null, 2), 'utf8'), BUSY_MS);
const writeMark = (dir, mark) => writeMarkFile(markFile(dir), mark);

const sameOwner = (a, b) => a.host === b.host && a.user === b.user;
const isOwn = (mark, me) => sameOwner(mark, me) && mark.pid === me.pid;

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// mark がほかのモックイメージメーカーの使っている印なら mark、そうでなければ null
function otherUserOf(mark, me, { now = Date.now(), alive = isAlive } = {}) {
  if (!mark || isOwn(mark, me)) return null;
  if (sameOwner(mark, me)) return Number.isInteger(mark.pid) && alive(mark.pid) ? mark : null;
  const at = Date.parse(mark.updatedAt || mark.startedAt || '');
  return Number.isFinite(at) && now - at < ACTIVE_MS ? mark : null;
}

// データの保存先 dir を使っている、ほかのモックイメージメーカーの印の並び（in-use.json とパソコンごとの印の重なりは 1 つにまとめる）
// strict の時は、読めない印があれば例外（フォルダの削除と移動の前の確認。「使っていない」とみなして進まないため）
async function otherUsers(dir, me, { strict = false } = {}) {
  const [legacy, owned] = await Promise.all(strict ? [readMarkOrThrow(markFile(dir)), readOwnedOrThrow(dir)] : [readMark(dir), readOwnedMarks(dir)]);
  const byId = new Map([legacy, ...owned.map((m) => m.mark)].filter((m) => otherUserOf(m, me)).map((m) => [idOf(m), m]));
  return [...byId.values()];
}

// このパソコン・このユーザーの、終わったプロセスの印（終了できなかった時に残ったもの）を削除する
async function removeDeadMarks(dir, me) {
  const dead = (await readOwnedMarks(dir)).filter(({ mark }) => sameOwner(mark, me) && !isOwn(mark, me) && !otherUserOf(mark, me));
  await Promise.all(dead.map(({ file }) => fsp.unlink(file).catch(() => {})));
}

// 自分の印を書く。in-use.json は、ほかのモックイメージメーカーの新しい印が入っていない時だけ書く（読めない時は例外。次の refresh で書く）
async function writeOwnMarks(dir, me) {
  const mark = { ...me, updatedAt: new Date().toISOString() };
  await writeMarkFile(ownFileOf(dir, me), mark);
  if (!otherUserOf(await readMarkOrThrow(markFile(dir)), me)) await writeMark(dir, mark);
}

// 自分の印を削除する。in-use.json が自分の印の時は、ほかに使っているパソコンがあれば、その印に書き換える
async function removeOwnMarks(dir, me) {
  await fsp.unlink(ownFileOf(dir, me)).catch(() => {});
  const legacy = await readMark(dir);
  if (!legacy || !isOwn(legacy, me)) return;
  const [other] = await otherUsers(dir, me);
  await (other ? writeMark(dir, other) : fsp.unlink(markFile(dir))).catch(() => {});
}

// 自分の印を書き、10 分ごとに書き直す（refresh）。known は、起動の時に確認のウィンドウに表示した印。
// onJoined(marks) は、使い始めたほかのモックイメージメーカーの印を、見つけた時に 1 回だけ受け取る（通知できなかった時は false を返すと、次の refresh でもう一度呼ぶ）。
// onFolder(gone) は、保存先のフォルダが見つからなくなった時（true）と、戻った時（false）に 1 回ずつ呼ぶ（false を返すと、次の refresh でもう一度呼ぶ）。
// 戻り値の stop() で書き直しを止め、自分の印を削除する（削除は limitMs まで待ち、過ぎたら待たずに戻る）
function holdMark(dir, me, { known = [], onJoined = null, onFolder = () => true } = {}) {
  const told = new Set(known.map(idOf));
  let stopped = false;
  let toldGone = false;
  const write = async () => {
    const gone = await isFolderGone(dir);
    if (gone !== toldGone && !stopped && onFolder(gone) !== false) toldGone = gone;
    if (gone) return;
    await writeOwnMarks(dir, me).catch((err) => console.warn('使っている印を書けませんでした:', err.message || err));
  };
  const notifyJoined = async () => {
    if (!onJoined) return;
    const joined = (await otherUsers(dir, me)).filter((m) => !told.has(idOf(m)));
    if (joined.length && !stopped && onJoined(joined) !== false) joined.forEach((m) => told.add(idOf(m)));
  };
  let running = write().then(() => removeDeadMarks(dir, me));
  const ready = running;
  const refresh = () => {
    running = running.then(async () => {
      if (stopped) return;
      await write();
      await notifyJoined();
    });
    return running;
  };
  const timer = setInterval(refresh, REFRESH_MS);
  if (timer.unref) timer.unref();
  return {
    ready,
    refresh,
    async stop(limitMs = STOP_LIMIT_MS) {
      stopped = true;
      clearInterval(timer);
      const removed = running.then(() => removeOwnMarks(dir, me)); // 途中の書き直しが終わってから削除する
      let t;
      const late = new Promise((r) => { t = setTimeout(r, limitMs); });
      await Promise.race([removed, late]);
      clearTimeout(t);
    },
  };
}

module.exports = { IN_USE_FILE, ACTIVE_MS, REFRESH_MS, STOP_LIMIT_MS, isMarkFile, ownMark, readMark, writeMark, otherUserOf, otherUsers, holdMark };
