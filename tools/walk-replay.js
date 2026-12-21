// 巡回（tools/walk-crawl.js --json=）で見つけた「押しても移らない所」の押した順（path）を、元に戻す操作を使わずに、始めの場所から実際に押し直す（窓を出さない。jsdom）。
// 巡回でだけ見つかった外れが、アプリの不具合か、巡回ツールの戻し方による見かけの外れかを見分けるために使う（2026-12-21）。
//
// 動かし方（リポジトリの直下で）:
//   node tools/walk-replay.js <操作確認用 HTML の場所> <巡回の結果の JSON> [<押しても移らない所の番号。既定 0>]
// 出力: 操作ごとに、操作の後の場所・巡回の時と同じ場所か（same）・戻り先の数・帯の下の通知。最後に、最後の操作で場所が変わったか
'use strict';

const fs = require('fs');
const path = require('path');
const { crawler } = require('./walk-crawl-engine');

async function main() {
  const [file, json, nth = '0'] = process.argv.slice(2);
  if (!file || !json) { console.error('使い方: node tools/walk-replay.js <操作確認用 HTML の場所> <巡回の結果の JSON> [<押しても移らない所の番号>]'); process.exitCode = 2; return; }
  const dead = JSON.parse(fs.readFileSync(path.resolve(json), 'utf8')).deadEnds[Number(nth)];
  if (!dead || !dead.path) { console.error(`押しても移らない所の ${nth} 番目に、押した順がありません`); process.exitCode = 2; return; }
  console.log(`押し直す所: ${dead.screen} の${dead.kind}「${dead.label}」（操作 ${dead.path.length} 個）`);
  const r = await crawler(fs.readFileSync(path.resolve(file), 'utf8')).replay(dead.path);
  r.log.forEach((x) => console.log(x.error ? `  ${x.i}: ${x.error}（${x.where}）${x.have ? ` 押せる所: ${x.have.join(' / ')}` : ''}`
    : `  ${x.i}: ${JSON.stringify(x.step.press || x.step.pick || x.step.goto || 'start')}${x.step.choose ? ` 選択肢 ${x.step.choose.join('.')}` : ''} → ${x.where}（戻り先 ${x.trail}）${x.same ? '' : ' ※巡回の時と違う場所'}${x.message ? ` 通知「${x.message}」` : ''}`));
  console.log(r.moved === null ? '最後まで押し直せなかった' : r.moved ? '結果: 最後の操作で移った（巡回の時は移らなかった）' : '結果: 最後の操作でも移らない（巡回の時と同じ）');
}

if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
