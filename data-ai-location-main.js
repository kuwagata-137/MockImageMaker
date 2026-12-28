// data-ai-location-main.js — ウィンドウ「データの保存先」の、AI の出力の受け口（v2.2.2。質問 q219。data-location-main.js から分けた）
//  - dataLocation:chooseAi・applyAi  AI の出力の保存先を既定に戻す（data-ai-location.js。v2.2.3 から、別のフォルダは選べない）
//  - dataLocation:organizePlan・organize  出力ファイルを整理する。データの保存先が既定の場所でない時は、保存先の中の「AI の出力」を、
//    保存先の直下のアプリごとのフォルダへ移す（ai-output-inbox.js。v2.2.3）。既定の場所の時は、ドキュメントの AI の出力の直下のファイルを分ける（ai-output-organize.js）
//  - dataLocation:organizeAuto  起動の後と、AI の出力を移した後に、保存先の中の「AI の出力」を自動で整理する（v2.2.3。autoOrganize）
//  - dataLocation:moveAi  ドキュメントに残っている AI の出力を、データの保存先へ移す
// どれも再起動は要らない。実行している間は、AI の出力とデータの保存先の変更を止める（exclusive）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const L = require('./data-location');
const { DataLocationError } = require('./data-move');
const { aiOutputDirOf, defaultAiDirOf, inboxDirOf, hasInbox, customAiDirOf, isOutputReachable, unreachableText, foldersOverlap, moveAiOutput } = require('./data-ai-output');
const { inboxCount, planInbox, applyInbox, movedCount, outputsAlsoIn } = require('./ai-output-inbox');
const { otherUsers } = require('./data-in-use');
const { checkAiTarget, changeAiDir } = require('./data-ai-location');
const { planOrganize, organize } = require('./ai-output-organize');
const { fileErrorText } = require('./data-folder');

// placeOf() は今の { userData, dataDir, documentsDir }、docsAi() はドキュメントの AI の出力、me() は自分の使っている印（data-in-use.js の ownMark）。
// ほかは data-location-main.js の共通の処理。戻り値 { autoOrganize }
function initAiLocation({ ipcMain, userData, placeOf, docsAi, me = () => null, exclusive, progressTo, guarded }) {
  let organizePlan = null; // 確認のウィンドウに表示した、出力ファイルの整理の一覧
  let pendingAi = null; // 決めた AI の出力の保存先（checkAiTarget の戻り値）
  const aiDir = () => aiOutputDirOf(placeOf());
  // データの保存先の中の「AI の出力」を整理する時の受け入れのフォルダ（整理しない時は null。AI の出力を別に選んでいる時も整理しない）
  const inboxDir = () => (hasInbox(placeOf()) && !customAiDirOf(placeOf()) ? inboxDirOf(placeOf()) : null);

  // AI の出力の保存先がない時と、接続できない時は、フォルダを作り直さずに断る
  async function assertReachable(root) {
    if (await isOutputReachable(placeOf(), root)) return;
    const { state, action } = await unreachableText(root, placeOf());
    throw new DataLocationError('unreachable', `${state}。${action}`);
  }

  // ほかのパソコンがデータの保存先を使っている時は、「AI の出力」を手動でも整理しない（v2.2.2 のパソコンが書いている途中の一時ファイルを移さないため。
  // 自動の整理〔autoOrganize〕と同じ確認。v2.2.3 の点検の指摘 中 5）
  async function assertNoOtherUsers(root) {
    const others = await otherUsers(root, me(), { strict: true }).catch(() => null);
    const again = 'もう一度［出力ファイルを整理する…］を押してください。';
    if (!others) throw new DataLocationError('in_use', `ほかのパソコンがデータの保存先を使っているかを確認できないため、「AI の出力」フォルダの出力ファイルを整理できません。ネットワークの接続を確認してから、${again}`);
    if (others.length) throw new DataLocationError('in_use', `ほかのパソコン（${others.map((m) => m.host).join('、')}）がデータの保存先を使っているため、「AI の出力」フォルダの出力ファイルを整理できません。ほかのパソコンがモックイメージメーカーを終了した後に、${again}`);
  }

  // AI の出力の保存先を、データの保存先に合わせた既定の場所に戻す（v2.2.2 で別に選んだ時だけ使う）。
  // v2.2.3 から、別のフォルダは選べない（ユーザー指示 2026-12-28「AIの出力先とアプリの保存先を分けたくない」）。useDefault のない依頼は断る
  async function chooseAi(_e, req) {
    pendingAi = null;
    if (!(req && req.useDefault)) throw new DataLocationError('bad_folder', 'AI の出力は、データの保存先の中に保存します。別のフォルダは選べません。');
    pendingAi = await checkAiTarget(placeOf(), { useDefault: true });
    return { ok: true, ...pendingAi, outputDir: defaultAiDirOf(placeOf()), network: L.isNetworkPath(pendingAi.target) }; // outputDir は、これからの出力の置き場所（v2.2.3）
  }

  async function applyAi(e) {
    if (!pendingAi) throw new DataLocationError('no_target', 'AI の出力の保存先のフォルダを選び直してください。');
    const plan = pendingAi;
    pendingAi = null;
    const r = await exclusive('AI の出力の保存先を変更している', () => changeAiDir({ userData }, plan, progressTo(e)));
    return { ok: true, ...r, target: plan.target, from: plan.from };
  }

  // 出力ファイルの整理の一覧を作る。catalog はページが今のデータから作った、出力の名前の一覧（ai-output-identify.js）
  async function makeOrganizePlan(e, req) {
    organizePlan = null;
    const root = aiDir();
    const inbox = inboxDir();
    const catalog = req && req.catalog;
    await assertReachable(root);
    if (inbox) await assertNoOtherUsers(root);
    const plan = await exclusive('出力ファイルを調べている', () => (inbox
      ? planInbox({ root, inbox, catalog, onProgress: progressTo(e) })
      : planOrganize({ root, catalog, onProgress: progressTo(e) })));
    organizePlan = { root, inbox, catalog, plan };
    const folders = plan.folders.map(({ folder, files }) => ({ folder, files: files.map(({ from, to, latest }) => ({ from, to, latest })) }));
    return { ok: true, root, inbox, merges: plan.merges || [], folders, left: plan.left };
  }
  // 戻り値 { latest, old, merged, failed, left }（merged は、アプリごとのフォルダを移したファイルの数）
  async function applyOrganize(e) {
    if (!organizePlan) throw new DataLocationError('no_target', '［出力ファイルを整理する…］を押し直してください。');
    const { root, inbox, catalog, plan } = organizePlan;
    organizePlan = null;
    if (inbox) await assertNoOtherUsers(root); // 一覧を表示している間に、ほかのパソコンが使い始めた時
    try {
      const r = await exclusive('出力ファイルを整理している', () => (inbox
        ? applyInbox({ root, inbox, catalog, onProgress: progressTo(e) }) // 一覧を作った後に移ってきた物も含めて、作り直した一覧で整理する
        : organize({ root, plan, onProgress: progressTo(e) })));
      return { ok: true, merged: 0, left: [], ...r };
    } catch (err) {
      if (err instanceof DataLocationError) throw err;
      throw new DataLocationError('organize_failed', `${fileErrorText(err)}。`);
    }
  }

  // 自動の整理（起動の後と、AI の出力を移した後）。データの保存先をほかのパソコンが使っている時は行わない（v2.2.2 のパソコンが「AI の出力」に書いている可能性があるため）。
  // 戻り値は、最初の画面の帯に表示する文（知らせることがない時は null）
  async function autoOrganize(catalog) {
    const inbox = inboxDir();
    if (!inbox || L.readLocation(userData).cleanupAi) return null; // ドキュメントの AI の出力の削除（data-move.js の removeAiLeft）が終わるまで待つ
    if (!(await inboxCount(inbox).catch(() => 0))) return null;
    const root = aiDir();
    const later = '［ファイル］の［データの保存先…］の［出力ファイルを整理する…］で整理できます。次に起動した時にも、もう一度整理します。';
    const others = await otherUsers(root, me(), { strict: true }).catch(() => null);
    if (!others) return `ほかのパソコンがデータの保存先を使っているかを確認できないため、「AI の出力」フォルダ（${inbox}）の出力ファイルを整理しませんでした。${later}`;
    if (others.length) return `ほかのパソコン（${others.map((m) => m.host).join('、')}）がデータの保存先を使っているため、「AI の出力」フォルダ（${inbox}）の出力ファイルを、アプリごとのフォルダへ整理しませんでした。ほかのパソコンがモックイメージメーカーを終了した後に、${later}`;
    if (!(await isOutputReachable(placeOf(), root))) return null;
    let r;
    try {
      r = await exclusive('出力ファイルを整理している', () => applyInbox({ root, inbox, catalog }));
    } catch (err) {
      if (err instanceof DataLocationError) return null; // データの保存先を変更している
      console.warn('「AI の出力」フォルダを整理できませんでした:', err);
      return `「AI の出力」フォルダ（${inbox}）の出力ファイルを整理できませんでした（${fileErrorText(err)}）。${later}`;
    }
    const sameLeft = await rememberLeft(userData, inbox, r);
    return movedCount(r) || !sameLeft ? autoNotice(inbox, r) : null; // 移した物がなく、前回と同じ物だけが残った時は、起動のたびに知らせない（v2.2.3 の点検の指摘 低 7）
  }

  // ドキュメントに残っている AI の出力を、データの保存先へ移す（再起動は要らない。データの保存先が既定の場所でない時は「AI の出力」へ入れ、自動の整理で直下へ移す）
  async function moveAiLeft(e) {
    const to = inboxDir() || aiDir();
    if (await foldersOverlap(docsAi(), to)) throw new DataLocationError('no_target', 'ドキュメントの AI の出力は、すでにデータの保存先の AI の出力のフォルダにあります。');
    await assertReachable(to);
    try {
      const alsoIn = inboxDir() ? await outputsAlsoIn(aiDir()) : null; // 前に整理して直下へ移した出力も比べる（v2.2.3）
      const r = await exclusive('AI の出力を移している', () => moveAiOutput({ from: docsAi(), to, onProgress: progressTo(e), alsoIn }));
      return { ok: true, files: r.files, bytes: r.bytes, removed: r.removed, from: docsAi() };
    } catch (err) {
      if (err instanceof DataLocationError) throw err;
      throw new DataLocationError('copy_failed', `AI の出力を移せませんでした（${fileErrorText(err)}）。ドキュメントの AI の出力は、そのまま残っています。`);
    }
  }

  ipcMain.handle('dataLocation:chooseAi', (e, req) => guarded(() => chooseAi(e, req)));
  ipcMain.handle('dataLocation:applyAi', (e) => guarded(() => applyAi(e)));
  ipcMain.handle('dataLocation:organizePlan', (e, req) => guarded(() => makeOrganizePlan(e, req)));
  ipcMain.handle('dataLocation:organize', (e) => guarded(() => applyOrganize(e)));
  ipcMain.handle('dataLocation:moveAi', (e) => guarded(() => moveAiLeft(e)));
  ipcMain.handle('dataLocation:organizeAuto', (_e, req) => guarded(async () => ({ ok: true, notice: await autoOrganize(req && req.catalog) })));
  return { autoOrganize };
}

// 自動の整理で移せなかった物（判別できないファイルなど）の名前を、userData の小さなファイルに覚える。戻り値は、前回の自動の整理と同じ物だけが残ったか
const LEFT_FILE = 'ai-output-left.json';
async function rememberLeft(userData, inbox, r) {
  const file = path.join(userData, LEFT_FILE);
  const now = { inbox: path.resolve(inbox).toLowerCase(), names: [...r.left, ...r.failed].map((x) => x.name).sort() };
  const before = await fsp.readFile(file, 'utf8').then(JSON.parse, () => null);
  const same = !!before && before.inbox === now.inbox && JSON.stringify(before.names) === JSON.stringify(now.names);
  if (same) return true;
  const saved = now.names.length ? fsp.writeFile(file, JSON.stringify(now), 'utf8') : fsp.unlink(file);
  await saved.catch((err) => { if (err.code !== 'ENOENT') console.warn('移せなかった出力ファイルの一覧を書けませんでした:', err); });
  return false;
}

// 自動の整理の結果の文
function autoNotice(inbox, r) {
  const moved = movedCount(r);
  const rest = r.left.length + r.failed.length;
  if (!moved && !rest) return null;
  return [
    moved ? `「AI の出力」フォルダの出力ファイル ${moved} 件を、データの保存先の直下のアプリごとのフォルダへ移しました。` : '',
    r.removed ? '空になった「AI の出力」フォルダを削除しました。' : '',
    rest ? `移せなかったファイル ${rest} 件は、「AI の出力」フォルダ（${inbox}）に残しています。［ファイル］の［データの保存先…］の［出力ファイルを整理する…］で、理由を確認できます。` : '',
  ].join('');
}

module.exports = { initAiLocation };
