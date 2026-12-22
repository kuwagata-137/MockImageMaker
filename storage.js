// storage.js — メインプロセス側のファイル保存（CheckListMaker の storage.js から写した）
// 役割:
//  - 画面設計の一覧全体を <userData>/data/designs.json に読み書きする
//  - 書き込みは tmp に書いてから置き換える。直前の世代を .bak に残す
//  - 本体が読めなければ .bak を読む（読めない本体は別の名前で残す）。どちらも読めなければ { ok: false } を返し、ページは保存を止める
//  - 本体がなく、書き終わった .tmp があれば .tmp を読む（本体を .bak へ回した後に置き換えられなかったとき。.bak より新しい）
//  - Windows で一時的に書けない（EPERM・EBUSY・EACCES）ときは、少し待ってやり直す
//  - 書き込みは 1 つずつ行い、書いている間に届いた保存は、最新の中身だけを次に書く（storage-queue.js。2026-12-21）。終了の前に whenIdle() で書き終わりを待てる
//  - データのフォルダは、データの保存先の指し先（data-location.js）が指すフォルダ（なければ <userData>/data）。起動の時に 1 回だけ決める（2026-12-21）
//  - 保存に失敗した中身は 30 秒ごとに書き直し、書けたら onRecovered で知らせる。失敗したまま終了する時と、終了の時に書き込みが
//    QUIT_WAIT_MS で終わらない時は、このパソコンにコピーを残す（flushRescue・storage-rescue.js。2026-12-21）
//  - データの保存先を変えている間は、保存を断る（freeze。data-location-main.js）
// CheckListMaker の画像の保存（image:*・使われない画像の掃除）は写していない。
// ページ側の対になる処理は mock_v*.html の FileAdapter。
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const { dataDirOf, defaultDataDir, samePath } = require('./data-location');
const { isReachable } = require('./data-folder');
const { writeRescue, removeRescue, pickRescue } = require('./storage-rescue');
const { createSaveQueue } = require('./storage-queue');

const STATE_FILE_NAME = 'designs.json';

// Windows では、ほかのアプリ（ウイルス対策・エクスプローラーのプレビューなど）が一瞬ファイルをつかんでいると、書き込み・名前の変更が
// EPERM・EBUSY・EACCES で失敗する。少し待ってやり直す（待つのは合わせて約 3 秒。デバッグとリリースの見直し①-1）
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const BUSY_WAITS = [50, 100, 200, 400, 800, 1600];
async function retryBusy(fn) {
  for (let i = 0; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!BUSY_CODES.has(err && err.code) || i >= BUSY_WAITS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, BUSY_WAITS[i]));
    }
  }
}

const RETRY_MS = 30000; // 保存に失敗した中身を書き直す間隔
const QUIT_WAIT_MS = 10000; // 終了の時に、書き込みの終わりを待つ時間の上限（接続が切れた共有フォルダは、数十秒待ってから失敗することがある）
const FROZEN_MESSAGE = 'データの保存先を変更しているため、保存できません。';

// options.dataDir はデータのフォルダ（main.js が起動の確認の後に渡す。省くと指し先から決める）。
// options.onRecovered は、失敗した保存を書き直せた時に呼ぶ関数。options.startNotice は、最初の読み込みで帯に表示する通知文
function initStorage(app, ipcMain, { dataDir: fixedDir = null, onRecovered = null, startNotice = null } = {}) {
  const userData = app.getPath('userData');
  const dir = fixedDir || dataDirOf(userData);
  const isDefaultDir = samePath(dir, defaultDataDir(userData));
  const dataDir = () => dir;
  const stateFile = () => path.join(dataDir(), STATE_FILE_NAME);

  // ── 読み込み ─────────────────────────────────────────────
  // 戻り値 { status: 'ok', text } か { status: 'missing' }（ファイルが無い）か { status: 'bad', error }（読めない・壊れている）
  async function readJsonFile(file) {
    let text;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return { status: 'missing' };
      return { status: 'bad', error: String(err.code || err.message || err) };
    }
    try {
      JSON.parse(text);
      return { status: 'ok', text };
    } catch (_) {
      return { status: 'bad', error: 'JSON が壊れています' };
    }
  }

  // 読めない本体を、消えないように別の名前で写しておく（次の保存で .bak へ回り、その次に消えるため）
  async function keepUnreadable(file) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
    const copy = `${file}.unreadable-${stamp}`;
    await fsp.copyFile(file, copy);
    return path.basename(copy);
  }

  // 本体が読めず .bak から読んだか。そのときの最初の保存では、読めない本体を .bak へ回さない（回すと良い .bak を上書きする。
  // 読めない本体は keepUnreadable で別の名前に写してある。デバッグとリリースの見直し①-6）
  let mainUnreadable = false;

  // 戻り値 { json, notice }。json が null なら初めての起動。notice があれば、ページの上の帯に出す。
  // 本体が読めず .bak も読めないとき、読めない本体を写せないときは例外（ページは保存を止める）。
  // CheckListMaker は「どちらも読めなければ初めての起動」とみなすため、壊れたデータを次の保存で上書きして消す。
  async function readStateJson() {
    const main = await readJsonFile(stateFile());
    if (main.status === 'ok') return { json: main.text, notice: null };
    // 本体がなく、書き終わった .tmp があれば、それが最後の保存（本体を .bak へ回した後に、.tmp を本体へ置き換えられなかった。
    // 書きかけの .tmp は JSON が壊れているので読まない）。見直し①-1
    if (main.status === 'missing') {
      const tmp = await readJsonFile(stateFile() + '.tmp');
      if (tmp.status === 'ok') return { json: tmp.text, notice: null };
    }
    const bak = await readJsonFile(stateFile() + '.bak');
    if (main.status === 'missing' && bak.status === 'missing') return { json: null, notice: null };
    if (bak.status !== 'ok') {
      throw new Error(`${STATE_FILE_NAME} を読めません（${main.error || 'ファイルがありません'}）。1 つ前の保存（.bak）も読めません`);
    }
    let notice = `${STATE_FILE_NAME} が見つからないため、1 つ前の保存（.bak）から読み込みました。最後の変更が抜けているかもしれません。`;
    if (main.status === 'bad') {
      const kept = await keepUnreadable(stateFile());
      mainUnreadable = true;
      notice = `${STATE_FILE_NAME} を読めなかった（${main.error}）ため、1 つ前の保存（.bak）から読み込みました。最後の変更が抜けているかもしれません。読めなかったファイルは ${kept} として残しました。`;
    }
    return { json: bak.text, notice };
  }

  // ── 書き込み（tmp に書く → 今の本体を .bak へ → tmp を本体へ）─────
  // どこで落ちても「前の版か新しい版のどちらか」が必ず読める。
  async function writeState(json) {
    await fsp.mkdir(dataDir(), { recursive: true });
    const file = stateFile();
    const tmp = file + '.tmp';
    await retryBusy(() => fsp.writeFile(tmp, json, 'utf8'));
    if (!mainUnreadable) {
      try {
        await retryBusy(() => fsp.rename(file, file + '.bak'));
      } catch (_) {
        /* 初回は本体が無い（つかまれたまま回せないときも、.bak を新しくせずに続ける。次の rename が本体を置き換える） */
      }
    }
    await retryBusy(() => fsp.rename(tmp, file));
    mainUnreadable = false;
  }

  // 書き込みの列（storage-queue.js）。書けた後に、起動の時に読み込んだコピーがあれば削除する
  let frozen = false;
  let rescueInUse = false; // 起動の時に、このパソコンに残したコピーを読み込んだか
  const queue = createSaveQueue({
    write: writeState,
    afterWrite: async () => {
      if (!rescueInUse) return;
      rescueInUse = false;
      await removeRescue(userData);
    },
    retryMs: RETRY_MS,
    onRecovered,
    isFrozen: () => frozen,
  });
  const { enqueue, whenIdle } = queue;

  ipcMain.handle('storage:load', async () => {
    try {
      // 選んだ保存先（既定の場所でない）に接続できない時は、空のデータで始めない（起動の時の確認の後に切れた時）
      if (!isDefaultDir && !(await isReachable(dir))) throw new Error('データの保存先に接続できません。ネットワークの接続を確認してから、モックイメージメーカーを起動し直してください');
      const r = await readStateJson();
      const rescue = await pickRescue(userData, stateFile());
      if (rescue && rescue.use) rescueInUse = true;
      const notices = rescue && rescue.use ? [rescue.notice] : [r.notice, rescue && rescue.notice];
      const notice = [...notices, startNotice].filter(Boolean).join(' ') || null;
      return { ok: true, json: rescue && rescue.use ? rescue.text : r.json, notice };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  ipcMain.handle('storage:save', (_e, json) => {
    if (typeof json !== 'string' || !json) {
      return { ok: false, error: '保存するデータが正しくありません。' };
    }
    if (frozen) return { ok: false, error: FROZEN_MESSAGE };
    return enqueue(json)
      .then(() => ({ ok: true }))
      .catch((err) => ({ ok: false, error: String(err.message || err) }));
  });

  // 終了の前に、保存に失敗したままの中身があれば、このパソコンにコピーを残す（戻り値はコピーの場所か null）。
  // 書き込みが timeoutMs で終わらない時は、書いている途中の中身と並んでいる最新の中身（queue.newest）をコピーに残す（検査の指摘 B3）
  async function flushRescue(timeoutMs = QUIT_WAIT_MS) {
    const idle = await queue.whenIdle(timeoutMs);
    const json = idle ? queue.unsaved() : queue.newest();
    if (json === null) return null;
    try {
      return await writeRescue(userData, json);
    } catch (err) {
      console.warn('保存できなかった変更のコピーを残せませんでした:', err);
      return null;
    }
  }

  // whenIdle は、並んでいる書き込みが全部終わるのを待つ（main.js の will-quit）。
  // dataDir はデータのフォルダの場所を返す関数（資料の置き場 materials-main.js が、同じフォルダの下の files/ と designs.json.bak を使う）。
  // freeze・unfreeze は、データの保存先を変えている間の保存の停止と再開（data-location-main.js）
  return {
    whenIdle,
    dataDir,
    flushRescue,
    freeze: () => { frozen = true; },
    unfreeze: () => { frozen = false; },
    hasUnsaved: () => queue.unsaved() !== null,
  };
}

module.exports = { initStorage, STATE_FILE_NAME };
