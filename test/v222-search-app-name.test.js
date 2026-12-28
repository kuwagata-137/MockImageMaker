'use strict';
// v2.2.2 K16: 全体検索の場所の欄に、アプリ名と画面設計の名前を表示する。検索で見つかる範囲は変えない
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  return { app, api, $ };
}

test('K16: ほかの画面設計の行は「アプリ名 › 画面設計名」。2 つ以上のアプリは「・」で並べ、アプリ未登録の画面設計は画面設計名だけ', async (t) => {
  const { app, api } = await boot(t);
  const make = (name, apps) => {
    const id = api.actions.createDesign(name, 'kintone');
    api.actions.updateScreen(id, api.store.state.designs.find((d) => d.id === id).screens[0].id, { name: '顧客一覧' });
    apps.forEach((y) => api.actions.addDesignToSystem(y, id));
    return id;
  };
  const [a, b] = ['営業支援', '問い合わせ管理'].map((name) => api.actions.createSystem({ name, target: 'kintone' }));
  make('顧客管理', [a]);
  make('顧客管理', [b]);
  make('商品', [a, b]);
  make('備品', []);
  api.goHome();
  api.openGlobalSearch('顧客一覧');
  const places = () => [...app.document.querySelectorAll('.gs-row small span:first-child')].map((e) => e.textContent).sort();
  assert.deepEqual(places(), ['備品', '営業支援 › 顧客管理', '営業支援・問い合わせ管理 › 商品', '問い合わせ管理 › 顧客管理'].sort());
  // 見つかる範囲: アプリの名前では、画面・項目の行は見つからない（今までと同じ）
  const names = (q) => JSON.parse(JSON.stringify(api.searchHitsOf(api.searchIndexOf(api.store.state, null), q).map((h) => `${h.kind}:${h.name}`)));
  assert.deepEqual(names('営業支援'), ['app:営業支援']);
  assert.deepEqual(names('営業支援 顧客一覧').filter((n) => n.startsWith('screen')), []);
  assert.equal(names('顧客管理 顧客一覧').filter((n) => n.startsWith('screen')).length, 2);
});
