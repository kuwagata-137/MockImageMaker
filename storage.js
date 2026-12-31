// storage.js — メインプロセス側のファイル保存（CheckListMaker の storage.js から写した）
// 役割:
//  - 画面設計の一覧全体を <userData>/data/designs.json に読み書きする
//  - 履歴の行の写しは、designs.json から分離して、履歴ファイルに保存する（storage-history.js・storage-history-payload.js。v2.3.0）。
//    履歴ファイルを先に書き、書き終えてから designs.json を置き換える。参照されなくなった履歴ファイルは、起動の後に削除する（storage-history-sweep.js）
//  - 版 4 までのデータは、最初の保存の直前に、控えを作ってから版 5 に移行する（storage-migrate-v5.js。v2.3.0）
//  - 書き込みは tmp に書いてから置き換える。直前の世代を .bak に残す
//  - 本体が読めない・一部が壊れている時は .bak を読む（読めない本体は別の名前で残す）。どちらも読めなければ { ok: false } を返し、ページは保存を止める
//    （読み取りと検査は storage-read.js）
//  - 本体がなく、書き終わった .tmp があれば .tmp を読む（本体を .bak へ回した後に置き換えられなかったとき。.bak より新しい）
//  - Windows で一時的に書けない・読めない（EPERM・EBUSY・EACCES）ときは、少し待ってやり直す
//  - 書き込みは 1 つずつ行い、書いている間に届いた保存は、最新の中身だけを次に書く（storage-queue.js。2026-12-21）。終了の前に whenIdle() で書き終わりを待てる
//  - データのフォルダは、データの保存先の指し先（data-location.js）が指すフォルダ（なければ <userData>/data）。起動の時に 1 回だけ決める（2026-12-21）
//  - 保存できなかった変更のコピーがあれば、起動の時に、読み込むかを決める（resolveRescue。storage-rescue-choice.js）
//  - 保存に失敗した中身は 30 秒ごとに書き直し、書けたら onRecovered で知らせる。失敗したまま終了する時と、終了の時に書き込みが
//    QUIT_WAIT_MS で終わらない時は、このパソコンにコピーを残す（flushRescue・storage-own-copy.js・storage-rescue.js。2026-12-21）
//  - 一度使ったデータの保存先が移動か削除された時は、フォルダを作り直さずに、保存の失敗にする（refuseGone・storage-folder-gone.js。v2.2.2）
//  - データの保存先を変えている間は、保存を断る（freeze。data-location-main.js）
//  - ほかのパソコンが保存した内容を置き換える時は、保存を止めずに、置き換える前の designs.json を別の名前で残し、ページに知らせる（storage-replaced.js。v2.3.1 の D2）
// CheckListMaker の画像の保存（image:*・使われない画像の掃除）は写していない。
// ページ側の対になる処理は mock_v*.html の FileAdapter。
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const { dataDirOf, defaultDataDir, samePath } = require('./data-location');
const { isReachable } = require('./data-folder');
const { readMoved } = require('./data-moved-mark');
const { hashOf, removeCopy, keptStateFiles } = require('./storage-rescue');
const { createOwnCopy, movedError, goneError } = require('./storage-own-copy');
const { isFolderGone, isStateGone, folderGoneText } = require('./storage-folder-gone');
const { chooseRescue } = require('./storage-rescue-choice');
const { createSaveQueue } = require('./storage-queue');
const { writeHistoryFiles, inflateHistory, lostNotice } = require('./storage-history');
const { createMigration, backupFiles, removeOldBackups } = require('./storage-migrate-v5');
const { sweepHistory } = require('./storage-history-sweep');
const { isPayload, splitJob, createPayloadReader } = require('./storage-history-payload');
const { STATE_FILE_NAME, KNOWN_SCHEMA_VERSION, retryBusy, isWritableText, readJsonFile, readStateFiles } = require('./storage-read');
const Replaced = require('./storage-replaced');

const RETRY_MS = 30000; // 保存に失敗した中身を書き直す間隔
const QUIT_WAIT_MS = 10000; // 終了の時に、書き込みの終わりを待つ時間の上限（接続が切れた共有フォルダは、数十秒待ってから失敗することがある）
const RESCUE_LATER = '保存できなかった変更のコピーは、読み込まずに、このパソコンに残しています。次の起動で読み込みます。';
const FROZEN_MESSAGE = 'データの保存先を変更しているため、保存できません。';
const RESTART_MS = 300; // 内容を切り替えた後、返事がページに届いてから再起動する

// options.dataDir はデータのフォルダ（main.js が起動の確認の後に渡す。省くと指し先から決める）。
// options.onRecovered は、失敗した保存を書き直せた時に呼ぶ関数。options.startNotice は、最初の読み込みで帯に表示する通知文。
// options.ask は、保存できなかった変更のコピーを読み込むかを選ぶウィンドウの関数（data-location-startup.js の createAsker。省くと、選ばずにコピーを残す）
// options.restart は、ほかのパソコンの内容に切り替えた後に、モックイメージメーカーを再起動する関数（main.js。省くと再起動しない。v2.3.1 の D2）
function initStorage(app, ipcMain, { dataDir: fixedDir = null, onRecovered = null, startNotice = null, ask = null, restart = null } = {}) {
  const userData = app.getPath('userData');
  const dir = fixedDir || dataDirOf(userData);
  const isDefaultDir = samePath(dir, defaultDataDir(userData));
  const dataDir = () => dir;
  const stateFile = () => path.join(dataDir(), STATE_FILE_NAME);

  // ── 読み込み（読み取りと検査は storage-read.js）─────────────────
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
  const brokenHistory = new Set(); // 読み込みで壊れていると分かった履歴ファイルの名前（同じ名前で保存する時に作り直す）

  const migration = createMigration(dir);

  // 戻り値 { json, notice, version }。json が null なら初めての起動。notice があれば、ページの上の帯に出す。
  // 本体が読めず .bak も読めないとき、読めない本体を写せないときは例外（ページは保存を止める）
  async function readStateJson() {
    const { source, text, main, version } = await readStateFiles(dir);
    if (source !== 'bak') return { json: text, notice: null, version };
    let notice = `${STATE_FILE_NAME} が見つからないため、1 つ前の保存（.bak）から読み込みました。最後の変更が抜けているかもしれません。`;
    if (main.status === 'bad') {
      const kept = await keepUnreadable(stateFile());
      mainUnreadable = true;
      notice = `${STATE_FILE_NAME} を読めなかった（${main.error}）ため、1 つ前の保存（.bak）から読み込みました。最後の変更が抜けているかもしれません。読めなかったファイルは ${kept} として残しました。`;
    }
    return { json: text, notice, version };
  }

  // 本体がなく、書き終わった .tmp だけがある時は、.tmp がいちばん新しい保存なので、上書きする前に本体の名前に変える（v2.2.2 の K38）。
  // 名前を変えられない時と、.tmp の中身を確認できない時は例外（.tmp を上書きせず、保存の失敗として扱う。30 秒後に書き直す）
  async function promoteTmp(file, tmp) {
    const hasMain = await retryBusy(() => fsp.stat(file)).then(() => true, (err) => {
      if (err.code === 'ENOENT') return false;
      throw err;
    });
    if (hasMain) return;
    const r = await readJsonFile(tmp);
    if (r.unread) throw new Error(`前回の保存の途中のファイル（${path.basename(tmp)}）を読めません（${r.error}）`);
    if (r.status === 'ok') await retryBusy(() => fsp.rename(tmp, file));
  }

  // ── 書き込み（tmp に書く → 今の本体を .bak へ → tmp を本体へ）─────
  // どこで落ちても「前の版か新しい版のどちらか」が必ず読める。
  // job は storage-history-payload.js の jobOf の戻り値
  async function writeState(job) {
    await sweeping;
    if (!isDefaultDir) await refuseMoved(job);
    await refuseGone(job);
    const hash = hashOf(job.text);
    dataHashes.add(hash); // 失敗と返っても、実際には書けていることがある
    await fsp.mkdir(dataDir(), { recursive: true });
    const migrating = await migration.prepare(job.text);
    await writeHistoryFiles(dir, job.files, brokenHistory);
    if (migrating) await migration.confirm(job.files, brokenHistory);
    const file = stateFile();
    const tmp = file + '.tmp';
    await promoteTmp(file, tmp);
    await retryBusy(() => fsp.writeFile(tmp, job.text, 'utf8'));
    const kept = await keepOthers(file); // 置き換える直前に確認する（確認と置き換えの間を短くする）
    if (!mainUnreadable) {
      try {
        await retryBusy(() => fsp.rename(file, file + '.bak'));
      } catch (_) {
        /* 初回は本体が無い（つかまれたまま回せないときも、.bak を新しくせずに続ける。次の rename が本体を置き換える） */
      }
    }
    await retryBusy(() => fsp.rename(tmp, file));
    mainUnreadable = false;
    migration.saved(job.text);
    dataHashes = new Set([hash]);
    used = { folder: true, state: true };
    lastStat = await Replaced.statOf(file).catch(() => undefined);
    touched = true;
    if (kept) await tidyKept();
  }

  // ── ほかのパソコンが保存した内容を置き換える時（storage-replaced.js。v2.3.1 の D2）──
  // lastStat は、このアプリが最後に読み書きした時の designs.json の大きさと更新日時（ない時は null、まだ確認していない時と確認できなかった時は undefined）。
  // touched は、この起動で designs.json を読み書きしたか（lastStat が undefined の時に、中身で比べてよいか）。
  // replaced は、置き換える前の内容を残したことを、まだページに知らせていない時の { file, savedAt }。コピーを残した時に入れ、
  // 書き込みが成功した時（書き直しの成功を含む）にページへ渡す（置き換えの途中で失敗した時も、通知が抜けないように）
  let lastStat;
  let touched = false;
  let replaced = null;
  let keptOnce = null; // 残した後に置き換えられなかった時の { stat, info }（書き直しの時に、同じ内容を 2 回残さない）
  // 保存先の designs.json が、最後に読み書きした時から変わっていて、このアプリが書いた内容でもない時は、別の名前でコピーを残す。
  // 戻り値は { file（残したファイルの名前）, savedAt（ほかのパソコンが保存した時刻）} か null。保存は止めない。
  // コピーを残せない時は例外（残さずに置き換えない。保存の失敗として、30 秒後に書き直す）
  async function keepOthers(file) {
    if (!touched) return null;
    const now = await Replaced.statOf(file).catch(() => undefined);
    if (!now || Replaced.sameStat(now, lastStat)) return null; // 本体がない時は、残す物がない
    // 大きさか更新日時が違う時と、前の読み書きの後に確認できなかった時（lastStat が undefined）は、中身で比べる
    const text = await retryBusy(() => fsp.readFile(file, 'utf8'));
    if (dataHashes.has(hashOf(text))) return null; // 結果を確認できなかった、自分の書き込み
    if (keptOnce && Replaced.sameStat(now, keptOnce.stat)) return keptOnce.info;
    keptOnce = { stat: now, info: { file: await Replaced.keepCopy(file, 'other'), savedAt: new Date(now.mtimeMs).toISOString() } };
    replaced = keptOnce.info;
    return keptOnce.info;
  }
  const takeReplaced = () => { const r = replaced; replaced = null; return r; };
  // 残したファイルを片付ける（残した直後と、起動の後）。失敗しても、保存は続ける
  const tidyKept = () => Replaced.removeOldKept(dir).catch((err) => console.warn('置き換える前の内容を残したファイルを削除できませんでした:', err));

  // 残したファイルの数と、いちばん新しいファイルの名前（ウィンドウ「データの保存先」）
  async function replacedList() {
    const names = await Replaced.keptNames(dir);
    return { ok: true, count: names.length, newest: names[0] || null };
  }
  // 利用者が、今の保存データのままにすることを選んだ時。残したファイルの名前を変えて、どのパソコンでも、起動した時に通知しないようにする
  async function replacedKeep(name) {
    const file = await Replaced.markChecked(dir, name);
    if (replaced && replaced.file === name) replaced = null;
    return { ok: true, file };
  }
  // 今の designs.json と、残したファイル name を比べる（ウィンドウ「ほかのパソコンが保存した内容」）。canSwitch は、切り替えられるか
  async function replacedInfo(name) {
    await queue.whenIdle();
    const r = await Replaced.compareKept(dir, name);
    const newer = r.other.version > KNOWN_SCHEMA_VERSION;
    const reason = newer ? '残したファイルは、新しい版のモックイメージメーカーで保存した内容のため、この版では切り替えられません。モックイメージメーカーを新しい版に更新してください。'
      : queue.unsaved() !== null ? '保存できていない変更があるため、切り替えられません。保存できてから、もう一度操作してください。' : null;
    return { ok: true, ...r, canSwitch: !reason, reason };
  }
  // 残したファイル name の内容を、保存データにする。先に、今の designs.json を別の名前で残す
  // （置き換える前の内容〔other〕に切り替える時は own、切り替える前の内容〔own〕に戻す時は、選んだ後の other の名前。どちらも、起動した時には通知しない）。
  // 成功した後は、保存を止めたまま再起動する（ページは、切り替える前の内容を表示しているため）。戻り値 { ok, kept（今の保存データを残したファイルの名前）}
  async function switchToKept(name) {
    if (blocked) throw new Error(blocked);
    if (frozen) throw new Error(FROZEN_MESSAGE);
    if (!Replaced.isKeptName(name)) throw new Error('残したファイルの名前が正しくありません。');
    frozen = true;
    try {
      await queue.whenIdle();
      if (queue.unsaved() !== null) throw new Error('保存できていない変更があるため、切り替えられません。保存できてから、もう一度操作してください。');
      const file = stateFile();
      const other = await readJsonFile(path.join(dir, name));
      if (other.status !== 'ok') throw new Error(`残したファイル（${name}）を読めません（${other.error || 'ファイルがありません'}）。`);
      if (!isWritableText(other.text)) throw new Error('残したファイルは、新しい版のモックイメージメーカーで保存した内容のため、この版では切り替えられません。');
      const kept = Replaced.kindOf(name) === 'own' ? await Replaced.keepCopy(file, 'other', Date.now(), { checked: true }) : await Replaced.keepCopy(file, 'own');
      const tmp = file + '.tmp';
      await retryBusy(() => fsp.writeFile(tmp, other.text, 'utf8'));
      await retryBusy(() => fsp.rename(file, file + '.bak')).catch(() => {});
      await retryBusy(() => fsp.rename(tmp, file));
      dataHashes = new Set([hashOf(other.text)]);
      lastStat = await Replaced.statOf(file).catch(() => undefined);
      replaced = null;
      await fsp.unlink(path.join(dir, name)).catch(() => {}); // 内容は designs.json になった
      await tidyKept();
      if (restart) setTimeout(restart, RESTART_MS);
      return { ok: true, kept };
    } catch (err) {
      frozen = false;
      throw err;
    }
  }

  // ほかのパソコンがデータを 1 段上のフォルダへ移した後は、前のフォルダに書かない（休止していたパソコンの保存。v2.2.2。data-moved-mark.js）。
  // 変更は、強制終了でも失われないように、すぐにコピーを残す。次の起動で、移した先へ切り替えた後に読み込む（data-moved-follow.js）
  async function refuseMoved(job) {
    const moved = await readMoved(dir);
    if (moved) throw movedError(dir, moved.target, await ownCopy.keep(job.full()));
  }

  // この起動の間に、データの保存先のフォルダ（folder）と、画面設計のデータ（state）を確認したか。
  // 一度確認した物が見つからない時は、移動か削除されたので、作り直さない。データは、移動済みの時と同じように、すぐにコピーを残す
  let used = { folder: false, state: false };
  const isGone = async () => used.folder && ((await isFolderGone(dir)) || (used.state && (await isStateGone(dir))));
  async function refuseGone(job) {
    if (await isGone()) throw goneError(dir, { isDefaultDir, kept: await ownCopy.keep(job.full()) });
  }
  // 資料と AI メモリを保存する前の確認。見つからない時は案内文、保存してよい時は null（materials-main.js・ai-memory-main.js）
  const goneNotice = async () => ((await isGone()) ? folderGoneText(dir, isDefaultDir) : null);

  // データの保存先のデータとして確認できるハッシュ（最後に読み書きしたデータと、結果を確認できていない書き込み）。コピーの記録に書く
  let dataHashes = new Set();
  const ownCopy = createOwnCopy({ userData, dir, dataHashes: () => [...dataHashes], loadedFile: () => rescueUsed && rescueUsed.file });

  // 保存できなかった変更のコピーを読み込むかを、起動した時に 1 回だけ決める（main.js が、ウィンドウを作る前に呼ぶ）
  let choosing = null;
  let rescueUsed = null; // 起動の時に読み込み、まだデータの保存先に保存していないコピー { file, text }
  const canReach = async () => isDefaultDir || isReachable(dir);
  function resolveRescue() {
    if (!choosing) {
      choosing = canReach().then((reachable) => chooseRescue({ userData, dir, ask, reachable })).catch((err) => {
        console.warn('保存できなかった変更のコピーの確認に失敗しました:', err);
        return { use: null, notices: [`保存できなかった変更のコピーを確認できませんでした（${err.code || err.message || err}）。コピーは、このパソコンに残しています。`] };
      });
    }
    return choosing;
  }
  // 読み込んだコピーを、すぐにデータの保存先へ保存する（変更しないまま終了・保存先の変更をした時に、コピーの内容が抜けないように）。戻り値はページに渡す中身
  function loadRescue(copy) {
    if (!rescueUsed) {
      rescueUsed = copy;
      if (isWritableText(copy.text)) enqueue(splitJob(copy.text)).catch(() => {}); // 失敗したら、ほかの保存と同じように 30 秒ごとに書き直す
    }
    const newest = queue.newest();
    return newest ? newest.full() : copy.text;
  }

  // 書き込みの列（storage-queue.js）。書けた後に、起動の時に読み込んだコピーがあれば削除する
  let frozen = false;
  let blocked = null; // この起動で保存を停止する理由（ほかのパソコンの使用中は、版 5 に移行しない）
  let rescueSaved = false;
  const queue = createSaveQueue({
    write: writeState,
    afterWrite: async () => {
      if (queue.newest() === null) await ownCopy.remove(); // 次に書く変更が並んでいる時は、コピーがその変更かもしれないので残す
      if (!rescueUsed || rescueSaved) return;
      rescueSaved = true;
      await removeCopy(rescueUsed.file);
    },
    retryMs: RETRY_MS,
    onRecovered: () => { if (onRecovered) onRecovered(takeReplaced()); }, // 書き直しの時に、置き換える前の内容を残していれば、一緒に知らせる
    isFrozen: () => frozen,
  });
  const { enqueue } = queue;

  // 起動の後の片付け（データと履歴ファイルを全部読めた時だけ呼ぶ）: 期限を過ぎた移行前の控えと、参照されない履歴ファイルを削除する。
  // 履歴ファイルを調べている間は、保存を待たせる（調べた後に、削除するファイルへの参照を保存しないように）
  // （ほかのパソコンが保存した内容と、切り替える前の内容〔storage-replaced.js〕は、keptStateFiles に入っている）
  const listKept = async () => [...(await keptStateFiles(userData, dir)), ...(await backupFiles(dir))];
  let sweeping = Promise.resolve();
  let cleaning = Promise.resolve();
  async function cleanUp() {
    await removeOldBackups(dir).catch((err) => console.warn('移行前の控えを削除できませんでした:', err));
    await tidyKept();
    await queue.whenIdle();
    if (frozen || queue.newest() !== null) return;
    sweeping = sweepHistory({ dir, listKept }).catch((err) => console.warn('参照されない履歴ファイルを削除しませんでした（次の起動でやり直します）:', err));
    await sweeping;
  }
  // 並んでいる書き込みと、起動の後の片付けが終わるのを待つ
  async function whenIdle(timeoutMs = 0) {
    if (!timeoutMs) await cleaning;
    return queue.whenIdle(timeoutMs);
  }

  ipcMain.handle('storage:load', async () => {
    const rescue = await resolveRescue();
    try {
      // 選んだ保存先（既定の場所でない）に接続できない時は、空のデータで始めない（起動の時の確認の後に切れた時）
      if (!(await canReach())) throw new Error('データの保存先に接続できません。ネットワークの接続を確認してから、モックイメージメーカーを起動し直してください');
      const stat = await Replaced.statOf(stateFile()).catch(() => undefined); // 読む前に確認する（読んだ後に変わった時は、次の保存で中身を比べる）
      const r = await readStateJson();
      if (queue.newest() === null) lastStat = stat;
      touched = true;
      used = { folder: !isDefaultDir || r.json !== null, state: r.json !== null };
      if (queue.newest() === null) dataHashes = new Set([hashOf(r.json)]);
      blocked = await migration.blockedNotice(r.version);
      // 利用者が、どちらの内容を使用するかを、まだ選んでいない残したファイル（通知を見ないまま終了した時と、ほかのパソコンが残した時）
      const pending = await Replaced.newestUnchecked(dir).catch(() => null);
      const more = pending ? { replaced: pending } : {};
      if (blocked) return { ok: true, json: r.json, notice: [r.notice, ...(rescue.use ? [RESCUE_LATER] : rescue.notices), startNotice].filter(Boolean).join(' ') || null, blocked };
      const { text: json, lost } = await inflateHistory(dir, rescue.use && !rescueSaved ? loadRescue(rescue.use) : r.json);
      if (r.version === KNOWN_SCHEMA_VERSION && !r.notice && !lost.size) cleaning = cleanUp();
      lost.forEach((reason, name) => { if (reason === 'broken') brokenHistory.add(name); });
      const notice = [r.notice, await migration.revertedNotice(r.json, r.version), lostNotice(lost), ...rescue.notices, startNotice].filter(Boolean).join(' ') || null;
      return { ok: true, json, notice, ...more };
    } catch (err) {
      return { ok: false, error: [String(err.message || err), ...rescue.notices].join('。'), ...(err.busy ? { busy: true } : {}) };
    }
  });

  // payload は storage-history-payload.js の冒頭の形（写しのない文字列だけも受け取る）
  const jobOf = createPayloadReader();
  ipcMain.handle('storage:save', (_e, payload) => {
    if (!isPayload(payload) && (typeof payload !== 'string' || !payload)) {
      return { ok: false, error: '保存するデータが正しくありません。' };
    }
    let job;
    try {
      job = jobOf(payload); // 保存を停止している間も、届いた写しを覚える
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
    if (blocked) return { ok: false, error: blocked };
    if (frozen) return { ok: false, error: FROZEN_MESSAGE };
    // 置き換える前の内容を残した時は、返事の replaced で知らせる（ページが帯で通知する。v2.3.1 の D2）
    return enqueue(job)
      .then(() => { const r = takeReplaced(); return r ? { ok: true, replaced: r } : { ok: true }; })
      .catch((err) => ({ ok: false, error: String(err.message || err), ...(err.moved ? { moved: true } : {}) }));
  });

  const answered = (task) => task().catch((err) => ({ ok: false, error: String(err.message || err) }));
  ipcMain.handle('storage:replacedInfo', (_e, name) => answered(() => replacedInfo(name)));
  ipcMain.handle('storage:replacedSwitch', (_e, name) => answered(() => switchToKept(name)));
  ipcMain.handle('storage:replacedList', () => answered(replacedList));
  ipcMain.handle('storage:replacedKeep', (_e, name) => answered(() => replacedKeep(name)));

  // 終了の前に、保存に失敗したままの中身があれば、このパソコンにコピーを残す（戻り値はコピーの場所か null）。
  // 書き込みが timeoutMs で終わらない時は、書いている途中の中身と並んでいる最新の中身（queue.newest）をコピーに残す（検査の指摘 B3）
  async function flushRescue(timeoutMs = QUIT_WAIT_MS) {
    const idle = await queue.whenIdle(timeoutMs);
    const job = idle ? queue.unsaved() : queue.newest();
    return job === null ? null : ownCopy.keep(job.full());
  }

  // whenIdle は、並んでいる書き込みが全部終わるのを待つ（main.js の will-quit）。
  // keptStateFiles は、別の名前で残したデータと、残っているコピーと、移行前の控えのファイルの一覧（起動時の資料の削除で、使用中の資料として数える）。
  // dataDir はデータのフォルダの場所を返す関数（資料の置き場 materials-main.js が、同じフォルダの下の files/ と designs.json.bak を使う）。
  // freeze・unfreeze は、データの保存先を変えている間の保存の停止と再開（data-location-main.js）
  return {
    whenIdle,
    dataDir,
    goneNotice,
    resolveRescue,
    flushRescue,
    keptStateFiles: listKept,
    freeze: () => { frozen = true; },
    unfreeze: () => { frozen = false; },
    hasUnsaved: () => queue.unsaved() !== null,
    takeReplaced,
  };
}

module.exports = { initStorage, STATE_FILE_NAME };
