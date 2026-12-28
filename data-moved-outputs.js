// data-moved-outputs.js — 1 段上のフォルダへ移した後に、前のフォルダの「AI の出力」へ追加・変更された出力を、今の AI の出力の保存先へコピーする（v2.2.2）
// v2.2.1 までのパソコンは、移した後も前のフォルダに出力を書くことがある。出力は数千件・数 GB になることがあるため、起動の確認（data-moved-follow.js）では
// 調べず、設定（data-location.json の lateAi）に前のフォルダを書いておき、ウィンドウを表示した後にコピーする（途中で終了しても、次の起動で続ける）。
//  - 移した時からある出力（「移動済み」の印の一覧と、大きさと更新日時が同じもの）は、コピーしない
//  - 今の保存先に同じ中身があれば（アプリごとのフォルダと「旧版」も調べる）、コピーしない。中身を読むのは、大きさが同じファイルだけ
//  - AI の出力の保存先を変更した後、1 段上へ移す前に、ほかのパソコンが前の場所へ書いた出力も失わないように、移す時の一覧から、
//    今の保存先に同じ中身がない出力を外す（dropMissingOutputs。data-move-up.js が呼ぶ）。外した出力は、後から追加された出力と同じ扱いになる
//  - 1 件ずつ、出力の関門（ai-output-gate.js）を通す。保存先の変更と整理が始まった時は、そこで止める
'use strict';

const path = require('path');
const L = require('./data-location');
const F = require('./data-folder');
const R = require('./ai-output-record');
const Moved = require('./data-moved-mark');
const { AI_OUTPUT_FOLDER, isAiRel, foldersOverlap, customAiDirOf, inboxDirOf, isOutputReachable, unreachableText } = require('./data-ai-output');
const { runOutput } = require('./ai-output-gate');
const { knownFilesOf, outputPlace, copyChecked } = require('./data-moved-files');

// 今の保存先 to にあるファイルの、大きさ → [{ file, mtimeMs }]
async function filesBySize(to) {
  const map = new Map();
  for (const f of await F.listFiles(to, (rel) => path.basename(rel) === R.RECORD_FILE)) map.set(f.size, [...(map.get(f.size) || []), { file: path.join(to, f.rel), mtimeMs: f.mtimeMs }]);
  return map;
}

const SAME_TIME_MS = 2;
const keyToRel = (key) => path.relative(AI_OUTPUT_FOLDER, key.split('/').join(path.sep));

// 移す時の一覧 files（knownFilesOf）から、今の AI の出力の保存先 to に同じ中身がない出力を外した一覧を返す。
// ファイル名（フォルダを除く。大文字と小文字は区別しない）と大きさが同じで、更新日時が近いファイルが、両方に 1 件ずつの時は、コピーしたファイルとみなし、中身を読まない（コピーと整理は、更新日時を変えない）。
// 更新日時の端数は、コピーの方法（utimes はミリ秒未満を切り捨てる）で変わるため、SAME_TIME_MS までの差を同じとみなす。それより差がある時は中身を比べる
// ほかは、大きさが同じファイルだけ中身を比べる。確認できない時は、全部の出力を外す（失わない側に倒す。コピーの時に、もう一度中身を比べる）
async function dropMissingOutputs({ from, to, files }) {
  const outputs = Object.entries(files).filter(([key]) => isAiRel(key.split('/').join(path.sep)));
  if (!outputs.length || (await foldersOverlap(path.join(from, AI_OUTPUT_FOLDER), to))) return files;
  const kept = { ...files };
  const bySize = await filesBySize(to).catch((err) => {
    console.warn('今の AI の出力の保存先を確認できないため、前のフォルダの出力を全部、後からコピーする出力にします:', err);
    return new Map();
  });
  const nameOf = (file) => path.basename(file).toLowerCase();
  const groupOf = (key, size) => `${size}:${nameOf(keyToRel(key))}`;
  const mine = new Map(); // 前のフォルダの出力の、大きさと名前 → [更新日時]
  for (const [key, stamp] of outputs) { const [size, time] = stamp.split(':').map(Number); const g = groupOf(key, size); mine.set(g, [...(mine.get(g) || []), time]); }
  for (const [key, stamp] of outputs) {
    const [size, time] = stamp.split(':').map(Number);
    const theirs = (bySize.get(size) || []).filter((c) => nameOf(c.file) === nameOf(keyToRel(key)) && Math.abs(c.mtimeMs - time) <= SAME_TIME_MS);
    // 前のフォルダの側は 2 倍の幅で数える（1 つのコピーを、2 つの出力のコピーとみなさないため）
    if (theirs.length === 1 && mine.get(groupOf(key, size)).filter((x) => Math.abs(x - time) <= SAME_TIME_MS * 2).length === 1) continue;
    if (!(await findSame(path.join(from, AI_OUTPUT_FOLDER, keyToRel(key)), stamp, bySize))) delete kept[key];
  }
  return kept;
}

// 今の保存先にある、src と同じ中身のファイル（ない時は null）。更新日時が近いものから比べる
async function findSame(src, stamp, bySize) {
  const [size, mtimeMs] = stamp.split(':').map(Number);
  const near = (c) => Math.abs(c.mtimeMs - mtimeMs);
  for (const c of [...(bySize.get(size) || [])].sort((a, b) => near(a) - near(b))) if (await F.sameContent(src, c.file)) return c.file;
  return null;
}

// 出力 1 件をコピーする。戻り値は、コピーしたか
async function copyOne({ from, to, key, stamp, bySize }) {
  const rel = keyToRel(key);
  const src = path.join(from, AI_OUTPUT_FOLDER, rel);
  const [size, mtimeMs] = stamp.split(':').map(Number);
  if (await findSame(src, stamp, bySize)) return false;
  const folder = path.dirname(path.join(to, rel));
  await R.withFolderLock(folder, async () => {
    const { to: dst } = await outputPlace(src, path.join(to, rel));
    await copyChecked(src, dst);
    await R.mergeRecord(path.dirname(src), folder, new Map([[path.basename(rel), path.basename(dst)]]));
    bySize.set(size, [...(bySize.get(size) || []), { file: dst, mtimeMs }]);
  });
  return true;
}

// 保存先がない時は、コピーを止める（別に選んだ保存先を移動した後に、前の場所へフォルダを作り直さないため。既定の保存先は、まだない時も作る）
async function assertReachable(place, to) {
  if (!(await isOutputReachable(place, to))) throw new Error((await unreachableText(to)).state);
}

// 前のフォルダ（設定の lateAi）に後から追加された出力を、今の AI の出力の保存先へコピーする。place は { userData, dataDir, documentsDir }。
// データの保存先が既定の場所でない時は、保存先の中の「AI の出力」へコピーし、続けて行う自動の整理（ai-output-inbox.js）で直下のアプリごとのフォルダへ移す（v2.2.3）。
// 戻り値は帯の通知文（知らせることがない時は null）
async function copyLateOutputs(place) {
  const { userData } = place;
  const to = customAiDirOf(place) || inboxDirOf(place);
  const from = L.readLocation(userData).lateAi;
  if (!from) return null;
  const done = {}; // コピーしたか、同じ中身があった出力の、今の大きさと更新日時
  let copied = 0;
  let failure = null;
  try {
    const moved = await Moved.readMoved(from);
    const now = moved && !(await foldersOverlap(path.join(from, AI_OUTPUT_FOLDER), to)) ? await knownFilesOf(from, (rel) => !isAiRel(rel)) : {};
    const late = Object.entries(now).filter(([key, stamp]) => moved.files[key] !== stamp);
    if (late.length) await assertReachable(place, to);
    const bySize = late.length ? await filesBySize(to) : null;
    for (const [key, stamp] of late) {
      if (await runOutput(async () => { await assertReachable(place, to); return copyOne({ from, to, key, stamp, bySize }); })) copied += 1;
      done[key] = stamp;
    }
  } catch (err) {
    console.warn('前のフォルダに後から追加された AI の出力をコピーできませんでした（次の起動で続けます）:', err);
    failure = err;
  }
  if (Object.keys(done).length) await rememberDone(from, done);
  if (!failure) L.writeLocation(userData, { ...L.readLocation(userData), lateAi: null });
  return [
    copied ? `前のフォルダに後から追加された AI の出力 ${copied} 件を、${to} にコピーしました。` : '',
    failure ? `前のフォルダに後から追加された AI の出力の一部をコピーできませんでした（${F.fileErrorText(failure)}）。次に起動した時に、残りをコピーします。それまで、前のフォルダ（${from}）を削除しないでください。` : '',
  ].filter(Boolean).join(' ') || null;
}

// コピーした出力を「移動済み」の印の一覧に加える（ほかのパソコンが切り替えた時に、もう一度コピーしない）
async function rememberDone(from, done) {
  try {
    const moved = await Moved.readMoved(from); // コピーの間に、ほかのパソコンが書き直した印を残すため、読み直す
    if (moved) await Moved.writeMoved(from, { ...moved, files: { ...moved.files, ...done } });
  } catch (err) {
    console.warn('「移動済み」の印を書き直せませんでした（ほかのパソコンで、同じ出力をもう一度調べます）:', err);
  }
}

module.exports = { copyLateOutputs, dropMissingOutputs };
