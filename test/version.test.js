'use strict';
// 版のそろい方のテスト。版を上げたときに直し忘れやすい 4 か所が、同じ版を指しているかを確かめる。
//   アプリの HTML のファイル名（mock_v2.0.0.html）・HTML の中の APP_VERSION・main.js が開く HTML・
//   package.json の version と build.files。
// 版は 3 つの数字 v<左>.<真ん中>.<右>（2026-12-14 から。CLAUDE.md の「版の表記と上げ方」）。どこも同じ 3 つの数字にする（v2.0.0 ＝ 2.0.0）。
// v1.06 までは 2 けたの形（v1.06 ＝ 1.0.6）だった。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, PKG, HTML_NAME } = require('./harness');

const VERSION = /^\d+\.\d+\.\d+$/;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('版のそろい方', async (t) => {
  const m = /^mock_v(\d+\.\d+\.\d+)\.html$/.exec(HTML_NAME || '');
  assert.ok(m, `build.files の HTML の名前が mock_v<左>.<真ん中>.<右>.html になっていない: ${HTML_NAME}`);
  const appVersion = m[1];

  await t.test('package.json の version が、HTML のファイル名の版と同じ', () => {
    assert.match(PKG.version, VERSION);
    assert.equal(PKG.version, appVersion);
  });

  await t.test('HTML の中の APP_VERSION が、ファイル名の版と同じ', () => {
    const html = fs.readFileSync(path.join(ROOT, HTML_NAME), 'utf8');
    assert.match(html, new RegExp(`const APP_VERSION = '${escRe(appVersion)}';`));
  });

  await t.test('main.js が開く HTML が、build.files の HTML と同じ', () => {
    const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    assert.match(main, new RegExp(`const APP_HTML = '${escRe(HTML_NAME)}';`));
  });

  await t.test('作業フォルダに、古い版の HTML が残っていない', () => {
    const htmls = fs.readdirSync(ROOT).filter((f) => /^mock_v.*\.html$/.test(f));
    assert.deepEqual(htmls, [HTML_NAME]);
  });
});
