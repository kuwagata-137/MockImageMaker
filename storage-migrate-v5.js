// storage-migrate-v5.js — 版 4 までの保存データ（履歴の写しが designs.json に入っている形）から版 5 への移行（v2.3.0）
// 移行は、最初の保存の直前に行う（開いただけでは、保存データを変更しない）。順序は次のとおり。どこで停止しても、版 4 の designs.json か、照合の済んだ版 5 が残る。
//  1. ほかのモックイメージメーカーがデータの保存先を使用していないことを確認する（v2.2.3 までの版が、版 4 の内容で上書きするのを防ぐ）
//  2. 移行前の控え（designs.json.v4.br）を作り、展開した内容が元と一致することを確認する。同じ内容の控えがあれば使い、違う内容の控えは上書きしない
//  3. 履歴ファイルを書き、読み直して照合する（storage-history.js）。その後、1 をもう一度確認する
//  4. designs.json を版 5 で置き換える（storage.js の writeState）
// 起動した時に使用中の場合は、その起動では保存を停止する（blockedNotice）。
// 控えは KEEP_MS の間残し、版 5 のデータと履歴ファイルを全部読めた起動で削除する。控えが参照する資料は、起動時の資料の削除で残す（materials-main.js）
'use strict';

const crypto = require('crypto');
const path = require('path');
const fsp = require('fs').promises;
const { ownMark, otherUsers } = require('./data-in-use');
const { HISTORY_FOLDER, compressData, decompressData, verifyHistoryFiles } = require('./storage-history');
const { STATE_FILE_NAME, retryBusy, versionOfText, readStateFiles } = require('./storage-read');

const SPLIT_VERSION = 5; // 履歴の写しを履歴ファイルに分離した版
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const BACKUP_PATTERN = /^designs\.json\.v[1-4](-\d{8}T\d{6}-[0-9a-f]{4})?\.br$/;
const TMP_PATTERN = /^designs\.json\.v[1-4].*\.br\.[0-9a-f]{4}\.tmp$/; // 強制終了で残った、書きかけの控え
const needsSplit = (version) => Number.isInteger(version) && version >= 1 && version < SPLIT_VERSION;
// 版 5 に移行した後の保存先で、保存データが版 4 までの形に戻っている時の通知（v2.3.1 の D2）。更新していないパソコン（v2.2.3 以前）が開いたままで、
// 版 5 のデータを置き換えた時に起きる。v2.2.3 の側は直せないため、起動した時に検出して通知する
const REVERTED_NOTICE = '保存データが、前の形（履歴ファイルを使用しない形）に戻っています。更新していないパソコン（v2.2.3 以前）のモックイメージメーカーが、新しい形で保存した内容を置き換えた可能性があります。'
  + '新しい形で保存した後の変更が、入っていないことがあります。同じデータの保存先を使用する全部のパソコンを、同じ版に更新してください。次の保存で、新しい形に移行し直します。';

const NEXT_STEP = '保存データの形を変更するため、ほかのパソコンの使用中は保存できません。ほかのパソコンのモックイメージメーカーを終了し、このパソコンと同じ版に更新してください。';
const RESTART_STEP = 'その後、このパソコンのモックイメージメーカーを起動し直してください。異常終了したパソコンは、最長 30 分間、使用中と表示されます。';

// 使用中のほかのモックイメージメーカーの説明文（なければ null）。使用中の印を読めない時は、使用していないとはみなさない
async function usersText(dir) {
  try {
    const others = await otherUsers(dir, ownMark(), { strict: true });
    if (!others.length) return null;
    return `${others.map((m) => `${m.host}${m.user ? `（${m.user}）` : ''}`).join('、')}が、データの保存先を使用しています。`;
  } catch (err) {
    return `ほかのパソコンがデータの保存先を使用しているかを確認できません（${err.code || err.message || err}）。`;
  }
}
async function refuseInUse(dir) {
  const users = await usersText(dir);
  if (users) throw new Error(users + NEXT_STEP);
}

// 控えの並び（場所）
async function backupFiles(dir) {
  const names = await fsp.readdir(dir).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  return names.filter((n) => BACKUP_PATTERN.test(n)).map((n) => path.join(dir, n));
}
const isSameBackup = async (file, raw) => {
  const data = await retryBusy(() => fsp.readFile(file));
  return decompressData(data).then((back) => back.equals(raw), () => false);
};
// 移行前の内容 text の控えを作る。書いた物を読み直し、展開した内容が一致してから、控えの名前に変える
async function keepBackup(dir, text, version) {
  const raw = Buffer.from(text, 'utf8');
  for (const n of (await fsp.readdir(dir)).filter((x) => TMP_PATTERN.test(x))) await fsp.unlink(path.join(dir, n)).catch(() => {});
  const existing = await backupFiles(dir);
  for (const file of existing) if (await isSameBackup(file, raw)) return;
  const base = path.join(dir, `${STATE_FILE_NAME}.v${version}`);
  const id = crypto.randomBytes(2).toString('hex');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  const file = existing.includes(`${base}.br`) ? `${base}-${stamp}-${id}.br` : `${base}.br`;
  const tmp = `${file}.${id}.tmp`;
  try {
    const data = await compressData(raw);
    await retryBusy(() => fsp.writeFile(tmp, data, { flush: true }));
    if (!(await isSameBackup(tmp, raw))) throw new Error('控えの内容が、元の保存データと一致しません');
    await retryBusy(() => fsp.rename(tmp, file));
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw new Error(`移行前の控えを作成できないため、保存していません（${err.code || err.message || err}）。`);
  }
}

// 控え（圧縮）か、そのままの保存データを、文字列で読む。壊れた控えは空の文字列
async function readStateText(file, waits) {
  const data = await retryBusy(() => fsp.readFile(file), waits);
  if (!BACKUP_PATTERN.test(path.basename(file))) return data.toString('utf8');
  return decompressData(data).then((raw) => raw.toString('utf8'), () => '');
}

// KEEP_MS を過ぎた控えを削除する。呼ぶ側が、版 5 のデータと履歴ファイルを全部読めたことを確認する
async function removeOldBackups(dir, now = Date.now()) {
  for (const file of await backupFiles(dir)) {
    const { mtimeMs } = await fsp.stat(file);
    if (now - mtimeMs > KEEP_MS) await fsp.unlink(file);
  }
}

function createMigration(dir) {
  let settled = false; // 移行が済んでいるか、移行が要らないと確認したか
  return {
    // 起動した時の確認。読み込んだデータ（text・version）が版 4 までの形で、移行前の控えと履歴ファイルがあり、どの控えとも内容が違う時は、通知文を返す（ほかは null）。
    // 移行の途中で停止した時（控えを作った後、designs.json を置き換える前）は、控えと同じ内容なので通知しない。確認できない時も通知しない
    async revertedNotice(text, version) {
      if (text === null || !needsSplit(version)) return null;
      try {
        const backups = await backupFiles(dir);
        if (!backups.length) return null;
        const history = await fsp.readdir(path.join(dir, HISTORY_FOLDER)).catch(() => []);
        if (!history.some((n) => n.endsWith('.json.br'))) return null;
        const raw = Buffer.from(text, 'utf8');
        for (const file of backups) if (await isSameBackup(file, raw)) return null;
        return REVERTED_NOTICE;
      } catch (err) {
        console.warn('保存データが前の形に戻っていないかを確認できませんでした:', err);
        return null;
      }
    },
    // 起動した時の確認。version は読み込んだデータの版。保存を停止する時は理由、保存してよい時は null
    async blockedNotice(version) {
      if (!needsSplit(version)) return null;
      const users = await usersText(dir);
      return users && users + NEXT_STEP + RESTART_STEP;
    },
    // 保存の前に呼ぶ。版 4 までのデータを版 5 で置き換える時は、控えを作って true を返す。移行できない時は例外（保存の失敗にする）
    async prepare(text) {
      if (settled || needsSplit(versionOfText(text))) return false; // 旧版のコピーを書き戻す時は、データの形が変わらない
      const current = await readStateFiles(dir);
      if (!needsSplit(current.version)) return false;
      await refuseInUse(dir);
      await keepBackup(dir, current.text, current.version);
      return true;
    },
    // 履歴ファイルを書いた後、designs.json を置き換える前に呼ぶ
    async confirm(files, broken) {
      await verifyHistoryFiles(dir, files, broken);
      await refuseInUse(dir);
    },
    saved(text) { settled = settled || !needsSplit(versionOfText(text)); },
  };
}

module.exports = { createMigration, backupFiles, readStateText, removeOldBackups, KEEP_MS };
