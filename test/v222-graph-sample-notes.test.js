'use strict';
// v2.2.2 の K14: グラフのサンプル値のうち、0 で描く負の値・描かない行・読み取れない行を、設定欄に書く。グラフの絵は変えない。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign(T.actions.createDesign('顧客管理', 'kintone'));
  T.selectPart(T.actions.addPart(T.ui.designId, T.currentScreen().id, 'graph', { x: 0, y: 80 }));
  const $ = (sel) => app.document.querySelector(sel);
  const props = (p) => T.actions.updatePart(T.ui.designId, T.currentScreen().id, T.ui.partId, { props: p });
  const notes = () => [...app.document.querySelectorAll('#graph-sample-notes p')].map((x) => x.textContent);
  const type = (key, value) => { const el = $(`#side-settings [data-pf="${key}"]`); el.value = value; el.dispatchEvent(new app.window.Event('change', { bubbles: true })); return el; };
  return { app, T, $, props, notes, type };
}

test('負の値・△の値・読み取れない行を書く。入力中の欄は作り直さず、直すと消える', async (t) => {
  const { $, notes, type } = await boot(t);
  assert.deepEqual(notes(), []);
  const el = type('props.samples', '4月, 5\n5月, -3\n6月, △3\n7月, ▲1200円\n\n合計');
  assert.equal($('#side-settings [data-pf="props.samples"]'), el);
  assert.deepEqual(notes(), [
    '「5月, -3」：負の値は 0 で表示します',
    '「6月, △3」：負の値のため表示しません',
    '「7月, ▲1200円」：負の値のため表示しません',
    '読み取れない行があります：「合計」',
  ]);
  type('props.samples', '4月, 5\n5月, 1,200');
  assert.deepEqual(notes(), []);
});

test('グラフの絵は、今までどおり負の値を 0 で描き、△の行を描かない', async (t) => {
  const { app, props } = await boot(t);
  const svg = () => app.document.querySelector('#stage .pgraph').innerHTML;
  props({ chart: 'bar', samples: '4月, 5\n5月, -3\n6月, △3' });
  const drawn = svg();
  props({ samples: '4月, 5\n5月, 0' });
  assert.equal(drawn, svg());
});

test('値を 2 つ以上書くグラフ: △の値は、絵のとおり正の値で表示すると書く。凡例の名前を変えた時も書き直す', async (t) => {
  const { props, notes, type } = await boot(t);
  props({ chart: 'grouped', samples: '4月, 5, -3\n5月, 2, △3\n6月, 4, なし' });
  assert.deepEqual(notes(), [
    '「4月, 5, -3」：負の値は 0 で表示します',
    '「5月, 2, △3」：「△」は負の値として読まないため、3 で表示します',
    '「6月, 4, なし」：読み取れない値は 0 で表示します',
  ]);
  props({ chart: 'line', series: '', samples: '4月, △3' });
  assert.deepEqual(notes(), ['「4月, △3」：負の値のため表示しません']);
  type('props.series', '今年\n去年');
  assert.deepEqual(notes(), ['「4月, △3」：「△」は負の値として読まないため、3 で表示します']);
});

test('大きな数字とメーター: 表示に使う 1 行目までを調べる', async (t) => {
  const { props, notes } = await boot(t);
  props({ chart: 'metric', samples: '受注額, 5\n前年, -3' });
  assert.deepEqual(notes(), []);
  props({ samples: '受注額, -5' });
  assert.deepEqual(notes(), ['「受注額, -5」：負の値は 0 で表示します']);
});
