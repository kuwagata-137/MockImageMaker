// tools/rewrap-walk-html.js: 出力済みの操作確認用 HTML のデータを残し、スタイルとスクリプトを今のアプリのものに差し替える（2026-12-21）
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { appParts, rewrap } = require('../tools/rewrap-walk-html.js');

const ROOT = path.join(__dirname, '..');
const APP_HTML = /const APP_HTML = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'))[1];
const S = '<' + 'script', E = '<' + '/script>';
const oldWalk = (json) => '<!DOCTYPE html>\n<html lang="ja">\n<head>\n<title>kintone_操作確認</title>\n<style>.old{}</style>\n'
  + S + ' type="application/json" id="mim-embed">' + json + E + '\n</head>\n<body>\n<div id="app"></div>\n' + S + '>var OLD = 1;' + E + '\n</body>\n</html>\n';

test('データ（埋め込みの JSON）はそのまま残し、スタイルとスクリプトを今のアプリのものにする', () => {
  const parts = appParts(fs.readFileSync(path.join(ROOT, APP_HTML), 'utf8'));
  assert.match(parts.script, /const APP_SCRIPT = /, 'アプリのスクリプトを取り出す');
  const json = JSON.stringify({ format: 'mockimagemaker-walkthrough', designs: [{ id: 'd-1', name: '<顧客>' }] }).replace(/</g, '\\u003c');
  const out = rewrap(oldWalk(json), parts);
  assert.ok(out.includes('id="mim-embed">' + json + E), 'データは変えない');
  assert.ok(!out.includes('.old{}') && !out.includes('var OLD = 1;'), '古いスタイルとスクリプトは残らない');
  assert.ok(out.includes('<style>' + parts.style + '</style>'), '今のスタイルが入る');
  assert.ok(out.includes('>' + parts.script + E), '今のスクリプトが入る');
  assert.ok(out.includes('<title>kintone_操作確認</title>'), '題名は変えない');
});

test('操作確認用 HTML でないファイルは断る', () => {
  assert.throws(() => rewrap('<html><body>x</body></html>', { style: '', script: '' }), /操作確認用 HTML ではありません/);
});
