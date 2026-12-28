'use strict';
// v2.2.0 段階 4: 全体検索（上の帯の検索欄・Ctrl+K）のテスト。
// 見える位置へ動かすこと・上の帯のはみ出しは、jsdom では測れないので tools/shoot-app-search.js で確かめる。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, systemState, screen, item, ipart, design, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const button = (id, label, props = {}, type = 'button') => ({ id, type, x: 40, y: 400, w: 120, h: 40, no: null, label, labelPos: 'top', sample: '', placeholder: '', props: { style: 'primary', action: '', to: '', designId: '', screenId: '', url: '', ...props } });
// 顧客管理に、見出し・ボタン・リンクと、2 つ目の画面にも置いた項目を足す。ごみ箱の物も入れる
function searchState() {
  const st = systemState();
  const d1 = st.designs.find((d) => d.id === 'd1');
  d1.screens[0].parts.push(button('h1', '基本情報', {}, 'heading'), button('b1', '顧客を登録する'), button('l1', '一覧へ戻る', {}, 'link'));
  d1.screens[1].parts.push(ipart('p9', 32, 64, 1, 'i2'));
  st.designs.push(design('d9', '顧客アンケート（捨てた物）', 'kintone', { trashedAt: '2026-10-05T00:00:00.000Z' }));
  st.bizFlows = [
    { id: 'bf-f1', name: '顧客対応の業務', description: '', createdAt: '', updatedAt: '', trashedAt: null, roles: [], swimlane: { steps: [], edges: [] }, revisions: [] },
    { id: 'bf-f2', name: '顧客の古い業務', description: '', createdAt: '', updatedAt: '', trashedAt: '2026-10-05T00:00:00.000Z', roles: [], swimlane: { steps: [], edges: [] }, revisions: [] },
  ];
  return st;
}
async function boot(t, { state = searchState(), open = 'd1', ...opts } = {}) {
  const app = bootApp({ ...(opts.html ? {} : { localStorage: { [STORAGE_KEY]: JSON.stringify(state) } }), ...opts });
  const T = await app.api();
  t.after(() => app.close());
  const $ = (s) => app.document.querySelector(s);
  const $$ = (s) => [...app.document.querySelectorAll(s)];
  const key = (k, init = {}, target = app.document.activeElement || app.document.body) => {
    const e = new app.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };
  const type = (text, composing = false) => {
    $('#gs-input').value = text;
    $('#gs-input').dispatchEvent(new app.window.InputEvent('input', { bubbles: true, isComposing: composing }));
  };
  // [組の見出し, [「種類 名前｜場所」]] の並び
  const groups = () => $$('#gs-list .gs-group').map((g) => [g.querySelector('.gs-head').textContent,
    [...g.querySelectorAll('.gs-row')].map((r) => `${r.querySelector('.gs-kind').textContent} ${r.querySelector('b').textContent}｜${r.querySelector('small').textContent}`)]);
  if (open) T.openDesign(open);
  await tick();
  return { app, T, $, $$, key, type, groups };
}
const OTHER = 'ほかの画面設計（開くと、元に戻す履歴は消えます）';

test('上の帯の検索欄と Ctrl+K で開く。結果を「この画面設計」「ほかの画面設計」に分け、どの画面設計のどの画面かを表示する。ごみ箱の物は出さない', async (t) => {
  const { $, key, type, groups } = await boot(t);
  $('[data-action="global-search"]').click();
  assert.ok($('#gs-input'));
  key('Escape');
  await tick();
  assert.equal($('#gs-input'), null);
  const e = key('k', { ctrlKey: true });
  assert.equal(e.defaultPrevented, true, 'ブラウザの Ctrl+K を止める');
  assert.ok($('#dialog-root .modal-overlay').hasAttribute('data-ai-passive'), '開いていても AI の作業を止めない');
  assert.match($('#gs-list').textContent, /名前と、画面名・項目名・ボタンとリンクの文字・見出しを検索します/);
  type('顧客');
  assert.deepEqual(groups(), [
    ['この画面設計（顧客管理）', ['画面設計 顧客管理｜営業管理システム・請求管理システム', '項目 顧客コード｜新規登録', '項目 顧客名｜新規登録 ほか 1 画面', 'ボタン 顧客を登録する｜新規登録']],
    ['システム・アプリ・業務フロー図（開くと、元に戻す履歴は消えます）', ['業務フロー図 顧客対応の業務｜']],
    [OTHER, ['項目 顧客名｜営業管理システム › 受注管理 ＞ 画面に置いていません']],
  ]);
  type('kintone');
  assert.deepEqual(groups().map(([, r]) => r), [['システム kintone｜']]);
  type('営業管理');
  assert.deepEqual(groups().map(([, r]) => r), [['アプリ 営業管理システム｜kintone']]);
  type('基本');
  assert.deepEqual(groups()[0][1], ['見出し 基本情報｜新規登録']);
  type('戻る');
  assert.deepEqual(groups()[0][1], ['リンク 一覧へ戻る｜新規登録']);
  type('新規');
  assert.deepEqual(groups()[0][1], ['画面 新規登録｜']);
});

test('全角と半角・大文字と小文字の違いを区別しない。一致がない時は、ないことを表示し、入力した文字を HTML として解釈しない', async (t) => {
  const { $, key, type, groups } = await boot(t);
  key('k', { ctrlKey: true });
  type('ＫＩＮＴＯＮＥ');
  assert.deepEqual(groups()[0][1], ['システム kintone｜']);
  type('ｺｰﾄﾞ');
  assert.deepEqual(groups()[0][1], ['項目 顧客コード｜新規登録']);
  type('<b>なし');
  assert.equal($('.gs-none').textContent, '「<b>なし」に一致する名前と文字はありません。');
  assert.equal($('.gs-none b'), null);
});

test('上下の矢印で選び、Enter で開く。開いた先でアイテムを選ぶ。変換中の Enter では開かない', async (t) => {
  const { T, $, $$, key, type } = await boot(t);
  key('k', { ctrlKey: true });
  type('顧客');
  const on = () => $$('.gs-row[aria-selected="true"] b').map((e) => e.textContent);
  assert.deepEqual(on(), ['顧客管理']);
  key('ArrowDown');
  key('ArrowDown');
  assert.deepEqual(on(), ['顧客名']);
  assert.equal($('#gs-input').getAttribute('aria-activedescendant'), $('.gs-row[aria-selected="true"]').id);
  key('ArrowUp');
  key('ArrowDown');
  key('ArrowDown');
  assert.deepEqual(on(), ['顧客を登録する']);
  key('Enter', { isComposing: true });
  assert.ok($('#gs-input'), '日本語の変換を確定する Enter では開かない');
  key('Enter');
  await tick();
  assert.equal($('#gs-input'), null);
  assert.deepEqual([T.ui.designId, T.ui.screenId, T.ui.partId], ['d1', 's1', 'b1']);
  // いちばん上で ↑ を押すと、いちばん下へ移る
  key('k', { ctrlKey: true });
  type('顧客');
  key('ArrowUp');
  assert.equal($$('.gs-row').at(-1).getAttribute('aria-selected'), 'true');
});

test('ほかの画面設計の項目を押すと、その画面設計を開く。画面に置いていない項目は、データベースの項目を開いて選ぶ', async (t) => {
  const { T, $, key, type } = await boot(t);
  key('k', { ctrlKey: true });
  type('受注管理');
  $('.gs-row').click();
  await tick();
  assert.deepEqual([T.ui.view, T.ui.designId, T.ui.panel], ['editor', 'd2', 'screen']);
  key('k', { ctrlKey: true });
  type('顧客名');
  $('.gs-row').click(); // この画面設計（受注管理）の、画面に置いていない項目
  await tick();
  assert.deepEqual([T.ui.designId, T.ui.panel, T.ui.itemId], ['d2', 'items', 'o1']);
  key('k', { ctrlKey: true });
  type('一覧へ戻る');
  $('.gs-row').click();
  await tick();
  assert.deepEqual([T.ui.designId, T.ui.screenId, T.ui.partId], ['d1', 's1', 'l1']);
});

test('同じ項目を 2 つ以上の画面に置いている時は、開いている画面を先にする', async (t) => {
  const { T, key, type, groups, $$ } = await boot(t);
  T.openScreen('s2');
  key('k', { ctrlKey: true });
  type('顧客名');
  assert.equal(groups()[0][1][0], '項目 顧客名｜一覧 ほか 1 画面');
  $$('.gs-row')[0].click();
  await tick();
  assert.deepEqual([T.ui.screenId, T.ui.partId], ['s2', 'p9']);
});

test('最初の画面・アプリの画面・システムの画面・業務フロー図の画面でも、Ctrl+K と検索欄で開く。アプリ・システム・業務フロー図も開ける', async (t) => {
  const { T, $, $$, key, type } = await boot(t, { open: null });
  const press = async (text) => { key('k', { ctrlKey: true }); type(text); key('Enter'); await tick(); };
  assert.ok($('#home-search'), '「名前で検索」（一覧の絞り込み）は残す');
  assert.ok($('#home-side [data-action="global-search"]'), '最初の画面では、左の欄の上に置く');
  assert.equal($('.ui-top [data-action="global-search"]'), null);
  $('[data-action="home-map"]').click();
  assert.equal($$('[data-action="global-search"]').length, 1, '左の欄を出さない関連図では、上の帯に置く');
  assert.ok($('.ui-top [data-action="global-search"]'));
  await press('営業管理');
  assert.deepEqual([T.ui.view, T.ui.systemId], ['system', 'y1']);
  assert.ok($('.ui-top [data-action="global-search"]'));
  await press('kintone');
  assert.equal(T.ui.systemId, 'rel:kintone');
  assert.ok($('.ui-top [data-action="global-search"]'));
  await press('対応の業務');
  assert.equal(T.ui.systemId, 'bf-f1');
  assert.ok($('.ui-top [data-action="global-search"]'));
  await press('一覧へ戻る');
  assert.deepEqual([T.ui.view, T.ui.partId], ['editor', 'l1']);
});

test('最初の画面の「名前で検索」で一致がない時は、同じ文字で全体検索を開ける', async (t) => {
  const { app, $, groups } = await boot(t, { open: null });
  $('#home-search').value = 'コード';
  $('#home-search').dispatchEvent(new app.window.Event('input', { bubbles: true }));
  $('#home-cards [data-action="global-search"]').click();
  assert.equal($('#gs-input').value, 'コード');
  assert.deepEqual(groups().map(([, r]) => r), [['項目 顧客コード｜営業管理システム・請求管理システム › 顧客管理 ＞ 新規登録']]);
});

test('入力欄に入力中でも開き、入力しかけの文字を失わない。閉じると、元の入力欄へ戻る', async (t) => {
  const { app, T, $, key } = await boot(t);
  T.openScreen('s1');
  T.selectPart('p1');
  const memo = $('#side-settings [data-pf="memo"]') || $('#side-settings textarea');
  memo.focus();
  memo.value = '入力しかけ';
  key('k', { ctrlKey: true });
  assert.ok($('#gs-input'));
  assert.equal(app.document.activeElement, $('#gs-input'));
  key('Escape');
  await tick();
  assert.equal($('#side-settings textarea').value, '入力しかけ');
  assert.equal(app.document.activeElement.tagName, 'TEXTAREA', '元の入力欄へフォーカスを戻す');
  assert.equal(T.findItem(T.currentDesign(), 'i1').memo, '入力しかけ', '保存もしている');
  // 名前を消して入力し直している途中も、消した欄に戻る
  key('k', { ctrlKey: true, isComposing: true }, app.document.activeElement);
  assert.equal($('#gs-input'), null, '日本語の変換中は開かない（変換中の文字が消えるため）');
});

test('ほかのウィンドウを開いている間は、開かずに知らせる。全体検索を開いている時の Ctrl+K は、入力欄に戻って文字を選ぶ', async (t) => {
  const { app, T, $, key, type } = await boot(t);
  T.runCommand('addScreen');
  await tick();
  key('k', { ctrlKey: true });
  assert.equal($('#gs-input'), null);
  assert.equal($('#toast').textContent, 'ウィンドウを閉じてから検索してください。');
  $('[data-dlg="cancel"]').click();
  await tick();
  key('k', { ctrlKey: true });
  type('顧客');
  key('k', { ctrlKey: true });
  assert.equal(app.document.activeElement, $('#gs-input'));
  assert.deepEqual([$('#gs-input').selectionStart, $('#gs-input').selectionEnd], [0, 2]);
});

test('開いている間に AI が変更しても断らず、結果を新しい中身で並べ直す', async (t) => {
  const { T, key, type, groups } = await boot(t);
  key('k', { ctrlKey: true });
  type('電話');
  assert.deepEqual(groups(), []);
  const r = plain(await T.aiDispatch('edit_items', { design: 'd1', ops: [{ op: 'add', name: '電話番号', type: 'text1' }] }, { session: 's', client: 'claude-code' }));
  assert.equal(r.ok, true, JSON.stringify(r.error));
  await tick(); await tick();
  assert.deepEqual(groups()[0][1], ['項目 電話番号｜画面に置いていません']);
});

test('前の版を見ている間も使える。命令は runCommand で受ける', async (t) => {
  const { T, $, key, type } = await boot(t);
  T.actions.addRevision('d1', { version: '第1版', note: '' });
  T.startViewRevision(T.currentDesign().revisions.at(-1).id);
  T.runCommand('globalSearch');
  type('一覧へ戻る');
  key('Enter');
  await tick();
  assert.equal(T.store.isViewing, true);
  assert.equal(T.ui.partId, 'l1');
  assert.equal($('#gs-input'), null);
});

test('出力した HTML では、開いている画面設計の中だけを検索する', async (t) => {
  const out = [];
  const a = await boot(t, { exportAPI: { saveHtml: async (p) => { out.push(p); return { ok: true, path: 'a.html' }; } } });
  const done = a.T.openExportDialog('d1');
  await tick();
  a.$('[data-xkind="html"]').click();
  a.$('[data-dlg="ok"]').click();
  await tick();
  await done;
  const v = await boot(t, { html: out.pop().html, url: 'https://localhost/vendor/a.html', open: null });
  v.key('k', { ctrlKey: true });
  v.type('顧客');
  assert.deepEqual(v.groups().map(([h, r]) => [h, r.length]), [['この画面設計（顧客管理）', 4]]);
  v.key('Enter');
  await tick();
  assert.equal(v.T.ui.view, 'editor');
});

test('画面設計が 100 個ある時も、目録の作成と 1 回の検索が引っかからない', async (t) => {
  const st = sampleState();
  for (let i = 0; i < 100; i += 1) {
    const items = Array.from({ length: 30 }, (_, k) => item(`x${i}-${k}`, `項目${i}の${k}番`, 'text1'));
    st.designs.push(design(`z${i}`, `業務アプリ ${i}`, 'kintone', {
      items, screens: Array.from({ length: 6 }, (_, s) => screen(`z${i}s${s}`, `画面 ${s}`, items.slice(0, 20).map((it, k) => ipart(`z${i}s${s}p${k}`, 32, 64 + k * 80, k + 1, it.id)).concat(button(`z${i}s${s}b`, `登録する ${s}`)))),
    }));
  }
  const { T, key, type, $$ } = await boot(t, { state: st });
  const ms = (fn) => { const t0 = performance.now(); fn(); return performance.now() - t0; };
  const build = ms(() => T.searchIndexOf(T.store.state, 'd1'));
  const index = T.searchIndexOf(T.store.state, 'd1');
  const hit = ms(() => T.searchHitsOf(index, '項目'));
  t.diagnostic(`行 ${index.length} 件・目録の作成 ${build.toFixed(1)} ms・検索 ${hit.toFixed(1)} ms`);
  assert.ok(index.length > 4000);
  assert.ok(build < 1500, `目録の作成 ${build}`);
  assert.ok(hit < 200, `検索 ${hit}`);
  key('k', { ctrlKey: true });
  type('項目');
  assert.ok($$('.gs-row').length <= 90, '表示する行は、組ごとに上限がある');
  assert.match($$('.gs-more').at(-1).textContent, /^ほか [\d,]+ 件あります。文字を追加して絞り込んでください。$/);
});

// ── 監査の指摘（段階 4）──
test('空白で区切った語を全部含む行を表示する。空白を除いてつなげた語との一致も残す', async (t) => {
  const { key, type, groups } = await boot(t);
  key('k', { ctrlKey: true });
  const names = () => groups().flatMap(([, r]) => r);
  type('登録 顧客');
  assert.ok(names().includes('ボタン 顧客を登録する｜新規登録'), JSON.stringify(names()));
  type('顧客　コード');
  assert.equal(names()[0], '項目 顧客コード｜新規登録', 'つなげた語と一致する行を先に並べる');
  type('受注管理 顧客名');
  assert.deepEqual(names(), ['項目 顧客名｜営業管理システム › 受注管理 ＞ 画面に置いていません'], '画面設計と画面の名前も、語の照合に使う');
  type('受注管理 新規登録');
  assert.deepEqual(names(), [], '名前に 1 語も含まない行は表示しない');
});

test('開いている画面設計がない画面では、結果の見出しを「画面設計」にする', async (t) => {
  const { T, key, type, groups } = await boot(t, { open: null });
  key('k', { ctrlKey: true });
  type('顧客');
  assert.deepEqual(groups().map(([h]) => h), ['システム・アプリ・業務フロー図', '画面設計']);
  key('Escape');
  await tick();
  T.openSystem('y1');
  T.actions.updateSystem('y1', { name: '営業管理' });
  key('k', { ctrlKey: true });
  type('顧客');
  assert.deepEqual(groups().map(([h]) => h), ['システム・アプリ・業務フロー図（開くと、元に戻す履歴は消えます）', '画面設計（開くと、元に戻す履歴は消えます）'], '元に戻せる変更がある時だけ、消えることを書く');
});
