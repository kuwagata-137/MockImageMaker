// ai-output-copied.js — AI の出力の保存先を変更する時に、変更先にすでにあるファイルを見つける（v2.2.2）
// 1 台目のパソコンが変更して整理した後に、2 台目が同じ場所へ変更すると、同じ出力が別の名前とフォルダにある。名前ではなく中身で比べ、もう一度コピーしない
'use strict';

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const F = require('./data-folder');
const N = require('./ai-output-names');
const R = require('./ai-output-record');

const EDGE = 64 * 1024; // 先頭と末尾を、この大きさずつ読む
const relKey = (rel) => rel.toLowerCase();
const nameOf = (f) => path.basename(f.rel).toLowerCase();
const isRecord = (rel) => path.basename(rel) === R.RECORD_FILE;
const pathKey = (list) => new Map(list.map((f) => [relKey(f.rel), f]));
// alsoIn のファイルを指す名前の前に付ける印（変更先 to の中の名前と区別する。adoptRecords が、記録を引き継がない）
const ALSO_IN = '<データの保存先>';

// 中身を比べるための値を、読んだ範囲ごとに控える（1 つのファイルの同じ範囲は、1 回だけ読む）
function createReader(dir) {
  const [edges, wholes] = [new Map(), new Map()];
  const once = (map, f, read) => { if (!map.has(f)) map.set(f, read(path.join(f.base || dir, f.rel), f.size)); return map.get(f); };
  async function readEdges(file, size) {
    const handle = await fsp.open(file, 'r');
    try {
      const hash = crypto.createHash('sha256');
      for (const pos of size > EDGE ? [0, Math.max(EDGE, size - EDGE)] : [0]) {
        const { bytesRead, buffer } = await handle.read(Buffer.alloc(EDGE), 0, EDGE, pos);
        hash.update(buffer.subarray(0, bytesRead));
      }
      return hash.digest('hex');
    } finally {
      await handle.close();
    }
  }
  const readWhole = (file) => new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file, { highWaterMark: 1 << 20 }).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
  });
  return { edges: (f) => once(edges, f, readEdges), whole: (f) => once(wholes, f, readWhole) };
}

// from のファイルのうち、to の中（アプリごとのフォルダと「旧版」を含む）に同じ中身があるもの。戻り値は Map（from での相対の場所 → to での相対の場所）。
// 同じ中身が 2 つある時に減らさないため、to の 1 つのファイルは 1 回だけ対応させる。読めない時は例外。mine は from のファイルの一覧。
//  - 前の場所のファイルを残す時は、ファイル名（フォルダを除く。大文字と小文字は区別しない）・大きさ・更新日時が同じファイルが両方に 1 つずつある時に、
//    中身を読まずに同じとみなす（コピーと整理は、更新日時を変えない）。名前が違う時は、別の出力の可能性があるので、中身を比べる
//  - ほかの時と、前の場所のファイルを削除する時（verify）は、先頭と末尾で違う物を外してから、全部の中身を照合する
// alsoIn は、to のほかに同じ中身を探す場所 { dir, skip }（v2.2.3。受け入れのフォルダ to へ移す時の、データの保存先の直下のアプリごとのフォルダ。
// 前に整理して直下へ移した出力を、もう一度コピーしないため）。alsoIn で見つけたファイルは、名前の前に ALSO_IN を付けて返す
async function findCopied(from, to, { mine, verify = false, alsoIn = null, onProgress = () => {} }) {
  const files = mine.filter((f) => !isRecord(f.rel));
  const inTo = await F.listFiles(to, undefined, (p) => onProgress({ step: 'list', ...p }));
  const inAlso = alsoIn ? (await F.listFiles(alsoIn.dir, alsoIn.skip)).map((f) => ({ ...f, base: alsoIn.dir })) : [];
  const theirs = [...inTo, ...inAlso].filter((f) => !isRecord(f.rel));
  const found = new Map();
  const used = new Set();
  const pair = (f, c) => { used.add(c); found.set(f.rel, c.base ? path.join(ALSO_IN, c.rel) : c.rel); };
  const groups = new Map(); // 大きさ → { a: 前の場所のファイル, b: 変更先のファイル }
  theirs.forEach((c) => { if (!groups.has(c.size)) groups.set(c.size, { a: [], b: [] }); groups.get(c.size).b.push(c); });
  files.forEach((f) => { if (groups.has(f.size)) groups.get(f.size).a.push(f); });
  if (!verify) groups.forEach(pairByTime);
  function pairByTime({ a, b }) {
    const isNear = (x, y) => F.sameTime(x.mtimeMs, y.mtimeMs) && nameOf(x) === nameOf(y);
    const places = pathKey(b);
    a.forEach((f) => { const c = places.get(relKey(f.rel)); if (c && isNear(f, c)) pair(f, c); });
    const [restA, restB] = [a.filter((f) => !found.has(f.rel)), b.filter((c) => !used.has(c))];
    restA.forEach((f) => {
      const near = restB.filter((c) => isNear(f, c));
      if (near.length === 1 && restA.filter((x) => isNear(x, near[0])).length === 1) pair(f, near[0]);
    });
  }
  const [ours, their] = [createReader(from), createReader(to)];
  const isSame = async (f, c) => {
    for (const range of f.size > 2 * EDGE ? ['edges', 'whole'] : ['edges']) {
      const [x, y] = await Promise.all([ours[range](f), their[range](c)]);
      if (x !== y) return false;
    }
    return true;
  };
  const total = [...groups.values()].reduce((n, { a }) => n + a.length, 0);
  onProgress({ comparing: true, done: found.size, total });
  let done = found.size;
  await F.eachLimit(groups.values(), async ({ a, b }) => {
    const rest = a.filter((f) => !found.has(f.rel));
    const places = pathKey(b);
    const match = async (f, candidates) => {
      for (const c of candidates) if (!used.has(c) && (await isSame(f, c))) { pair(f, c); return; }
    };
    for (const f of rest) if (places.has(relKey(f.rel))) await match(f, [places.get(relKey(f.rel))]); // 同じ場所にあるファイルを先に対応させる
    for (const f of rest) {
      if (!found.has(f.rel)) await match(f, b);
      done += 1;
      onProgress({ comparing: true, done, total });
    }
  });
  return found;
}

// コピーしない名前か（copyFolder の skip）。コピーするファイルがないフォルダでは、記録ファイルもコピーしない（空のフォルダを作らない）
function skipCopied(mine, copied) {
  const dirs = new Set(mine.filter((f) => !isRecord(f.rel) && !copied.has(f.rel)).map((f) => path.dirname(f.rel)));
  return (rel) => copied.has(rel) || (isRecord(rel) && !dirs.has(path.dirname(rel)));
}

// コピーしなかったファイルの記録を、同じ名前のフォルダに引き継ぐ（変更先に記録がない時だけ。次の出力で番号を付けないため）
async function adoptRecords(from, to, copied) {
  const pairs = [...copied].filter(([a, b]) => relKey(path.dirname(a)) === relKey(path.dirname(b)) && path.basename(path.dirname(b)) !== N.OLD_FOLDER);
  for (const dir of new Set(pairs.map(([a]) => path.dirname(a)))) {
    const source = await R.readRecord(path.join(from, dir));
    if (!source.files.length) continue;
    const names = pairs.filter(([a]) => path.dirname(a) === dir).map(([a, b]) => [path.basename(a), path.basename(b)]);
    await R.withFolderLock(path.join(to, dir), async () => {
      const target = await R.readRecord(path.join(to, dir));
      const added = names.map(([a, b]) => ({ entry: R.findEntry(source, a), name: b })).filter((x) => x.entry && !R.findEntry(target, x.name));
      if (!added.length) return;
      added.forEach((x) => R.putEntry(target, { ...x.entry, name: x.name }));
      await R.writeRecord(path.join(to, dir), target);
    });
  }
}

module.exports = { findCopied, skipCopied, adoptRecords };
