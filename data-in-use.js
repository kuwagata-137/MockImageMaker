// data-in-use.js — データの保存先を使っている印（2026-12-21・v2.1.0 の計画外の追加）
// ネットワークの共有フォルダを保存先にすると、ほかのパソコンのモックイメージメーカーも同じ designs.json を読み書きできる。
// 同時に使うと、後から保存した方が前の変更を消すため、保存先に印 in-use.json（パソコンの名前・ユーザー名・pid・始めた時刻・最後に書いた時刻）を置き、
// 起動した時に、ほかのモックイメージメーカーの新しい印があれば確認のウィンドウを表示する（data-location-startup.js）。
//  - 印は 10 分ごとに書き直す。30 分より前に書いた、ほかのパソコンの印は、終了できなかった時の古い印とみなす
//  - 同じパソコン・同じユーザーの印は、その pid のプロセスが動いている時だけ、使っているとみなす
//  - 終了する時に、自分の印だけを削除する
'use strict';

const os = require('os');
const path = require('path');
const fsp = require('fs').promises;

const IN_USE_FILE = 'in-use.json';
const ACTIVE_MS = 30 * 60 * 1000;
const REFRESH_MS = 10 * 60 * 1000;
const STOP_LIMIT_MS = 5000; // 印の削除を待つ上限（接続が切れた共有フォルダで、再起動と終了が止まらないように。検査の指摘 N3）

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

async function readMark(dir) {
  try {
    const m = JSON.parse(await fsp.readFile(markFile(dir), 'utf8'));
    return m && typeof m.host === 'string' ? m : null;
  } catch (_) {
    return null;
  }
}

const writeMark = (dir, mark) => fsp.writeFile(markFile(dir), JSON.stringify(mark, null, 2), 'utf8');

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

// 自分の印を書き、10 分ごとに書き直す。戻り値の stop() で書き直しを止め、自分の印を削除する（削除は limitMs まで待ち、過ぎたら待たずに戻る）
function holdMark(dir, me) {
  const write = () => writeMark(dir, { ...me, updatedAt: new Date().toISOString() }).catch((err) => console.warn('使っている印を書けませんでした:', err.message || err));
  const first = write();
  const timer = setInterval(write, REFRESH_MS);
  if (timer.unref) timer.unref();
  return {
    ready: first,
    async stop(limitMs = STOP_LIMIT_MS) {
      clearInterval(timer);
      const remove = (async () => {
        const mark = await readMark(dir);
        if (mark && isOwn(mark, me)) await fsp.unlink(markFile(dir)).catch(() => {});
      })();
      let t;
      const late = new Promise((r) => { t = setTimeout(r, limitMs); });
      await Promise.race([remove, late]);
      clearTimeout(t);
    },
  };
}

module.exports = { IN_USE_FILE, ACTIVE_MS, REFRESH_MS, STOP_LIMIT_MS, ownMark, readMark, writeMark, otherUserOf, holdMark };
