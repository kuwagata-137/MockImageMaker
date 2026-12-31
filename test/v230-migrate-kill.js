// test/v230-migrate-v5.test.js の子プロセス。版 5 の保存を始め、ファイルを変更する操作（書き込み・名前の変更）の N 回目の直前で強制終了する
// 引数: <userData> <N>。最後まで終われば、終了コード 0 と、操作の回数を出力する。強制終了は終了コード 9
'use strict';

const fsp = require('fs').promises;
const path = require('path');

const [userData, at] = process.argv.slice(2);
let count = 0;
for (const name of ['writeFile', 'rename']) {
  const original = fsp[name];
  fsp[name] = async (...args) => {
    count += 1;
    if (count === Number(at)) {
      if (name === 'writeFile') await original(args[0], Buffer.from(args[1]).subarray(0, 20)); // 書きかけのファイルを残す
      process.exit(9);
    }
    return original(...args);
  };
}
const { initStorage } = require('../storage');
const handlers = {};
const dir = path.join(userData, 'data');
initStorage({ getPath: () => userData }, { handle: (ch, fn) => { handlers[ch] = fn; } }, { dataDir: dir });
(async () => {
  const { json } = await handlers['storage:load']();
  const state = JSON.parse(json);
  const texts = state.designs[0].revisions.map((r) => JSON.stringify(r.snapshot));
  state.schemaVersion = 5;
  const mark = 'ab'.repeat(16); // 印の乱数（v2.3.1 の D1）
  state.designs[0].revisions.forEach((r, i) => { r.snapshot = { $mimSnapshot: `${mark}-${i + 1}` }; });
  const r = await handlers['storage:save'](null, { json: JSON.stringify(state), mark, owners: [{ name: 'design-d1', nos: texts.map((_, i) => i + 1) }], snapshots: texts.map((t, i) => [i + 1, t]) });
  if (!r.ok) throw new Error(r.error);
  console.log(count);
})().catch((err) => { console.error(err); process.exit(1); });
