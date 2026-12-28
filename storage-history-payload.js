// storage-history-payload.js — ページから届いた保存の依頼を、designs.json の中身と履歴ファイルに分ける（v2.3.0）
// ページ（mock_v*.html の FileAdapter）は、写しの所を番号 { "$mimSnapshot": 番号 } に置き換えた JSON と、まだ送っていない写しだけを送る。
//  payload = { json, owners: [{ name, nos }], snapshots: [[番号, 写しの JSON]] }
//   owners は、写しを持つ対象の名前（例 design-d1）と、その行の写しの番号の並び。
//   main は、最後に届いた依頼の写しだけを覚える。ページは、前の依頼に入っていた写しを送らない（保存に失敗した後は、全部を送り直す）
// 戻り値の job（storage-queue.js に並べる物）:
//  - text   designs.json に書く中身（写しの所は、履歴ファイルへの参照）
//  - files  履歴ファイルの名前 → 写しの並び
//  - full() 写しを含む 1 つの JSON（保存できなかった変更のコピー。1 ファイルで復元できるようにする）
'use strict';

const { snapshotEntry, historyFileName, historyRef } = require('./storage-history');

const SNAPSHOT_NO_RE = /\{"\$mimSnapshot":(\d+)\}/g; // mock_v*.html の SNAP_REF_RE と同じにする

// 写しを分けずに、そのまま書く job（保存できなかった変更のコピーを読み込んだ時）
const plainJob = (text) => ({ text, files: new Map(), full: () => text });

const isPayload = (p) => !!p && typeof p.json === 'string' && !!p.json && Array.isArray(p.owners) && Array.isArray(p.snapshots);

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
    const replaced = (valueOf) => payload.json.replace(SNAPSHOT_NO_RE, (m, n) => (entries.has(Number(n)) ? valueOf(Number(n)) : m));
    return { text: replaced((no) => refs.get(no)), files, full: () => replaced((no) => entries.get(no).data.toString('utf8')) };
  };
}

module.exports = { isPayload, plainJob, createPayloadReader };
