'use strict';
// v1.07 段階 1「移動先表示」のテスト: 移動先のあるボタンとリンクの文字の左上に、移動先を札で表示する。
// 札の文字・編集の画面とツールバーの切り替え・出力のウィンドウ（PDF・PNG・HTML）・出力した HTML・システム設計書・AI（get_screen_image・export_design・export_system_doc）。
// 画面設計の名前は架空の業務（顧客管理・商談・出張申請）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { bootSystemDoc } = require('./system-doc-fixtures');

const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const $ = (app, sel) => app.document.querySelector(sel);
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = () => new Promise((r) => setTimeout(r, 0));
const BADGE = /class="mv-badge/;

function fakeExportAPI() {
  const calls = [];
  return {
    calls,
    saveHtml: async (p) => { calls.push(['saveHtml', p]); return { ok: true, path: '/tmp/' + p.name }; },
    savePdf: async (p) => { calls.push(['savePdf', p]); return { ok: true, path: '/tmp/' + p.name }; },
    savePng: async (p) => { calls.push(['savePng', p]); return { ok: true, count: p.files.length, path: '/tmp/x.png', dir: '/tmp' }; },
    openHtml: async () => ({ ok: false, canceled: true }),
  };
}

// 顧客管理（顧客の一覧・顧客の詳細）と商談（商談の詳細）。顧客の一覧に、移動先の違う 5 つのボタン・リンクの文字を置く
async function boot(t) {
  const xapi = fakeExportAPI();
  const app = bootApp({ exportAPI: xapi });
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const B = api.actions.createDesign('商談', 'kintone');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const a1 = d(A).screens[0].id;
  api.actions.updateScreen(A, a1, { name: '顧客の一覧' });
  const a2 = api.actions.addScreen(A, 'blank', a1);
  api.actions.updateScreen(A, a2, { name: '顧客の詳細' });
  const b1 = d(B).screens[0].id;
  api.actions.updateScreen(B, b1, { name: '商談の詳細' });
  let y = 80;
  const put = (type, props, label) => {
    const id = api.actions.addPart(A, a1, type, { x: 40, y: (y += 56) });
    api.actions.updatePart(A, a1, id, { label, props });
    return id;
  };
  const ids = {
    own: put('button', { to: 'screen', screenId: a2 }, '詳細を見る'),
    other: put('link', { to: 'screen', designId: B, screenId: b1 }, '商談を開く'),
    gone: put('button', { to: 'screen', designId: B, screenId: 's-nai' }, '古いボタン'),
    url: put('link', { to: 'url', url: 'https://example.com/very/long/path/to/page' }, '外部のページ'),
    none: put('button', { to: '' }, '何もしない'),
  };
  const last = (kind) => xapi.calls.filter((c) => c[0] === kind).pop()[1];
  return { app, api, xapi, A, B, a1, a2, b1, d, ids, last };
}
const badgeTexts = (root) => [...root.querySelectorAll('.mv-badge')].map((x) => x.textContent);
const EXPECTED = ['→ 顧客の詳細', '→ 商談 ／ 商談の詳細', '→ （ない画面）', '→ URL https://example.com/very…'];

async function exportVia(app, api, designId, init = () => {}) {
  const done = api.openExportDialog(designId);
  await tick();
  init($(app, '.modal'));
  click($(app, '[data-dlg="ok"]'));
  await tick();
  return done;
}

test('札の文字: この画面設計の画面は画面の名前、ほかの画面設計は「画面設計の名前 ／ 画面の名前」、ない画面・URL（先頭 24 字）。移動先がなければ札なし', async (t) => {
  const { api, A, d, ids } = await boot(t);
  const ctx = { design: d(A), state: api.store.state };
  const part = (id) => d(A).screens[0].parts.find((p) => p.id === id);
  assert.deepEqual(['own', 'other', 'gone', 'url', 'none'].map((k) => api.moveBadgeText(ctx, part(ids[k]))), [...EXPECTED, '']);
  assert.equal(api.MOVE_BADGE_URL_MAX, 24);
  // 「の画面」は付けない（設定一覧の「移動先＝」とは別）
  assert.ok(EXPECTED.every((x) => !x.endsWith('の画面')));
  // ボタン・リンクの文字のほかのアイテムには札を付けない
  assert.equal(api.moveBadgeText(ctx, { type: 'text1', props: { to: 'screen', screenId: 'x' } }), '');
});

test('札の位置: 左の端をアイテムの左の端にそろえる。画面の上の端のアイテムでは下に置き、画面の右の端からはみ出す札は右の端にそろえる（違いの札があれば mv-df）。見た目（標準・Salesforce・kintone）で札は変わらない', async (t) => {
  const { api, A, a2, d } = await boot(t);
  const ctx = { design: d(A), state: api.store.state };
  const sc = { width: 1280 };
  const p = (x, y) => ({ type: 'button', x, y, w: 96, h: 40, props: { to: 'screen', screenId: a2 } });
  assert.match(api.moveBadgeHtml(ctx, p(40, 200), sc), /^<span class="mv-badge" title="→ 顧客の詳細">→ 顧客の詳細<\/span>$/);
  assert.match(api.moveBadgeHtml(ctx, p(40, 2), sc), /class="mv-badge mv-t"/);
  // 札「→ 顧客の詳細」の幅の見積もりは 85。アイテムの左の端から 85 で画面の右の端を超えるときだけ右の端にそろえる
  assert.equal(api.moveBadgeWidth('→ 顧客の詳細'), 85);
  assert.match(api.moveBadgeHtml(ctx, p(1280 - 60, 200), sc), /class="mv-badge mv-r"/);
  assert.match(api.moveBadgeHtml(ctx, p(1280 - 96, 200), sc), /class="mv-badge"/, '右の端のアイテムでも、札が入りきれば左にそろえる');
  assert.match(api.moveBadgeHtml(ctx, p(1280 - 60, 200), sc, true), /class="mv-badge mv-r mv-df"/);
  // 変更マークのあるアイテム: 札が「新」「変」の札に届かなければ左にそろえる（幅 200 のアイテムに幅 85 の札）
  assert.match(api.moveBadgeHtml(ctx, { ...p(40, 200), w: 200 }, sc, true), /class="mv-badge mv-df"/);
  const sc0 = d(A).screens[0];
  const html = (look) => api.screenHtml({ ...d(A), look }, sc0, { moves: api.store.state });
  const spans = (h) => h.match(/<span class="mv-badge[^>]*>[^<]*<\/span>/g);
  assert.equal(spans(html('standard')).length, 4);
  assert.deepEqual(spans(html('salesforce')), spans(html('standard')));
  assert.deepEqual(spans(html('kintone')), spans(html('standard')));
  assert.doesNotMatch(api.screenHtml(d(A), sc0), BADGE, 'moves を渡さないとき（縮小画像など）は描かない');
});

test('札の位置: 変更マーク（「新」「変」の札）のあるアイテムで、左にそろえた札が「新」「変」の札に届くときは、右の端にそろえて「新」「変」の札の左に並べる', async (t) => {
  const { api, A, B, a2, b1, d } = await boot(t);
  const ctx = { design: d(A), state: api.store.state };
  const sc = { width: 1280 };
  const btn = (props) => ({ type: 'button', x: 400, y: 200, w: 96, h: 40, props });
  // 幅 96 のボタンでは、「新」「変」の札が右の端から 15 ドット内側まで入るので、札の幅が 81 を超えると届く
  const other = btn({ to: 'screen', designId: B, screenId: b1 });
  assert.equal(api.moveBadgeText(ctx, other), '→ 商談 ／ 商談の詳細');
  assert.ok(api.moveBadgeWidth('→ 商談 ／ 商談の詳細') > 96 - 15);
  assert.match(api.moveBadgeHtml(ctx, other, sc, true), /class="mv-badge mv-r mv-df"/);
  assert.match(api.moveBadgeHtml(ctx, other, sc, false), /class="mv-badge"/, '変更マークがなければ左にそろえる');
  // 届かない短い札は、変更マークがあっても左にそろえる
  const own = { ...btn({ to: 'screen', screenId: a2 }), w: 120 };
  assert.ok(api.moveBadgeWidth('→ 顧客の詳細') <= 120 - 15);
  assert.match(api.moveBadgeHtml(ctx, own, sc, true), /class="mv-badge mv-df"/);
});

test('札の位置: 「新」「変」の札の左に並べた札が画面の左の端より左へ出る時は、札の左の端を画面の x 0 にそろえ、重なる「新」「変」の札を札より上に描く', async (t) => {
  const { api, A, B, b1, d } = await boot(t);
  const ctx = { design: d(A), state: api.store.state };
  const sc = { width: 1280 };
  const btn = (x) => ({ id: 'p-' + x, type: 'button', x, y: 200, w: 96, h: 40, props: { to: 'screen', designId: B, screenId: b1 } });
  for (const x of [40, 8]) {
    const m = api.moveBadgePlan(ctx, btn(x), sc, true);
    assert.deepEqual(plain(m.cls), ['mv-badge', 'mv-r', 'mv-df']);
    assert.equal(m.left, -x, `x ${x}: 札の左の端を画面の x 0 にそろえる`);
    assert.ok(x + m.left >= 0, `x ${x}: 札の左の端が画面の x 0 以上`);
    assert.equal(m.overDf, true, `x ${x}: 「新」「変」の札に重なる`);
    assert.ok(api.moveBadgeHtml(ctx, btn(x), sc, true).includes(`style="left:-${x}px;right:auto"`), `x ${x}: left の値を入れる`);
    // 画面に描くと、そのアイテムの「新」「変」の札に df-over（札より上に描く）が付く
    const html = api.screenHtml({ ...d(A), screens: [] }, { width: 1280, height: 400, parts: [btn(x)], callouts: [] }, { moves: api.store.state, diff: { parts: { ['p-' + x]: 'new' } } });
    assert.match(html, /class="df df-new df-over"/);
  }
  // 左へ出ない・重ならない時は、left も df-over も付けない
  const far = api.moveBadgePlan(ctx, btn(400), sc, true);
  assert.equal(far.left, null);
  assert.equal(far.overDf, false);
  const html = api.screenHtml({ ...d(A), screens: [] }, { width: 1280, height: 400, parts: [btn(400)], callouts: [] }, { moves: api.store.state, diff: { parts: { 'p-400': 'new' } } });
  assert.match(html, /class="df df-new"/);
  assert.doesNotMatch(html, /style="left:-/);
});

test('編集の画面: 札が出る。ツールバーの「表示」の［移動先を表示する］を押すと札を隠し、もう一度押すと出す。保存しない・元に戻すの履歴に積まない', async (t) => {
  const { app, api, A } = await boot(t);
  api.openDesign(A);
  const stage = () => $(app, '#stage');
  assert.deepEqual(badgeTexts(stage()), EXPECTED);
  const btn = $(app, '#tb-move-targets');
  assert.ok(btn.closest('.rgroup').querySelector('.glabel').textContent === '表示', '「表示」の組にある');
  assert.equal(btn.textContent.replace(/\s+/g, ''), '→移動先を表示する');
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.ok(btn.classList.contains('on'));
  const before = JSON.stringify(api.store.state);
  const undo = api.store.canUndo();
  click(btn);
  assert.equal(stage().querySelectorAll('.mv-badge').length, 0);
  assert.equal($(app, '#tb-move-targets').getAttribute('aria-pressed'), 'false');
  assert.equal($(app, '#tb-move-targets').classList.contains('on'), false);
  assert.equal($(app, '#tb-move-targets').textContent.replace(/\s+/g, ''), '→移動先を表示する', '文字は変えない');
  assert.equal(api.ui.moveHidden, true);
  assert.equal(JSON.stringify(api.store.state), before, '保存データは変わらない');
  assert.equal(api.store.canUndo(), undo);
  // 命令（runCommand）でも切り替わる。ほかの画面へ移っても覚えている
  assert.equal(api.runCommand('toggleMoveTargets'), true);
  assert.deepEqual(badgeTexts(stage()), EXPECTED);
  click($(app, '#tb-move-targets'));
  api.openScreen(api.currentDesign().screens[1].id);
  api.openScreen(api.currentDesign().screens[0].id);
  assert.equal(stage().querySelectorAll('.mv-badge').length, 0);
});

test('出力のウィンドウ: PDF・HTML・PNG の箱に「移動先を表示する」（既定はチェックあり）。外すと PDF の画面のページに札がない。覚える', async (t) => {
  const { app, api, A, last } = await boot(t);
  await exportVia(app, api, A, (m) => {
    for (const k of ['pdf', 'html', 'png']) {
      const x = m.querySelector(`[data-xbox="${k}"] [data-xmove]`);
      assert.ok(x, `${k} の箱にある`);
      assert.equal(x.checked, true);
      assert.match(x.closest('label').textContent, /^移動先を表示する/);
    }
  });
  const parse = (html) => new app.window.DOMParser().parseFromString(html, 'text/html');
  assert.deepEqual(badgeTexts(parse(last('savePdf').html)), EXPECTED);
  await exportVia(app, api, A, (m) => { m.querySelector('[data-xbox="pdf"] [data-xmove]').checked = false; });
  assert.doesNotMatch(last('savePdf').html, BADGE);
  assert.equal(api.exportOpts.moveTargets, false);
  const again = api.openExportDialog(A);
  await tick();
  assert.equal($(app, '[data-xbox="png"] [data-xmove]').checked, false, '次に開いたときも外れている');
  click($(app, '[data-dlg="cancel"]'));
  assert.equal(await again, null);
});

test('出力のウィンドウ: PNG は既定で札を描き、外すと描かない。札は画面の中なので、画像の大きさは変わらない', async (t) => {
  const { app, api, A, last } = await boot(t);
  await exportVia(app, api, A, (m) => { click(m.querySelector('[data-xkind="png"]')); });
  const on = last('savePng').files;
  assert.match(on[0].html, BADGE);
  await exportVia(app, api, A, (m) => { click(m.querySelector('[data-xkind="png"]')); m.querySelector('[data-xbox="png"] [data-xmove]').checked = false; });
  const off = last('savePng').files;
  assert.ok(off.every((f) => !BADGE.test(f.html)));
  assert.deepEqual(off.map((f) => [f.width, f.height]), on.map((f) => [f.width, f.height]));
});

test('出力した HTML: 既定は開いたときに札が出る（ほかの画面設計の名前も引ける）。外して出力すると、札を隠して始まり、ボタンで出せる', async (t) => {
  const { app, api, A, last } = await boot(t);
  await exportVia(app, api, A, (m) => { click(m.querySelector('[data-xkind="html"]')); });
  const shown = last('saveHtml').html;
  const v1 = bootApp({ html: shown, url: 'https://localhost/vendor/a.html' });
  t.after(() => v1.close());
  await v1.api();
  assert.deepEqual(badgeTexts(v1.document.querySelector('#stage')), EXPECTED);
  await exportVia(app, api, A, (m) => { click(m.querySelector('[data-xkind="html"]')); m.querySelector('[data-xbox="html"] [data-xmove]').checked = false; });
  const hidden = last('saveHtml').html;
  assert.match(hidden, /"moveTargets":false/);
  const v2 = bootApp({ html: hidden, url: 'https://localhost/vendor/b.html' });
  t.after(() => v2.close());
  const api2 = await v2.api();
  assert.equal(api2.ui.moveHidden, true);
  assert.equal(v2.document.querySelectorAll('#stage .mv-badge').length, 0);
  assert.equal(v2.document.querySelector('#tb-move-targets').getAttribute('aria-pressed'), 'false');
  click(v2.document.querySelector('#tb-move-targets'));
  assert.deepEqual(badgeTexts(v2.document.querySelector('#stage')), EXPECTED);
  // 単体で開いた HTML の PDF だけの出力のウィンドウにもチェックボックスがある
  const done = api2.openExportDialog(api2.currentDesign().id);
  await tick();
  assert.ok(v2.document.querySelector('.modal [data-xmove]'));
  click(v2.document.querySelector('[data-dlg="cancel"]'));
  assert.equal(await done, null);
});

test('exportDocument: moveTargets を false にすると札を描かず、included.moveTargets が false。省略は描く。ページの数は同じ', async (t) => {
  const { api, A, d } = await boot(t);
  const opts = { paper: 'A4', orient: 'landscape', cover: true, map: true, items: true, process: true, flow: true };
  const on = api.exportDocument(d(A), api.store.state, opts);
  const off = api.exportDocument(d(A), api.store.state, { ...opts, moveTargets: false });
  assert.equal(on.included.moveTargets, true);
  assert.equal(off.included.moveTargets, false);
  assert.match(on.html, BADGE);
  assert.doesNotMatch(off.html, BADGE);
  assert.equal(off.total, on.total);
});

test('システム設計書のウィンドウ: 「移動先を表示する」（既定はチェックあり）。外すと、どの画面設計の画面のページにも札がない。覚える', async (t) => {
  const xapi = fakeExportAPI();
  const { app, api, sysId } = await bootSystemDoc(t, { exportAPI: xapi });
  const run = async (init) => {
    const done = api.openSystemDocDialog(sysId);
    await tick();
    init(app.document.querySelector('.modal'));
    click($(app, '[data-dlg="ok"]'));
    await done;
    await new Promise((r) => setTimeout(r, 20));
    return xapi.calls.filter((c) => c[0] === 'savePdf').pop()[1].html;
  };
  const on = await run((m) => { assert.equal(m.querySelector('[data-dmove]').checked, true); });
  assert.match(on, BADGE);
  const off = await run((m) => { m.querySelector('[data-dmove]').checked = false; });
  assert.doesNotMatch(off, BADGE);
  assert.equal(api.docOpts.moveTargets, false);
});

test('AI: get_screen_image・export_design・export_system_doc の moveTargets（既定は true）。返事に moveTargets を書く', async (t) => {
  const { api, A } = await boot(t);
  const call = async (tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  const img = await call('get_screen_image', { design: A, screen: '顧客の一覧' });
  assert.equal(img.result.moveTargets, true);
  assert.match(img.render.html, BADGE);
  const bare = await call('get_screen_image', { design: A, screen: '顧客の一覧', moveTargets: false });
  assert.equal(bare.result.moveTargets, false);
  assert.doesNotMatch(bare.render.html, BADGE);
  const pdf = await call('export_design', { design: A, format: 'pdf' });
  assert.equal(pdf.result.moveTargets, true);
  assert.match(pdf.render.files[0].html, BADGE);
  assert.doesNotMatch((await call('export_design', { design: A, format: 'pdf', moveTargets: false })).render.files[0].html, BADGE);
  assert.doesNotMatch((await call('export_design', { design: A, format: 'png', moveTargets: false })).render.files[0].html, BADGE);
  assert.match((await call('export_design', { design: A, format: 'html', moveTargets: false })).render.files[0].text, /"moveTargets":false/);
  assert.doesNotMatch((await call('export_design', { design: A, format: 'html' })).render.files[0].text, /"moveTargets":false/);
});

test('AI: export_system_doc の moveTargets: false で札を描かない。画面設計ごとの included に moveTargets', async (t) => {
  const { api } = await bootSystemDoc(t);
  const call = async (tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  const on = await call('export_system_doc', { system: '出張申請システム' });
  assert.match(on.render.files[0].html, BADGE);
  assert.ok(on.result.designs.every((r) => r.included.moveTargets === true));
  const off = await call('export_system_doc', { system: '出張申請システム', moveTargets: false });
  assert.doesNotMatch(off.render.files[0].html, BADGE);
  assert.ok(off.result.designs.every((r) => r.included.moveTargets === false));
});

test('AI の入口: get_screen_image・export_design・export_system_doc の入力に moveTargets（真偽値・省略できる）がある', () => {
  const { TOOLS } = require('../mcp-tools');
  for (const name of ['get_screen_image', 'export_design', 'export_system_doc']) {
    const tool = TOOLS.find((x) => x.name === name);
    assert.ok(tool.input.safeParse({ ...(name === 'export_system_doc' ? { system: 'y' } : { design: 'd' }), ...(name === 'get_screen_image' ? { screen: 's' } : {}),
      ...(name === 'export_design' ? { format: 'pdf' } : {}), moveTargets: false }).success, name);
    assert.equal(tool.input.safeParse({ design: 'd', screen: 's', format: 'pdf', system: 'y', moveTargets: 'no' }).success, false, `${name} は真偽値だけ`);
  }
});
