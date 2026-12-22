// 出力済みの操作確認用 HTML のデータを、今のアプリ（mock_v<版>.html）のスタイルとスクリプトで包み直す（2026-12-21）。
// 開発中に、インストールしたアプリを入れ直さずに、最新のコードで巡回と画面の確認をするために使う。
// 操作確認用 HTML は、スタイル・埋め込みのデータ（JSON）・アプリのスクリプトの 3 つでできている（standaloneHtml）。データはそのまま残し、ほかの 2 つを差し替える。
// 使い方: node tools/rewrap-walk-html.js <出力済みの HTML> <書き出す HTML> [<出力済み> <書き出す> ...]
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP_HTML = /const APP_HTML = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'))[1];

// アプリの HTML から、スタイル（行 <style> と </style> の間）とスクリプト（行 <script> と最後の </script> の間）を取り出す
function appParts(text) {
  const lines = text.split(/\r?\n/);
  const s0 = lines.indexOf('<style>');
  const s1 = lines.indexOf('</style>', s0);
  const c0 = lines.indexOf('<script>');
  const c1 = lines.lastIndexOf('</script>');
  if (s0 < 0 || s1 < 0 || c0 < 0 || c1 < c0) throw new Error(`${APP_HTML} のスタイルかスクリプトの区切りが見つかりません`);
  return { style: lines.slice(s0 + 1, s1).join('\n'), script: lines.slice(c0 + 1, c1).join('\n') };
}

function rewrap(walkHtml, parts) {
  const style = /<style>([\s\S]*?)<\/style>/.exec(walkHtml);
  if (!style || !/type="application\/json"/.test(walkHtml)) throw new Error('操作確認用 HTML ではありません（スタイルか埋め込みのデータがありません）');
  const open = walkHtml.lastIndexOf('<' + 'script>');
  const close = walkHtml.lastIndexOf('<' + '/script>');
  if (open < 0 || close < open) throw new Error('操作確認用 HTML のスクリプトが見つかりません');
  return walkHtml.slice(0, style.index + '<style>'.length) + parts.style + walkHtml.slice(style.index + style[0].length - '</style>'.length, open + '<script>'.length)
    + parts.script + walkHtml.slice(close);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.length || args.length % 2) {
    console.error('使い方: node tools/rewrap-walk-html.js <出力済みの HTML> <書き出す HTML> [...]');
    process.exit(1);
  }
  const parts = appParts(fs.readFileSync(path.join(ROOT, APP_HTML), 'utf8'));
  for (let i = 0; i < args.length; i += 2) {
    fs.writeFileSync(args[i + 1], rewrap(fs.readFileSync(args[i], 'utf8'), parts));
    console.log(`${args[i + 1]}（${APP_HTML} のコードで包み直した）`);
  }
}
module.exports = { appParts, rewrap };
