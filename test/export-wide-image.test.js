'use strict';
// 幅の大きい図の画像（2026-12-23）。表示の幅を約 80 万ドット以上にして撮ると、Electron が異常終了することがある。
// 長い辺が 10 万ドットを超える図は、表示の大きさを画像の大きさまで縮めて撮る（export.js の pngFrame）

const test = require('node:test');
const assert = require('node:assert/strict');
const { pngFrame } = require('../export');

test('長い辺が 10 万ドットまでの図は、原寸の表示を deviceScaleFactor で縮めて撮る', () => {
  assert.deepEqual(pngFrame(1280, 800, 2, 16000), { width: 1280, height: 800, scale: 2, zoom: null });
  assert.deepEqual(pngFrame(100000, 4000, 2, 1566), { width: 100000, height: 4000, scale: 1566 / 100000, zoom: null });
});

test('長い辺が 10 万ドットを超える図は、画像の大きさの表示に、中身を縮めて入れる', () => {
  for (const [w, h] of [[1508507, 4056], [4056, 1508507]]) {
    const f = pngFrame(w, h, 2, 1566);
    assert.equal(Math.max(f.width, f.height), 1566);
    assert.ok(Math.min(f.width, f.height) >= 1);
    assert.equal(f.scale, 1);
    assert.equal(f.zoom, 1566 / 1508507);
  }
});
