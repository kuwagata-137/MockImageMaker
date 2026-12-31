// storage-history-payload.js — ページから届いた保存の依頼を、designs.json の中身と履歴ファイルに分ける（v2.3.0）
// ページ（mock_v*.html の FileAdapter）は、写しの所を印 { "$mimSnapshot": "<乱数>-<番号>" } に置き換えた JSON と、まだ送っていない写しだけを送る。
//  payload = { json, mark, owners: [{ name, nos }], snapshots: [[番号, 写しの JSON]] }
//   mark は、ページを開くごとに作る乱数（16 進 32 文字）。印に乱数を入れるのは、利用者のデータの中の値（取り込んだ HTML の知らない欄など）が
//   印と一致して、ほかの画面設計の写しに置き換わるのを防ぐため（v2.3.1 の D1。乱数の合わない印と、前の形の印 { "$mimSnapshot": 番号 } は置き換えない）
//   owners は、写しを持つ対象の名前（例 design-d1）と、その行の写しの番号の並び。
//   main は、最後に届いた依頼の写しだけを覚える。ページは、前の依頼に入っていた写しを送らない（保存に失敗した後は、全部を送り直す）
// 戻り値の job（storage-queue.js に並べる物）:
//  - text   designs.json に書く中身（写しの所は、履歴ファイルへの参照）
//  - files  履歴ファイルの名前 → 写しの並び
//  - full() 写しを含む 1 つの JSON（保存できなかった変更のコピー。1 ファイルで復元できるようにする）
// splitJob は、写しを含む 1 つの JSON（起動の時に読み込んだコピー）を、main の中で job に分ける。
'use strict';

const { snapshotEntry, historyFileName, historyRef } = require('./storage-history');
const { KNOWN_SCHEMA_VERSION, versionOfText } = require('./storage-read');

const MARK_RE = /^[0-9a-f]{32}$/; // mock_v*.html の SNAP_MARK と同じ形
// 印の正規表現（mock_v*.html の SNAP_REF_RE と同じにする。test/v231-snapshot-mark.test.js で確かめる）
const snapshotNoRe = (mark) => new RegExp(`\\{"\\$mimSnapshot":"${mark}-(\\d+)"\\}`, 'g');

// 写しを分けずに、そのまま書く job
const plainJob = (text) => ({ text, files: new Map(), full: () => text });

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// mock_v*.html の shortHash と同じ（アプリ相関図の履歴ファイルの名前を、ページの保存と同じにするため）
function shortHash(text) {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
// 履歴の行を持つ対象 [{ name, x }]（mock_v*.html の historyOwners と同じ名前を付ける）
function historyOwners(state) {
  const list = (kind, xs) => (Array.isArray(xs) ? xs : []).filter(isObj).map((x) => ({ name: `${kind}-${x.id}`, x }));
  const targets = isObj(state.settings) && isObj(state.settings.targets) ? Object.entries(state.settings.targets) : [];
  return [...list('design', state.designs), ...list('system', state.systems), ...list('biz', state.bizFlows),
    ...targets.filter(([, x]) => isObj(x)).map(([t, x]) => ({ name: `relation-${shortHash(t)}`, x }))].filter(({ x }) => Array.isArray(x.revisions));
}
// 写しを含む JSON を job に分ける。版 4 までのデータは、履歴ファイルを使わない形なので分けない（次の保存で、控えを作ってから移行する）
function splitJob(fullText) {
  if (versionOfText(fullText) !== KNOWN_SCHEMA_VERSION) return plainJob(fullText);
  const state = JSON.parse(fullText);
  const files = new Map();
  for (const { name, x } of historyOwners(state)) {
    const rows = x.revisions.filter((r) => isObj(r) && isObj(r.snapshot) && !isObj(r.snapshot.$mimHistory)); // 読めなかった写しの参照は、そのまま残す
    if (!rows.length) continue;
    const entries = rows.map((r) => snapshotEntry(JSON.stringify(r.snapshot)));
    const file = historyFileName(name, entries);
    files.set(file, entries);
    rows.forEach((r, i) => { r.snapshot = JSON.parse(historyRef(file, entries[i].key)); });
  }
  return { text: JSON.stringify(state), files, full: () => fullText };
}

const isPayload = (p) => !!p && typeof p.json === 'string' && !!p.json && typeof p.mark === 'string' && MARK_RE.test(p.mark) && Array.isArray(p.owners) && Array.isArray(p.snapshots);

function createPayloadReader() {
  let known = new Map(); // 番号 → 写し 1 件（最後に届いた依頼の分）

  function entriesOf(payload) {
    const sent = new Map(payload.snapshots.map(([no, text]) => [no, snapshotEntry(text)]));
    const entries = new Map();
    for (const no of payload.owners.flatMap((o) => o.nos)) {
      const entry = sent.get(no) || known.get(no);
      if (!entry) throw new Error('履歴の写しが届いていません');
      entries.set(no, entry);
    }
    return entries;
  }

  // 保存の依頼を job にする。payload が文字列の時は、写しを分けない
  return function jobOf(payload) {
    if (typeof payload === 'string') return plainJob(payload);
    const entries = entriesOf(payload);
    known = entries;
    const files = new Map();
    const refs = new Map();
    payload.owners.filter((o) => o.nos.length).forEach(({ name, nos }) => {
      const own = nos.map((no) => entries.get(no));
      const file = historyFileName(name, own);
      files.set(file, own);
      nos.forEach((no) => refs.set(no, historyRef(file, entries.get(no).key)));
    });
    const re = snapshotNoRe(payload.mark);
    const replaced = (valueOf) => payload.json.replace(re, (m, n) => (entries.has(Number(n)) ? valueOf(Number(n)) : m));
    return { text: replaced((no) => refs.get(no)), files, full: () => replaced((no) => entries.get(no).data.toString('utf8')) };
  };
}

module.exports = { isPayload, plainJob, splitJob, createPayloadReader, snapshotNoRe };
