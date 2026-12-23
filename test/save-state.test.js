'use strict';
// v2.2.0 段階 4: 保存状態表示（上の帯の「保存中」「保存済み 時刻」）のテスト。
// 実際の保存の完了（main の返事）より前に「保存済み」と表示しないこと・失敗した時に「保存済み」を残さないことを確かめる。
// 本物のファイルへの保存と合うことは tools/shoot-app-search.js（ウィンドウを表示しない Electron）で確かめる。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, createMainStorage } = require('./harness');
const { sampleState, systemState, STORAGE_KEY, tick } = require('./ai-fixtures');

// main の返事を、試験の側で 1 回ずつ返す保存先
function heldStorage(state = sampleState()) {
  const waiting = [];
  return {
    waiting,
    ipc: (ch) => (ch === 'storage:load' ? Promise.resolve({ ok: true, json: JSON.stringify(state), notice: null })
      : new Promise((resolve) => { waiting.push(resolve); })),
  };
}
async function boot(t, opts) {
  const app = bootApp(opts);
  const T = await app.api();
  t.after(() => { try { app.close(); } catch (e) { if (!/保存に失敗/.test(e.message)) throw e; } });
  const $ = (s) => app.document.querySelector(s);
  const text = () => ($('#save-state') ? $('#save-state').textContent.trim() : null);
  return { app, T, $, text };
}
const rename = (T, name) => T.actions.renameDesign('d1', name);

test('変更すると「保存中」、main が書き終えてから「保存済み 時刻」と表示する。書き終える前に「保存済み」と表示しない', async (t) => {
  const storage = heldStorage();
  const { T, $, text } = await boot(t, { storage });
  assert.equal(text(), '自動保存', '最初の画面でも表示する。起動した直後は、まだ保存していないので時刻を表示しない');
  T.openDesign('d1');
  rename(T, '顧客台帳');
  assert.equal(text(), '保存中');
  await tick();
  assert.equal(text(), '保存中', '返事が届くまで「保存中」のまま');
  storage.waiting.shift()({ ok: true });
  await tick();
  await tick();
  assert.match(text(), /^保存済み \d{2}:\d{2}$/);
  assert.match($('#save-state').title, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
});

test('続けて変更した時は、前の変更の書き込みが終わっても「保存中」のまま。最後の変更が書き終わってから「保存済み」にする', async (t) => {
  const storage = heldStorage();
  const { T, text } = await boot(t, { storage });
  T.openDesign('d1');
  rename(T, 'あ');
  rename(T, 'い');
  storage.waiting.shift()({ ok: true });
  await tick(); await tick();
  assert.equal(text(), '保存中');
  storage.waiting.shift()({ ok: true });
  await tick(); await tick();
  assert.match(text(), /^保存済み/);
});

test('保存に失敗した時は、赤い帯を表示し、「保存済み」の表示を残さない。次の保存に成功したら、赤い帯を閉じて「保存済み」に戻す', async (t) => {
  const storage = heldStorage();
  const { T, $, text } = await boot(t, { storage });
  T.openDesign('d1');
  rename(T, 'あ');
  storage.waiting.shift()({ ok: true });
  await tick(); await tick();
  assert.match(text(), /^保存済み/);
  rename(T, 'い');
  storage.waiting.shift()({ ok: false, error: 'ENOSPC' });
  await tick(); await tick();
  assert.equal(text(), '保存できていません');
  assert.ok($('#save-state').classList.contains('failed'));
  assert.equal($('#banner').hidden, false);
  assert.match($('#banner').textContent, /^ファイルへの保存に失敗しました/);
  rename(T, 'う');
  storage.waiting.shift()({ ok: true });
  await tick(); await tick();
  assert.match(text(), /^保存済み/);
  assert.equal($('#banner').hidden, true, '保存できた後に、失敗の赤い帯を残さない');
});

test('アプリの画面・システムの画面・最初の画面でも表示し、画面を移っても時刻を引き継ぐ', async (t) => {
  const storage = heldStorage(systemState());
  const { T, text } = await boot(t, { storage });
  T.openSystem('y1');
  T.actions.updateSystem('y1', { name: '営業支援' });
  storage.waiting.shift()({ ok: true });
  await tick(); await tick();
  const saved = text();
  assert.match(saved, /^保存済み/);
  T.openSystem('rel:kintone');
  assert.equal(text(), saved);
  T.goHome();
  assert.equal(text(), saved);
  T.openDesign('d1');
  assert.equal(text(), saved);
});

test('前の版を見ている間は表示しない（見ている前の版が保存されたと読めるため）。見るのをやめると、また表示する', async (t) => {
  const { app, T, $ } = await boot(t, { localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) } });
  T.openDesign('d1');
  T.actions.addRevision('d1', { version: '第1版', note: '最初' });
  const rev = T.currentDesign().revisions.at(-1);
  assert.equal($('#save-state').hidden, false);
  assert.equal(T.startViewRevision(rev.id), true);
  assert.equal($('#save-state').hidden, true);
  T.leaveViewing();
  assert.equal($('#save-state').hidden, false);
  assert.match(app.document.querySelector('#save-state').textContent, /保存済み/);
});

test('保存を止めている間（新しい版のデータなど）は「保存を停止中」と表示し、変更しても「保存済み」と表示しない', async (t) => {
  const { T, $, text } = await boot(t, { localStorage: { [STORAGE_KEY]: JSON.stringify({ ...sampleState(), schemaVersion: 999 }) } });
  assert.equal(text(), '保存を停止中');
  assert.ok($('#save-state').classList.contains('failed'));
  assert.equal($('#banner').hidden, false);
  T.actions.createDesign && T.store.commit((s) => { s.settings.customTargets.push('テスト'); });
  assert.equal(text(), '保存を停止中');
});

test('ブラウザの保存領域に書けない時も「保存できていません」と表示する', async (t) => {
  const { app, T, $, text } = await boot(t, { localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) } });
  T.openDesign('d1');
  const proto = Object.getPrototypeOf(app.window.localStorage);
  const real = proto.setItem;
  proto.setItem = () => { throw new Error('QuotaExceededError'); };
  rename(T, 'あ');
  proto.setItem = real;
  assert.equal(text(), '保存できていません');
  assert.equal($('#banner').hidden, false);
});

test('出力した HTML では表示しない（今の「保存していない変更があります」の表示だけを使う）', async (t) => {
  const out = [];
  const { app, T } = await boot(t, { localStorage: { [STORAGE_KEY]: JSON.stringify(sampleState()) }, exportAPI: { saveHtml: async (p) => { out.push(p); return { ok: true, path: 'a.html' }; } } });
  const done = T.openExportDialog('d1');
  await tick();
  app.document.querySelector('[data-xkind="html"]').click();
  app.document.querySelector('[data-dlg="ok"]').click();
  await tick();
  await done;
  const v = bootApp({ html: out.pop().html, url: 'https://localhost/vendor/a.html' });
  t.after(() => v.close());
  const T2 = await v.api();
  assert.equal(v.document.querySelector('#save-state'), null);
  T2.actions.renameDesign(T2.ui.designId, '変更後');
  assert.match(v.document.querySelector('#sa-state').textContent, /保存していない変更があります/);
});

test('本物の storage.js に書く時: 「保存済み」と表示した時点で、ファイルの中身が変更後になっている', async (t) => {
  const fs = require('fs');
  const path = require('path');
  const storage = createMainStorage();
  t.after(() => storage.cleanup());
  await storage.ipc('storage:save', JSON.stringify(sampleState()));
  const { T, text } = await boot(t, { storage });
  T.openDesign('d1');
  rename(T, '顧客台帳');
  assert.equal(text(), '保存中');
  for (let i = 0; i < 400 && !/^保存済み/.test(text()); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.match(text(), /^保存済み/);
  const file = JSON.parse(fs.readFileSync(path.join(storage.dataDir, 'designs.json'), 'utf8'));
  assert.equal(file.designs.find((d) => d.id === 'd1').name, '顧客台帳');
});
