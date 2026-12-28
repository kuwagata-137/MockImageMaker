// data-location-startup.js — 起動した時の、データの保存先の確認（2026-12-21・v2.1.0 の計画外の追加）
// main.js が、アプリのウィンドウを作る前に呼ぶ。次の順に確かめ、データのフォルダを決める。
//  1. 指し先のファイル（data-location.json）があって読めない時は、既定の場所で黙って始めず、
//     ウィンドウ「データの保存先の設定を読み込めません」で［再試行］［既定の場所に戻す］［終了する］を選んでもらう（検査の指摘 B1）
//  2. 選んだ保存先（既定の場所でない）に接続できない時（ネットワークが切れている・サーバーが止まっている）は、空のデータで始めず、
//     ウィンドウ「データの保存先に接続できません」で［再試行］［既定の場所に戻す］［終了する］を選んでもらう（既定の場所に黙って戻らない）
//  3. ほかのパソコンのモックイメージメーカーの新しい印（data-in-use.js）があれば、［開く］［終了する］を選んでもらう
//     その前に、「移動済み」の印があれば、新しい保存先への切り替えを案内する（v2.2.2。data-moved-follow.js。前のデータで黙って開かない）
//     （この後、main.js が、保存できなかった変更のコピーを読み込むかを決める。storage-rescue-choice.js。聞く中身は、data-location-questions.js の QUESTIONS の rescue）
//  4. 自分の印を書く。移す前のフォルダの削除（data-move.js の finishCleanup）は、ウィンドウを作った後に裏で行う。
//     移す前のフォルダを残す時（ネットワークの共有フォルダ・ほかのパソコンが使っている）は、通知文 notice を返す（最初の画面の帯に表示する）
// ウィンドウは Electron の dialog.showMessageBox（アプリのウィンドウより前に表示する）。ウィンドウを表示しない確認用の起動（MIM_HEADLESS=1）では表示せず、
// 環境変数 MIM_DATA_ANSWERS（答えの JSON の並び。なければ 'quit'）で答え、MIM_DATA_ASK_LOG のファイルに聞いた中身を 1 行ずつ書く。
'use strict';

const fs = require('fs');
const L = require('./data-location');
const path = require('path');
const { isReachable, hasEntries } = require('./data-folder');
const { AI_OUTPUT_FOLDER } = require('./data-ai-output');
const { planFollow } = require('./data-moved-follow');
const { ownMark, otherUsers, holdMark } = require('./data-in-use');
const { finishCleanup, keepReason, keptNotice } = require('./data-move');
const { QUESTIONS, joinedNotice } = require('./data-location-questions');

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

// 既定の場所に戻す設定を書く。書けない時（ほかのアプリが開いている）は聞く。戻り値 false は終了する
async function resetAsking(userData, ask) {
  for (;;) {
    try {
      L.writeLocation(userData, { dir: null, cleanup: null });
      return true;
    } catch (err) {
      if ((await ask('resetFailed', L.locationFile(userData), err)) === 'quit') return false;
    }
  }
}

// 戻り値 { quit: true } か { dir, holder, notice, cleanup() }（holder.stop() で自分の印を削除する。cleanup() は移す前のフォルダの削除。
// notice は、移した先へ切り替えた時の通知文と、移す前のフォルダを残した時の通知文。なければ null）。onJoined(marks, dir) は、使用中に、ほかのパソコンが同じ保存先を開いた時に呼ぶ（data-in-use.js の holdMark）。
// onFolder(gone, dir) は、使用中に、保存先のフォルダが見つからなくなった時と戻った時に呼ぶ
async function prepareDataLocation({ userData, ask, appVersion, onJoined = () => false, onFolder = () => false }) {
  const loc = await readLocationAsking(userData, ask);
  if (!loc) return { quit: true };
  let dir = loc.dir || L.defaultDataDir(userData);
  while (loc.dir && !(await isReachable(dir))) {
    const a = await ask('unreachable', dir);
    if (a === 'quit') return { quit: true };
    if (a === 'default' && (await ask('useDefault', L.defaultDataDir(userData))) === 'default') {
      if (!(await resetAsking(userData, ask))) return { quit: true };
      dir = L.defaultDataDir(userData);
      break;
    }
  }
  const plan = await planFollow({ userData, dir, ask });
  if (!plan) return { quit: true };
  dir = plan.dir;
  const me = ownMark(appVersion);
  const others = await otherUsers(dir, me);
  if (others.length && (await ask('inUse', others, dir)) === 'quit') return { quit: true };
  const followed = await plan.commit(others.length > 0);
  if (!followed) return { quit: true };
  await fs.promises.mkdir(dir, { recursive: true }).catch(() => {});
  const holder = holdMark(dir, me, { known: others, onJoined: (marks) => onJoined(marks, dir), onFolder: (gone) => onFolder(gone, dir) });
  await holder.ready;
  const after = L.readLocation(userData);
  const kept = after.cleanup ? await keepReason(after.cleanup, me, userData) : null;
  if (kept && after.aiDir && (await hasEntries(path.join(after.cleanup, AI_OUTPUT_FOLDER)).catch(() => false))) kept.aiDir = after.aiDir; // 移していない AI の出力が、前のフォルダに残っている
  const notice = [...followed, ...(kept ? [keptNotice(after.cleanup, kept)] : [])].join(' ') || null;
  return { dir, holder, notice, cleanup: () => finishCleanup({ userData, currentDir: dir, me }) };
}

module.exports = { prepareDataLocation, createAsker, joinedNotice, QUESTIONS };
