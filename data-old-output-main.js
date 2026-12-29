// data-old-output-main.js — ウィンドウ「データの保存先」の［旧版を削除する…］の受け口（v2.3.0。ai-output-old.js）
//  - dataLocation:oldPlan    「旧版」のファイルの一覧を作る（削除しない）。戻り値 { ok, root, folders: [{ folder, files, others }] }
//  - dataLocation:removeOld  一覧のうち、選んだフォルダ（{ folders: [フォルダ名] }）のファイルを削除する。戻り値 { ok, files, bytes, failed }
// 削除するファイルの場所はページから受け取らず、main が覚えた一覧だけを使う。一覧は 1 回だけ使える
'use strict';

const { DataLocationError } = require('./data-move');
const { isOutputReachable, unreachableText } = require('./data-ai-output');
const { listOld, removeOld } = require('./ai-output-old');

// aiDir() は AI の出力の置き場所。ほかは data-location-main.js の共通の処理。戻り値 { oldStats }
function initOldOutput({ ipcMain, placeOf, aiDir, exclusive, progressTo, guarded }) {
  let plan = null; // { root, list }

  async function assertReachable(root) {
    if (await isOutputReachable(placeOf(), root)) return;
    const { state, action } = await unreachableText(root, placeOf());
    throw new DataLocationError('unreachable', `${state}。${action}`);
  }
  async function makePlan() {
    plan = null;
    const root = aiDir();
    await assertReachable(root);
    const list = await listOld(root);
    plan = { root, list };
    return { ok: true, root, folders: list };
  }
  async function remove(e, req) {
    if (!plan) throw new DataLocationError('no_target', '［旧版を削除する…］を押し直してください。');
    const { root, list } = plan;
    plan = null;
    await assertReachable(root);
    const names = new Set(req && Array.isArray(req.folders) ? req.folders : []);
    const r = await exclusive('「旧版」のファイルを削除している', () => removeOld(root, list.filter(({ folder }) => names.has(folder)), progressTo(e)));
    return { ok: true, ...r };
  }
  ipcMain.handle('dataLocation:oldPlan', () => guarded(makePlan));
  ipcMain.handle('dataLocation:removeOld', (e, req) => guarded(() => remove(e, req)));

  // ウィンドウに表示する、「旧版」のファイルの数と大きさ
  async function oldStats() {
    const files = (await listOld(aiDir())).flatMap((x) => x.files);
    return { files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) };
  }
  return { oldStats };
}

module.exports = { initOldOutput };
