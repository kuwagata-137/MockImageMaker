// data-location-main.js — メインプロセス側の「データの保存先」の受け口（2026-12-21・v2.1.0 の計画外の追加）
// ページのウィンドウ「データの保存先」（アプリのメニューの［ファイル］の［データの保存先…］）から IPC で届く依頼を受ける。
//  - dataLocation:info   今の保存先と、使っている大きさ（画面設計のデータ・資料・合計）
//  - dataLocation:choose フォルダを選ぶウィンドウを開いて保存先を決める（useDefault なら既定の場所）。戻り値 { target, hasData }
//  - dataLocation:apply  決めた保存先に、データを移す（hasData でない時）か、切り替える（hasData の時）。終わったら再起動する
//    移す時は、保存を止め（storage.freeze）、書き終わるのを待ち、フォルダごとコピーして照らし合わせ、指し先を書く（元のフォルダは再起動の後に削除する。
//    ネットワークの共有フォルダは削除しない）。途中で失敗したら、指し先を書かず、コピーを片付けて、保存を再開する
//  - コピーしている間は、ページに dataLocation:progress（{ done, total, bytes, totalBytes }）を送る
// ウィンドウを表示しない確認用の起動（headless）では、フォルダを選ぶウィンドウを表示せず、環境変数 MIM_DATA_FOLDER のフォルダを選んだものとする。
// どの受け口も例外を投げず、{ ok: true, … } か { ok: false, error: { code, message } }（取りやめは { ok: false, canceled: true }）を返す。
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const L = require('./data-location');
const F = require('./data-folder');
const { checkTarget, moveData, discardCopy, DataLocationError } = require('./data-move');
const { AI_OUTPUT_FOLDER, documentsAiDir, aiOutputDirOf, foldersOverlap, maybeSameFolder, moveAiOutput } = require('./data-ai-output');
const { STATE_FILE_NAME } = require('./storage');
const { IN_USE_FILE } = require('./data-in-use');

const sizeOf = (file) => fsp.stat(file).then((s) => s.size, () => 0);

async function guarded(task) {
  try {
    return await task();
  } catch (err) {
    if (err instanceof DataLocationError) return { ok: false, error: { code: err.code, message: err.message } };
    console.warn('データの保存先の処理で予期しない失敗:', err);
    return { ok: false, error: { code: 'failed', message: `データの保存先を変更できませんでした（${(err && err.message) || err}）。` } };
  }
}

// 書き込めるかを確かめる（切り替える先のフォルダ。読むだけの共有フォルダを選んだ時に、再起動の前に断る）
async function probeWrite(dir) {
  const file = path.join(dir, `.write-check-${process.pid}`);
  try {
    await fsp.writeFile(file, 'ok', 'utf8');
    await fsp.unlink(file);
  } catch (_) {
    throw new DataLocationError('not_writable', `保存先のフォルダ（${dir}）にファイルを書き込めません。フォルダに書き込む権限を確認してください。`);
  }
}

// storage: initStorage の戻り値。holder: 自分の使っている印（data-in-use.js の holdMark の戻り値）。restart(): 再起動する
function initDataLocation({ app, ipcMain, storage, holder, headless = false, dialog = null, restart }) {
  const userData = app.getPath('userData');
  const current = storage.dataDir();
  const isDefault = L.samePath(current, L.defaultDataDir(userData));
  const docsAi = () => documentsAiDir(app.getPath('documents')); // ドキュメントの AI の出力のフォルダ
  let pending = null; // 決めた保存先 { target, hasData }
  let busy = false;

  // ai は今の AI の出力のフォルダの大きさ。aiLeft は、既定の場所でない保存先の時に、ドキュメントに残っている AI の出力（なければ null。
  // 今の AI の出力のフォルダと重なる時〔保存先が ドキュメント\モックイメージメーカー の時など〕も null。検査の指摘 A1）。
  // total は、移す時にコピーする全部（既定の場所の時は、ドキュメントの AI の出力も含む）
  async function info() {
    const aiDir = aiOutputDirOf({ userData, dataDir: current, documentsDir: app.getPath('documents') });
    const noLeft = isDefault || (await foldersOverlap(docsAi(), aiDir));
    const [designsBytes, materials, data, ai, left] = await Promise.all([
      sizeOf(path.join(current, STATE_FILE_NAME)),
      F.folderStats(path.join(current, 'files')),
      F.folderStats(current, (rel) => rel === IN_USE_FILE),
      F.folderStats(aiDir).catch(() => ({ files: 0, bytes: 0 })),
      noLeft ? null : F.folderStats(docsAi()).catch(() => null),
    ]);
    const total = isDefault ? { files: data.files + ai.files, bytes: data.bytes + ai.bytes } : data;
    return {
      dir: current,
      isDefault,
      defaultDir: L.defaultDataDir(userData),
      network: L.isNetworkPath(current),
      designsBytes,
      materials,
      ai: { dir: aiDir, ...ai },
      aiLeft: left && left.files ? { dir: docsAi(), ...left } : null,
      total,
    };
  }

  async function askFolder(e) {
    if (headless) return process.env.MIM_DATA_FOLDER ? path.resolve(process.env.MIM_DATA_FOLDER) : null;
    const electron = require('electron');
    const options = { title: 'データの保存先のフォルダを選ぶ', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] };
    const owner = e && e.sender ? electron.BrowserWindow.fromWebContents(e.sender) : null;
    const d = dialog || electron.dialog;
    const answer = owner ? await d.showOpenDialog(owner, options) : await d.showOpenDialog(options);
    return answer.canceled || !answer.filePaths.length ? null : answer.filePaths[0];
  }

  async function choose(e, req) {
    const useDefault = !!(req && req.useDefault);
    pending = null;
    const chosen = useDefault ? null : await askFolder(e);
    if (!useDefault && !chosen) return { ok: false, canceled: true };
    pending = await checkTarget({ current, chosen, useDefault, userData });
    return { ok: true, target: pending.target, hasData: pending.hasData, network: L.isNetworkPath(pending.target) };
  }

  async function apply(e) {
    if (!pending) throw new DataLocationError('no_target', '保存先のフォルダを選び直してください。');
    if (busy) throw new DataLocationError('busy', 'データの保存先を変更しています。終わるまでお待ちください。');
    const { target, hasData } = pending;
    busy = true;
    storage.freeze();
    try {
      await storage.whenIdle();
      if (storage.hasUnsaved()) throw new DataLocationError('unsaved', '今のデータの保存先に保存できていない変更があるため、データの保存先を変更できません。保存できてから、もう一度操作してください。');
      if (hasData) {
        await probeWrite(target);
        L.writeLocation(userData, { dir: target, cleanup: null });
      } else {
        const send = (p) => { if (e && e.sender && !e.sender.isDestroyed()) e.sender.send('dataLocation:progress', p); };
        // 既定の場所から移す時は、ドキュメントの AI の出力も一緒に移す。既定の場所へ戻す時は、保存先の中の AI の出力はコピーしない（元のフォルダに残る）。
        // 移す先とドキュメントの AI の出力が重なる時は、一緒に移さない（再起動の後に削除させない。検査の指摘 A1）
        const aiFrom = isDefault && !(await foldersOverlap(docsAi(), target)) && (await F.folderStats(docsAi()).catch(() => ({ files: 0 }))).files ? docsAi() : null;
        await moveData({ from: current, to: target, onProgress: send, aiFrom, skipAi: L.samePath(target, L.defaultDataDir(userData)) });
        // 削除前の最終確認: 複製の先とドキュメントの AI の出力が同じフォルダなら、再起動の後に削除させない（検査の指摘 N-C1）
        const cleanupAi = aiFrom && !(await maybeSameFolder(path.join(target, AI_OUTPUT_FOLDER), aiFrom)) ? aiFrom : null;
        try {
          L.writeLocation(userData, { dir: target, cleanup: current, cleanupAi });
        } catch (err) {
          await discardCopy(target); // 指し先を書けなかった時も、コピーを片付ける（次に選んだ時に、データのあるフォルダと判定させない）
          throw err;
        }
      }
    } catch (err) {
      storage.unfreeze();
      busy = false;
      throw err;
    }
    pending = null;
    await holder.stop();
    setTimeout(restart, 300); // 返事がページに届いてから再起動する
    return { ok: true, moved: !hasData };
  }

  // 既定の場所でない保存先の時に、ドキュメントに残っている AI の出力を <保存先>\AI の出力 へ移す（再起動は要らない）
  async function moveAiLeft(e) {
    if (isDefault) throw new DataLocationError('no_target', '既定の場所の時は、AI の出力を移せません。');
    const to = path.join(current, AI_OUTPUT_FOLDER);
    if (await foldersOverlap(docsAi(), to)) throw new DataLocationError('no_target', 'ドキュメントの AI の出力は、すでにデータの保存先の AI の出力のフォルダにあります。');
    if (busy) throw new DataLocationError('busy', 'データの保存先を変更しています。終わるまでお待ちください。');
    busy = true;
    try {
      const send = (p) => { if (e && e.sender && !e.sender.isDestroyed()) e.sender.send('dataLocation:progress', p); };
      const r = await moveAiOutput({ from: docsAi(), to, onProgress: send });
      return { ok: true, files: r.files, bytes: r.bytes, removed: r.removed, from: docsAi() };
    } catch (err) {
      throw new DataLocationError('copy_failed', `AI の出力を移せませんでした（${(err && err.message) || err}）。ドキュメントの AI の出力は、そのまま残っています。`);
    } finally {
      busy = false;
    }
  }

  ipcMain.handle('dataLocation:info', () => guarded(async () => ({ ok: true, ...(await info()) })));
  ipcMain.handle('dataLocation:choose', (e, req) => guarded(() => choose(e, req)));
  ipcMain.handle('dataLocation:apply', (e) => guarded(() => apply(e)));
  ipcMain.handle('dataLocation:moveAi', (e) => guarded(() => moveAiLeft(e)));

  // 終了する時に、自分の使っている印を削除する（main.js の will-quit）
  return { stop: () => holder.stop() };
}

module.exports = { initDataLocation };
