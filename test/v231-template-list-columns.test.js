'use strict';
// v2.3.1 の C4: 項目がない画面設計でひな形「一覧」（と「集計」）を使った時に、入力のひな形と同じ見本の項目（項目名 1〜3）を作成して、レコード一覧の列に入れる。
// 項目が先にある画面設計では、今までどおり項目の初めの 4 つが列に入る。人の操作と AI のツール（add_screen）で同じ結果。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
async function boot(t) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  const design = () => api.store.state.designs.find((d) => d.id === id);
  const table = (name) => design().screens.find((s) => s.name === name).parts.find((p) => p.type === 'table');
  // レコード一覧の列の名前（列が指す項目の名前）
  const cols = (name) => plain(table(name).props.columns.map((c) => (design().items.find((it) => it.id === c.ref.itemId) || { name: '（項目なし）' }).name));
  const items = () => plain(design().items.map((it) => [it.type, it.name]));
  return { app, api, id, design, table, cols, items };
}
const SAMPLES = [['text1', '項目名 1'], ['date', '項目名 2'], ['dropdown', '項目名 3']];

test('項目がない画面設計にひな形「一覧」を適用すると、見本の項目 3 個を作成して、レコード一覧の列に入れる', async (t) => {
  const { api, id, design, cols, items } = await boot(t);
  api.actions.applyTemplate(id, design().screens[0].id, 'list');
  assert.deepEqual(items(), SAMPLES);
  assert.deepEqual(cols('一覧'), ['項目名 1', '項目名 2', '項目名 3']);
  // 見本の項目は、列で使用しているので、画面設計点検の「画面に置いていない項目」に入らない
  assert.deepEqual(api.designCheckRows(api.store.state, design()).filter((r) => r.kind === 'unplaced').length, 0);
  assert.equal(app_text(api), false, 'レコード一覧に「（列がありません）」と表示しない');
  // 続けて「入力」を追加すると、同じ見本の項目を使用する（項目は増えない）
  api.actions.addScreen(id, 'input', design().screens[0].id);
  assert.deepEqual(items(), SAMPLES);
  api.runCommand('undo');
  api.runCommand('undo');
  assert.deepEqual(items(), [], '元に戻すと、見本の項目も戻る');
});
function app_text(api) { return /列がありません/.test(api.screenHtml(api.currentDesign(), api.currentScreen())); }

test('項目が先にある画面設計では、今までどおり、項目の初めの 4 つが列に入る（見本の項目は作成しない）', async (t) => {
  const { api, id, design, cols, items } = await boot(t);
  ['会社名', '担当者', '電話', '住所', '備考'].forEach((n) => api.actions.updateItem(id, api.actions.addItem(id, 'text1'), { label: n }));
  api.actions.addScreen(id, 'list', design().screens[0].id);
  assert.deepEqual(cols('一覧'), ['会社名', '担当者', '電話', '住所']);
  assert.equal(items().length, 5);
});

test('ひな形「集計」のレコード一覧も、項目がない時は見本の項目を列に入れる', async (t) => {
  const { api, id, design, cols, items } = await boot(t);
  api.actions.addScreen(id, 'agg', design().screens[0].id);
  assert.deepEqual(items(), SAMPLES);
  assert.deepEqual(cols('集計'), ['項目名 1', '項目名 2', '項目名 3']);
});

test('AI のツール add_screen（template: list）でも、人の操作と同じ列になる', async (t) => {
  const { api, id, cols, items } = await boot(t);
  const r = plain(await api.aiDispatch('add_screen', { design: id, template: 'list' }, { session: 's-1', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(items(), SAMPLES);
  assert.deepEqual(cols('一覧'), ['項目名 1', '項目名 2', '項目名 3']);
});
