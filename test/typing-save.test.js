'use strict';
// v2.2.0 段階 4 の監査の指摘（中 2）: 入力欄を離れる前の文字も、入力が止まってから保存する。保存していない文字がある間は「保存済み」と表示しない。
// 保存しても、入力中の欄・カーソルの位置・選択範囲・元に戻すの履歴・画面の中身が変わらないことを確かめる。
// 本物のキー入力と変換（CDP）は tools/shoot-app-search.js、強制終了の後に文字が残ることは tools/check-electron-save-state.js で確かめる。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, systemState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const WAIT = 1150; // 入力が止まってから保存するまで（1 秒）より少し長い
const wait = (ms = WAIT) => new Promise((r) => setTimeout(r, ms));
async function boot(t, state = sampleState()) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state) } });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (s) => app.document.querySelector(s);
  const text = () => $('#save-state').textContent.trim();
  const saved = () => JSON.parse(app.window.localStorage.getItem(STORAGE_KEY));
  const input = (el, value, composing = false) => { el.value = value; el.dispatchEvent(new app.window.InputEvent('input', { bubbles: true, isComposing: composing })); };
  const focus = (sel) => { const el = $(sel); assert.ok(el, `${sel} がない`); el.focus(); return el; };
  const leave = (el) => { el.dispatchEvent(new app.window.Event('change', { bubbles: true })); el.blur(); };
  return { app, T, $, text, saved, input, focus, leave };
}
const REFUSED = '入力中（この名前は保存できません）';
const descOf = (st, id = 'd1') => st.designs.find((d) => d.id === id).description;

test('入力が止まると、欄を離れなくても保存する。保存するまでは「入力中」と表示し、「保存済み」と表示しない', async (t) => {
  const { T, text, saved, input, focus, leave } = await boot(t);
  T.openDesign('d1');
  T.actions.renameDesign('d1', '顧客台帳');
  assert.match(text(), /^保存済み/);
  const undo = T.store.undoStack.length;
  const el = focus('#side-settings [data-field="design-desc"]');
  const before = descOf(T.store.state);
  input(el, '顧客の連絡先を');
  assert.equal(text(), '入力中');
  await wait(500);
  input(el, '顧客の連絡先を管理する。');
  await wait(700);
  assert.equal(text(), '入力中', '入力が続いている間は待つ');
  assert.equal(descOf(saved()), before);
  el.setSelectionRange(2, 5);
  await wait(500);
  assert.match(text(), /^保存済み/);
  assert.equal(descOf(saved()), '顧客の連絡先を管理する。');
  // 欄・カーソル・履歴・アプリの中身は、そのまま
  assert.equal(focus('#side-settings [data-field="design-desc"]'), el);
  assert.deepEqual([el.value, el.selectionStart, el.selectionEnd], ['顧客の連絡先を管理する。', 2, 5]);
  assert.equal(descOf(T.store.state), before);
  assert.equal(T.store.undoStack.length, undo);
  // 続けて入力してから離れても、元に戻すは 1 回
  input(el, '顧客の連絡先と履歴を管理する。');
  await wait();
  leave(el);
  assert.equal(descOf(T.store.state), '顧客の連絡先と履歴を管理する。');
  assert.equal(T.store.undoStack.length, undo + 1);
  T.runCommand('undo');
  assert.equal(descOf(T.store.state), before);
  assert.equal(descOf(saved()), before);
});

test('日本語の変換中は保存しない。確定してから保存する', async (t) => {
  const { app, T, text, saved, input, focus } = await boot(t);
  T.openDesign('d1');
  const before = descOf(T.store.state);
  const el = focus('#side-settings [data-field="design-desc"]');
  input(el, 'a');
  el.dispatchEvent(new app.window.CompositionEvent('compositionstart', { bubbles: true }));
  input(el, 'aこきゃく', true);
  await wait();
  assert.equal(descOf(saved()), before, '変換を始める前に入力した文字の保存も、変換が終わるまで待つ');
  assert.equal(text(), '入力中');
  input(el, 'a顧客', true);
  el.dispatchEvent(new app.window.CompositionEvent('compositionend', { bubbles: true }));
  await wait();
  assert.equal(descOf(saved()), 'a顧客');
  assert.match(text(), /^保存済み/);
});

test('入力した文字を元に戻してから離れると、ファイルも元の文字に戻る。履歴には積まない', async (t) => {
  const { T, saved, input, focus } = await boot(t);
  T.openDesign('d1');
  const before = descOf(T.store.state);
  const undo = T.store.undoStack.length;
  const el = focus('#side-settings [data-field="design-desc"]');
  input(el, before + 'あ');
  await wait();
  assert.equal(descOf(saved()), before + 'あ');
  input(el, before);
  el.blur(); // 値が元と同じなので、change は起きない
  assert.equal(descOf(saved()), before);
  assert.equal(T.store.undoStack.length, undo);
});

test('AI がほかの所を変更しても、入力中の文字は欄にもファイルにも残る', async (t) => {
  const { T, $, saved, input, focus } = await boot(t);
  T.openDesign('d1');
  const el = focus('#side-settings [data-field="design-desc"]');
  input(el, '入力の途中');
  await wait();
  const r = plain(await T.aiDispatch('edit_items', { design: 'd2', ops: [{ op: 'add', name: '電話番号', type: 'text1' }] }, { session: 's', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  await wait();
  assert.equal($('#side-settings [data-field="design-desc"]').value, '入力の途中');
  assert.equal(descOf(saved()), '入力の途中');
  assert.ok(saved().designs.find((d) => d.id === 'd2').items.some((i) => i.name === '電話番号'));
});

test('使えない名前（空欄・ほかと同じ名前）は保存せず、保存できないことと理由を表示する。欄を離れると元の名前に戻り、「保存済み」に戻る', async (t) => {
  const { T, $, text, saved, input, focus, leave } = await boot(t);
  T.openDesign('d1');
  T.actions.updateDesignInfo('d1', { description: 'x' });
  const el = focus('#side-settings [data-field="screen-name"]');
  const name = el.value;
  input(el, '');
  assert.equal(text(), '入力中', '入力が止まるまでは、理由を出さない');
  await wait();
  assert.equal(text(), REFUSED);
  assert.equal($('#save-state').title, '名前を空にはできません。入力中の名前は保存していません。このまま欄を離れると、元の名前に戻ります');
  assert.equal($('#save-state').getAttribute('aria-label'), REFUSED);
  assert.equal($('#toast').hidden, true, '入力の途中で、できない理由を通知しない');
  assert.equal(el.value, '');
  assert.equal(saved().designs[0].screens[0].name, name);
  input(el, '別の名前');
  assert.equal(text(), '入力中', '入力を続けると、理由を消す');
  await wait();
  assert.match(text(), /^保存済み/);
  input(el, '');
  await wait();
  assert.equal(text(), REFUSED);
  leave(el);
  assert.equal(el.value, name);
  assert.match(text(), /^保存済み/);
  assert.equal(saved().designs[0].screens[0].name, name, '途中で保存した名前も、元の名前に戻す');
  // 変わる中身がない入力（後ろの空白だけ）は、保存する物がないので「入力中」のままにしない
  const again = focus('#side-settings [data-field="screen-name"]');
  input(again, `${name} `);
  await wait();
  assert.match(text(), /^保存済み/);
});

test('アプリの役割の名前が、ほかの役割と同じ時と空欄の時は、保存できない理由を表示する', async (t) => {
  const { T, $, text, input, focus } = await boot(t, systemState());
  T.openSystem('y1', { panel: 'roles' });
  const [a, b] = T.store.state.systems[0].roles;
  const el = focus(`#sys-view [data-sy="role-name"][data-role="${b.id}"]`);
  for (const [value, why] of [[a.name, `「${a.name}」`], ['', '空にはできません']]) {
    input(el, value);
    await wait();
    assert.equal(text(), REFUSED);
    assert.ok($('#save-state').title.includes(why), $('#save-state').title);
  }
});

test('アプリの画面の説明と設計ノート、図の上の文字の欄も、欄を離れる前に保存する', async (t) => {
  const { app, T, $, text, saved, input, focus } = await boot(t, systemState());
  T.openSystem('y1', { panel: 'overview' });
  const el = focus('#sys-view [data-sy="desc"]');
  input(el, '営業の記録');
  assert.equal(text(), '入力中');
  await wait();
  assert.equal(saved().systems[0].description, '営業の記録');
  assert.notEqual(T.store.state.systems[0].description, '営業の記録');
  T.runCommand('sysPanel', 'notes');
  T.openSystem('y1', { panel: 'notes' });
  assert.equal(T.store.state.systems[0].description, '営業の記録', '画面を移る前に、1 回の変更として確定する');
  const memo = $('#sys-view [data-sy="note-memo"]') || $('#sys-view [data-sy="note-findings"]');
  memo.focus();
  input(memo, '聞き取りの内容');
  await wait();
  assert.match(JSON.stringify(saved().systems[0]), /聞き取りの内容/);
  T.openSystem('y1', { panel: 'swimlane' });
  const step = T.store.state.systems[0].swimlane.steps[0];
  if (!step) return;
  T.openSwimEditor('step', step.id);
  const ed = $('.swim-edit');
  input(ed, '新しい工程');
  assert.equal(text(), '入力中');
  await wait();
  assert.equal($('.swim-edit'), ed);
  assert.equal(saved().systems[0].swimlane.steps[0].text, '新しい工程');
  assert.equal(T.store.state.systems[0].swimlane.steps[0].text, step.text);
  ed.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(saved().systems[0].swimlane.steps[0].text, step.text, 'Esc で取りやめた文字は、ファイルからも消す');
  assert.match(text(), /^保存済み/);
});

test('すべての種類のアイテムの文字の欄で、入力中の保存が、欄・右のパネル・アプリの中身・履歴を変えない', async (t) => {
  const { app, T, $, text, input } = await boot(t);
  T.openDesign('d1');
  const wrong = [];
  let count = 0;
  for (const type of Object.keys(T.PART_TYPES)) {
    T.actions.addPart('d1', T.ui.screenId, type, { x: 32, y: 64 });
    const p = T.currentScreen().parts.at(-1);
    T.selectPart(p.id);
    const list = () => [...app.document.querySelectorAll('#side-settings input[type=text], #side-settings input[type=number], #side-settings input[type=date], #side-settings textarea')].filter((x) => !x.disabled && !x.closest('[hidden]') && !x.hidden);
    for (let i = 0; i < list().length; i += 1) {
      const el = list()[i];
      el.focus();
      const was = el.value;
      input(el, el.type === 'number' ? '7' : el.type === 'date' ? '2026-12-24' : `${was}あ`);
      if (el.value === was) { el.blur(); continue; }
      const snap = () => JSON.stringify([T.store.state, T.store.undoStack.length, $('#side-settings').innerHTML, el.value]);
      const before = snap();
      T.saveTypingNow();
      count += 1;
      const name = `${type} ${JSON.stringify({ ...el.dataset })}`;
      if (!el.isConnected || app.document.activeElement !== el) wrong.push(`欄が作り直された: ${name}`);
      if (snap() !== before) wrong.push(`中身が変わった: ${name}`);
      if (!/^保存済み/.test(text())) wrong.push(`保存していない: ${name}`);
      input(el, was);
      el.blur();
    }
  }
  t.diagnostic(`調べた欄 ${count} 個`);
  assert.ok(count > 100, `調べた欄 ${count}`);
  assert.deepEqual([...new Set(wrong)], []);
});

test('AI が同じ画面設計を変更して右のパネルを描き直しても、入力中の欄・カーソルの位置・使えない途中の文字が残る。欄を離れた時は戻さない', async (t) => {
  const { app, T, $, saved, input, focus, leave } = await boot(t);
  T.openDesign('d1');
  const ai = (name) => T.aiDispatch('edit_items', { design: 'd1', ops: [{ op: 'add', name, type: 'text1' }] }, { session: 's', client: 'claude-code' });
  let el = focus('#side-settings [data-field="design-desc"]');
  input(el, '入力の途中');
  el.setSelectionRange(2, 3);
  assert.equal(plain(await ai('電話番号')).ok, true);
  let now = app.document.activeElement;
  assert.deepEqual([now.dataset.field, now.value, now.selectionStart, now.selectionEnd], ['design-desc', '入力の途中', 2, 3]);
  input(now, '入力の途中と続き');
  await wait();
  assert.equal(descOf(saved()), '入力の途中と続き');
  leave(now);
  el = focus('#side-settings [data-field="screen-name"]');
  const name = el.value;
  input(el, '');
  assert.equal(plain(await ai('住所')).ok, true);
  now = app.document.activeElement;
  assert.deepEqual([now.dataset.field, now.value], ['screen-name', '']);
  leave(now);
  assert.equal($('#side-settings [data-field="screen-name"]').value, name);
  assert.notEqual(app.document.activeElement.dataset.field, 'screen-name');
});

test('AI が同じアプリを変更しても、アプリの画面の説明・工程の設定・図の上の文字の欄に入力中の文字が残る', async (t) => {
  const { app, T, $, saved, input, focus } = await boot(t, systemState());
  const ai = async (description) => assert.equal(plain(await T.aiDispatch('update_system', { system: 'y1', description }, { session: 's', client: 'claude-code' })).ok, true);
  const texts = () => { const y = saved().systems[0]; return [y.swimlane.steps[0].text, y.swimlane.steps[0].memo]; };
  const id = T.store.state.systems[0].swimlane.steps[0].id;
  T.openSystem('y1', { panel: 'overview' });
  input(focus('#sys-view [data-sy="name"]'), '新しい名前');
  await ai('AI の説明 1');
  assert.deepEqual([app.document.activeElement.dataset.sy, app.document.activeElement.value], ['name', '新しい名前']);
  await wait();
  assert.equal(saved().systems[0].name, '新しい名前');
  T.openSystem('y1', { panel: 'swimlane' });
  T.selectStep(id);
  T.openSwimEditor('step', id);
  input($('.swim-edit'), '図の上で入力');
  await ai('AI の説明 2');
  assert.equal($('.swim-edit') && $('.swim-edit').value, '図の上で入力');
  // AI が画面の画像を取得する時（読み取り）も、文字を確定してから欄を開き直す
  assert.equal(plain(await T.aiDispatch('get_screen_image', { design: 'd1', screen: 's1' }, { session: 's', client: 'claude-code' })).ok, true);
  assert.equal($('.swim-edit') && $('.swim-edit').value, '図の上で入力');
  assert.equal(app.document.activeElement, $('.swim-edit'));
  // 続けて入力でき、離れると確定する。文字を変えていない欄では、AI が書いた文字を上書きしない
  input($('.swim-edit'), '図の上で入力した続き');
  await wait();
  assert.equal(texts()[0], '図の上で入力した続き');
  $('.swim-edit').blur();
  assert.equal(T.store.state.systems[0].swimlane.steps[0].text, '図の上で入力した続き');
  assert.equal($('.swim-edit'), null);
  T.openSwimEditor('step', id);
  T.actions.updateStep('y1', id, { text: 'ほかの変更' });
  assert.equal($('.swim-edit').value, 'ほかの変更');
  $('.swim-edit').blur();
  assert.equal(T.store.state.systems[0].swimlane.steps[0].text, 'ほかの変更');
  // 右の欄の工程のメモ
  T.openSystem('y1', { panel: 'swimlane' });
  T.selectStep(id);
  const memo = app.document.querySelector('#sys-side [data-sw="memo"]');
  assert.ok(memo);
  memo.focus();
  input(memo, 'メモの途中');
  await ai('AI の説明 3');
  assert.deepEqual([app.document.activeElement.dataset.sw, app.document.activeElement.value], ['memo', 'メモの途中']);
  await wait();
  assert.equal(texts()[1], 'メモの途中');
});
