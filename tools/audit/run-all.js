// T1〜T6 を順に実行して、操作数の表を表示する。
// 使い方（作業フォルダの直下で）:
//   結果・画像・Chrome のプロファイルは .devdata/audit-run に保存する（MIM_AUDIT_WORK で変更できる）
//   node tools/audit/run-all.js
// 狭い幅で実行する時: MIM_SIZE=1008x600 MIM_OUT=out-narrow MIM_SHOTS=shots-narrow を付ける（結果と画像を別のフォルダに保存する）
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

(async () => {
  const browser = await lib.launch();
  const failed = [];
  try {
    for (const t of ['t1', 't2', 't3', 't4', 't5', 't6']) {
      try { await require(`./${t}`)(browser); } catch (e) { failed.push(t); console.log(`ERR ${t}`, e.message); }
    }
  } finally { await browser.close(); }
  const dir = lib.OUT;
  console.log(`\n=== 操作数の表（中身の大きさ ${lib.SIZE.join(' × ')}）===`);
  for (const f of fs.readdirSync(dir).filter((x) => /^T\d.*\.json$/.test(x)).sort()) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const scroll = r.ops.filter((o) => o.kind === 'スクロール').length;
    console.log(`${r.ok ? 'OK' : 'NG'} ${r.name}: ${r.total} 回（うちスクロール ${scroll} 回）`);
  }
  if (failed.length) { console.log('失敗した台本:', failed.join(' ')); process.exitCode = 1; }
})();
