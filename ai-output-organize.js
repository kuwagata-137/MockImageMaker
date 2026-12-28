// ai-output-organize.js — 「AI の出力」の直下にある今までの出力ファイルを、アプリごとのフォルダと「旧版」に分ける（v2.2.2。質問 q219）
//  - planOrganize: 移動前と移動後の場所の一覧を作る（動かさない）。同じ物の番号違いは、更新日時が最も新しい物を番号のない名前にし、残りを「旧版」へ入れる
//  - organize: 一覧のとおりに移す。同じ名前のファイルがある時は上書きせず、番号を付ける（ai-output-move.js）。古い物から移し、最新の物を最後に移すので、途中で止まっても、
//    もう一度一覧を作れば続きから進む。一覧を作った後に変わったファイルと、開かれているファイルは動かさない
//  - 共有フォルダに数千件ある時も短い時間で終わるように、名前の一覧と記録はフォルダごとに 1 回だけ読み書きし、ファイルは全文を読まない（v2.2.2 の処理時間の短縮）
// 判別は ai-output-identify.js、フォルダ名とファイル名は ai-output-names.js、「旧版」の名前の付け方と記録は ai-output-files.js と同じ
// v2.2.3 から、整理するファイルのフォルダ（looseRoot。データの保存先の中の「AI の出力」）と、分け先のフォルダを置く場所（root。データの保存先）を分けられる。
// folderFilter は、root の直下のうち、分け先のフォルダとして調べるフォルダ（データの保存先には、資料や利用者のフォルダもあるため）
// 分け先と同じ名前の利用者のフォルダ（出力フォルダの一覧に載っておらず、記録ファイルもないフォルダ）には書かず、「名前 (2)」へ分ける（data-ai-output.js の appFolderName・appFolderIn。v2.2.3 の点検の指摘 重要 3）。
// 書き込み途中の一時ファイル（.mim-output-*.tmp）は、整理の対象にしない（isOwnTemp。v2.2.3 の点検の指摘 中 5）
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const F = require('./data-folder');
const N = require('./ai-output-names');
const R = require('./ai-output-record');
const { stampedName, makeFolder, sourceText, timing } = require('./ai-output-files');
const { createIdentifier, sourceKey } = require('./ai-output-identify');
const { readNamesakes } = require('./ai-output-namesakes');
const { moveNew } = require('./ai-output-move');
const { FOLDERS_FILE } = require('./ai-output-folders');
const { appFolderIn, appFolderName } = require('./data-ai-output');

const keyOf = (name) => name.toLowerCase();
const isOwnTemp = (name) => name === R.RECORD_FILE || name.startsWith(FOLDERS_FILE) || /^\.(mim-output|write-check|mim-same-folder)-/.test(name) || /^(desktop\.ini|thumbs\.db)$/i.test(name);

// 直下のファイル [{ name, size, mtimeMs }]
async function looseFiles(root) {
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  return entries.filter((e) => e.isFile() && !isOwnTemp(e.name)).map((e) => e.name);
}
const statOf = (file) => fsp.stat(file).then((s) => ({ size: s.size, mtimeMs: s.mtimeMs }), () => null);

// 移せない時の、理由の文を持つ例外
class NotMoved extends Error {}
const UNREADABLE_FOLDER = '分け先のフォルダを読めないため、動かしていません';

// 名前の空きを調べる。フォルダと「旧版」にある名前と、この一覧で使った名前を控える。まだないフォルダは空とみなし、読めない時は例外
async function createNames(dir) {
  const list = (d) => fsp.readdir(d).then((names) => new Set(names.map(keyOf)), (err) => {
    if (err.code === 'ENOENT') return new Set();
    console.warn(`分け先のフォルダを読めませんでした（${d}）:`, err);
    throw new NotMoved(UNREADABLE_FOLDER);
  });
  const taken = { now: await list(dir), old: await list(path.join(dir, N.OLD_FOLDER)) };
  return {
    release: (name) => taken.now.delete(keyOf(name)),
    take(where, name) {
      for (let n = 1; ; n += 1) {
        const next = N.numberedName(name, n);
        if (taken[where].has(keyOf(next))) continue;
        taken[where].add(keyOf(next));
        return next;
      }
    },
  };
}

// 前に分けて出力した、同じ出力元のファイル（中身が書いた時のままの物だけ）。record はフォルダ dir の記録
async function placedFiles(dir, record, source, part) {
  const out = [];
  for (const f of record.files.filter((x) => x.source === source && (x.part || '') === part)) {
    const s = await statOf(path.join(dir, f.name));
    if (s && (await R.isUnchanged(dir, f))) out.push({ name: f.name, plainName: f.name, number: 1, placed: true, ...s });
  }
  return out;
}

// 同じ出力元のファイルのまとまり group を、移す行にする。古い物から並べ、最新の物を最後にする
async function rowsOf({ root, looseRel, folder, names, record, group }) {
  const dir = path.join(root, folder);
  const source = sourceText(group.entry.source);
  const part = group.entry.part || '';
  const all = [...group.files, ...(await placedFiles(dir, record, source, part))]
    .sort((a, b) => a.mtimeMs - b.mtimeMs || Number(!!a.placed) - Number(!!b.placed) || a.number - b.number);
  const latest = all.pop();
  const from = (f) => (f.placed ? path.win32.join(folder, f.name) : looseRel ? path.win32.join(looseRel, f.name) : f.name);
  const base = (f) => ({ from: from(f), name: f.name, placed: !!f.placed, size: f.size, mtimeMs: f.mtimeMs, source, part });
  const rows = all.map((f) => {
    if (f.placed) names.release(f.name);
    const toName = names.take('old', stampedName(N.outputFileName(f.plainName, f.name, dir.length), new Date(f.mtimeMs)));
    return { ...base(f), latest: false, toName, to: path.win32.join(folder, N.OLD_FOLDER, toName) };
  });
  if (latest.placed) return rows;
  const toName = names.take('now', N.outputFileName(latest.plainName, latest.name, dir.length));
  return [...rows, { ...base(latest), latest: true, toName, to: path.win32.join(folder, toName) }];
}

// 一覧を作る。戻り値 { folders: [{ folder, files: [{ from, to, latest, … }] }], left: [{ name, reason }] }。from と to は root からの相対の場所
async function planOrganize({ root, looseRoot = root, catalog, folderFilter, onProgress = () => {} }) {
  const loose = await looseFiles(looseRoot);
  const looseRel = path.relative(root, looseRoot);
  const id = createIdentifier(catalog);
  const stats = new Map();
  let done = 0;
  onProgress({ done, total: loose.length });
  await F.eachLimit(loose, async (name) => {
    stats.set(name, await statOf(path.join(looseRoot, name)));
    await id.readFile(path.join(looseRoot, name), name);
    done += 1;
    onProgress({ done, total: loose.length });
  });
  await readNamesakes(root, id, loose, (p) => onProgress({ step: 'namesakes', ...p }), folderFilter);
  const left = [];
  const folders = new Map(); // フォルダ名 → 出力元ごとのまとまり（Map）
  for (const name of loose.filter((n) => stats.get(n))) {
    const { entry, plainName, number, reason } = id.identify(name);
    if (!entry) { left.push({ name, reason }); continue; }
    const folder = N.outputFolderName(entry.place, entry.source.kind, root);
    const groups = folders.get(folder) || new Map();
    folders.set(folder, groups);
    const group = groups.get(sourceKey(entry)) || { entry, files: [] };
    groups.set(sourceKey(entry), group);
    group.files.push({ name, plainName, number, ...stats.get(name) });
  }
  const out = [];
  await F.eachLimit(folders, async ([base, groups]) => {
    try {
      const folder = looseRoot !== root ? await appFolderName(root, base) : base;
      const names = await createNames(path.join(root, folder));
      const record = await R.readRecord(path.join(root, folder));
      const files = [];
      for (const group of groups.values()) files.push(...(await rowsOf({ root, looseRel, folder, names, record, group })));
      out.push({ folder, files });
    } catch (err) {
      if (!(err instanceof NotMoved)) throw err;
      groups.forEach((group) => group.files.forEach((f) => left.push({ name: f.name, reason: err.message })));
    }
  });
  return { folders: out.sort((a, b) => a.folder.localeCompare(b.folder, 'ja')), left: left.sort((a, b) => a.name.localeCompare(b.name, 'ja')) };
}

// 一覧を作った後に、行のファイルがなくなった・変わった時は例外
async function assertUnchanged(file, row) {
  const now = await statOf(file);
  if (!now) throw new NotMoved('ファイルが見つかりません');
  if (now.size !== row.size || now.mtimeMs !== row.mtimeMs) throw new NotMoved('一覧を表示した後に、ファイルが変わったため、動かしていません');
}

// フォルダ 1 つ分の行を移す。1 行を終えるごとに onRow(row, err) を呼び、待つ（err は移せなかった時の例外。onRow の例外で、残りを止める）。
// 「旧版」へ移す行を全部終えてから、最新版にする行を移す（途中で止まっても、最新の物が直下に残る）
async function moveFolderRows({ root, looseRoot }, folder, rows, onRow) {
  const dir = path.join(root, folder);
  const fileOf = (row) => path.join(row.placed ? dir : looseRoot, row.name);
  let ready = null; // 分け先のフォルダと、名前の空き。最初のファイルを移す前に、1 回だけ用意する
  async function makeReady() {
    await makeFolder(dir);
    if (rows.some((r) => !r.latest)) await makeFolder(path.join(dir, N.OLD_FOLDER));
    return createNames(dir);
  }
  const prepare = () => { ready = ready || makeReady(); return ready; };
  const attempt = async (row, move) => {
    let failed = null;
    await move().catch((err) => { failed = err; });
    await onRow(row, failed);
  };
  // 空いている名前で移す。名前を確かめた後に、ほかのパソコンが同じ名前のファイルを作った時は、次の番号にする。戻り値は付けた名前
  async function moveTo(row, names, toName) {
    const toDir = row.latest ? dir : path.join(dir, N.OLD_FOLDER);
    for (let name = toName; ; name = names.take(row.latest ? 'now' : 'old', row.toName)) {
      const taken = await moveNew(fileOf(row), path.join(toDir, name), timing.LOCKED_LIMIT_MS).then(() => false, (err) => { if (err.code === 'EEXIST') return true; throw err; });
      if (!taken) return name;
    }
  }
  const removed = []; // 「旧版」へ移した、記録のあるファイルの名前
  await F.eachLimit(rows.filter((r) => !r.latest), (row) => attempt(row, async () => {
    await assertUnchanged(fileOf(row), row);
    const names = await prepare();
    await moveTo(row, names, names.take('old', row.toName));
    if (row.placed) { names.release(row.name); removed.push(row.name); }
  }));

  const latest = []; // 最新版にする行 { row, planned: 先に記録する名前, name: 付けた名前 }
  await F.eachLimit(rows.filter((r) => r.latest), async (row) => {
    try {
      await assertUnchanged(fileOf(row), row);
      const names = await prepare();
      latest.push({ row, planned: names.take('now', row.toName), name: null });
    } catch (err) {
      await onRow(row, err);
    }
  });
  const put = (record, name, { source, part, size, mtimeMs }) => R.putEntry(record, { name, source, part, hash: '', size, mtimeMs });
  // 先に記録する。記録だけが残っても、大きさと更新日時を確かめてから使うので、次の出力に影響しない
  if (removed.length || latest.length) {
    await R.updateRecord(dir, (record) => {
      removed.forEach((name) => R.removeEntry(record, name));
      latest.forEach((x) => put(record, x.planned, x.row));
    });
  }
  await F.eachLimit(latest, (x) => attempt(x.row, async () => { x.name = await moveTo(x.row, await prepare(), x.planned); }));
  const renamed = latest.filter((x) => x.name !== x.planned);
  if (renamed.length) {
    await R.updateRecord(dir, (record) => {
      renamed.forEach((x) => R.removeEntry(record, x.planned));
      renamed.filter((x) => x.name).forEach((x) => put(record, x.name, x.row));
    });
  }
}

// データの保存先 root の直下の分け先のフォルダを、アプリの出力フォルダとして用意し、一覧に書く（v2.2.3）。一覧を作った後に、
// 同じ名前の利用者のフォルダができた時は、そのフォルダの行を動かさない（onRow に理由を渡す）。戻り値は、移してよいフォルダ
async function claimFolders(root, folders, onRow) {
  const out = [];
  for (const f of folders) {
    if (await appFolderIn(root, f.folder, { exact: true })) { out.push(f); continue; }
    for (const row of f.files) await onRow(row, new NotMoved(USER_FOLDER));
  }
  return out;
}
const USER_FOLDER = '分け先と同じ名前の、アプリが作っていないフォルダがあるため、動かしていません。もう一度［出力ファイルを整理する…］を押すと、別の名前のフォルダへ分けます';

// 一覧 plan のとおりに移す。戻り値 { latest, old, failed: [{ name, reason }] }（latest は最新版にした数、old は「旧版」へ移した数）
async function organize({ root, looseRoot = root, plan, onProgress = () => {} }) {
  const lost = () => new Error(`AI の出力の保存先（${root}）に接続できないため、途中で止めました。移し終えたファイルはそのままです。接続を確認してから、もう一度［出力ファイルを整理する…］を押すと、残りを整理できます`);
  if (!(await F.isReachable(root))) throw lost();
  const total = plan.folders.reduce((n, { files }) => n + files.length, 0);
  const result = { latest: 0, old: 0, failed: [] };
  let done = 0;
  async function onRow(row, err) {
    if (!err) result[row.latest ? 'latest' : 'old'] += 1;
    else {
      if (!(await F.isReachable(root))) throw lost();
      const reason = err instanceof NotMoved ? err.message
        : F.isBusy(err) ? 'ほかのアプリで開かれているか、移す権限がないため、移せませんでした' : `移せませんでした（${F.fileErrorText(err)}）`;
      result.failed.push({ name: row.from, reason });
    }
    done += 1;
    onProgress({ done, total });
  }
  const targets = looseRoot !== root ? await claimFolders(root, plan.folders, onRow) : plan.folders;
  await F.eachLimit(targets, ({ folder, files }) => R.withFolderLock(path.join(root, folder), () => moveFolderRows({ root, looseRoot }, folder, files, onRow)));
  const order = new Map(plan.folders.flatMap(({ files }) => files).map((row, i) => [row.from, i]));
  result.failed.sort((a, b) => order.get(a.name) - order.get(b.name));
  return result;
}

module.exports = { planOrganize, organize, looseFiles };
