'use strict';
// v2.0.0 #v2-1「操作確認モード」のテスト: 画面設計の画面を、実際のアプリのように押して確かめる表示。
// 始め方（ツールバー・アプリのメニュー）・帯・移動先の画面への切り替え（ほかの画面設計へも）・［← 戻る］・終わり方（ボタン・Esc）・
// 移動先のないボタンなどの通知・保存データと元に戻すの履歴を変えないこと・前の版を見ている間・出力した HTML。
// v2.1.0 で、帯の場所の文字の頭に「システム「…」／ 」が付き、帯に［⌂ ホーム画面に戻る］（data-walk="home"）が増えた。
// ［← 戻る（…）］の文字は、前の場所がほかの画面設計の画面の時は「画面設計の名前 ／ 画面の名前」になった。
// ホーム画面とシステム全体の操作確認モード・操作確認用 HTML の試験は test/system-walkthrough.test.js。
// 画面設計の名前は架空の業務（顧客管理・商談）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootApp } = require('./harness');

const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const key = (app, k, opts = {}) => app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const $ = (app, sel) => app.document.querySelector(sel);
const $$ = (app, sel) => [...app.document.querySelectorAll(sel)];
const tick = () => new Promise((r) => setTimeout(r, 0));
const flat = (s) => s.replace(/\s+/g, ' ').trim();

// 顧客管理（顧客の一覧・顧客の詳細）と商談（商談の詳細）。顧客の一覧に、移動先の違うボタン・リンクの文字を置く
async function boot(t, opts = {}) {
  const calls = [];
  const exportAPI = { saveHtml: async (p) => { calls.push(p); return { ok: true, path: '/tmp/' + p.name }; } };
  const app = bootApp({ exportAPI, ...opts });
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const B = api.actions.createDesign('商談', 'kintone');
  const C = api.actions.createDesign('見積', 'kintone');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const a1 = d(A).screens[0].id;
  api.actions.updateScreen(A, a1, { name: '顧客の一覧' });
  const a2 = api.actions.addScreen(A, 'blank', a1);
  api.actions.updateScreen(A, a2, { name: '顧客の詳細' });
  const b1 = d(B).screens[0].id;
  api.actions.updateScreen(B, b1, { name: '商談の詳細' });
  const c1 = d(C).screens[0].id;
  let y = 80;
  const put = (screenId, type, props, label) => {
    const id = api.actions.addPart(A, screenId, type, { x: 40, y: (y += 56) });
    api.actions.updatePart(A, screenId, id, { label, props });
    return id;
  };
  const ids = {
    own: put(a1, 'button', { to: 'screen', screenId: a2 }, '詳細を見る'),
    none: put(a1, 'button', { to: '' }, '何もしない'),
    noneLink: put(a1, 'link', { to: '' }, '説明'),
    url: put(a1, 'link', { to: 'url', url: 'https://example.com/help' }, '外部のページ'),
    gone: put(a1, 'button', { to: 'screen', designId: B, screenId: 's-nai' }, '古いボタン'),
    trashed: put(a1, 'button', { to: 'screen', designId: C, screenId: c1 }, '見積を開く'),
    text: api.actions.addPart(A, a1, 'text1', { x: 400, y: 120 }),
    other: put(a2, 'link', { to: 'screen', designId: B, screenId: b1 }, '商談を開く'),
  };
  api.actions.trashDesign(C);
  // 吹き出し（操作確認モードでは描かない）
  api.actions.addCallout(A, a1, { x: 600, y: 200 }, ids.own);
  return { app, api, A, B, C, a1, a2, b1, d, ids, calls };
}
const band = (app) => flat($(app, '#wk-band').textContent);
const where = (app) => $(app, '#wk-band .wk-where').textContent;
const backBtn = (app) => $(app, '#walk-root [data-walk="back"]');
const pressPart = (app, id) => click($(app, `#wk-stage .part[data-part-id="${id}"]`));
const message = (app) => ($(app, '#wk-msg').hidden ? '' : $(app, '#wk-msg').textContent);

test('ツールバー: 「表示」の組に［▶ 操作確認］。画面を開いている時だけ押せる。アプリのメニューの「表示」に「移動先を表示する」と「操作確認」', async (t) => {
  const { app, api, A } = await boot(t);
  api.openDesign(A);
  const btn = $(app, '#tb-walk');
  assert.equal(btn.closest('.rgroup').querySelector('.glabel').textContent, '表示');
  assert.equal(btn.textContent.replace(/\s+/g, ''), '▶操作確認');
  assert.equal(btn.dataset.action, 'walkthrough');
  assert.equal(btn.disabled, false);
  api.openItemsPanel();
  assert.equal($(app, '#tb-walk').disabled, true, 'データベースの項目を開いている間は押せない');
  // 画面を開いていない時に命令が来たら、始めずに知らせる
  assert.equal(api.runCommand('startWalkthrough'), true);
  assert.equal(api.walkState(), null);
  assert.match($(app, '#toast').textContent, /操作確認モードは、編集の画面で画面を開いてから始めてください/);
  api.runCommand('goHome');
  api.runCommand('startWalkthrough');
  assert.equal(api.walkState(), null, '最初の画面では始めない');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const view = main.slice(main.indexOf("label: '表示'"), main.indexOf("label: 'ウィンドウ'"));
  assert.match(view, /commandItem\('移動先を表示する', 'toggleMoveTargets'\)/);
  assert.match(view, /commandItem\('操作確認', 'startWalkthrough'\)/);
});

test('始める: ウィンドウ全体に重ね、上の帯（システムと画面設計と画面の名前・［← 戻る］・［⌂ ホーム画面に戻る］・［操作確認を終了する］・案内）と、開いている画面だけを描く。赤い番号・吹き出し・移動先の札・選択の枠は描かない', async (t) => {
  const { app, api, A, a1, ids } = await boot(t);
  api.openDesign(A);
  api.selectPart(ids.own);
  assert.ok($(app, '#stage .mv-badge') && $(app, '#stage .pno') && $(app, '#stage .callout'), '編集の画面には札・番号・吹き出しがある');
  click($(app, '#tb-walk'));
  const root = $(app, '#walk-root');
  assert.ok(root);
  assert.equal(root.parentElement, app.document.body, '#app の外に重ねる');
  assert.ok($(app, '#app').hasAttribute('inert'), '後ろの編集の画面は押せない');
  assert.equal($(app, '#walk-root .wk-mark').textContent, '▶ 操作確認');
  assert.equal(where(app), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  assert.equal(flat(backBtn(app).textContent), '← 戻る');
  assert.equal(backBtn(app).disabled, true, '最初の画面では［← 戻る］を押せない');
  // ［⌂ ホーム画面に戻る］（v2.1.0）: 画面を描いている時は押せる。画面設計のシステムのホーム画面へ戻る
  const home = $(app, '#walk-root [data-walk="home"]');
  assert.equal(flat(home.textContent), '⌂ ホーム画面に戻る');
  assert.equal(home.disabled, false, '画面を描いている時は押せる');
  assert.equal(home.title, 'システム「kintone」のホーム画面に戻ります');
  assert.deepEqual($$(app, '#wk-band [data-walk]').map((el) => el.dataset.walk), ['back', 'home', 'list', 'end'], '帯のボタンの並び（v2.1.0 で［画面一覧］を追加した）');
  assert.equal(flat($(app, '#walk-root [data-walk="end"]').textContent), '操作確認を終了する');
  // 始めた時は、画面の欄にフォーカスを置く（Space・PageDown・矢印キーで欄を送れる。v2.1.0 の検査役の B4。前は［操作確認を終了する］だった）
  assert.equal(app.document.activeElement, $(app, '#wk-stage'));
  assert.equal($(app, '#walk-root .wk-guide').textContent, '移動先のあるボタンを押すと、その画面へ移ります');
  assert.equal($$(app, '#wk-stage .screen').length, 1);
  assert.equal($$(app, '#wk-stage .part').length, api.currentScreen().parts.length);
  for (const sel of ['.pno', '.callout', '.mv-badge', '.sel', '.grip']) assert.equal($$(app, `#wk-stage ${sel}`).length, 0, `${sel} を描かない`);
  // 押せるアイテム（移動先のあるボタン・リンクの文字）だけに wk-go（指の形のカーソルと薄い枠）
  const go = $$(app, '#wk-stage .part.wk-go').map((el) => el.dataset.partId).sort();
  assert.deepEqual(go, [ids.own, ids.url, ids.gone, ids.trashed].sort());
  assert.equal(api.ui.designId, A);
  assert.equal(api.ui.screenId, a1);
});

test('押す: 移動先の画面に切り替わり（ほかの画面設計の画面へも）、帯の名前と［← 戻る（前の画面の名前。ほかの画面設計の画面からは「画面設計の名前 ／ 画面の名前」）］が変わる。［← 戻る］で移った順に戻る', async (t) => {
  const { app, api, A, ids } = await boot(t);
  api.openDesign(A);
  api.runCommand('startWalkthrough');
  pressPart(app, ids.own);
  assert.equal(where(app), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」');
  assert.equal(flat(backBtn(app).textContent), '← 戻る（顧客の一覧）');
  assert.equal(backBtn(app).disabled, false);
  pressPart(app, ids.other);
  assert.equal(where(app), 'システム「kintone」／ 画面設計「商談」／ 画面「商談の詳細」', 'ほかの画面設計の画面へも移り、移った先の画面設計の名前を帯に出す');
  assert.equal(flat(backBtn(app).textContent), '← 戻る（顧客管理 ／ 顧客の詳細）', '前の画面がほかの画面設計の画面の時は、画面設計の名前も書く（v2.1.0）');
  click(backBtn(app));
  assert.equal(where(app), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」');
  assert.equal(api.runCommand('walkBack'), true, '命令でも戻る');
  assert.equal(where(app), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  assert.equal(backBtn(app).disabled, true);
  // 編集の画面は、始めた時の画面設計のまま
  assert.equal(api.ui.designId, A);
});

test('通知: 移動先のないボタン・リンクの文字、URL、ない画面、ごみ箱の画面設計は、移らずに帯の下に知らせる。ほかのアイテムは何もしない', async (t) => {
  const { app, api, A, ids } = await boot(t);
  api.openDesign(A);
  api.runCommand('startWalkthrough');
  const stay = (id, text) => {
    pressPart(app, id);
    assert.equal(message(app), text);
    assert.equal(where(app), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」', `${text}: 移らない`);
  };
  stay(ids.none, 'このボタンには移動先がありません');
  stay(ids.noneLink, 'このリンクには移動先がありません');
  stay(ids.url, 'URL「https://example.com/help」へ移ります（操作確認モードでは開きません）');
  stay(ids.gone, 'このボタンの移動先の画面が見つかりません');
  stay(ids.trashed, '画面設計「見積」はごみ箱にあるため、その画面へは移りません');
  $(app, '#wk-msg').hidden = true;
  pressPart(app, ids.text);
  assert.equal(message(app), '', 'テキストなどを押しても何も出さない');
  // 移ったら通知を消す
  pressPart(app, ids.none);
  pressPart(app, ids.own);
  assert.equal(message(app), '');
});

test('押した時の動き（walkTarget）: 長い URL は 60 字で切る。ボタン・リンクの文字のほかは null。移動先の画面は go', async (t) => {
  const { api, A, d } = await boot(t);
  const long = 'https://example.com/' + 'a'.repeat(80);
  const r = api.walkTarget(api.store.state, d(A), { type: 'link', props: { to: 'url', url: long } });
  assert.equal(r.msg, `URL「${long.slice(0, 60)}…」へ移ります（操作確認モードでは開きません）`);
  assert.equal(api.walkTarget(api.store.state, d(A), { type: 'text1', props: { to: 'screen', screenId: 'x' } }), null, 'ボタン・リンクの文字のほかは null');
  assert.deepEqual(JSON.parse(JSON.stringify(api.walkTarget(api.store.state, d(A), { type: 'button', props: { to: 'screen', screenId: d(A).screens[1].id } }))),
    { go: { designId: A, screenId: d(A).screens[1].id } });
});

test('保存データ・元に戻すの履歴・画面設計の更新日時は変わらない。操作確認モードの間は、ほかの命令とキーを受けない', async (t) => {
  const { app, api, A, ids } = await boot(t);
  api.openDesign(A);
  api.selectPart(ids.own);
  const before = JSON.stringify(api.store.state);
  const saved = app.window.localStorage.getItem(api.STORAGE_KEY);
  const undo = api.store.undoStack.length;
  const updated = api.currentDesign().updatedAt;
  api.runCommand('startWalkthrough');
  pressPart(app, ids.none);
  pressPart(app, ids.own);
  pressPart(app, ids.other);
  click(backBtn(app));
  // 命令（アプリのメニュー）とキーは、何もしない
  for (const cmd of ['deletePart', 'undo', 'duplicateScreen', 'addScreen', 'toggleMoveTargets', 'exportDialog']) {
    assert.equal(api.runCommand(cmd), true);
    assert.match(message(app), /操作確認モードの間は、ほかの操作はできません/);
  }
  key(app, 'Delete');
  key(app, 'z', { ctrlKey: true });
  key(app, 'ArrowLeft');
  assert.equal($(app, '.modal'), null, 'ウィンドウは開かない');
  api.runCommand('endWalkthrough');
  assert.equal(JSON.stringify(api.store.state), before, '保存データは変わらない');
  assert.equal(api.store.undoStack.length, undo, '元に戻すの履歴に積まない');
  assert.equal(api.currentDesign().updatedAt, updated, '画面設計の更新日時は変わらない');
  assert.equal(api.ui.moveHidden, false, '移動先表示の切り替えも受けない');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(app.window.localStorage.getItem(api.STORAGE_KEY), saved, '保存し直さない');
});

test('終わる: ［操作確認を終了する］と Esc で、始めた時の画面設計と画面の編集の画面に戻る', async (t) => {
  const { app, api, A, a1, ids } = await boot(t);
  api.openDesign(A);
  click($(app, '#tb-walk'));
  pressPart(app, ids.own);
  pressPart(app, ids.other);
  click($(app, '#walk-root [data-walk="end"]'));
  assert.equal($(app, '#walk-root'), null);
  assert.equal(api.walkState(), null);
  assert.equal($(app, '#app').hasAttribute('inert'), false);
  assert.equal(api.ui.view, 'editor');
  assert.equal(api.ui.designId, A);
  assert.equal(api.ui.screenId, a1);
  assert.equal(app.document.activeElement, $(app, '#tb-walk'), 'ツールバーのボタンにフォーカスを戻す');
  // Esc
  api.runCommand('startWalkthrough');
  pressPart(app, ids.own);
  key(app, 'Escape');
  assert.equal($(app, '#walk-root'), null);
  assert.equal(api.ui.screenId, a1);
  // 終わった後は、いつもの命令が効く
  api.runCommand('nextScreen');
  assert.notEqual(api.ui.screenId, a1);
});

test('中身が変わった時（AI の変更など）は今の中身で描き直す。開いていた画面が消えたら、操作確認モードを終わる', async (t) => {
  const { app, api, A, a1, a2, ids } = await boot(t);
  api.openDesign(A);
  api.runCommand('startWalkthrough');
  pressPart(app, ids.own);
  api.actions.updatePart(A, a2, ids.other, { label: '商談の一覧を開く' });
  assert.match($(app, `#wk-stage .part[data-part-id="${ids.other}"]`).textContent, /商談の一覧を開く/);
  api.actions.deleteScreen(A, a2);
  assert.equal(api.walkState(), null);
  assert.equal($(app, '#walk-root'), null);
  assert.match($(app, '#toast').textContent, /操作確認モードで開いていた画面がなくなったため/);
  assert.equal(api.ui.screenId, a1);
});

test('前の版を見ている間も使える（見ている版の画面で確かめる）。終わった後も前の版を見たまま', async (t) => {
  const { app, api, A, a1, ids } = await boot(t);
  api.openDesign(A);
  const rev = api.actions.addRevision(A, { note: '最初の版。' });
  api.actions.updatePart(A, a1, ids.own, { label: '詳細を開く（変更後）' });
  assert.ok(api.startViewRevision(rev));
  assert.equal($(app, '#tb-walk').disabled, false, '前の版を見ている間も押せる');
  click($(app, '#tb-walk'));
  assert.ok(api.walkState());
  assert.match($(app, `#wk-stage .part[data-part-id="${ids.own}"]`).textContent, /詳細を見る/, '見ている版のボタン名');
  pressPart(app, ids.own);
  assert.equal(where(app), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」');
  key(app, 'Escape');
  assert.equal(api.store.isViewing, true);
  assert.equal(api.ui.viewRev, rev);
});

// v2.1.0 の受入修正から、操作確認モードは 100% で始まり、walkScale は［⊡ 全体を表示］の倍率に使う（倍率の操作の試験は test/walk-zoom.test.js）
test('［⊡ 全体を表示］の倍率（walkScale）: 画面全体が収まる倍率（100% より大きくしない）。全体を描くと 50% より小さくなる縦に長い画面は、幅に合わせた倍率にして縦に送る', async (t) => {
  const { api } = await boot(t);
  assert.equal(api.WALK_MIN_SCALE, 0.5);
  assert.equal(api.walkScale(1280, 800, 1216, 668), Math.min(1216 / 1280, 668 / 800));
  assert.equal(api.walkScale(1280, 1300, 1216, 668), 668 / 1300, '50% 以上なら、縦に長くても全体を描く');
  assert.equal(api.walkScale(390, 300, 1216, 668), 1, '小さな画面は 100%');
  assert.equal(api.walkScale(1280, 3000, 1216, 668), 1216 / 1280, '縦に長い画面は、幅に合わせる');
  assert.equal(api.walkScale(390, 3000, 1216, 668), 1, '幅の狭い縦に長い画面は、100%');
  assert.equal(api.walkScale(1280, 800, 0, 0), 1, '欄の大きさが分からない時は 1');
});

test('出力した HTML: 操作確認モードが使える。HTML に入っていないほかの画面設計の画面へは移らずに、画面設計と画面の名前を知らせる', async (t) => {
  const { app, api, A, ids, calls } = await boot(t);
  const done = api.openExportDialog(A);
  await tick();
  click($(app, '[data-xkind="html"]'));
  click($(app, '[data-dlg="ok"]'));
  await tick();
  await done;
  const v = bootApp({ html: calls.pop().html, url: 'https://localhost/vendor/a.html' });
  t.after(() => v.close());
  const api2 = await v.api();
  assert.ok(api2.standaloneInfo());
  click(v.document.querySelector('#tb-walk'));
  assert.equal(flat(v.document.querySelector('#wk-band .wk-where').textContent), 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の一覧」');
  click(v.document.querySelector(`#wk-stage .part[data-part-id="${ids.own}"]`));
  assert.equal(v.document.querySelector('#wk-band .wk-where').textContent, 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」');
  click(v.document.querySelector(`#wk-stage .part[data-part-id="${ids.other}"]`));
  assert.equal(v.document.querySelector('#wk-msg').textContent, '画面設計「商談」の画面「商談の詳細」へ移ります（この HTML には入っていません）');
  assert.equal(v.document.querySelector('#wk-band .wk-where').textContent, 'システム「kintone」／ 画面設計「顧客管理」／ 画面「顧客の詳細」', '移らない');
  // 単体で開いた HTML の Ctrl+S・Ctrl+P は、操作確認モードの間は何もしない（保存と PDF の出力のウィンドウを表示しない）
  const ev = new v.window.KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true });
  v.document.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, true, 'ブラウザの印刷も止める');
  assert.equal(v.document.querySelector('.modal'), null);
  v.document.dispatchEvent(new v.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(v.document.querySelector('#walk-root'), null);
  assert.equal(api2.isStandaloneDirty(), false, '保存していない変更はない');
});
