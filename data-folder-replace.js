// data-folder-replace.js — 選んだ空のフォルダを、そのまま保存先にできるかの確認（v2.2.2 のフォルダ作成ルールの見直し）
// データを移す処理（data-move.js の moveData）は、保存先の隣に「〇〇（コピー中）」のフォルダを作り、空の保存先を削除してから、名前を変えて入れ替える。
// 次のどれかに当てはまるフォルダは、入れ替えに失敗するか、入れ替えると設定が失われるため、false を返す（checkTarget は中に「モックイメージメーカー」を作る）。
//  - ドライブか共有フォルダの直下（隣に作れない）
//  - リンク（ジャンクション）と、別のドライブを割り当てたフォルダ（入れ替えると、割り当てが消える）
//  - 個別の権限を設定したフォルダ（入れ替えると、上のフォルダの権限に変わり、見られない人に見えるおそれがある）
//  - 名前を変えられないフォルダ（権限がない・ほかのアプリが使っている）
'use strict';

const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const fsp = require('fs').promises;
const F = require('./data-folder');

const RENAME_LIMIT_MS = 1500; // 名前を変えられるかを試す時間（フォルダを選んだ直後の確認なので、短くする）
const ACCESS_LIMIT_MS = 10000;

// ドライブか共有フォルダの直下か（p は path の身代わり。試験で Windows の形を確かめるため）
function isFolderRoot(dir, p = path) {
  const full = p.resolve(dir);
  return p.dirname(full) === full;
}

// 上のフォルダから継承していない権限（icacls の表示で「(I)」のない行）があるか。調べられない時は true（入れ替えない側に倒す）
function hasOwnAccess(dir) {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('icacls', [dir], { windowsHide: true, timeout: ACCESS_LIMIT_MS }, (err, stdout) => {
      const entries = String(stdout || '').split(/\r?\n/).filter((line) => /:\(/.test(line));
      resolve(!!err || !entries.length || entries.some((line) => !line.includes('(I)')));
    });
  });
}

// 隣の名前に変えて、元の名前に戻せるか（moveData の入れ替えと同じ権限が要る）。フォルダは削除しないので、権限も作成日時も変わらない
async function canRename(dir) {
  const probe = path.join(path.dirname(dir), `.mim-folder-check-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    await F.retryBusy(() => fsp.rename(dir, probe), RENAME_LIMIT_MS);
  } catch (_) {
    return false;
  }
  await F.retryBusy(() => fsp.rename(probe, dir));
  return true;
}

async function canReplaceEmptyFolder(dir) {
  const full = path.resolve(dir);
  if (isFolderRoot(full)) return false;
  try {
    const [own, link, parent] = await Promise.all([fsp.stat(full), fsp.lstat(full), fsp.stat(path.dirname(full))]);
    if (link.isSymbolicLink() || own.dev !== parent.dev) return false;
    return !(await hasOwnAccess(full)) && (await canRename(full));
  } catch (err) {
    console.warn('空のフォルダをそのまま保存先にできるかを確かめられませんでした:', err);
    return false;
  }
}

module.exports = { isFolderRoot, canReplaceEmptyFolder };
