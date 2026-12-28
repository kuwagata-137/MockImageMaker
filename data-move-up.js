// data-move-up.js — データを 1 段上のフォルダへ移す（v2.2.2 のフォルダ作成ルールの見直し。質問 q219）
// 保存先が「〇〇\モックイメージメーカー」の時に、データを「〇〇」へ移し、フォルダを 1 段浅くする。〇〇はすでにあるフォルダなので、
// data-move.js の moveData（隣にコピーして、フォルダの名前を変える）は使えない。次の順に行う。
//  1. 〇〇の中の「モックイメージメーカー（コピー中）」へ、アプリのファイル（data-app-files.js）だけをコピーし、数と大きさ・designs.json を照らし合わせる
//  2. 移す物の一覧・ファイルごとの大きさと更新日時・designs.json のハッシュ（move-up-plan.json）を書き、1 つずつ〇〇へ移す。designs.json を最後に移す（途中で止まった〇〇を、データのある保存先と判定させない）
//  3. 前のフォルダに「移動済み」の印を置き、指し先を書く。保存できなかった変更のコピー（storage-rescue.js）も、移した先に付け替える。前のフォルダは削除しない（ほかのパソコンが使っている可能性があるため）
// 途中で失敗したら、移した物をコピー中のフォルダへ戻して片付ける。強制終了で残った時は、次に実行した時に一覧を見て戻し、
// 前のフォルダのデータから移し直す。〇〇の designs.json が一覧のハッシュと違う時は、別のデータなので、移さずに断る。
// 止まった後に、ほかのパソコンが〇〇へ追加・変更したファイル（AI の出力・AI メモリなど）がある時も断る。
// コピー中のフォルダを片付ける時に削除するのは、前のフォルダに同じ中身があるファイルだけ。ほかは、前のフォルダの中の「途中で止まった移動のファイル-<日時>」に残す
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const L = require('./data-location');
const F = require('./data-folder');
const Moved = require('./data-moved-mark');
const { STATE_FILE_NAME } = require('./storage');
const { isAppRel, isSystemFile, appFilesOf } = require('./data-app-files');
const { knownFilesOf } = require('./data-moved-files');
const { dropMissingOutputs } = require('./data-moved-outputs');
const { readStateFiles } = require('./storage-read');
const { otherUsers, isMarkFile } = require('./data-in-use');
const { hashOf, rebindCopy } = require('./storage-rescue');
const { verifyCopy, stagingOf, DataLocationError } = require('./data-move');

const PLAN_FILE = 'move-up-plan.json';
const KEPT_FOLDER = '途中で止まった移動のファイル';
const NAMES_SHOWN = 5;
const exists = (p) => fsp.lstat(p).then(() => true, (err) => { if (err.code === 'ENOENT') return false; throw err; });
const listNames = (names) => names.slice(0, NAMES_SHOWN).join('、') + (names.length > NAMES_SHOWN ? ` ほか ${names.length - NAMES_SHOWN} 件` : '');

// 前に途中で止まった時の、移す物の一覧 { entries, stateHash, stamps }（ない時は、空と null）。読めない時は例外（「一覧がない」とみなすと、
// 移した物を戻さずに片付けてしまうため）。aiDir は、別に選んだ AI の出力のフォルダ（今の出力先なので、一覧にあっても動かさない）
// outputs は、前のフォルダのアプリの出力フォルダの名前（小文字の Set。v2.2.3 の出力フォルダも移すため）
async function readPlan(staging, target, aiDir, outputs = null) {
  const none = { entries: [], stateHash: null, stamps: {} };
  let text;
  try {
    text = await F.retryBusy(() => fsp.readFile(path.join(staging, PLAN_FILE), 'utf8'), 3000);
  } catch (err) {
    if (err.code === 'ENOENT') return none;
    throw new Error(`前に途中で止まった移動の記録を読めないため、移せません（${F.fileErrorText(err)}）`);
  }
  let p;
  try {
    p = JSON.parse(text) || {};
  } catch (_) {
    return none;
  }
  const isEntry = (n) => typeof n === 'string' && path.win32.basename(n) === n && isAppRel(n, outputs) && !(aiDir && L.samePath(aiDir, path.join(target, n)));
  return {
    entries: Array.isArray(p.entries) ? p.entries.filter(isEntry) : [],
    stateHash: typeof p.stateHash === 'string' ? p.stateHash : null,
    stamps: p.stamps && typeof p.stamps === 'object' ? p.stamps : {},
  };
}
// 一覧を書く（一時ファイルに書いてから置き換える。書きかけの一覧を残さない）
async function writePlan(staging, plan) {
  const file = path.join(staging, PLAN_FILE);
  await F.retryBusy(() => fsp.writeFile(`${file}.tmp`, JSON.stringify({ version: 1, ...plan }, null, 2), 'utf8'), 3000);
  await F.retryBusy(() => fsp.rename(`${file}.tmp`, file));
}
const isPlanFile = (rel) => rel === PLAN_FILE || rel === `${PLAN_FILE}.tmp`;

const stampOf = (f) => `${f.size}:${Math.round(f.mtimeMs)}`;
// dir の中の、一覧 plan の物のうち、前の移動で移したままのファイルでも、前のフォルダと同じ中身のファイルでもないもの（ほかのパソコンが追加・変更したファイル）
async function changedFiles(dir, plan, current) {
  if (!plan.entries.length) return [];
  const files = await F.listFiles(dir, (rel) => !plan.entries.includes(rel.split(path.sep)[0]));
  const changed = [];
  for (const f of files) {
    const own = f.rel === STATE_FILE_NAME ? !!plan.stateHash && (await stateHashOf(dir)) === plan.stateHash
      : plan.stamps[f.rel] === stampOf(f) || (await F.sameContent(path.join(dir, f.rel), path.join(current, f.rel)));
    if (!own) changed.push(f.rel);
  }
  return changed;
}
const changedReason = (target, names, hasData) => `1 段上のフォルダ（${target}）に、前の移動が途中で止まった後に追加・変更されたファイルがあるため、移せません（${listNames(names)}）。`
  + (hasData ? '1 段上のフォルダのデータを使う時は、［保存先を変更する…］でそのフォルダを選んでください。' : 'そのファイルを別のフォルダへ移してから、もう一度開いてください。');

const stateHashOf = (dir) => fsp.readFile(path.join(dir, STATE_FILE_NAME), 'utf8').then(hashOf, () => null);

// 1 段上のフォルダにある物を調べ、移せない理由を返す（移せる時は ''）
async function blockedBy({ current, target, me, aiDir, outputs }) {
  let names;
  try {
    names = await fsp.readdir(target);
  } catch (err) {
    return `1 段上のフォルダ（${target}）を読めないため、移せません（${F.fileErrorText(err)}）。`;
  }
  const own = [path.basename(current), path.basename(stagingOf(current))];
  if (aiDir && L.samePath(path.dirname(aiDir), target)) own.push(path.basename(aiDir));
  const rest = names.filter((n) => !isSystemFile(n) && !isMarkFile(n) && !own.some((o) => o.toLowerCase() === n.toLowerCase()));
  const others = rest.filter((n) => !isAppRel(n, outputs));
  if (others.length) return `1 段上のフォルダ（${target}）に、モックイメージメーカーの物でないファイルかフォルダがあるため、移せません（${listNames(others)}）。`;
  let plan;
  try {
    plan = await readPlan(stagingOf(current), target, aiDir, outputs);
  } catch (err) {
    return `${err.message}。`;
  }
  const isOwnState = rest.includes(STATE_FILE_NAME) && !!plan.stateHash && (await stateHashOf(target)) === plan.stateHash; // 前に途中で止まった時に、移し終えた designs.json
  if (rest.includes(STATE_FILE_NAME) && !isOwnState) return `1 段上のフォルダ（${target}）に、すでに画面設計のデータがあります。そのデータを使う時は、［保存先を変更する…］でそのフォルダを選んでください。`;
  const same = rest.filter((n) => !plan.entries.includes(n));
  if (same.length) return `1 段上のフォルダ（${target}）に、データと同じ名前のファイルかフォルダがあるため、移せません（${listNames(same)}）。`;
  let changed;
  try {
    changed = await changedFiles(target, plan, current);
  } catch (err) {
    return `1 段上のフォルダ（${target}）のファイルを確認できないため、移せません（${F.fileErrorText(err)}）。`;
  }
  if (changed.length) return changedReason(target, changed, isOwnState);
  return isOwnState ? usedByOthers(target, me) : '';
}

// ほかのパソコンが使っている時の、移せない理由（使っていない時は ''）
async function usedByOthers(current, me) {
  const others = await otherUsers(current, me, { strict: true }).catch((err) => err);
  if (others instanceof Error) return `ほかのパソコンがデータの保存先を使用しているかを確認できないため、移せません（${F.fileErrorText(others)}）。少し待ってから、もう一度開いてください。`;
  const users = others.map((m) => `${m.host}${m.user ? `（${m.user}）` : ''}`);
  return users.length ? `${listNames(users)}が、データの保存先を使っているため、移せません。相手がモックイメージメーカーを終了してから、もう一度開いてください。` : '';
}

// 前のフォルダのアプリの出力フォルダの名前（小文字の Set。読めない時は空）
const outputsOf = (current) => appFilesOf(current).then((a) => new Set(a.outputs.map((n) => n.toLowerCase())), () => new Set());

// 移せるかを返す。戻り値 { show（ボタンを表示するか）, ok, reason, target }。aiDir は、別に選んだ AI の出力のフォルダ（ない時は null）
async function moveUpInfo({ current, userData, me, aiDir = null }) {
  const target = path.dirname(path.resolve(current));
  if (L.samePath(current, L.defaultDataDir(userData)) || path.basename(path.resolve(current)) !== L.DATA_FOLDER_NAME) return { show: false, ok: false, reason: '', target };
  const outputs = await outputsOf(current);
  const reason = (await usedByOthers(current, me)) || (await blockedBy({ current, target, me, aiDir, outputs }));
  return { show: true, ok: !reason, reason, target };
}

// entries を from から to へ移す（to に同じ名前がある物は移さない）
async function moveEntries(from, to, entries) {
  for (const name of entries) {
    if ((await exists(path.join(from, name))) && !(await exists(path.join(to, name)))) await F.retryBusy(() => fsp.rename(path.join(from, name), path.join(to, name)));
  }
}
// 移した物を、コピー中のフォルダへ戻す（designs.json から戻す。途中で止まった〇〇を、データのある保存先と判定させない）
const bringBack = (target, staging, entries) => moveEntries(target, staging, [...entries].reverse());

// 前に途中で止まった移動の物を片付ける。戻し始めた後に、ほかのパソコンが追加・変更したファイルが見つかった時は、1 段上に戻して断る
async function clearStopped({ current, target, staging, aiDir }) {
  const plan = await readPlan(staging, target, aiDir, await outputsOf(current));
  await bringBack(target, staging, plan.entries);
  const changed = await changedFiles(staging, plan, current);
  if (changed.length) {
    const hasData = await exists(path.join(staging, STATE_FILE_NAME));
    await moveEntries(staging, target, plan.entries);
    throw new DataLocationError('stopped_move_changed', changedReason(target, changed, hasData));
  }
  await discardStaging(staging, current);
}

// コピー中のフォルダを片付ける。前のフォルダに同じ中身があるファイルだけを削除し、ほかは、前のフォルダの中の別のフォルダに残す
async function discardStaging(staging, current) {
  await F.removeCopiedFiles(staging, current);
  const rest = (await F.listFiles(staging)).filter((f) => !isPlanFile(f.rel));
  if (rest.length) {
    const kept = await makeKeptFolder(current);
    for (const f of rest) {
      await fsp.mkdir(path.dirname(path.join(kept, f.rel)), { recursive: true });
      await F.retryBusy(() => fsp.rename(path.join(staging, f.rel), path.join(kept, f.rel)));
    }
    console.warn('前のフォルダにない中身のファイルを、削除せずに残しました:', kept, rest.map((f) => f.rel));
  }
  for (const name of [`${PLAN_FILE}.tmp`, PLAN_FILE]) { // 一覧は最後に削除する（途中で止まっても、次に続けられるように）
    await F.retryBusy(() => fsp.unlink(path.join(staging, name)), 3000).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  }
  await F.removeEmptyFolders(staging);
}
async function makeKeptFolder(current) {
  const base = path.join(current, `${KEPT_FOLDER}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}`);
  for (let n = 1; ; n += 1) {
    const dir = n === 1 ? base : `${base}-${n}`;
    try {
      await fsp.mkdir(dir);
      return dir;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// コピー中のフォルダの中身を、1 段上へ移す。戻り値は移した物の名前
async function placeEntries(target, staging) {
  const names = await fsp.readdir(staging);
  const entries = [...names.filter((n) => n !== STATE_FILE_NAME), ...names.filter((n) => n === STATE_FILE_NAME)];
  const stamps = Object.fromEntries((await F.listFiles(staging)).map((f) => [f.rel, stampOf(f)]));
  await writePlan(staging, { entries, stateHash: await stateHashOf(staging), stamps });
  for (const name of entries) {
    if (await exists(path.join(target, name))) throw new Error(`同じ名前のファイルかフォルダ（${name}）があります`);
    await F.retryBusy(() => fsp.rename(path.join(staging, name), path.join(target, name)));
  }
  return entries;
}

// データを 1 段上へ移し、指し先を書く。戻り値 { target }。失敗したら、前のフォルダも指し先も変えずに例外
async function moveUp({ current, userData, me, aiDir = null, onProgress }) {
  const info = await moveUpInfo({ current, userData, me, aiDir });
  if (!info.show || !info.ok) throw new DataLocationError('cannot_move_up', info.reason || '今のデータの保存先は、1 段上のフォルダへ移せません。');
  const { target } = info;
  const staging = stagingOf(current);
  const app = await appFilesOf(current);
  const skip = aiDir ? (rel) => app.skipCopy(rel) || app.isOutputRel(rel) : app.skipCopy;
  try {
    await clearStopped({ current, target, staging, aiDir });
    await fsp.mkdir(staging);
    // コピーの前に一覧を作る（この後に変わったファイルは、切り替える時にコピーする）。AI の出力を移さない時は、今の AI の出力の保存先に同じ中身がある出力だけを入れる
    const listed = await knownFilesOf(current);
    const files = aiDir ? await dropMissingOutputs({ from: current, to: aiDir, files: listed }) : listed;
    await F.copyFolder(current, staging, { skip, onProgress });
    await verifyCopy(current, staging, skip);
    const joined = await usedByOthers(current, me); // コピーの間に使い始めたパソコンの変更が、前のフォルダにだけ残らないように
    if (joined) throw new DataLocationError('cannot_move_up', joined);
    const stateHash = await readStateFiles(staging).then((s) => (s.source === 'broken' ? null : hashOf(s.text)), () => null); // 移したデータから計算する
    await placeEntries(target, staging);
    await Moved.writeMoved(current, { ...me, movedAt: undefined, stateHash, files });
    L.writeLocation(userData, { dir: target, cleanup: current });
  } catch (err) {
    console.warn('データを 1 段上のフォルダへ移せませんでした:', err);
    if (err.code === 'stopped_move_changed') throw err; // 1 段上に戻し終えた。前の移動が止まった時のまま残す
    await undo({ current, target, staging, aiDir }).catch((e) => console.warn('途中のファイルを片付けられませんでした（次に移す時に片付けます）:', e));
    if (err instanceof DataLocationError) throw err;
    throw new DataLocationError('copy_failed', `データを移せませんでした（${F.fileErrorText(err)}）。今のデータの保存先は変わっていません。`);
  }
  await rebindCopy(userData, current, target);
  await discardStaging(staging, current).catch((e) => console.warn('コピーに使ったフォルダを削除できませんでした:', staging, e));
  return { target };
}
async function undo({ current, target, staging, aiDir }) {
  await Moved.removeMoved(current);
  await bringBack(target, staging, (await readPlan(staging, target, aiDir, await outputsOf(current))).entries);
  await discardStaging(staging, current);
}

module.exports = { moveUpInfo, moveUp, usedByOthers };
