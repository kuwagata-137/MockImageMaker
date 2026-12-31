// data-location-main.js — メインプロセス側の「データの保存先」の受け口（2026-12-21・v2.1.0 の計画外の追加）
// ページのウィンドウ「データの保存先」（アプリのメニューの［ファイル］の［データの保存先…］）から IPC で届く依頼を受ける。
//  - dataLocation:info   今の保存先と、使っている大きさ（画面設計のデータ・資料・合計）
//  - dataLocation:choose フォルダを選ぶウィンドウを開いて保存先を決める（useDefault なら既定の場所）。戻り値 { target, hasData, network, hasOthers }
//    （v2.2.3 から、選んだフォルダをそのまま保存先にする。hasOthers は、選んだフォルダに、ほかのファイルがある時に true〔動かさずに残す〕）
//  - dataLocation:apply  決めた保存先に、データを移す（hasData でない時）か、切り替える（hasData の時）。終わったら再起動する
//    移す時は、保存を止め（storage.freeze）、書き終わるのを待ち、フォルダごとコピーして照らし合わせ、指し先を書く（元のフォルダは再起動の後に削除する。
//    ネットワークの共有フォルダは削除しない）。途中で失敗したら、指し先を書かず、コピーを片付けて、保存を再開する
//  - dataLocation:moveUp   データを 1 段上のフォルダへ移す（v2.2.2。data-move-up.js）。終わったら再起動する
//  - AI の出力の保存先の変更・出力ファイルの整理・ドキュメントに残っている AI の出力の移動は data-ai-location-main.js
//  - dataLocation:lateOutputs  1 段上のフォルダへ切り替えた後に、前のフォルダに後から追加された AI の出力をコピーする（v2.2.2。data-moved-outputs.js。
//    ページが、画面を表示した後に 1 回だけ依頼する）。続けて、保存先の中の「AI の出力」を自動で整理する（v2.2.3。ページは catalog を渡す）。戻り値 { ok, notice }
//  - コピーしている間は、ページに dataLocation:progress（{ done, total, bytes, totalBytes }）を送る
// ウィンドウを表示しない確認用の起動（headless）では、フォルダを選ぶウィンドウを表示せず、環境変数 MIM_DATA_FOLDER のフォルダを選んだものとする。
// どの受け口も例外を投げず、{ ok: true, … } か { ok: false, error: { code, message } }（取りやめは { ok: false, canceled: true }）を返す。
'use strict';

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const L = require('./data-location');
const F = require('./data-folder');
const { checkTarget, moveData, discardCopy, DataLocationError } = require('./data-move');
const { documentsAiDir, aiOutputDirOf, customAiDirOf, inboxDirOf, hasInbox, isOutputReachable, foldersOverlap, maybeSameFolder } = require('./data-ai-output');
const { pauseOutputs } = require('./ai-output-gate');
const { looseFiles } = require('./ai-output-organize');
const { inboxCount } = require('./ai-output-inbox');
const { initAiLocation } = require('./data-ai-location-main');
const { initOldOutput } = require('./data-old-output-main');
const { STATE_FILE_NAME } = require('./storage');
const { ownMark } = require('./data-in-use');
const { appFilesOf } = require('./data-app-files');
const { moveUpInfo, moveUp } = require('./data-move-up');
const { readMoved, removeMoved } = require('./data-moved-mark');
const { isAncestorMove, prepareAncestorMove, assertNotUsed, markMovedToAncestor } = require('./data-move-ancestor');
const { rebindCopy } = require('./storage-rescue');
const { copyLateOutputs } = require('./data-moved-outputs');
const { KNOWN_SCHEMA_VERSION, readStateFiles } = require('./storage-read');

const BUSY_MESSAGE = 'データの保存先を変更しています。終わるまでお待ちください。';
const UNSAVED_MESSAGE = '今のデータの保存先に保存できていない変更があるため、データの保存先を変更できません。保存できてから、もう一度操作してください。';

const MOVED_MESSAGE = '今のデータの保存先のデータは、ほかのパソコンで 1 段上のフォルダへ移動済みのため、データの保存先を変更できません。モックイメージメーカーを再起動して、移した先のデータの保存先に切り替えてください。';

// 新しい版のモックイメージメーカーで保存したデータ（ページは保存を停止している）を、別のフォルダへ移す操作を断る文（v2.3.1 の D3。mock_v*.html の DATA_NEWER_MOVE_TEXT と同じ文）。
// この版は、新しい版が追加したファイルを知らないため、移した先に入らない（v2.2.3 が、v2.3.0 の履歴ファイルを移さなかった）。データのあるフォルダへの切り替えは断らない
const NEWER_MOVE_MESSAGE = '新しい版のモックイメージメーカーで保存したデータのため、この版では、データを別のフォルダへ移せません（この版が知らないファイルが、移した先に入らない可能性があるためです）。'
  + 'モックイメージメーカーを新しい版に更新してから、移してください。データのあるフォルダへの切り替えは、この版でも行えます。';

const INFO_WAIT_MS = 5000; // ウィンドウを開く時に、AI の出力の保存先の応答を待つ時間
const sizeOf = (file) => fsp.stat(file).then((s) => s.size, () => 0);

async function guarded(task) {
  try {
    return await task();
  } catch (err) {
    if (err instanceof DataLocationError) return { ok: false, error: { code: err.code, message: err.message } };
    console.warn('データの保存先の処理で予期しない失敗:', err);
    return { ok: false, error: { code: 'failed', message: `データの保存先を変更できませんでした（${F.fileErrorText(err)}）。` } };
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
  const placeOf = (dataDir) => ({ userData, dataDir, documentsDir: app.getPath('documents') });
  const customAi = () => customAiDirOf(placeOf(current)); // データの保存先と別に選んだ、AI の出力のフォルダ（ない時は null。v2.2.2）
  const aiDirOf = (dataDir) => aiOutputDirOf(placeOf(dataDir)); // データの保存先 dataDir の時の、AI の出力のフォルダ（決めるのは data-ai-output.js の aiOutputDirOf だけ）
  const upArgs = () => ({ current, userData, me: ownMark(), aiDir: customAi() });
  let pending = null; // 決めた保存先 { target, hasData }
  let busy = false;

  // 今の保存先のデータが、この版の知っている形より新しいか（読めない時と、壊れている時は false。ほかの理由で保存を停止している時の動作は変えない）
  const isNewerData = async () => {
    const r = await readStateFiles(current).catch(() => null);
    return !!r && Number.isInteger(r.version) && r.version > KNOWN_SCHEMA_VERSION;
  };
  const refuseNewerMove = async () => { if (await isNewerData()) throw new DataLocationError('newer_data', NEWER_MOVE_MESSAGE); };

  // ai は今の AI の出力のフォルダの大きさ（custom はデータの保存先と別に選んだ場所か、unreachable は保存先に書けないか、missing はそのうち、上のフォルダには接続できて、保存先のフォルダだけがないか。v2.2.2）。aiLeft は、ドキュメントに残っている AI の出力（なければ null。
  // 今の AI の出力のフォルダと重なる時〔保存先が ドキュメント\モックイメージメーカー の時など〕も null。検査の指摘 A1）。
  // total は、移す時にコピーする全部（既定の場所の時は、ドキュメントの AI の出力も含む）
  // v2.2.3 から、既定の場所でない時の AI の出力は、データの保存先の直下のアプリごとのフォルダ（と、整理を待つ「AI の出力」）。件数は、その中だけを数える。
  // loose は、整理する物の数（既定の場所でない時は「AI の出力」の中のフォルダとファイル、既定の場所の時はドキュメントの AI の出力の直下のファイル）
  async function info() {
    const aiDir = aiDirOf(current);
    const custom = !!customAi();
    const inbox = hasInbox(placeOf(current)) && !custom ? inboxDirOf(placeOf(current)) : null;
    const unreachable = !(await isOutputReachable(placeOf(current), aiDir, INFO_WAIT_MS));
    const missing = unreachable && (await F.isReachable(path.dirname(aiDir), INFO_WAIT_MS));
    const noLeft = unreachable || (await foldersOverlap(docsAi(), aiDir));
    const app = await appFilesOf(current).catch(() => null);
    const skipData = (rel) => !app || app.skipCopy(rel) || (custom && app.isOutputRel(rel));
    const aiStats = () => (inbox ? F.folderStats(current, (rel) => !app || !app.isOutputRel(rel)) : F.folderStats(aiDir));
    const [newer, up, loose, designsBytes, materials, data, ai, left, old] = await Promise.all([
      isNewerData(),
      moveUpInfo(upArgs()),
      unreachable ? 0 : (inbox ? inboxCount(inbox) : looseFiles(aiDir).then((l) => l.length)).catch(() => 0),
      sizeOf(path.join(current, STATE_FILE_NAME)),
      F.folderStats(path.join(current, 'files')),
      F.folderStats(current, skipData),
      unreachable ? { files: 0, bytes: 0 } : aiStats().catch(() => ({ files: 0, bytes: 0 })),
      noLeft ? null : F.folderStats(docsAi()).catch(() => null),
      unreachable ? null : oldStats().catch(() => null),
    ]);
    const total = isDefault && !custom ? { files: data.files + ai.files, bytes: data.bytes + ai.bytes } : data;
    return {
      dir: current,
      isDefault,
      defaultDir: L.defaultDataDir(userData),
      network: L.isNetworkPath(current),
      designsBytes,
      materials,
      ai: { dir: aiDir, ...ai, custom, unreachable, missing, loose, inbox, old }, // old は「旧版」のファイルの数と大きさ（数えられない時は null。v2.3.0）。 inbox は、整理する「AI の出力」（既定の場所の時と、別に選んでいる時は null）
      aiLeft: left && left.files ? { dir: docsAi(), ...left } : null,
      total,
      newer, // 新しい版のデータか（データを移す操作を行えない。v2.3.1 の D3）
      up: newer && up.show ? { ...up, ok: false, reason: NEWER_MOVE_MESSAGE } : up,
    };
  }

  async function askFolder(e, title = 'データの保存先のフォルダを選ぶ') {
    if (headless) return process.env.MIM_DATA_FOLDER ? path.resolve(process.env.MIM_DATA_FOLDER) : null;
    const electron = require('electron');
    const options = { title, defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] };
    const owner = e && e.sender ? electron.BrowserWindow.fromWebContents(e.sender) : null;
    const d = dialog || electron.dialog;
    const answer = owner ? await d.showOpenDialog(owner, options) : await d.showOpenDialog(options);
    return answer.canceled || !answer.filePaths.length ? null : answer.filePaths[0];
  }

  // 既定の場所から移す時に、一緒に移すドキュメントの AI の出力（ない時は null）。target は移す先。
  // 移す先とドキュメントの AI の出力が重なる時（例: ドキュメント\モックイメージメーカー を選んだ時）は、一緒に移さない（apply と同じ条件）
  async function aiFromOf(target) {
    if (customAi() || !isDefault || !fs.existsSync(docsAi())) return null;
    return (await foldersOverlap(docsAi(), target)) ? null : docsAi();
  }

  async function choose(e, req) {
    const useDefault = !!(req && req.useDefault);
    pending = null;
    const chosen = useDefault ? null : await askFolder(e);
    if (!useDefault && !chosen) return { ok: false, canceled: true };
    const target = useDefault ? L.defaultDataDir(userData) : path.normalize(chosen); // checkTarget と同じ決め方（選んだフォルダをそのまま保存先にする）
    pending = await checkTarget({ current, chosen, useDefault, userData, aiDir: customAi(), aiFrom: path.isAbsolute(target) ? await aiFromOf(target) : null });
    return { ok: true, target: pending.target, hasData: pending.hasData, network: L.isNetworkPath(pending.target), hasOthers: !!pending.hasOthers };
  }

  async function apply(e) {
    if (!pending) throw new DataLocationError('no_target', '保存先のフォルダを選び直してください。');
    const { target, hasData } = pending;
    if (!hasData) await refuseNewerMove();
    const keepFolder = !hasData && fs.existsSync(target); // 選んだ空のフォルダ。移せなかった時に、なくなったままにしない（v2.2.2）
    const send = progressTo(e);
    await relocate(async () => {
      if (hasData) {
        await probeWrite(target);
        L.writeLocation(userData, { dir: target, cleanup: null });
      } else {
        // 既定の場所から移す時は、ドキュメントの AI の出力も一緒に移す。既定の場所へ戻す時は、保存先の中の AI の出力はコピーしない（元のフォルダに残る）。
        // 移す先とドキュメントの AI の出力が重なる時は、一緒に移さない（再起動の後に削除させない。検査の指摘 A1）
        // AI の出力の保存先を別に選んでいる時は、出力を移さない（v2.2.2）
        const custom = customAi();
        const aiFrom = !custom && isDefault && !(await foldersOverlap(docsAi(), target)) && (await F.folderStats(docsAi()).catch(() => ({ files: 0 }))).files ? docsAi() : null;
        // 今の保存先を含むフォルダへ移す時は、ほかのパソコンが使っていないかを確かめ、移した後に前のフォルダに「移動済み」の印を書く（v2.2.3。data-move-ancestor.js）
        const ancestor = isAncestorMove(current, target);
        const files = ancestor ? await prepareAncestorMove(current, ownMark(), custom) : null;
        const moved = await moveData({ from: current, to: target, onProgress: send, aiFrom, skipAi: !!custom || L.samePath(target, L.defaultDataDir(userData)) });
        // 削除前の最終確認: 複製の先とドキュメントの AI の出力が同じフォルダなら、再起動の後に削除させない（検査の指摘 N-C1）
        const cleanupAi = aiFrom && !(await maybeSameFolder(inboxDirOf(placeOf(target)), aiFrom)) ? aiFrom : null;
        try {
          if (ancestor) await assertNotUsed(current, ownMark()); // コピーの間に、ほかのパソコンが使い始めた時は、コピーを捨てて断る
          if (ancestor) await markMovedToAncestor({ current, target, me: ownMark(), files });
          L.writeLocation(userData, { dir: target, cleanup: current, cleanupAi });
        } catch (err) {
          if (ancestor) await removeMoved(current).catch((e2) => console.warn('「移動済み」の印を削除できませんでした:', e2));
          await discardCopy(target, moved.entries); // 指し先を書けなかった時も、コピーを片付ける（次に選んだ時に、データのあるフォルダと判定させない。ほかのファイルは残す）
          throw err;
        }
        if (ancestor) await rebindCopy(userData, current, target).catch((e2) => console.warn('保存できなかった変更のコピーを付け替えられませんでした:', e2));
      }
    }, async () => {
      if (keepFolder) await fsp.mkdir(target, { recursive: true }).catch((e2) => console.warn('選んだフォルダを作り直せませんでした:', e2));
    });
    pending = null;
    return { ok: true, moved: !hasData };
  }

  // データを 1 段上のフォルダへ移す（v2.2.2）
  async function applyMoveUp(e) {
    await refuseNewerMove();
    await relocate(() => moveUp({ ...upArgs(), onProgress: progressTo(e) }));
    return { ok: true, moved: true };
  }

  // 保存と AI の出力を止めて task を実行し、終わったら再起動する（再起動するまで、保存は止めたまま）。失敗したら保存を再開する
  async function relocate(task, onFail = async () => {}) {
    if (busy) throw new DataLocationError('busy', BUSY_MESSAGE);
    busy = true;
    storage.freeze();
    try {
      await pauseOutputs('データの保存先を変更している', async () => {
        await storage.whenIdle();
        if (await readMoved(current)) throw new DataLocationError('moved', MOVED_MESSAGE);
        if (storage.hasUnsaved()) throw new DataLocationError('unsaved', UNSAVED_MESSAGE);
        await task();
      });
    } catch (err) {
      await onFail();
      storage.unfreeze();
      busy = false;
      throw err;
    }
    await holder.stop();
    setTimeout(restart, 300); // 返事がページに届いてから再起動する
  }

  // 変更している間は、AI の出力を止める（task の間に書いたファイルが、コピーから漏れないように）
  async function exclusive(reason, task) {
    if (busy) throw new DataLocationError('busy', BUSY_MESSAGE);
    busy = true;
    try {
      return await pauseOutputs(reason, task);
    } finally {
      busy = false;
    }
  }
  const progressTo = (e) => (p) => { if (e && e.sender && !e.sender.isDestroyed()) e.sender.send('dataLocation:progress', p); };

  const { oldStats } = initOldOutput({ ipcMain, placeOf: () => placeOf(current), aiDir: () => aiDirOf(current), exclusive, progressTo, guarded });
  const { autoOrganize } = initAiLocation({ ipcMain, userData, placeOf: () => placeOf(current), docsAi, me: ownMark, exclusive, progressTo, guarded });
  ipcMain.handle('dataLocation:info', () => guarded(async () => ({ ok: true, ...(await info()) })));
  ipcMain.handle('dataLocation:choose', (e, req) => guarded(() => choose(e, req)));
  ipcMain.handle('dataLocation:apply', (e) => guarded(() => apply(e)));
  // 起動の後に 1 回だけ実行する。ページを読み込み直した時は、重ねて実行せず、前の結果の文を返す（読み込み直しで帯の知らせを失わないため。v2.2.3）
  let late = null;
  async function afterStart(catalog) {
    const copied = await copyLateOutputs(placeOf(current));
    const organized = await autoOrganize(catalog).catch((err) => { console.warn('出力ファイルを自動で整理できませんでした:', err); return null; });
    return [copied, organized].filter(Boolean).join(' ') || null;
  }
  ipcMain.handle('dataLocation:lateOutputs', (_e, req) => guarded(async () => {
    late = late || afterStart(req && req.catalog);
    return { ok: true, notice: await late };
  }));
  ipcMain.handle('dataLocation:moveUp', (e) => guarded(() => applyMoveUp(e)));

  // 終了する時に、自分の使っている印を削除する（main.js の will-quit）
  return { stop: () => holder.stop() };
}

module.exports = { initDataLocation };
