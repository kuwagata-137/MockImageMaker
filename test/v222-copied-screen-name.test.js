'use strict';
// v2.2.2 K34: 複製した画面の名前と、縮小画像の名前の省略。省略の見え方は、jsdom では確かめられないため、非表示の Chrome で撮影して確かめた
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
async function bootEditor(t, opts = {}) {
  const app = bootApp(opts);
  t.after(() => app.close());
  const api = await app.api();
  if (!opts.html) api.openDesign(api.actions.createDesign('顧客管理', 'kintone'));
  return { app, api, design: () => api.currentDesign(), names: () => plain(api.currentDesign().screens.map((s) => s.name)) };
}

test('K34: 複製した画面をさらに複製すると、「のコピー」を重ねず、番号を付け直す', async (t) => {
  const { api, design, names } = await bootEditor(t);
  const id = design().id;
  api.actions.updateScreen(id, design().screens[0].id, { name: '顧客の新規登録' });
  const c1 = api.actions.duplicateScreen(id, design().screens[0].id);
  const c2 = api.actions.duplicateScreen(id, c1);
  const c3 = api.actions.duplicateScreen(id, c2);
  assert.deepEqual(names(), ['顧客の新規登録', '顧客の新規登録 のコピー', '顧客の新規登録 のコピー 2', '顧客の新規登録 のコピー 3']);
  api.actions.updateScreen(id, c3, { name: '顧客の新規登録 のコピー のコピー' }); // 前の版で付いた名前
  api.actions.duplicateScreen(id, c3);
  assert.equal(names()[4], '顧客の新規登録 のコピー 3', '付けてある名前は変えず、新しい画面の番号だけを付ける');
  assert.equal(names()[3], '顧客の新規登録 のコピー のコピー');
});

test('K34: 縮小画像の名前は、末尾（「のコピー 2」・番号など）を省略されない所に分ける', async (t) => {
  const { app, api, design } = await bootEditor(t);
  const id = design().id;
  const sid = design().screens[0].id;
  const tail = (name) => {
    api.actions.updateScreen(id, sid, { name });
    const el = app.document.querySelector('.sl-name');
    assert.equal(el.textContent, `1　${name}`, '文字は変えない');
    return el.querySelector('.sl-tail').textContent.trim();
  };
  assert.equal(tail('顧客の新規登録 のコピー 12'), 'のコピー 12');
  assert.equal(tail('顧客の新規登録 のコピー'), 'のコピー');
  assert.equal(tail('顧客の問い合わせの一覧'), '一覧');
  assert.equal(tail('顧客の問い合わせの一覧 2'), '一覧 2');
  assert.equal(tail('一覧'), '');
});
