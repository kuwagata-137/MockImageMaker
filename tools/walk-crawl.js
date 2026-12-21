// 操作確認用 HTML（export_walkthrough・［操作確認用 HTML を出力する］の出力）を巡回し、押せる所を全部押して、外れを一覧にする（窓を出さない。jsdom）。
// 統括役が、受入検査を頼む前に、実際の画面設計で「操作確認が一本道になっていないか」を確かめるために使う。
//
// 動かし方（リポジトリの直下で）:
//   node tools/walk-crawl.js <操作確認用 HTML の場所> [--json=<JSON の出力先>] [--max=<押す回数の上限。既定 30000>]
//                            [--design=<画面設計の名前か id>｜--system=<アプリの名前か id>]
//   --design・--system を付けると、その画面設計（アプリの画面設計）の一覧の画面から巡回し、範囲の外の画面では押さない（画面の多いシステムを分けて巡回する。2026-12-17）。
//   --stop=<文字> を付けると、その文字を含む押しても移らない所（「画面 種類 文字」）を見つけた時に止める（押した順を tools/walk-replay.js で押し直すため。2026-12-21）
//   たどり着けない画面は、範囲の画面設計の画面だけで数える（範囲の外の画面を通ってたどり着く画面も、範囲の一覧の画面からたどれなければ、たどり着けないと数える）
// 出力: 日本語の短い一覧（標準出力）と、JSON（--json を付けた時）。外れ（たどり着けない画面・押しても移らない所・分岐の欠け・ページのエラー）が
//       1 件でもあれば、終了コード 1
//   たどり着いた画面の数／全部の画面の数・たどり着けない画面
//   押しても移らない所（deadEnds）: 画面・押した所（ボタン・リンクの文字・タイル・ウィンドウの ✕・押せる印のある行・ウィンドウの選択肢）の文字・
//                                   その時のステータスと選んだ値・帯の下の通知
//   分岐の欠け（branchGaps）: 画面・押した所・値を選ぶ所（ドロップダウン・ラジオボタンの項目名、ツリー、表の行の値）・移動先のない値の並び
//   たどり着いたステータス（statuses）: 画面に表示したステータスの一覧
//   調べられない所（unexamined）: 押す・選ぶ操作が失敗した所（前の版のアプリが出力した HTML など）。巡回は止めずに書く
//   通知を表示する所（notices）: 通知文（props.notice）のあるボタン・リンクで、押すと通知を表示して移らない所（印刷・ダウンロード・送信など。外れに数えない）
//   範囲の外（outOfScope）: ほかのシステムの画面へ移るボタンなど、移らずに「入っていません」と知らせる所（外れには数えない）
// 判定の言葉（押しても移らない所・分岐の欠け）は、AI の check_walkthrough の deadEnds・branchGaps とそろえる。
// 中身は tools/walk-crawl-engine.js。実際の画面設計の HTML は .devdata に置いて動かす（Git に入れない）
// 画面の多いアプリは、tools/walk-crawl-parallel.js で複数の処理に分けて巡回する（同じ引数。1 時間前後かかったアプリが、4 つの処理で約 20 分。2026-12-21）。
// 押しても移らない所の押した順（JSON の path）は、tools/walk-replay.js で始めの場所から押し直して確かめる
'use strict';

const fs = require('fs');
const path = require('path');
const { crawler } = require('./walk-crawl-engine');

// 押しても移らない所の種類（内訳の行の順）。ボタンとリンクはまとめて「ボタン」、ウィンドウの ✕ は「ウィンドウの選択肢」にまとめない
const DEAD_GROUPS = [['製品の部位', ['製品の部位']], ['行', ['行']], ['タブ', ['タブ']], ['ツリー', ['ツリーの行']], ['ウィンドウの選択肢', ['ウィンドウの選択肢']],
  ['ボタン', ['ボタン', 'リンク']], ['タイル', ['タイル']], ['ウィンドウの ✕', ['ウィンドウの ✕']]];
// 件数の内訳（種類ごと）。通知を表示する所は、外れに数えない
function breakdown(r) {
  const deadOf = (kinds) => r.deadEnds.filter((x) => kinds.includes(x.kind)).length;
  return [['印刷とダウンロード・送信などの通知（外れに数えない）', (r.notices || []).length], ...DEAD_GROUPS.map(([name, kinds]) => [`押しても移らない所（${name}）`, deadOf(kinds)])];
}
// 巡回の結果を、日本語の短い一覧にする
function summary(r) {
  const lines = [
    `操作確認の巡回（システム「${r.target}」）`,
    '件数の内訳:', ...breakdown(r).map(([name, n]) => `  ${name}: ${n} 件`),
    `たどり着いた画面: ${r.screens.reached}／${r.screens.total}（押した回数 ${r.pressed}）`,
    `たどり着けない画面: ${r.unreachable.length} 件`, ...r.unreachable.map((x) => `  ${x}`),
    `押しても移らない所: ${r.deadEnds.length} 件`,
    ...r.deadEnds.map((x) => `  ${x.screen} の${x.kind}「${x.label}」${x.status ? `（ステータス ${x.status}）` : ''}${x.picks ? `（選んだ値 ${x.picks}）` : ''}${x.message ? ` 通知「${x.message}」` : ''}`),
    `分岐の欠け: ${r.branchGaps.length} 件`,
    ...r.branchGaps.map((x) => `  ${x.screen} の${x.press}: ${x.picker}の ${x.values.map((v) => `「${v}」`).join('・')} に移動先がない`),
    `通知を表示する所（外れに数えない）: ${(r.notices || []).length} 件`, ...(r.notices || []).map((x) => `  ${x.screen} の${x.kind}「${x.label}」 通知文「${x.notice}」`),
    `範囲の外（外れに数えない）: ${r.outOfScope.length} 件`, ...r.outOfScope.map((x) => `  ${x.screen} の${x.kind}「${x.label}」`),
    `ページのエラー: ${r.pageErrors.length} 件`, ...r.pageErrors.map((x) => `  ${x}`),
    `たどり着いたステータス: ${(r.statuses || []).length} 個${(r.statuses || []).length ? `（${r.statuses.join('・')}）` : ''}`,
  ];
  const ux = r.unexamined || [];
  if (ux.length) lines.push(`調べられない所: ${ux.length} 件`, ...ux.map((x) => `  ${x.screen} で ${x.what}: ${x.reason}`));
  if (r.stuck.length) lines.push(`巡回で戻れなかった所: ${r.stuck.length} 件`, ...r.stuck.map((x) => `  ${x}`));
  return lines.join('\n');
}
// 外れの数（たどり着けない画面・押しても移らない所・分岐の欠け・ページのエラー）
const faults = (r) => r.unreachable.length + r.deadEnds.length + r.branchGaps.length + r.pageErrors.length;

async function crawlFile(file, opts = {}) {
  return crawler(fs.readFileSync(file, 'utf8'), opts).run();
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('使い方: node tools/walk-crawl.js <操作確認用 HTML の場所> [--json=<JSON の出力先>] [--max=<押す回数の上限>] [--design=<画面設計>｜--system=<アプリ>]');
    process.exitCode = 2;
    return;
  }
  if (opt('design') && opt('system')) { console.error('--design と --system は、どちらか 1 つだけを付けてください。'); process.exitCode = 2; return; }
  const only = opt('design') ? { design: opt('design') } : opt('system') ? { system: opt('system') } : null;
  const r = await crawlFile(path.resolve(file), { ...(opt('max') ? { maxPress: Number(opt('max')) } : {}), ...(only ? { only } : {}), ...(opt('stop') ? { stop: opt('stop') } : {}) });
  if (opt('json')) fs.writeFileSync(path.resolve(opt('json')), JSON.stringify(r, null, 2));
  console.log(summary(r));
  process.exitCode = faults(r) ? 1 : 0;
}

if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });

module.exports = { crawlFile, summary, faults, breakdown };
