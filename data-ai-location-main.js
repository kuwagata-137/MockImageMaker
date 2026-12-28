// data-ai-location-main.js — ウィンドウ「データの保存先」の、AI の出力の受け口（v2.2.2。質問 q219。data-location-main.js から分けた）
//  - dataLocation:chooseAi・applyAi  AI の出力の保存先を既定に戻す（data-ai-location.js。v2.2.3 から、別のフォルダは選べない）
//  - dataLocation:organizePlan・organize  「AI の出力」の直下にある今までの出力ファイルを、アプリごとに分ける（ai-output-organize.js）
//  - dataLocation:moveAi  ドキュメントに残っている AI の出力を、今の AI の出力のフォルダへ移す
// どれも再起動は要らない。実行している間は、AI の出力とデータの保存先の変更を止める（exclusive）
'use strict';

const L = require('./data-location');
const { DataLocationError } = require('./data-move');
const { aiOutputDirOf, isOutputReachable, unreachableText, foldersOverlap, moveAiOutput } = require('./data-ai-output');
const { checkAiTarget, changeAiDir } = require('./data-ai-location');
const { planOrganize, organize } = require('./ai-output-organize');
const { fileErrorText } = require('./data-folder');

// placeOf() は今の { userData, dataDir, documentsDir }、docsAi() はドキュメントの AI の出力。ほかは data-location-main.js の共通の処理
function initAiLocation({ ipcMain, userData, placeOf, docsAi, exclusive, progressTo, guarded }) {
  let organizePlan = null; // 確認のウィンドウに表示した、出力ファイルの整理の一覧
  let pendingAi = null; // 決めた AI の出力の保存先（checkAiTarget の戻り値）
  const aiDir = () => aiOutputDirOf(placeOf());

  // AI の出力の保存先がない時と、接続できない時は、フォルダを作り直さずに断る
  async function assertReachable(root) {
    if (await isOutputReachable(placeOf(), root)) return;
    const { state, action } = await unreachableText(root);
    throw new DataLocationError('unreachable', `${state}。${action}`);
  }

  // AI の出力の保存先を、データの保存先に合わせた既定の場所に戻す（v2.2.2 で別に選んだ時だけ使う）。
  // v2.2.3 から、別のフォルダは選べない（ユーザー指示 2026-12-28「AIの出力先とアプリの保存先を分けたくない」）。useDefault のない依頼は断る
  async function chooseAi(_e, req) {
    pendingAi = null;
    if (!(req && req.useDefault)) throw new DataLocationError('bad_folder', 'AI の出力は、データの保存先の中に保存します。別のフォルダは選べません。');
    pendingAi = await checkAiTarget(placeOf(), { useDefault: true });
    return { ok: true, ...pendingAi, network: L.isNetworkPath(pendingAi.target) };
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
    await assertReachable(root);
    const plan = await exclusive('出力ファイルを調べている', () => planOrganize({ root, catalog: req && req.catalog, onProgress: progressTo(e) }));
    organizePlan = { root, plan };
    const folders = plan.folders.map(({ folder, files }) => ({ folder, files: files.map(({ from, to, latest }) => ({ from, to, latest })) }));
    return { ok: true, root, folders, left: plan.left };
  }
  async function applyOrganize(e) {
    if (!organizePlan) throw new DataLocationError('no_target', '［出力ファイルを整理する…］を押し直してください。');
    const { root, plan } = organizePlan;
    organizePlan = null;
    try {
      return { ok: true, ...(await exclusive('出力ファイルを整理している', () => organize({ root, plan, onProgress: progressTo(e) }))) };
    } catch (err) {
      if (err instanceof DataLocationError) throw err;
      throw new DataLocationError('organize_failed', `${fileErrorText(err)}。`);
    }
  }

  // ドキュメントに残っている AI の出力を、今の AI の出力のフォルダへ移す（再起動は要らない）
  async function moveAiLeft(e) {
    const to = aiDir();
    if (await foldersOverlap(docsAi(), to)) throw new DataLocationError('no_target', 'ドキュメントの AI の出力は、すでにデータの保存先の AI の出力のフォルダにあります。');
    await assertReachable(to);
    try {
      const r = await exclusive('AI の出力を移している', () => moveAiOutput({ from: docsAi(), to, onProgress: progressTo(e) }));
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
}

module.exports = { initAiLocation };
