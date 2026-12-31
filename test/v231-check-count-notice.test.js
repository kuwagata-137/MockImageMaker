'use strict';
// v2.3.1 の B6: 出力のウィンドウと、ウィンドウ「改訂する」を開いた時に、画面設計点検の指摘を 1 回数えて、件数の行を表示する。
// 指摘が 0 件の時は表示しない。出力と改訂は止めない。［点検結果を開く］を押すと、ウィンドウを閉じて、右のパネルに点検結果を表示する。
// ツールバーの［点検］には、件数を表示しない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, waitFor } = require('./harness');

async function boot(t, { templates = ['list'] } = {}) {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'claude');
  api.openDesign(id);
  const design = () => api.store.state.designs.find((d) => d.id === id);
  if (templates.length) api.actions.applyTemplate(id, design().screens[0].id, templates[0]);
  const open = async (cmd) => { api.runCommand(cmd); await waitFor(() => $('.modal'), { label: cmd }); };
  const closed = () => waitFor(() => !$('.modal'), { label: 'ウィンドウを閉じる' });
  const count = () => api.designCheckRows(api.store.state, design()).length;
  return { app, api, $, id, design, open, closed, count };
}

test('出力のウィンドウ: 指摘がある時は、件数の行と［点検結果を開く］を表示する。押すと、ウィンドウを閉じて点検結果を表示する（出力はしない）', async (t) => {
  const { api, $, open, closed, count } = await boot(t);
  const n = count();
  assert.ok(n > 0, '指摘がある');
  await open('exportDialog');
  assert.equal($('.modal .ck-count span').textContent, `画面設計点検の指摘が ${n} 件あります。このまま出力することもできます。`);
  assert.equal($('.modal [data-ck-open]').textContent, '点検結果を開く');
  assert.ok($('.modal .ck-count').compareDocumentPosition($('.modal .xp-kinds')) & 4, '出力の形式の上に表示する');
  assert.equal($('.modal [data-dlg="ok"]').disabled, false, '出力は止めない');
  $('.modal [data-ck-open]').click();
  await closed();
  assert.equal(api.ui.check, 'list');
  assert.equal($('#side-check .ck-title').textContent, `点検結果 ${n} 件`);
  assert.equal($('#tb-check').textContent.trim(), '点検', 'ツールバーには件数を表示しない');
});

test('ウィンドウ「改訂する」: 同じ行を表示する。そのまま改訂できる。［点検結果を開く］では改訂しない', async (t) => {
  const { api, $, design, open, closed, count } = await boot(t);
  const n = count();
  await open('addRevision');
  assert.equal($('.modal .ck-count span').textContent, `画面設計点検の指摘が ${n} 件あります。このまま改訂することもできます。`);
  $('.modal [data-ck-open]').click();
  await closed();
  assert.equal(design().revisions.length, 0, '改訂しない');
  assert.equal(api.ui.check, 'list');
  await open('addRevision');
  $('.modal [data-dlg="ok"]').click();
  await closed();
  assert.equal(design().revisions.length, 1, '指摘があっても改訂できる');
});

test('指摘が 0 件の時は、出力のウィンドウにも「改訂する」のウィンドウにも、行を表示しない', async (t) => {
  const { $, open, count } = await boot(t, { templates: [] });
  assert.equal(count(), 0);
  await open('exportDialog');
  assert.equal($('.modal .ck-count'), null);
  $('.modal [data-dlg="cancel"]').click();
  await waitFor(() => !$('.modal'), { label: '閉じる' });
  await open('addRevision');
  assert.equal($('.modal .ck-count'), null);
});

// 段階監査の指摘: 改訂内容を入力した後に［点検結果を開く］を押すと、確認なしで入力が消えた
test('ウィンドウ「改訂する」: ［点検結果を開く］を押す前に入力した改訂内容は、次に開いた時に欄へ戻す。画面設計を開き直した時と、改訂した後は消す', async (t) => {
  const { api, $, id, design, open, closed } = await boot(t);
  const note = () => $('.modal [name="rv-note"]');
  await open('addRevision');
  note().value = '担当者の欄を追加した。';
  const before = JSON.stringify(api.store.state);
  $('.modal [data-ck-open]').click();
  await closed();
  assert.equal(JSON.stringify(api.store.state), before, '保存データには入れない');
  await open('addRevision');
  assert.equal(note().value, '担当者の欄を追加した。');
  // キャンセルした時は、残さない
  $('.modal [data-dlg="cancel"]').click();
  await closed();
  await open('addRevision');
  assert.equal(note().value, '');
  // 画面設計を開き直した時は消す
  note().value = '一覧に列を追加した。';
  $('.modal [data-ck-open]').click();
  await closed();
  api.goHome();
  api.openDesign(id);
  await open('addRevision');
  assert.equal(note().value, '');
  // 改訂した後は消す
  note().value = '一覧に列を追加した。';
  $('.modal [data-ck-open]').click();
  await closed();
  await open('addRevision');
  assert.equal(note().value, '一覧に列を追加した。');
  $('.modal [data-dlg="ok"]').click();
  await closed();
  assert.equal(design().revisions.length, 1);
  await open('addRevision');
  assert.equal(note().value, '');
});
