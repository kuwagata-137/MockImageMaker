// data-ai-output.js — AI の出力のフォルダ（export_design などで AI が書くファイルの保存先）とデータの保存先（2026-12-21・v2.1.0 の計画外の追加）
// ユーザーの言葉（2026-12-21）「ここにデータ入れるんじゃねーよって話なんだけど」。C ドライブを圧迫していたのは、ドキュメントの AI の出力のフォルダだった。
//  - データの保存先が既定の場所の時は、今までどおり ドキュメント\モックイメージメーカー\AI の出力 に書く
//  - データの保存先が既定の場所でない時は、データの保存先の直下に、アプリごとのフォルダ（「システム名_アプリ名」）を作って書く（データと一緒に移る）。
//    v2.2.2 までは <データの保存先>\AI の出力 に書いていた（v2.2.3。ユーザー指示 2026-12-28「直下に各アプリのフォルダを作ってほしい。」・質問 q220 の答え「案A」）
//  - ほかの場所から移してくる出力（ドキュメントの AI の出力・別に選んだ場所・前のフォルダ）は、いったん <データの保存先>\AI の出力（受け入れのフォルダ。inboxDirOf）に入れ、
//    出力ファイルの整理（ai-output-inbox.js）で直下のアプリごとのフォルダへ移す
//  - 出力先を別に選んだ時（指し先の aiDir。v2.2.2。data-ai-location.js）は、その場所に書く。データの保存先を移しても、一緒に移さない
//    （v2.2.3 から、別の場所は選べない。v2.2.2 で選んだパソコンだけが、既定に戻すまで、その場所に書く）
//  - moveAiOutput: 既定の場所でない保存先へ移した後に、ドキュメントに残った AI の出力を <データの保存先>\AI の出力 へ移す
//    （移す先に同じ中身がないファイルだけを「（コピー中）」のフォルダへコピーし、数と大きさを照らし合わせてから入れる。同じ名前のフォルダは中身を統合し、
//    同じ名前のファイルは「名前 (2).拡張子」にする。最後に元を削除する）
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const fsp = fs.promises;
const L = require('./data-location');
const F = require('./data-folder');
const R = require('./ai-output-record');
const { moveUnderFreeName } = require('./ai-output-move');
const { numberedName } = require('./ai-output-names');
const { findCopied, skipCopied, adoptRecords } = require('./ai-output-copied');
const { readFolderList, addFolders } = require('./ai-output-folders');

const AI_OUTPUT_FOLDER = 'AI の出力';
const DESIGNS_FILE = 'designs.json'; // 画面設計のデータ（storage.js と同じ名前）
const documentsAiDir = (documentsDir) => path.join(documentsDir, 'モックイメージメーカー', AI_OUTPUT_FOLDER);
const isDefaultData = ({ userData, dataDir }) => L.samePath(dataDir, L.defaultDataDir(userData));
// データの保存先 dataDir の時の、AI の出力の既定のフォルダ（既定の場所でない時は、データの保存先そのもの）
function defaultAiDirOf(place) {
  return isDefaultData(place) ? documentsAiDir(place.documentsDir) : path.resolve(place.dataDir);
}
// ほかの場所から移してくる出力を、いったん入れるフォルダ（<データの保存先>\AI の出力。v2.2.2 までの出力の置き場所）。
// データの保存先が既定の場所の時は、ドキュメントの AI の出力そのもの（アプリごとのフォルダが直下にあるので、受け入れのフォルダは要らない）
function inboxDirOf(place) {
  return isDefaultData(place) ? documentsAiDir(place.documentsDir) : path.join(place.dataDir, AI_OUTPUT_FOLDER);
}
// 受け入れのフォルダを、出力の置き場所の直下へ整理する必要があるか（データの保存先が既定の場所でない時）
const hasInbox = (place) => !isDefaultData(place);
// データの保存先と別に選んだ、AI の出力のフォルダ。選んでいない時と、選んだ場所が既定のフォルダと同じ時は null（データと一緒に移る）
function customAiDirOf(place) {
  const { aiDir } = L.readLocation(place.userData);
  const isPreset = (dir) => L.samePath(dir, defaultAiDirOf(place)) || (hasInbox(place) && L.samePath(dir, inboxDirOf(place)));
  return aiDir && !isPreset(aiDir) ? aiDir : null;
}
// AI の出力のフォルダ。AI の出力を書く場所は、この関数だけで決める。place は { userData, dataDir, documentsDir }
const aiOutputDirOf = (place) => customAiDirOf(place) || defaultAiDirOf(place);
// dir が、データの保存先そのもの（別に選んだ AI の出力のフォルダでない時。v2.2.3 から、既定の場所でない時の出力の置き場所）か
const isDataDirOutput = (place, dir) => !!place && L.samePath(dir, place.dataDir) && !(customAiDirOf(place) && L.samePath(dir, customAiDirOf(place)));
// フォルダ dir に画面設計のデータ（designs.json か、保存の途中で本体を回した .bak）があるか。共有フォルダで待ち続けないように、ms で打ち切る
function hasDesigns(dir, ms = 15000) {
  const isFile = (name) => fsp.stat(path.join(dir, name)).then((s) => s.isFile(), () => false);
  const found = Promise.all([isFile(DESIGNS_FILE), isFile(DESIGNS_FILE + '.bak')]).then((r) => r.some(Boolean));
  return Promise.race([found, new Promise((resolve) => { setTimeout(resolve, ms, false).unref(); })]);
}
// AI の出力のフォルダ dir に書けるか（接続できるか）。
//  - 別に選んだフォルダは、選んだ時に必ず作るので、フォルダがある時だけ true（移動か削除の後に作り直すと、出力が 2 か所に分かれるため）
//  - データの保存先そのものは、フォルダがあり、画面設計のデータ（designs.json）がある時だけ true。上のフォルダで代用しない
//    （データの保存先を移動か削除した後に、出力の書き込みがデータの保存先のフォルダを作り直し、データと出力が別の場所に分かれるため。v2.2.3 の点検の指摘 重要 1）
//  - ほかの既定のフォルダは、まだ作っていない時があるので、上のフォルダに接続できればよい。ドキュメントの既定のフォルダは、いつも作れるとみなす
async function isOutputReachable(place, dir, ms) {
  const custom = customAiDirOf(place);
  if (custom && L.samePath(dir, custom)) return F.isReachable(dir, ms);
  if (L.samePath(dir, documentsAiDir(place.documentsDir))) return true;
  if (isDataDirOutput(place, dir)) return (await F.isReachable(dir, ms)) && (await hasDesigns(dir, ms));
  return (await Promise.all([F.isReachable(dir, ms), F.isReachable(path.dirname(dir), ms)])).some(Boolean);
}
// isOutputReachable が false の時に、利用者と AI に見せる理由と対処。上のフォルダがある時は、移動か削除と案内する。戻り値 { reason（「〜ない」の形）, state（文の形）, action（対処） }。
// place を渡し、dir がデータの保存先そのものの時は、データの保存先が見つからない旨の文にする（v2.2.3）
async function unreachableText(dir, place = null) {
  if (isDataDirOutput(place, dir)) return dataDirUnreachableText(dir);
  if (await F.isReachable(path.dirname(dir))) {
    return { reason: `AI の出力の保存先（${dir}）が見つからない`, state: `AI の出力の保存先（${dir}）が見つかりません`, action: 'フォルダを移動したか削除した可能性があります。元の場所に戻すか、［データの保存先…］の［AI の出力の保存先を既定に戻す…］で、データの保存先の中に戻してください。' };
  }
  return { reason: `AI の出力の保存先（${dir}）に接続できない`, state: `AI の出力の保存先（${dir}）に接続できません`, action: 'ネットワークの接続を確認してください。' };
}
async function dataDirUnreachableText(dir) {
  if (!(await F.isReachable(path.dirname(dir)))) {
    return { reason: `データの保存先（${dir}）に接続できない`, state: `データの保存先（${dir}）に接続できません`, action: 'ネットワークの接続を確認してください。' };
  }
  return {
    reason: `データの保存先（${dir}）が見つからない`, state: `データの保存先（${dir}）が見つかりません`,
    action: 'フォルダを移動したか削除した可能性があります。元の場所に戻すか、モックイメージメーカーを再起動して、［ファイル］の［データの保存先…］でデータの保存先を確認してください。',
  };
}
// データのフォルダの中の相対の名前 rel が、AI の出力のフォルダの中か
const isAiRel = (rel) => rel === AI_OUTPUT_FOLDER || rel.startsWith(AI_OUTPUT_FOLDER + path.sep);
// フォルダの実際の場所（ジャンクション・シンボリックリンク・割り当てたドライブを解決した道。fs.promises.realpath は realpath.native と同じ）。
// まだないフォルダは、あるフォルダまで上って解決し、残りの名前を付け直す。解決できない時は文字のまま
async function realPathOf(p) {
  const rest = [];
  for (let dir = path.resolve(p); ; dir = path.dirname(dir)) {
    try {
      return path.join(await fsp.realpath(dir), ...rest.reverse());
    } catch (_) {
      if (path.dirname(dir) === dir) return path.resolve(p);
      rest.push(path.basename(dir));
    }
  }
}
// 2 つのフォルダが同じか、一方がもう一方の中にあるか（文字と、実際の場所の両方で比べる）。重なる時は、AI の出力を移さない・削除しない
// （データの保存先を ドキュメント\モックイメージメーカー にすると、2 つの AI の出力のフォルダが同じになる。検査の指摘 A1。
// 別の道〔ジャンクション・割り当てたドライブ・ドキュメントのリダイレクト〕で同じフォルダを指す時も見分ける。検査の指摘 N-C1）
async function foldersOverlap(a, b) {
  const overlap = (x, y) => L.isInsidePath(x, y) || L.isInsidePath(y, x);
  if (overlap(a, b)) return true;
  const [ra, rb] = await Promise.all([realPathOf(a), realPathOf(b)]);
  return overlap(ra, rb);
}
// 削除前の最終確認: a に名前のぶつからない一時ファイルを書き、b の同じ名前の場所に見えたら、a と b は同じフォルダ（検査の指摘 N-C1。
// 実際の場所を解決できない別の道でも見分ける）。一時ファイルは必ず削除する。
// 結果は 'same'（同じフォルダ）・'different'（別のフォルダ）・'unwritable'（a に一時ファイルを書けない）。
// maybeSameFolder は 'different' の時だけ false（書けない時は、同じフォルダでないと確かめられないので true。削除しない側に倒す）
async function sameFolderCheck(a, b) {
  const name = `.mim-same-folder-check-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const probe = path.join(a, name);
  try {
    await fsp.writeFile(probe, '', { flag: 'wx' });
  } catch (_) {
    return 'unwritable';
  }
  try {
    return await fsp.stat(path.join(b, name)).then(() => 'same', () => 'different');
  } finally {
    await F.retryBusy(() => fsp.unlink(probe)).catch((err) => console.warn('確かめの一時ファイルを削除できませんでした:', probe, err));
  }
}
const maybeSameFolder = async (a, b) => (await sameFolderCheck(a, b)) !== 'different';
const SAME_FOLDER_MESSAGE = '移す元と移す先が、同じフォルダか、一方がもう一方の中にあります。何も削除していません';
// 移す先 to と移す元 from が別のフォルダだと確かめる。同じ時と、to に書き込めない時は、原因を分けた例外を投げる（どちらも何も削除しない。検査の指摘 B-C1）
async function assertDifferentFolder(to, from) {
  const r = await sameFolderCheck(to, from);
  if (r === 'unwritable') throw new Error(`移す先のフォルダ（${to}）に書き込めません。何も削除していません`);
  if (r === 'same') throw new Error(SAME_FOLDER_MESSAGE);
}

// フォルダ dir を作り、ファイルを書けるかを確かめる
async function makeWritable(dir) {
  await fsp.mkdir(dir, { recursive: true });
  const probe = path.join(dir, `.write-check-${process.pid}`);
  await fsp.writeFile(probe, '', { flag: 'wx' });
  await F.retryBusy(() => fsp.unlink(probe));
  return { files: 0, bytes: 0 };
}

// フォルダ dst の中の、name のフォルダ（なければ作る）。同じ名前のファイルがある時は、番号を付けたフォルダを作る。
// 同じ名前のリンク（シンボリックリンク・ジャンクション）は、保存先の外を指すおそれがあるので使わず、番号を付けたフォルダを作る（v2.2.3 のセキュリティ点検の指摘）。
// アプリの出力フォルダの中のフォルダ（「旧版」など）に使う。データの保存先の直下のアプリごとのフォルダは、appFolderIn を使う
async function subFolderIn(dst, name) {
  for (let n = 1; ; n += 1) {
    const dir = path.join(dst, numberedName(name, n));
    try {
      await fsp.mkdir(dir);
      return dir;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const st = await fsp.lstat(dir);
      if (st.isDirectory() && !st.isSymbolicLink()) return dir;
    }
  }
}

// データの保存先 root の直下のアプリごとのフォルダ（v2.2.3。v2.2.3 の点検の指摘 重要 3）。
// 保存先の直下には利用者のフォルダもあるため、同じ名前のフォルダが前からあっても、出力フォルダの一覧（output-folders.json）に載っておらず、
// 出力の記録ファイルもないフォルダは、利用者のフォルダとみなして書かず、番号を付けた名前（「名前 (2)」）にする。リンクのフォルダも使わない。
const keyOf = (name) => name.toLowerCase();
const recordIn = (dir) => fsp.stat(path.join(dir, R.RECORD_FILE)).then((s) => s.isFile(), () => false);
// root の直下の name が、アプリの出力フォルダか（一覧に載っているか、記録ファイルがある、リンクでないフォルダ）。ない時は null
async function appFolderState(root, name, listed) {
  const st = await fsp.lstat(path.join(root, name)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
  if (!st) return null;
  return st.isDirectory() && !st.isSymbolicLink() && (listed.has(keyOf(name)) || (await recordIn(path.join(root, name)))) ? 'app' : 'other';
}
const listedOf = async (root) => new Set((await readFolderList(root)).map(keyOf));
// 書き込む前に使う名前（フォルダを作らない。出力ファイルの整理の一覧を作る時）。まだない名前か、アプリの出力フォルダの名前のうち、番号のいちばん小さいもの
async function appFolderName(root, name) {
  const listed = await listedOf(root);
  for (let n = 1; ; n += 1) {
    const next = numberedName(name, n);
    if ((await appFolderState(root, next, listed)) !== 'other') return next;
  }
}
// アプリの出力フォルダを用意し（なければ作る）、出力フォルダの一覧に書き、場所を返す。exact の時は番号を付けず、name が利用者のフォルダなら null を返す
function appFolderIn(root, name, { exact = false } = {}) {
  return R.withFolderLock(path.join(root, '.mim-app-folders'), async () => {
    const listed = await listedOf(root);
    for (let n = 1; ; n += 1) {
      const next = numberedName(name, n);
      const dir = path.join(root, next);
      const made = await fsp.mkdir(dir).then(() => true, (err) => { if (err.code === 'EEXIST') return false; throw err; });
      if (made || (await appFolderState(root, next, listed)) === 'app') {
        await addFolders(root, [next]);
        return dir;
      }
      if (exact) return null;
    }
  });
}
// 受け入れのフォルダの中のアプリごとのフォルダを統合する先（ai-output-inbox.js の mergeOne）。データの保存先の直下に置くので、appFolderIn と同じ
const folderIn = (root, name) => appFolderIn(root, name);

// フォルダ src の中身を、フォルダ dst（すでにある）へ移す（v2.2.2。「システム名_アプリ名」と「旧版」のフォルダを統合する）。同じ名前のファイルは上書きしない。
// 出力の記録ファイルは、移した後の名前で dst の記録に入れる。読めない記録は削除せず、空いている名前で dst に移す。最後に src を削除する。戻り値は、移したファイルの数（記録ファイルを含む）。onMoved() は 1 つ移すごとに呼ぶ
async function mergeFolder(src, dst, onMoved = () => {}) {
  let count = 0;
  await R.withFolderLock(dst, async () => {
    const names = new Map(); // 移したファイルの、元の名前 → 移した後の名前
    const entries = await fsp.readdir(src, { withFileTypes: true });
    for (const e of entries) if (e.isDirectory()) count += await mergeFolder(path.join(src, e.name), await subFolderIn(dst, e.name), onMoved);
    const files = entries.filter((e) => !e.isDirectory()).map((e) => e.name);
    const taken = new Set((await fsp.readdir(dst)).map((n) => n.toLowerCase()));
    const isTaken = (name) => taken.has(name.toLowerCase());
    async function place(name) {
      count += 1;
      if (name !== R.RECORD_FILE) {
        const from = path.join(src, name);
        const same = isTaken(name) && (await F.sameContent(from, path.join(dst, name)));
        if (same) await F.retryBusy(() => fsp.unlink(from));
        names.set(name, same ? name : await moveUnderFreeName({ file: from, dir: dst, name }));
      }
      onMoved();
    }
    await F.eachLimit(files.filter((n) => !isTaken(n)), place);
    for (const name of files.filter(isTaken)) await place(name); // 番号を付けるファイルは、空いている番号が決まるように 1 つずつ
    const record = path.join(src, R.RECORD_FILE);
    if (await R.mergeRecord(src, dst, names)) await fsp.unlink(record).catch((err) => { if (err.code !== 'ENOENT') throw err; });
    else await moveUnderFreeName({ file: record, dir: dst, name: R.RECORD_FILE });
  });
  await F.retryBusy(() => fsp.rmdir(src));
  return count;
}

// 1 件終わるごとに呼ぶと、段階 step の進み具合を知らせる関数
function counter(step, total, onProgress) {
  let done = 0;
  return () => { done += 1; onProgress({ step, done, total }); };
}
// 元を削除する前に、コピーした全部のファイルの中身を、元のファイルと照合する。違う時は例外
async function assertSameContents(from, copy, onProgress) {
  const files = await F.listFiles(copy);
  const count = counter('check', files.length, onProgress);
  await F.eachLimit(files, async (f) => {
    if (!(await F.sameContent(path.join(from, f.rel), path.join(copy, f.rel)))) throw new Error(`コピーしたファイル（${f.rel}）の中身が、元のファイルと違います`);
    count();
  });
}

// from（ドキュメントの AI の出力）を to（<データの保存先>\AI の出力）へ移す。戻り値 { files, bytes, skipped, removed }。
// 照らし合わせまでに失敗したら「（コピー中）」を消して例外（元はそのまま）。元の削除に失敗した時は removed: false。
// 共有フォルダの名前の変更は、つかまれて失敗することがあるので retryBusy でやり直す。前に途中で失敗して入れ終わったファイル
// （to に同じ名前で中身〔バイト〕も同じファイルがある）は、入れ直さずにコピーを削除する（「(2)」の複製を作らない。検査の指摘 B1）。
// 同じ名前で中身が違うファイルは、今までどおり「名前 (2)」で入れる（大きさだけで同じとみなすと、元のファイルを失うため）
// to の中に同じ中身のファイルがある時は（アプリごとのフォルダと「旧版」も調べる。ai-output-copied.js）、コピーしない（skipped は、その数）。
// keepSource の時は、元を削除しない（removed: false）。verify は、呼び出し側が後で元を削除する時の印（元を削除する時は、いつも全部の中身を照合する）。
// mine は、呼び出し側が調べた from のファイルの一覧（F.listFiles の戻り値）。onProgress の形は、画面の dataStepText と合わせる
// alsoIn は、to のほかに同じ中身を探す場所（ai-output-copied.js の findCopied。v2.2.3）
async function moveAiOutput({ from, to, onProgress = () => {}, keepSource = false, verify = !keepSource, mine = null, alsoIn = null }) {
  if (await foldersOverlap(from, to)) throw new Error(SAME_FOLDER_MESSAGE);
  await fsp.mkdir(to, { recursive: true });
  await assertDifferentFolder(to, from);
  const staging = to + '（コピー中）';
  try {
    await F.removeFolder(staging);
    const files = mine || (await F.listFiles(from, undefined, (p) => onProgress({ step: 'list', ...p })));
    const known = await findCopied(from, to, { mine: files, verify, alsoIn, onProgress });
    const skip = skipCopied(files, known);
    const copied = await F.copyFolder(from, staging, { skip, onProgress });
    const [a, b] = await Promise.all([F.folderStats(from, skip), F.folderStats(staging)]);
    if (a.files !== b.files || a.bytes !== b.bytes) throw new Error(`ファイルの数と大きさが合いません（元 ${a.files} 件・${a.bytes} バイト、コピー ${b.files} 件・${b.bytes} バイト）`);
    if (verify) await assertSameContents(from, staging, onProgress);
    await fsp.mkdir(to, { recursive: true });
    const merged = await mergeFolder(staging, to, counter('merge', copied.files, onProgress));
    if (merged !== copied.files) throw new Error(`コピーしたファイルの一部が見つかりません（コピー ${copied.files} 件、入れたファイル ${merged} 件）`);
    await adoptRecords(from, to, known);
    const result = { ...copied, skipped: known.size };
    if (keepSource) return { ...result, removed: false };
    await assertDifferentFolder(to, from); // 元を削除する前の最終確認
    const removed = await F.removeFolder(from, counter('remove', files.length, onProgress)).then(() => true, (err) => { console.warn('ドキュメントの AI の出力を削除できませんでした:', err); return false; });
    return { ...result, removed };
  } catch (err) {
    await F.removeFolder(staging).catch(() => {});
    throw err;
  }
}

module.exports = {
  AI_OUTPUT_FOLDER, documentsAiDir, defaultAiDirOf, inboxDirOf, hasInbox, folderIn, appFolderIn, appFolderName, mergeFolder, customAiDirOf, aiOutputDirOf, isOutputReachable, unreachableText, makeWritable,
  isAiRel, foldersOverlap, maybeSameFolder, moveAiOutput, counter,
};
