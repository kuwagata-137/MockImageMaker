// 版 5 への移行前の控え（designs.json.v4.br。storage-migrate-v5.js）を展開し、v2.2.3 までの版で開ける designs.json を作る（v2.3.0）。
// 使い方: node tools/expand-state-backup.js <控え> <書き出すファイル>
// 書き出すファイルがすでにある時は、上書きせずに止める。移行後の変更は含まれない。データの保存先は変更しない
'use strict';

const fsp = require('fs').promises;
const { decompressData } = require('../storage-history');

async function main([backup, out]) {
  if (!backup || !out) throw new Error('使い方: node tools/expand-state-backup.js <控え> <書き出すファイル>');
  const raw = await decompressData(await fsp.readFile(backup));
  const { schemaVersion, designs } = JSON.parse(raw.toString('utf8'));
  await fsp.writeFile(out, raw, { flag: 'wx' });
  console.log(`${out} に展開しました（データの形の版 ${schemaVersion}、画面設計 ${designs.length} 件）`);
}

main(process.argv.slice(2)).catch((err) => { console.error(err.message || err); process.exit(1); });
