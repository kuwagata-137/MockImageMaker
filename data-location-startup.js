// data-location-startup.js — 起動した時の、データの保存先の確認（2026-12-21・v2.1.0 の計画外の追加）
// main.js が、アプリのウィンドウを作る前に呼ぶ。次の順に確かめ、データのフォルダを決める。
//  1. 指し先のファイル（data-location.json）があって読めない時は、既定の場所で黙って始めず、
//     ウィンドウ「データの保存先の設定を読み込めません」で［再試行］［既定の場所に戻す］［終了する］を選んでもらう（検査の指摘 B1）
//  2. 選んだ保存先（既定の場所でない）に接続できない時（ネットワークが切れている・サーバーが止まっている）は、空のデータで始めず、
//     ウィンドウ「データの保存先に接続できません」で［再試行］［既定の場所に戻す］［終了する］を選んでもらう（既定の場所に黙って戻らない）
//  3. ほかのパソコンのモックイメージメーカーの新しい印（data-in-use.js）があれば、［開く］［終了する］を選んでもらう
//  4. 自分の印を書く。移す前のフォルダの削除（data-move.js の finishCleanup）は、ウィンドウを作った後に裏で行う。
//     移す前のフォルダを残す時（ネットワークの共有フォルダ・ほかのパソコンが使っている）は、通知文 notice を返す（最初の画面の帯に表示する）
// ウィンドウは Electron の dialog.showMessageBox（アプリのウィンドウより前に表示する）。ウィンドウを表示しない確認用の起動（MIM_HEADLESS=1）では表示せず、
// 環境変数 MIM_DATA_ANSWERS（答えの JSON の並び。なければ 'quit'）で答え、MIM_DATA_ASK_LOG のファイルに聞いた中身を 1 行ずつ書く。
'use strict';

const fs = require('fs');
const L = require('./data-location');
const { isReachable } = require('./data-folder');
const { ownMark, readMark, otherUserOf, holdMark } = require('./data-in-use');
const { finishCleanup, keepReason, keptNotice } = require('./data-move');

const timeText = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '不明';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// 聞く中身。answers は選んだボタンの番号から答えの名前を引く並び（肯定を左に並べる。Windows の決まり）
const QUESTIONS = {
  unreadable: (file) => ({
    title: 'データの保存先の設定を読み込めません',
    message: `データの保存先の設定ファイル（${file}）を読み込めません。`,
    detail: 'ほかのアプリがファイルを開いている可能性があります。しばらく待ってから［再試行］を押してください。\n'
      + '［既定の場所に戻す］を押すと、このパソコンの既定の場所のデータで開きます（設定ファイルは別の名前で残します）。',
    buttons: ['再試行', '既定の場所に戻す', '終了する'], answers: ['retry', 'default', 'quit'], defaultId: 0, cancelId: 2,
  }),
  setAsideFailed: (file, err) => ({
    title: '設定ファイルの名前を変えられません',
    message: `データの保存先の設定ファイル（${file}）の名前を変えられません（${(err && (err.code || err.message)) || '不明'}）。`,
    detail: 'ほかのアプリがファイルを開いている可能性があります。ファイルを閉じてから［再試行］を押してください。',
    buttons: ['再試行', '終了する'], answers: ['retry', 'quit'], defaultId: 0, cancelId: 1,
  }),
  unreachable: (dir) => ({
    title: 'データの保存先に接続できません',
    message: `データの保存先（${dir}）に接続できません。`,
    detail: 'ネットワークの接続と、サーバーが動いていることを確認してから［再試行］を押してください。\n'
      + '［既定の場所に戻す］を押すと、このパソコンの既定の場所のデータで開きます（データの保存先のデータは削除しません）。',
    buttons: ['再試行', '既定の場所に戻す', '終了する'], answers: ['retry', 'default', 'quit'], defaultId: 0, cancelId: 2,
  }),
  useDefault: (dir) => ({
    title: '既定の場所に戻す',
    message: `既定の場所（${dir}）のデータで開きます。`,
    detail: '今までのデータの保存先のデータは、そのまま残ります。元のデータの保存先に戻す時は、［ファイル］の［データの保存先…］で、そのフォルダに切り替えてください。',
    buttons: ['既定の場所で開く', 'キャンセル'], answers: ['default', 'back'], defaultId: 1, cancelId: 1,
  }),
  inUse: (mark, dir) => ({
    title: 'データの保存先を使っています',
    message: `${mark.host}${mark.user ? `（${mark.user}）` : ''}が、データの保存先（${dir}）を使っています。`,
    detail: `始めた時刻: ${timeText(mark.startedAt)}\n同時に使うと、後から保存した方が、前に保存した変更を消します。相手がモックイメージメーカーを終了してから開いてください。`,
    buttons: ['開く', '終了する'], answers: ['open', 'quit'], defaultId: 1, cancelId: 1,
  }),
};

// 聞く関数を作る。headless では表示せず、環境変数の答えを順に使う
function createAsker({ dialog, headless, env = process.env }) {
  const queued = (() => {
    try {
      const list = JSON.parse(env.MIM_DATA_ANSWERS || '[]');
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  })();
  return async (kind, ...args) => {
    const q = QUESTIONS[kind](...args);
    if (headless) {
      if (env.MIM_DATA_ASK_LOG) fs.appendFileSync(env.MIM_DATA_ASK_LOG, JSON.stringify({ kind, message: q.message }) + '\n', 'utf8');
      const a = queued.shift();
      return q.answers.includes(a) ? a : q.answers[q.cancelId];
    }
    const r = await dialog.showMessageBox({ type: kind === 'useDefault' ? 'question' : 'warning', noLink: true, ...q });
    return q.answers[r.response] || q.answers[q.cancelId];
  };
}

// 指し先を読む。読めない時は聞く（再試行・既定の場所に戻す・終了する）。戻り値は指し先か null（終了する）
async function readLocationAsking(userData, ask) {
  let loc = L.readLocation(userData);
  while (loc.unreadable) {
    const a = await ask('unreadable', L.locationFile(userData));
    if (a === 'quit') return null;
    if (a === 'default' && (await ask('useDefault', L.defaultDataDir(userData))) === 'default' && !(await setAsideAsking(userData, ask))) return null;
    loc = L.readLocation(userData);
  }
  return loc;
}

// 読めない設定ファイルを別の名前で残す。名前を変えられない時（ほかのアプリが開いている）は聞く（検査の指摘 N1）。戻り値 false は終了する
async function setAsideAsking(userData, ask) {
  for (;;) {
    try {
      L.setAsideLocation(userData);
      return true;
    } catch (err) {
      if (err && err.code === 'ENOENT') return true; // 待つ間にファイルがなくなった
      if ((await ask('setAsideFailed', L.locationFile(userData), err)) === 'quit') return false;
    }
  }
}

// 戻り値 { quit: true } か { dir, holder, notice, cleanup() }（holder.stop() で自分の印を削除する。cleanup() は移す前のフォルダの削除。
// notice は移す前のフォルダを残した時の通知文か null）
async function prepareDataLocation({ userData, ask, appVersion }) {
  const loc = await readLocationAsking(userData, ask);
  if (!loc) return { quit: true };
  let dir = loc.dir || L.defaultDataDir(userData);
  while (loc.dir && !(await isReachable(dir))) {
    const a = await ask('unreachable', dir);
    if (a === 'quit') return { quit: true };
    if (a === 'default' && (await ask('useDefault', L.defaultDataDir(userData))) === 'default') {
      L.writeLocation(userData, { dir: null, cleanup: null });
      dir = L.defaultDataDir(userData);
      break;
    }
  }
  const me = ownMark(appVersion);
  const other = otherUserOf(await readMark(dir), me);
  if (other && (await ask('inUse', other, dir)) === 'quit') return { quit: true };
  await fs.promises.mkdir(dir, { recursive: true }).catch(() => {});
  const holder = holdMark(dir, me);
  await holder.ready;
  const after = L.readLocation(userData);
  const kept = after.cleanup ? await keepReason(after.cleanup, me, userData) : null;
  const notice = kept ? keptNotice(after.cleanup, kept) : null;
  return { dir, holder, notice, cleanup: () => finishCleanup({ userData, currentDir: dir, me }) };
}

module.exports = { prepareDataLocation, createAsker, QUESTIONS };
