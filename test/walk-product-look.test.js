'use strict';
// v2.2.0 段階 7: 操作確認モードで描く製品の画面（kintone のポータルとスペースなど）の大きさが、操作画面の CSS 変数（--ui-*）の置き換えで変わらないこと。
// 製品の画面の大きさは、実際の製品に合わせて決めた値（v2.1.0）で、操作画面の文字の段階（11・12・13・14・16・20）に丸めない。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, HTML_NAME } = require('./harness');

const html = fs.readFileSync(path.join(ROOT, HTML_NAME), 'utf8');
const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const rule = (sel) => {
  const at = css.indexOf(`\n${sel}{`);
  assert.ok(at >= 0, `${sel} の決まりがない`);
  return css.slice(at + sel.length + 2, css.indexOf('}', at));
};

test('製品の画面: 操作画面の文字の段階にない大きさは、v2.1.0 の値のまま', () => {
  const want = {
    '.wkk-cover>b': 'font-size:18px', '.wkk-more': 'font-size:15px', '.wkk-pub,.wkk-fav': 'font-size:10px', '.wkk-card-h': 'font-size:15px',
    '.wkk-badge': 'font-size:10px', '.wkk-tool': 'border-radius:3px', '.wk-relall': 'font-size:12.5px',
  };
  const wrong = Object.entries(want).filter(([sel, decl]) => !rule(sel).split(';').includes(decl)).map(([sel]) => sel);
  assert.deepEqual(wrong, []);
});
