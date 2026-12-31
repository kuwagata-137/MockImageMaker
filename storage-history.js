// storage-history.js — 履歴ファイルの読み書き（v2.3.0）
// 履歴の行の写し（revisions[].snapshot）を designs.json から分離し、対象（画面設計・アプリ・アプリ相関図・業務フロー図）1 件ごとに 1 ファイルへまとめて、
// Brotli で圧縮して <データの保存先>/history/ に保存する。designs.json の行には、参照 { "$mimHistory": { file, key } } を残す。
//  - 履歴ファイルは、名前に中身のハッシュを入れ、作成後は書き換えない。履歴が変わった時は、別の名前のファイルを作る
//  - 中身は、1 行目が見出し { format, version, keys }、2 行目からが写しの JSON（1 行に 1 件。JSON.stringify の結果は改行を含まない）
//  - key は写しの JSON のハッシュ。読む時に照合するので、壊れた写しを正しい写しとして開かない
//  - 読めない履歴ファイルがあっても、ほかの内容は開く。該当する行には参照を残すので、読めるようになれば元に戻る
// ページとの受け渡しと、保存する内容の組み立ては storage-history-payload.js。
'use strict';

const crypto = require('crypto');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const fsp = require('fs').promises;
const { BUSY_WAITS, retryBusy } = require('./storage-read');

const compress = promisify(zlib.brotliCompress);
const decompressData = promisify(zlib.brotliDecompress);

const HISTORY_FOLDER = 'history';
const HISTORY_FORMAT = 'mockimagemaker-history';
const HISTORY_VERSION = 1; // 履歴ファイルの見出しの版。この版より新しいファイルは読まない（v2.3.1 の D5）
const FILE_PATTERN = /^[A-Za-z0-9_-]+\.json\.br$/;
// designs.json の中の参照。JSON の文字列の中では " が \" になるため、利用者が書いた文字とは一致しない
const HISTORY_REF_RE = /\{"\$mimHistory":\{"file":"([^"\\]+)","key":"([0-9a-f]+)"\}\}/g;
const READS_AT_ONCE = 8;
const WRITES_AT_ONCE = 4;
const BROTLI_QUALITY = 5; // 品質 9 は時間が約 5 倍で、容量は 4% しか減らない（v2.3.0_開発計画.md の 10 章）
const BROTLI_WINDOW = 24;

const sha = (data, length) => crypto.createHash('sha256').update(data).digest('hex').slice(0, length);
// 写し 1 件 { key, data }。data は写しの JSON（UTF-8）
function snapshotEntry(text) {
  const data = Buffer.from(text, 'utf8');
  return { key: sha(data, 32), data };
}
// 履歴ファイルの名前。owner は対象の名前（例 design-d1）。同じ中身は、どのパソコンでも同じ名前になる
function historyFileName(owner, entries) {
  const safe = String(owner).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  return `${safe}-${sha(entries.map((e) => e.key).join('\n'), 16)}.json.br`;
}
const historyRef = (file, key) => `{"$mimHistory":{"file":"${file}","key":"${key}"}}`;

// items を、同時に limit 件まで処理する
async function runPool(items, limit, fn) {
  const rest = [...items];
  const work = async () => { while (rest.length) await fn(rest.shift()); };
  await Promise.all(Array.from({ length: Math.min(limit, rest.length) }, work));
}

// ── 書き込み ──
function compressData(raw) {
  const C = zlib.constants;
  return compress(raw, { params: { [C.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY, [C.BROTLI_PARAM_LGWIN]: BROTLI_WINDOW, [C.BROTLI_PARAM_SIZE_HINT]: raw.length } });
}
function packEntries(entries) {
  const unique = [...new Map(entries.map((e) => [e.key, e])).values()];
  const head = JSON.stringify({ format: HISTORY_FORMAT, version: HISTORY_VERSION, keys: unique.map((e) => e.key) });
  const newline = Buffer.from('\n');
  return compressData(Buffer.concat([Buffer.from(head), ...unique.flatMap((e) => [newline, e.data])]));
}
// 一時ファイルに書き、ディスクへの書き込みを終えてから名前を変える（途中で停止しても、書きかけのファイルを履歴ファイルの名前で残さない）
async function writeHistoryFile(folder, name, entries) {
  const file = path.join(folder, name);
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`; // ほかのパソコンが同じ中身を同時に書いても、混ざらないようにする
  const data = await packEntries(entries);
  try {
    await retryBusy(() => fsp.writeFile(tmp, data, { flush: true }));
    await retryBusy(() => fsp.rename(tmp, file));
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}
// files（名前 → 写しの並び）のうち、まだないファイルを書く。broken は、壊れていると分かっているファイルの名前（作り直す）。
// ほかのパソコンが不要と判定して削除したファイルも、ここで作り直す。書けない時は例外（designs.json を書かずに、保存の失敗にする）
async function writeHistoryFiles(dir, files, broken = new Set()) {
  if (!files.size) return;
  const folder = path.join(dir, HISTORY_FOLDER);
  await fsp.mkdir(folder, { recursive: true });
  const names = new Set(await retryBusy(() => fsp.readdir(folder)));
  const missing = [...files].filter(([name]) => !names.has(name) || broken.has(name));
  await runPool(missing, WRITES_AT_ONCE, async ([name, entries]) => {
    await writeHistoryFile(folder, name, entries);
    broken.delete(name);
  });
}

// ── 読み込み ──
// 戻り値は key → 写しの JSON の Map。見出しか写しが壊れている時は例外。
// 見出しの版が、この版の知っている版より新しい時は、newer の印の付いた例外（新しい形のファイルを、今の形として解釈しない。v2.3.1 の D5）
async function unpackHistory(data) {
  const lines = (await decompressData(data)).toString('utf8').split('\n');
  const head = JSON.parse(lines[0]);
  if (head && head.format === HISTORY_FORMAT && Number(head.version) > HISTORY_VERSION) throw Object.assign(new Error('新しい版の履歴ファイルです'), { newer: true });
  if (head.format !== HISTORY_FORMAT || !Array.isArray(head.keys) || head.keys.length !== lines.length - 1) throw new Error('履歴ファイルの形が正しくありません');
  return new Map(head.keys.map((key, i) => {
    if (sha(lines[i + 1], 32) !== key) throw new Error('履歴ファイルの中身が照合できません');
    return [key, lines[i + 1]];
  }));
}
// 戻り値は { snapshots } か { reason: 'missing' | 'busy' | 'broken' | 'newer' }。
// 'newer'（新しい版のモックイメージメーカーが作成した）は、'broken' と別にする。'broken' のファイルは、保存の時に同じ名前で作り直す（storage.js の brokenHistory）ため、
// 新しい版のファイルを 'broken' にすると、今の形で上書きしてしまう（v2.3.1 の D5）
async function readHistoryFile(dir, name, waits) {
  if (!FILE_PATTERN.test(name)) return { reason: 'broken' };
  let data;
  try {
    data = await retryBusy(() => fsp.readFile(path.join(dir, HISTORY_FOLDER, name)), waits);
  } catch (err) {
    if (err.code === 'ENOENT') return { reason: 'missing' };
    return { reason: 'busy' };
  }
  return unpackHistory(data).then((snapshots) => ({ snapshots }), (err) => ({ reason: err && err.newer ? 'newer' : 'broken' }));
}
// files（名前 → 写しの並び）を読み直し、全部の写しがそろっていることを確認する（key は写しのハッシュで、読む時に照合している）。
// そろっていない時は例外。壊れたファイルの名前は broken に入れ、次の保存で作り直す
async function verifyHistoryFiles(dir, files, broken) {
  const failed = [];
  await runPool([...files], READS_AT_ONCE, async ([name, entries]) => {
    const { snapshots, reason } = await readHistoryFile(dir, name, [...BUSY_WAITS]);
    if (snapshots && entries.every((e) => snapshots.has(e.key))) return;
    failed.push(name);
    if (reason !== 'busy' && reason !== 'newer') broken.add(name);
  });
  if (failed.length) throw new Error(`作成した履歴ファイル ${failed.length} 件を照合できないため、保存していません。`);
}
// text が参照する履歴ファイルの名前の並び
const historyFilesIn = (text) => [...new Set([...text.matchAll(HISTORY_REF_RE)].map((m) => m[1]))];
// designs.json の中身 text の参照を、写しに置き換える。戻り値 { text, lost }。lost は、読めなかった履歴ファイル（名前 → 理由）。
// 使用中のファイルは、合わせて約 3 秒まで待って読み直す
async function inflateHistory(dir, text) {
  const lost = new Map();
  if (text === null) return { text, lost };
  const names = historyFilesIn(text);
  if (!names.length) return { text, lost };
  const waits = [...BUSY_WAITS];
  const files = new Map();
  await runPool(names, READS_AT_ONCE, async (name) => {
    const r = await readHistoryFile(dir, name, waits);
    if (r.reason) lost.set(name, r.reason);
    else files.set(name, r.snapshots);
  });
  const full = text.replace(HISTORY_REF_RE, (ref, name, key) => {
    const snapshots = files.get(name);
    if (!snapshots) return ref;
    if (snapshots.has(key)) return snapshots.get(key);
    lost.set(name, 'broken');
    return ref;
  });
  return { text: full, lost };
}

const REASONS = [['busy', '読み取れない'], ['missing', '見つからない'], ['broken', '壊れている'], ['newer', '新しい版のモックイメージメーカーで作成された']];
// 読めなかった履歴ファイルの通知文（なければ null）
function lostNotice(lost) {
  if (!lost.size) return null;
  const count = (reason) => [...lost.values()].filter((r) => r === reason).length;
  const detail = REASONS.filter(([r]) => count(r)).map(([r, label]) => `${label}: ${count(r)} 件`).join('、');
  const next = (count('busy') ? '時間をおいて再起動すると、読み込めることがあります。' : '')
    + (count('newer') ? 'モックイメージメーカーを新しい版に更新すると、読み込めます。' : '')
    // 更新していないパソコンでデータの保存先を移すと、履歴ファイルが前の保存先に残る（v2.3.1 の D3）
    + (count('missing') ? `見つからないファイルが、前のデータの保存先の「${HISTORY_FOLDER}」フォルダに残っている時は、今のデータの保存先の「${HISTORY_FOLDER}」フォルダへコピーしてから再起動すると、読み込めます。` : '');
  return `履歴ファイル ${lost.size} 件を読み込めませんでした（${detail}）。現在の画面設計は開けますが、該当する履歴の行は、表示することも戻すこともできません。${next}`;
}

module.exports = { HISTORY_FOLDER, HISTORY_FORMAT, HISTORY_VERSION, compressData, decompressData, snapshotEntry, historyFileName, historyRef, writeHistoryFiles, verifyHistoryFiles, historyFilesIn, inflateHistory, lostNotice };
