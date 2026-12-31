'use strict';
// v2.3.1 段階 5（監査の指摘 C2）: 線の多い画面設計（110 画面・線 約 2,900 本）を、出力のウィンドウの既定のまま PDF に出力すると、
// 約 2 分半の後に「うまくいきませんでした（Invalid string length）。」と表示され、原因と対応方法が分からなかった。
// 出力の前に注意を表示し（出力は止めない）、失敗した時は、理由と、次に取れる操作（「画面遷移図」のチェックを外す）を表示する。
// AI の export_design にも、同じ理由を返す。見本は架空の業務（顧客管理）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const $ = (app, sel) => app.document.querySelector(sel);
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const tick = () => new Promise((r) => setTimeout(r, 0));
const plain = (v) => JSON.parse(JSON.stringify(v));
const TOO_LARGE = /^PDF を出力できませんでした。画面遷移図のページが多すぎます（[\d,]+ ページ）。［出力］のウィンドウで「画面遷移図」のチェックを外して、もう一度出力してください。$/;

// 画面 screens 個の画面設計の中身。どの画面にも、共通のメニュー（menu 個のボタン）と「詳細を開く」のボタンを置く（test/flow-speed.test.js と同じ形）
function manyScreens(base, screens, menu) {
  const d = plain(base);
  const [screen, button] = [d.screens[0], d.screens[0].parts.find((p) => p.type === 'button')];
  const link = (i, j, to, label) => ({ ...button, id: `p${i}_${j}`, y: 80 + j * 50, label, props: { ...button.props, to: 'screen', screenId: `s${to}` } });
  d.screens = Array.from({ length: screens }, (_, i) => ({
    ...screen, id: `s${i}`, name: `画面${i + 1}`,
    parts: [
      ...Array.from({ length: menu }, (__, j) => Math.floor((j * screens) / menu)).filter((to) => to !== i).map((to, j) => link(i, j, to, `メニュー${j + 1}`)),
      ...[i + 1, i + 3].filter((to) => to < screens).map((to, j) => link(i, menu + j, to, '詳細を開く')),
    ],
  }));
  return d;
}
// 画面設計「顧客管理」（画面 screens 個）を保存領域に入れて、デスクトップ版として起動する。savePdf は、出力の窓口の身代わりの答え
async function boot(t, screens, menu, savePdf = async (p) => ({ ok: true, path: '/tmp/' + p.name })) {
  const first = bootApp();
  const api0 = await first.api();
  const A = api0.actions.createDesign('顧客管理', 'kintone');
  api0.actions.addPart(A, api0.store.state.designs.find((x) => x.id === A).screens[0].id, 'button', { x: 40, y: 120 });
  const st = plain(api0.store.state);
  st.designs = st.designs.map((x) => (x.id === A ? manyScreens(x, screens, menu) : x));
  first.close();
  const calls = [];
  const xapi = { saveHtml: async () => ({ ok: true, path: '/tmp/x.html' }), savePdf: async (p) => { calls.push(p); return savePdf(p); }, savePng: async () => ({ ok: true, count: 1, path: '/tmp/x.png', dir: '/tmp' }), openHtml: async () => ({ ok: false, canceled: true }) };
  const app = bootApp({ exportAPI: xapi, localStorage: { [KEY]: JSON.stringify(st) } });
  const api = await app.api();
  t.after(() => app.close());
  return { app, api, A, calls, toast: () => $(app, '#toast').textContent };
}
// 文書を 1 つの文字列にまとめる所（pages.join）で、文字列の上限を超えた時と同じエラーを起こす（本物は 5 億字を超える文書で起きる）
function failJoin(t, app) {
  const real = app.window.Array.prototype.join;
  app.window.Array.prototype.join = function join(sep) {
    if (sep === '\n' && typeof this[0] === 'string' && this[0].startsWith('<div class="pg"')) throw new app.window.RangeError('Invalid string length');
    return real.call(this, sep);
  };
  t.after(() => { app.window.Array.prototype.join = real; });
}
const PDF = { kind: 'pdf', paper: 'A4', orient: 'landscape', cover: true, map: false, items: false, process: false, flow: true, settings: true, moveTargets: true, openAfter: false, diffRevId: null };

test('C2: 画面遷移図の線が多い画面設計は、出力のウィンドウの「画面遷移図」の下に、注意と、チェックを外す方法を表示する（出力は止めない）', async (t) => {
  const { app, api, A } = await boot(t, 60, 10);
  const lines = api.flowModel(api.store.state, api.store.state.designs.find((d) => d.id === A)).edges.length;
  assert.ok(lines >= api.FLOW_PDF_WARN_LINES, '線が判定の値以上の見本');
  const done = api.openExportDialog(A);
  await tick();
  const box = $(app, '.modal [data-xbox="pdf"] [data-xpage="flow"]');
  assert.equal(box.checked, true, '既定のチェックは変えない');
  assert.equal(box.disabled, false);
  const warn = box.closest('label').querySelector('small.xp-warn');
  assert.ok(warn, '注意がある');
  assert.equal(warn.textContent, `画面遷移図の線が ${lines} 本あります。ページが多くなり、出力に時間がかかるか、出力できない場合があります。出力できない時は、このチェックを外してください。`);
  assert.equal(app.document.querySelectorAll('.modal small.xp-warn').length, 1, 'ほかのページには注意を表示しない');
  click($(app, '.modal [data-dlg="cancel"]'));
  await done;
});

test('C2: 線の少ない画面設計の出力のウィンドウには、注意を表示しない', async (t) => {
  const { app, api, A } = await boot(t, 12, 4);
  const done = api.openExportDialog(A);
  await tick();
  assert.equal($(app, '.modal small.xp-warn'), null);
  assert.equal($(app, '.modal [data-xbox="pdf"] [data-xpage="flow"]').closest('label').textContent, '画面遷移図');
  click($(app, '.modal [data-dlg="cancel"]'));
  await done;
});

test('C2: 画面遷移図のページが多すぎて文書を作れない時は、理由と、「画面遷移図」のチェックを外す操作を通知する', async (t) => {
  const { app, api, A, calls, toast } = await boot(t, 20, 5);
  failJoin(t, app);
  const res = await api.runExport(A, { ...PDF, screenIds: [] }); // 表紙と画面遷移図だけ（画面遷移図がページの半分以上）
  assert.equal(res.ok, false);
  assert.match(toast(), TOO_LARGE);
  assert.doesNotMatch(toast(), /Invalid string length|うまくいきませんでした/);
  assert.equal(calls.length, 0, 'PDF は書かない');
  assert.equal($(app, '#toast').hidden, false, '通知が表示されている');
});

test('C2: 画面遷移図のほかのページが多すぎる時は、出力するページか画面を減らす操作を通知する', async (t) => {
  const { app, api, A, toast } = await boot(t, 20, 5);
  failJoin(t, app);
  const res = await api.runExport(A, { ...PDF, flow: false, screenIds: null });
  assert.equal(res.ok, false);
  assert.equal(toast(), 'PDF を出力できませんでした。ページが多すぎます。［出力］のウィンドウで、出力するページか画面を減らして、もう一度出力してください。');
});

test('C2: 画面遷移図が 1,000 ページ以上の時は、全部のページを組む前に、文書の長さを見込んで止める', async (t) => {
  const { api, A } = await boot(t, 110, 5);
  const d = api.store.state.designs.find((x) => x.id === A);
  const L = api.exportLayout(d, api.store.state, { ...PDF, screenIds: [] }, '2026-12-31T00:00:00.000Z');
  assert.ok(L.plan.flowPages >= 1000, `画面遷移図が ${L.plan.flowPages} ページの見本`);
  assert.doesNotThrow(() => api.checkFlowPdfSize(L), '文字列の上限に収まる見込みの時は止めない');
  assert.throws(() => api.checkFlowPdfSize(L, 1e6), (e) => e.flowTooLarge === true && e.pages === L.plan.flowPages && TOO_LARGE.test(e.message), '上限を超える見込みの時は、理由の分かるエラーにする');
  // 1,000 ページより少ない時は、見込みを調べない
  const small = api.exportLayout(manyScreens(d, 20, 5), api.store.state, { ...PDF, screenIds: [] }, '2026-12-31T00:00:00.000Z');
  assert.doesNotThrow(() => api.checkFlowPdfSize(small, 1));
});

test('C2: 画面遷移図のページが多い PDF を書けなかった時は、理由の後に、チェックを外す操作を通知する', async (t) => {
  const { api, A, toast } = await boot(t, 60, 12, async () => ({ ok: false, error: '時間内に終わりませんでした' }));
  const res = await api.runExport(A, { ...PDF, screenIds: [] });
  assert.equal(res.ok, false);
  assert.match(toast(), /^PDF を出力できませんでした（時間内に終わりませんでした）。画面遷移図が [\d,]+ ページあります。［出力］のウィンドウで「画面遷移図」のチェックを外すと、出力できる場合があります。$/);
});

test('C2: 画面遷移図のページが少ない PDF を書けなかった時の通知は、今までどおり', async (t) => {
  const { api, A, toast } = await boot(t, 12, 4, async () => ({ ok: false, error: '時間内に終わりませんでした' }));
  await api.runExport(A, { ...PDF, screenIds: [] });
  assert.equal(toast(), 'PDF を出力できませんでした（時間内に終わりませんでした）。');
});

test('C2: AI の export_design にも、理由と、flow に false を渡す方法を返す', async (t) => {
  const { app, api } = await boot(t, 20, 5);
  failJoin(t, app);
  const call = async (args) => plain(await api.aiDispatch('export_design', args, { session: 's-1', client: 'claude-code' }));
  const r = await call({ design: '顧客管理', format: 'pdf', screens: [] });
  assert.equal(r.ok, false);
  assert.match(r.error.message, /^画面遷移図のページが多すぎて（\d+ ページ）、PDF を出力できません。flow に false を渡して、画面遷移図のページを外して出力してください。$/);
  const r2 = await call({ design: '顧客管理', format: 'pdf', flow: false });
  assert.equal(r2.ok, false);
  assert.match(r2.error.message, /^ページが多すぎて、PDF を出力できません。/);
});
