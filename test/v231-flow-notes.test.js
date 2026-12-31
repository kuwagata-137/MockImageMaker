'use strict';
// v2.3.1 段階 5（監査の指摘 C1・A13）。
// C1: 製品の標準の移り方（レコード一覧の行 → 詳細 など）は、操作確認モードの中だけで働き、画面遷移図には線を描かない。図を見た人が
//   「移動先が設定されていない」と読まないように、図の見出し・PDF の画面遷移図のページの小見出し・出力のウィンドウに、描いていないことを書く。線は追加しない。
// A13: 行きと帰りをまとめた線の文字の読み方を、画面遷移図の凡例に 1 文で書く（線と文字の位置は変えない）。
// 見本は tools/system-walk-sample-real.js（架空の業務）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const SAMPLE = require('../tools/system-walk-sample-real');

const $ = (app, sel) => app.document.querySelector(sel);
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const tick = () => new Promise((r) => setTimeout(r, 0));
const SIDE_NOTE = '線の文字は、ボタン・リンクのある画面の側に書いています';
const PDF_OPTS = { paper: 'A4', orient: 'landscape', cover: true, map: true, items: true, process: true, flow: true, settings: true };

async function boot(t) {
  const app = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(SAMPLE.buildRealState()) } });
  const api = await app.api();
  t.after(() => app.close());
  const design = (name) => api.store.state.designs.find((d) => d.name === name);
  const openFlow = (name) => { api.openDesign(design(name).id); click($(app, '[data-action="open-flow"]')); };
  return { app, api, design, openFlow };
}
// 出力のウィンドウを開き、PDF の「画面遷移図」の行の文字とチェックを読んで、閉じる
async function flowRowOf(app, api, id) {
  const done = api.openExportDialog(id);
  await tick();
  const box = $(app, '.modal [data-xbox="pdf"] [data-xpage="flow"]');
  const row = { text: box.closest('label').textContent, checked: box.checked, disabled: box.disabled };
  click($(app, '.modal [data-dlg="cancel"]'));
  await done;
  return row;
}

test('C1: 製品の標準の移り方がある画面設計の画面遷移図は、見出しに、描いていない本数を書く（線は追加しない）', async (t) => {
  const { app, api, design, openFlow } = await boot(t);
  const d = design('取引先台帳');
  const n = api.flowStdMoveCount(api.store.state, d);
  assert.ok(n > 0, '製品の標準の移り方がある見本');
  const lines = api.flowModel(api.store.state, d).edges.length;
  openFlow('取引先台帳');
  const note = $(app, '#db-view .itable-head .flow-std-note');
  assert.ok(note, '見出しに注記がある');
  assert.equal(note.textContent, `製品の標準の移り方 ${n} 本は描いていません（操作確認モードで確認できます）`);
  assert.match($(app, '#db-view .itable-head .view-count').textContent, /^移動先 \d+ つ$/, '今までの「移動先 N つ」は変えない');
  assert.equal(app.document.querySelectorAll('#design-map .mw-line').length <= lines, true, '線は追加しない');
  assert.equal(api.flowModel(api.store.state, d).edges.length, lines);
});

test('C1: 数え方: 移る元と移る先の画面の組を 1 本と数え、図に同じ向きの線がある組は数えない', async (t) => {
  const { api, design } = await boot(t);
  const d = design('ナレッジ'); // 線 0 本・製品の標準の移り方 2 本
  const before = api.flowStdMoveCount(api.store.state, d);
  assert.equal(before, 2);
  // 製品の標準の移り方と同じ組の画面に、ボタンの移動先を設定すると、その組は線が描かれるので、数えなくなる
  const look = 'salesforce';
  const std = d.screens.flatMap((s) => api.walkMovesOf(d, s, look).filter((m) => m.kind && m.to && m.to.designId === d.id && m.to.screenId !== s.id).map((m) => ({ from: s.id, to: m.to.screenId })));
  assert.ok(std.length > 0);
  const pid = api.actions.addPart(d.id, std[0].from, 'button', { x: 40, y: 40 });
  api.actions.updatePart(d.id, std[0].from, pid, { label: '開く', props: { to: 'screen', screenId: std[0].to } });
  const after = design('ナレッジ');
  assert.equal(api.flowModel(api.store.state, after).edges.length, 1);
  assert.equal(api.flowStdMoveCount(api.store.state, after), before - 1);
});

test('C1: 製品の標準の移り方がない画面設計の画面遷移図には、注記を表示しない', async (t) => {
  const { app, api } = await boot(t);
  const id = api.actions.createDesign('備品の貸出', '');
  assert.equal(api.flowStdMoveCount(api.store.state, api.store.state.designs.find((d) => d.id === id)), 0);
  api.openDesign(id);
  click($(app, '[data-action="open-flow"]'));
  assert.equal($(app, '#db-view .itable-head .flow-std-note'), null);
});

test('C1: PDF は、画面遷移図のページの小見出しにだけ注記を入れる（ほかのページは変えない）', async (t) => {
  const { api, design } = await boot(t);
  const d = design('取引先台帳');
  const n = api.flowStdMoveCount(api.store.state, d);
  const doc = api.exportDocument(d, api.store.state, PDF_OPTS, '2026-12-31T00:00:00.000Z');
  const flow = doc.pages.filter((p) => p.includes('<h2>画面遷移図'));
  assert.ok(flow.length > 0);
  flow.forEach((p) => assert.ok(p.includes(`・製品の標準の移り方 ${n} 本は描いていません</span>`), '小見出しの終わりに注記がある'));
  doc.pages.filter((p) => !flow.includes(p)).forEach((p) => assert.equal(p.includes('製品の標準の移り方'), false, 'ほかのページには入れない'));
  // 製品の標準の移り方がない画面設計（kintone・Salesforce でないシステム）の PDF は、注記を入れない
  const plainId = api.actions.createDesign('備品の貸出', '社内システム');
  const s1 = api.store.state.designs.find((x) => x.id === plainId).screens[0].id;
  const s2 = api.actions.addScreen(plainId, 'blank', s1);
  const pid = api.actions.addPart(plainId, s1, 'button', { x: 40, y: 40 });
  api.actions.updatePart(plainId, s1, pid, { props: { to: 'screen', screenId: s2 } });
  const doc2 = api.exportDocument(api.store.state.designs.find((x) => x.id === plainId), api.store.state, PDF_OPTS, '2026-12-31T00:00:00.000Z');
  assert.ok(doc2.pages.some((p) => p.includes('<h2>画面遷移図')));
  assert.equal(doc2.html.includes('製品の標準の移り方'), false);
});

test('C1: 線が 0 本で画面遷移図のページがない時は、出力のウィンドウの説明に、製品の標準の移り方を図に表示しないことを書く', async (t) => {
  const { app, api, design } = await boot(t);
  const row = await flowRowOf(app, api, design('ナレッジ').id);
  assert.equal(row.disabled, true);
  assert.equal(row.text, '画面遷移図ボタン・リンクの移動先がないので、出しません（製品の標準の移り方は、画面遷移図に表示しません）');
  // 製品の標準の移り方もない画面設計は、今までの説明のまま
  const id = api.actions.createDesign('備品の貸出', '');
  const row2 = await flowRowOf(app, api, id);
  assert.equal(row2.text, '画面遷移図ボタン・リンクの移動先がないので、出しません');
  // 線がある画面設計は、説明を表示しない
  const row3 = await flowRowOf(app, api, design('取引先台帳').id);
  assert.equal(row3.disabled, false);
  assert.equal(row3.text, '画面遷移図');
});

test('A13: 画面遷移図の凡例に、線の文字の読み方を書く（編集の画面・PDF・AI の画像。ほかの図の凡例は変えない）', async (t) => {
  const { app, api, design, openFlow } = await boot(t);
  assert.equal(api.FLOW_LABEL_SIDE_NOTE, SIDE_NOTE);
  openFlow('取引先台帳');
  const head = $(app, '#db-view .map-head');
  assert.match(head.textContent, /ボタン.*リンク.*ほかの画面設計の画面.*線の文字は、ボタン・リンクのある画面の側に書いています/);
  const d = design('取引先台帳');
  const doc = api.exportDocument(d, api.store.state, PDF_OPTS, '2026-12-31T00:00:00.000Z');
  doc.pages.forEach((p) => assert.equal(p.includes(SIDE_NOTE), p.includes('<h2>画面遷移図'), '凡例の文は、画面遷移図のページだけ'));
  assert.ok(api.VIEW_LEGENDS.flow.endsWith(`<span>${SIDE_NOTE}</span>`));
  for (const k of ['map', 'process', 'swimlane']) assert.equal(api.VIEW_LEGENDS[k].includes(SIDE_NOTE), false, k);
  // 線の位置と線の文字は変えない（凡例の文だけを追加した）
  const html = api.viewHtml('flow', api.store.state, d, d.flowPos || {});
  assert.equal(html.includes(SIDE_NOTE), false, '図の中には書かない');
});
