'use strict';
// v2.2.2 K24: 白紙の画面が 1 枚だけの時の［ひな形を選ぶ］。ボタンの位置と、マウスでの操作は、jsdom では確かめられないため、非表示の Chrome で撮影して確かめた
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = () => new Promise((r) => setTimeout(r, 0));
async function bootEditor(t, opts = {}) {
  const app = bootApp(opts);
  t.after(() => app.close());
  const api = await app.api();
  if (!opts.html) api.openDesign(api.actions.createDesign('顧客管理', 'kintone'));
  const $ = (sel) => app.document.querySelector(sel);
  const click = (sel) => $(sel).dispatchEvent(new app.window.MouseEvent('click', { bubbles: true }));
  return { app, api, $, click, design: () => api.currentDesign(), names: () => plain(api.currentDesign().screens.map((s) => s.name)) };
}

test('K24: ［ひな形を選ぶ］は、画面が 1 枚だけで、アイテムがない時だけ表示し、PDF・PNG・縮小画像には入れない', async (t) => {
  const { api, $, design } = await bootEditor(t);
  const btn = () => $('#stage [data-action="choose-template"]');
  assert.ok(btn(), '新しい画面設計を開いた時');
  assert.equal(btn().textContent.trim(), 'ひな形を選ぶ');
  assert.equal(btn().closest('.screen'), null, '画面設計の外に重ねる');
  const d = design();
  const out = api.exportDocument(d, api.store.state, { paper: 'A4', orient: 'landscape', cover: true, map: true, items: true, process: true, flow: true, settings: true }).pages.join('')
    + api.exportPngDocs(d, api.store.state).map((x) => x.html.replace(/<style>[\s\S]*?<\/style>/, '')).join('') + $('#screen-list').innerHTML;
  assert.doesNotMatch(out, /ひな形を選ぶ|choose-template/);
  const pid = api.actions.addPart(d.id, d.screens[0].id, 'text1', { x: 0, y: 48 });
  assert.equal(btn(), null, 'アイテムを置いた後');
  api.store.undo();
  assert.ok(btn(), '元に戻した後');
  api.openScreen(api.actions.addScreen(d.id, 'blank', d.screens[0].id));
  assert.equal(btn(), null, '画面が 2 枚の時');
  assert.ok(pid);
});

test('K24: ひな形を選ぶと、白紙の画面の中身が置き換わる（画面は増えず、id と吹き出しは変わらない。1 回で元に戻せる）', async (t) => {
  const { app, api, $, click, design, names } = await bootEditor(t);
  const sid = design().screens[0].id;
  api.actions.addCallout(design().id, sid, { x: 1300, y: 100 });
  const undo = api.store.undoStack.length;
  click('[data-action="choose-template"]');
  await waitFor(() => $('.modal .tpl'));
  const ids = [...app.document.querySelectorAll('.modal .tpl')].map((b) => b.dataset.tpl);
  assert.ok(!ids.includes('blank') && !ids.includes('winApproval') && !ids.includes('winChat'), '白紙と、ほかの画面に重ねるウィンドウのひな形は並べない');
  assert.equal(ids.length, api.SCREEN_TEMPLATES.length - 3);
  assert.equal($('.modal [data-dup]'), null, '複製のボタンは表示しない');
  click('.modal .tpl[data-tpl="list"]');
  click('.modal [data-dlg="ok"]');
  await tick();
  assert.deepEqual(names(), ['一覧']);
  const s = design().screens[0];
  assert.equal(s.id, sid);
  assert.ok(s.parts.length > 0);
  assert.equal(s.callouts.length, 1);
  assert.equal(api.store.undoStack.length, undo + 1);
  api.store.undo();
  assert.deepEqual(names(), ['画面 1']);
  assert.equal(design().screens[0].parts.length, 0);
});

test('K24: 名前を付けた画面では、ひな形を使っても名前を変えない。アイテムのある画面は置き換えない', async (t) => {
  const { api, design, names } = await bootEditor(t);
  const d = design();
  const sid = d.screens[0].id;
  api.actions.updateScreen(d.id, sid, { name: '受付' });
  assert.equal(api.actions.applyTemplate(d.id, sid, 'input'), true);
  assert.deepEqual(names(), ['受付']);
  const parts = plain(design().screens[0].parts);
  assert.equal(api.actions.applyTemplate(d.id, sid, 'list'), false);
  assert.deepEqual(plain(design().screens[0].parts), parts);
});
