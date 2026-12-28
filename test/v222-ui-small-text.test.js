'use strict';
// v2.2.2 K12: 操作画面の小さい文字（--ui-fs-xs）を 12px にし、画面設計の中・PDF・PNG・操作確認モードの製品の画面では 11px のままにする。
// 見た目の比較（画像）は、改修時に非表示の Chrome で行った
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

test('操作画面の小さい文字は 12px、画面設計・印刷用文書・操作確認モードの製品の画面は 11px', async (t) => {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const doc = app.document;
  const size = (el) => app.window.getComputedStyle(el).getPropertyValue('--ui-fs-xs').trim();
  assert.equal(size(doc.documentElement), '12px');
  api.openDesign(api.actions.createDesign('顧客管理', 'kintone'));
  assert.equal(size(doc.querySelector('#ed-rail button')), '12px');
  assert.equal(size(doc.querySelector('#stage .screen')), '11px', '編集の画面に表示する画面設計');
  assert.equal(size(doc.querySelector('#screen-list .screen')), '11px', '縮小画像');
  for (const cls of ['xp-doc', 'xp-probe', 'wk-page']) {
    const box = doc.createElement('div');
    box.className = cls;
    doc.body.append(box);
    assert.equal(size(box), '11px', cls);
  }
  const d = api.currentDesign();
  assert.match(api.exportDocument(d, api.store.state, api.docOpts ? { paper: 'A4', orient: 'landscape', cover: true } : {}).html, /<body class="xp-doc">/, 'PDF は xp-doc の中に描く');
});

test('操作画面だけに使う 11px の直接の指定が残っていない', async (t) => {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const css = api.appStyle();
  for (const sel of ['.imp-design .mt', '.ps-row .no', '.xp-screens .dev']) {
    const rule = css.split('\n').find((line) => line.startsWith(`${sel}{`));
    assert.ok(rule, sel);
    assert.ok(!/font-size:11px/.test(rule), `${sel} は --ui-fs-xs を使う`);
  }
});
