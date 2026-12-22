'use strict';
// v2.2.0 段階 3: 配置補助線（ほかのアイテムの端と中央にそろう位置へ線を表示し、吸着させる）と、触っていない向きを丸め直さない決まりのテスト。
// アイテム一覧からドラッグして置く時の吸着・線の見た目・200 個の時の速さは、tools/shoot-app-editing.js で確かめる（jsdom では位置が取れないため）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, design, screen, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const btn = (id, x, y, w = 80, h = 40, extra = {}) => ({ id, type: 'button', x, y, w, h, no: null, label: id, labelPos: 'top', sample: '', placeholder: '', required: false, memo: '', props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '' }, ...extra });
// 帯の下に、8 で割り切れない位置（203・317）のアイテム a と、離れた所の b を置いた画面
const stateOf = (parts, callouts = []) => {
  const st = sampleState();
  st.designs = [design('d1', '顧客管理', 'kintone', { items: [], screens: [screen('s1', '一覧', parts, { callouts })] })];
  return st;
};
async function boot(t, parts, { zoom = 1, callouts = [] } = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(stateOf(parts, callouts)) } });
  const T = await app.api();
  t.after(() => app.close());
  T.openDesign('d1');
  await tick();
  T.ui.zoom = zoom;
  const el = (id) => app.document.querySelector(`#stage .part[data-part-id="${id}"]`);
  const fire = (target, type, x, y, init) => target.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX: x, clientY: y, ...init }));
  const lines = () => [...app.document.querySelectorAll('#align-guides [data-axis]')].map((e) => `${e.dataset.axis}${e.dataset.at}`).sort();
  return {
    app, T, el, fire, lines,
    at: (id) => { const p = T.currentScreen().parts.find((q) => q.id === id); return [p.x, p.y, p.w, p.h]; },
    co: (id) => { const c = T.currentScreen().callouts.find((q) => q.id === id); return [c.x, c.y, c.w, c.h]; },
    // id のアイテム（grip があれば、その縁のつまみ）を dx・dy だけドラッグする。戻り値は放す直前の線
    drag: (id, dx, dy, { grip = null, down = {}, move = {}, drop = true } = {}) => {
      if (grip) T.selectPart(id);
      fire(grip ? el(id).querySelector(`[data-grip="${grip}"]`) : el(id), 'mousedown', 500, 300, down);
      fire(app.document, 'mousemove', 500 + dx, 300 + dy, { ...down, ...move });
      const now = lines();
      if (drop) fire(app.document, 'mouseup', 500 + dx, 300 + dy, { ...down, ...move });
      return now;
    },
  };
}

test('動かす: ほかのアイテムの左の端の近くで放すと、8 刻みに丸めずに正確に合わせ、線を表示する。触っていない向きは変えない', async (t) => {
  const { drag, at, lines, T } = await boot(t, [btn('a', 203, 101), btn('b', 403, 317, 120)]);
  assert.deepEqual(drag('b', -197, 2), ['x203'], '左の端どうし');
  assert.deepEqual(at('b'), [203, 317, 120, 40], '縦は 2 ドットしか動かしていないので、317 のまま');
  assert.deepEqual(lines(), [], '放すと線は消える');
  T.store.undo();
  assert.deepEqual(at('b'), [403, 317, 120, 40], '1 回で元に戻る');
  assert.deepEqual(drag('b', -240, 0), ['x283'], '右の端どうし（203 + 80 = 283）');
  assert.deepEqual(at('b')[0], 163);
  T.store.undo();
  assert.deepEqual(drag('b', -222, 0), ['x243'], '中央どうし（203 + 40 = 243）');
  assert.deepEqual(at('b')[0], 183);
});

test('そろう位置が近くにない時は、今までどおり 8 刻みにする。Alt を押している間は吸着せず、線も表示しない', async (t) => {
  const { drag, at, T } = await boot(t, [btn('a', 203, 101), btn('b', 400, 320)]);
  assert.deepEqual(drag('b', 61, 43), []);
  assert.deepEqual(at('b'), [464, 360, 80, 40]);
  T.store.undo();
  assert.deepEqual(drag('b', -197, 0, { move: { altKey: true } }), []);
  assert.deepEqual(at('b'), [200, 320, 80, 40], 'Alt の時は 203 ではなく、8 刻みの 200');
});

test('吸着する距離は、ウィンドウの上の 5 ドット。倍率が 50% の時は、画面設計の 10 ドット', async (t) => {
  const one = await boot(t, [btn('a', 203, 101), btn('b', 400, 320)]);
  one.drag('b', -203, 0); // 197: 203 まで 6 ドット
  assert.equal(one.at('b')[0], 200);
  one.T.store.undo();
  one.drag('b', -202, 0); // 198: 5 ドット
  assert.equal(one.at('b')[0], 203);
  const half = await boot(t, [btn('a', 203, 101), btn('b', 400, 320)], { zoom: 0.5 });
  half.drag('b', -103, 0); // 194: 9 ドット（ウィンドウの上で 4.5）
  assert.equal(half.at('b')[0], 203);
  half.T.store.undo();
  half.drag('b', -104, 0); // 192: 11 ドット
  assert.equal(half.at('b')[0], 192);
});

test('大きさを変える: 動かした辺だけを、ほかのアイテムの端と中央に合わせる。反対の辺と、触っていない向きは変えない', async (t) => {
  const { drag, at, T } = await boot(t, [btn('a', 203, 101, 83), btn('b', 99, 317, 120, 37)]);
  assert.deepEqual(drag('b', 65, 0, { grip: 'e' }), ['x286'], '右の辺が、a の右の端（203 + 83 = 286）にそろう');
  assert.deepEqual(at('b'), [99, 317, 187, 37]);
  T.store.undo();
  drag('b', 21, 0, { grip: 'e' });
  assert.deepEqual(at('b'), [99, 317, 141, 37], 'そろう所がない時は、動かした辺だけを 8 刻みにする（99 + 141 = 240）');
  T.store.undo();
  drag('b', 0, -20, { grip: 'n' });
  assert.deepEqual([at('b')[0], at('b')[2], at('b')[1] + at('b')[3]], [99, 120, 354], '下の辺と横は変えない');
});

test('いくつかを動かす: 全体の枠でそろえる。間隔は変えない', async (t) => {
  const { app, T, drag, at } = await boot(t, [btn('a', 203, 101), btn('b', 400, 320), btn('c', 511, 401)]);
  T.ui.sel = [{ k: 'p', id: 'c' }, { k: 'p', id: 'b' }];
  T.updateEditor();
  assert.deepEqual(drag('c', -195, 0), ['x203'], '枠の左の端（b の 400）が 203 にそろう');
  assert.deepEqual([at('b'), at('c')], [[203, 320, 80, 40], [314, 401, 80, 40]]);
  assert.equal(app.document.querySelector('#align-guides [data-axis]'), null);
  T.store.undo();
  drag('c', -40, 0);
  assert.deepEqual([at('b')[0], at('c')[0]], [360, 471], '8 刻みで動かし、c を丸め直さない');
});

test('Ctrl を押しながらドラッグして複製する: 元のアイテムにもそろう。位置は丸め直さない', async (t) => {
  const { T, drag } = await boot(t, [btn('a', 203, 101)]);
  drag('a', 3, 100, { down: { ctrlKey: true } });
  const [, copy] = T.currentScreen().parts;
  assert.deepEqual([copy.x, copy.w], [203, 80]);
  assert.equal(copy.y, 101 + 104);
});

test('グループ枠を動かす: 中のアイテムは目標にせず、同じだけ動かす。8 で割り切れない位置を丸め直さない', async (t) => {
  const frame = btn('f', 400, 200, 240, 160, { type: 'frame', props: { color: 'orange' } });
  const { drag, at } = await boot(t, [btn('a', 203, 101), frame, btn('k', 421, 243, 80, 40, { inFrame: 'f' })]);
  assert.deepEqual(drag('f', -195, 0), ['x203']);
  assert.deepEqual([at('f'), at('k')], [[203, 200, 240, 160], [224, 243, 80, 40]]);
});

test('8 で割り切れない位置のアイテム: 複製・貼り付け・大きさをそろえる・画面の高さと機器の変更・矢印キーで、触っていない向きを丸め直さない', async (t) => {
  const { T, at } = await boot(t, [btn('a', 203, 101, 83), btn('b', 405, 317, 120, 37)], { callouts: [{ id: 'k', x: 1301, y: 99, w: 203, h: 81, text: '架空の説明', color: 'yellow', tip: 'dot', target: null }] });
  const did = 'd1', sid = 's1';
  T.selectPart('b');
  T.runCommand('duplicatePart');
  assert.deepEqual(at(T.ui.partId), [421, 333, 120, 37], '16 ずつずらすだけ');
  T.runCommand('copyPart');
  T.runCommand('pastePart');
  assert.deepEqual(at(T.ui.partId), [437, 349, 120, 37]);
  T.ui.sel = [{ k: 'p', id: 'a' }, { k: 'p', id: 'b' }];
  T.runCommand('alignLeft');
  assert.deepEqual(at('b'), [203, 317, 120, 37], '基準の 203 に正確に合わせ、縦は変えない');
  T.runCommand('sameWidth');
  assert.deepEqual(at('b'), [203, 317, 83, 37]);
  T.runCommand('alignHCenter');
  T.actions.updateScreen(did, sid, { height: 1000 });
  T.actions.updateScreen(did, sid, { device: 'tablet' });
  assert.deepEqual([at('a'), at('b')], [[203, 101, 83, 40], [203, 317, 83, 37]]);
  T.ui.sel = [{ k: 'p', id: 'b' }];
  T.runCommand('moveRight');
  assert.deepEqual(at('b'), [211, 317, 83, 37]);
  T.actions.movePart(did, sid, 'b', { x: 211, y: 317, w: 122, h: 37 });
  assert.deepEqual(at('b'), [211, 317, 120, 37], '変えた幅だけを 8 刻みにする');
});

test('中央揃え: 幅が違うアイテムも、中央を正確に合わせる', async (t) => {
  const { T, at } = await boot(t, [btn('a', 200, 104, 80), btn('b', 400, 320, 104)]);
  T.ui.sel = [{ k: 'p', id: 'a' }, { k: 'p', id: 'b' }];
  T.runCommand('alignHCenter');
  assert.deepEqual([at('b')[0], at('b')[0] + 52], [188, 240]);
});

test('吹き出しを動かす: 触っていない向きは丸め直さない', async (t) => {
  const { app, fire, co } = await boot(t, [btn('a', 203, 101)], { callouts: [{ id: 'k', x: 1301, y: 99, w: 203, h: 81, text: '架空の説明', color: 'yellow', tip: 'dot', target: null }] });
  fire(app.document.querySelector('#stage .callout'), 'mousedown', 500, 300);
  fire(app.document, 'mousemove', 500, 340);
  fire(app.document, 'mouseup', 500, 340);
  assert.deepEqual(co('k'), [1301, 136, 203, 81]);
});

test('左右のボタンの同時押しで動かすのをやめると、線も消える', async (t) => {
  const { app, fire, drag, lines, el, at } = await boot(t, [btn('a', 203, 101), btn('b', 403, 317)]);
  assert.deepEqual(drag('b', -198, 0, { drop: false }), ['x203', 'x283'], '幅が同じ時は、左右の端の 2 本');
  fire(el('b'), 'mousedown', 300, 300, { button: 2, buttons: 3 });
  assert.deepEqual([lines(), at('b')[0]], [[], 403]);
  fire(app.document, 'mouseup', 300, 300);
});

test('保存データ・AI: 8 で割り切れない位置は、読み込み直しても AI が読んでもそのまま。AI が書いた値は 8 刻みにし、書いていない向きは変えない', async (t) => {
  const { T, at } = await boot(t, [btn('a', 203, 101), btn('b', 403, 317, 120, 37)]);
  const again = T.normalizeState(JSON.parse(JSON.stringify(plain(T.store.state))));
  assert.deepEqual(plain(again.designs[0].screens[0].parts.map((p) => [p.x, p.y])), [[203, 101], [403, 317]]);
  const r = await T.aiDispatch('edit_parts', { design: '顧客管理', screen: '一覧', ops: [{ op: 'move', part: 'b', x: 250 }, { op: 'move_by', parts: ['a'], dy: 16 }, { op: 'align', parts: ['a', 'b'], how: 'left' }] });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual([at('a'), at('b')], [[203, 117, 80, 40], [203, 317, 120, 37]]);
  const read = await T.aiDispatch('get_screen', { design: '顧客管理', screen: '一覧' });
  assert.match(JSON.stringify(read.result), /203/);
});
