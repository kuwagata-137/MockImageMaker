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
  let pending = null; // 決めた保存先 { target, hasData }
  let busy = false;

  async function info() {
    const [designsBytes, materials, total] = await Promise.all([
      sizeOf(path.join(current, STATE_FILE_NAME)),
      F.folderStats(path.join(current, 'files')),
      F.folderStats(current, (rel) => rel === IN_USE_FILE),
    ]);
    return {
      dir: current,
      isDefault: L.samePath(current, L.defaultDataDir(userData)),
      defaultDir: L.defaultDataDir(userData),
      network: L.isNetworkPath(current),
      designsBytes,
      materials,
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
        await moveData({ from: current, to: target, onProgress: send });
        try {
          L.writeLocation(userData, { dir: target, cleanup: current });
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

  ipcMain.handle('dataLocation:info', () => guarded(async () => ({ ok: true, ...(await info()) })));
  ipcMain.handle('dataLocation:choose', (e, req) => guarded(() => choose(e, req)));
  ipcMain.handle('dataLocation:apply', (e) => guarded(() => apply(e)));

  // 終了する時に、自分の使っている印を削除する（main.js の will-quit）
  return { stop: () => holder.stop() };
}

module.exports = { initDataLocation };
