'use strict';
// v2.1.0 の受入修正「PDF の縮み」のテスト。画面遷移図の縮小画像（thumbHtml。幅 1280 の画面を transform: scale で縮めた .thumb-scale）が、
// 縮める前の幅を印刷の幅に数えさせ、画面遷移図のページのある PDF で、印刷が全部のページを約 0.66 倍に縮めていた（v2.0.0 から）。
// 縮小画像の箱 .thumb に contain:strict を付けて直した。jsdom では要素の幅を測れないので、ここでは CSS の決まりと、印刷用の文書に
// その CSS と縮小画像が入っていることを確かめる。PDF の幅は台本 .devdata/move-targets/shrink-shots.js（headless の Chrome）で測った。
// 画面設計の名前は架空の業務（経費精算）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootApp } = require('./harness');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const HTML = fs.readFileSync(path.join(ROOT, PKG.build.files.find((f) => f.endsWith('.html'))), 'utf8');
const ruleOf = (css, sel) => (css.match(new RegExp(`(^|\\n)${sel.replace('.', '\\.')}\\{([^}]*)\\}`)) || [])[2] || '';

test('縮小画像の箱 .thumb は contain:strict（縮める前の画面の幅を、印刷の幅に数えさせない）。overflow:hidden も残す', () => {
  const rule = ruleOf(HTML, '.thumb');
  assert.match(rule, /contain:strict/);
  assert.match(rule, /overflow:hidden/);
});

test('画面遷移図のページのある画面設計書の印刷用の文書に、縮小画像と .thumb の contain:strict が入る', async (t) => {
  const app = bootApp();
  t.after(() => app.close());
  const T = await app.api();
  const A = T.actions.createDesign('経費精算', 'kintone');
  const d = () => T.store.state.designs.find((x) => x.id === A);
  const s1 = d().screens[0].id;
  const s2 = T.actions.addScreen(A, 'blank', s1);
  const b = T.actions.addPart(A, s1, 'button', { x: 32, y: 80 });
  T.actions.updatePart(A, s1, b, { props: { to: 'screen', screenId: s2 } });
  const doc = T.exportDocument(d(), T.store.state, { paper: 'A4', orient: 'landscape', cover: true, map: true, items: true, process: true, flow: true });
  const flow = doc.pages.find((h) => /<h2>画面遷移図<\/h2>/.test(h));
  assert.ok(flow, '画面遷移図のページがある');
  assert.match(flow, /class="thumb"/, '画面遷移図のページに縮小画像がある');
  assert.match(ruleOf(doc.html, '.thumb'), /contain:strict/, '印刷用の文書の CSS にも contain:strict');
});
