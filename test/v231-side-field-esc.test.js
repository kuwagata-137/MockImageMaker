'use strict';
// v2.3.1 の A10: 右のパネルの欄（ボタンの文字・項目名・画面の名前など）で Esc を押すと、その欄の入力を、入力の前の値に戻す。
// 前は、欄と画面設計の表示が違う状態が残り、欄を離れた時に、取り消したつもりの文字が画面設計に反映されていた。
// 日本語の変換中の Esc は、変換の取り消しに任せ、欄の文字を戻さない。Enter か、欄を離れた時に反映する動作は変えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, createMainStorage, waitFor } = require('./harness');

async function boot(t, opts = {}) {
  const app = bootApp(opts);
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  const sid = api.currentScreen().id;
  const pid = api.actions.addPart(id, sid, 'button', { x: 40, y: 80 });
  api.selectPart(pid);
  const part = () => api.currentScreen().parts.find((p) => p.id === pid);
  const field = () => $('#side-settings [data-pf="label"]');
  const type = (el, value) => { el.focus(); el.value = value; el.dispatchEvent(new app.window.Event('input', { bubbles: true })); };
  const esc = (el, o = {}) => {
    const e = new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...o });
    el.dispatchEvent(e);
    return e;
  };
  const change = (el) => el.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  return { app, api, $, id, pid, part, field, type, esc, change };
}

test('ボタンの文字: 入力の途中で Esc を押すと、欄が入力の前の値に戻る。欄を離れても、画面設計は変わらない', async (t) => {
  const { app, api, part, field, type, esc, change } = await boot(t);
  const before = part().label;
  const undo = api.store.canUndo();
  type(field(), `${before}ABC`);
  const e = esc(field());
  assert.equal(field().value, before, '欄を入力の前の値に戻す');
  assert.equal(e.defaultPrevented, true);
  assert.equal(app.document.activeElement, field(), 'フォーカスは欄に残す');
  assert.equal(api.ui.sel.length, 1, 'アイテムの選択は外さない');
  // 欄を離れる（change と、打ちかけの文字の保存）
  change(field());
  api.runCommand('zoomIn');
  assert.equal(part().label, before, '画面設計は変わらない');
  assert.equal(api.store.canUndo(), undo, '元に戻すの履歴を追加しない');
});

test('Enter で反映した後に入力して Esc を押すと、Enter で反映した値に戻る', async (t) => {
  const { part, field, type, esc, change } = await boot(t);
  type(field(), '登録する');
  change(field()); // Enter か、欄を離れた時の反映
  assert.equal(part().label, '登録する');
  type(field(), '登録するXYZ');
  esc(field());
  assert.equal(field().value, '登録する');
  assert.equal(part().label, '登録する');
});

test('入力していない欄の Esc は、今までどおり（欄は変わらず、キーも受け取らない）', async (t) => {
  const { field, esc, part } = await boot(t);
  const before = field().value;
  field().focus();
  const e = esc(field());
  assert.equal(e.defaultPrevented, false);
  assert.equal(field().value, before);
  assert.equal(part().label, before);
});

test('日本語の変換中の Esc（isComposing か keyCode 229）では、欄の文字を戻さない', async (t) => {
  const { field, type, esc, part } = await boot(t);
  const before = part().label;
  type(field(), `${before}とうろく`);
  for (const o of [{ isComposing: true }, { keyCode: 229 }]) {
    const e = esc(field(), o);
    assert.equal(field().value, `${before}とうろく`, JSON.stringify(o));
    assert.equal(e.defaultPrevented, false, '変換を取り消す動作を止めない');
  }
  esc(field());
  assert.equal(field().value, before, '変換が終わった後の Esc で戻す');
});

test('画面の名前の欄と、複数行の欄（メモ）でも、Esc で入力の前の値に戻る', async (t) => {
  const { api, $, type, esc, change } = await boot(t);
  const memo = $('#side-settings textarea[data-pf="memo"]');
  assert.ok(memo, 'メモの欄がある');
  type(memo, '1 行目\n2 行目');
  esc(memo);
  assert.equal(memo.value, '');
  change(memo);
  assert.equal(api.currentScreen().parts[0].memo || '', '');
  api.ui.sel = [];
  api.updateEditor();
  const name = $('#side-settings [data-field="screen-name"]');
  const old = name.value;
  type(name, '顧客の一覧');
  esc(name);
  assert.equal(name.value, old);
  change(name);
  assert.equal(api.currentScreen().name, old);
});

test('デスクトップ版: 入力中の文字をファイルに保存した後の Esc では、ファイルの中身も入力の前に戻す', async (t) => {
  const storage = createMainStorage();
  t.after(() => storage.cleanup());
  const { api, part, field, type, esc } = await boot(t, { storage });
  const before = part().label;
  const saved = async () => {
    await storage.whenIdle();
    const r = await storage.ipc('storage:load');
    const text = typeof r === 'string' ? r : r && (r.data || r.text || r.json);
    return JSON.stringify(typeof text === 'string' ? JSON.parse(text) : r);
  };
  type(field(), `${before}ABC`);
  // 入力が止まって 1 秒たつと、入力中の文字をファイルに書く
  await waitFor(async () => (await saved()).includes(`${before}ABC`), { timeout: 8000, interval: 200, label: '入力中の文字の保存' });
  esc(field());
  await waitFor(async () => !(await saved()).includes(`${before}ABC`), { timeout: 8000, interval: 200, label: 'ファイルの中身が入力の前に戻る' });
  assert.equal(part().label, before);
  assert.equal(field().value, before, '欄も入力の前の値');
});

test('AI サイドバーの入力欄の Esc では、入力した指示を消さない（欄を離れた時に保存する欄だけを、入力の前の値に戻す）', async (t) => {
  const sidebar = { status: async () => ({ found: true, version: '2.1.0' }), send: async () => ({ ok: true }), stop: async () => ({ ok: true }), onEvent: () => {} };
  const { app, api, $, esc } = await boot(t, { aiSidebarAPI: sidebar });
  api.showAiTab(true);
  await new Promise((r) => setTimeout(r, 0));
  const area = $('#ais-text');
  assert.ok(area && !area.disabled, 'AI サイドバーの入力欄');
  area.focus();
  area.value = '顧客の一覧の画面を追加してください';
  area.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  const e = esc(area);
  assert.equal(area.value, '顧客の一覧の画面を追加してください', '入力した指示を残す');
  assert.equal(e.defaultPrevented, false, 'キーは受け取らない（改修前と同じ）');
});
