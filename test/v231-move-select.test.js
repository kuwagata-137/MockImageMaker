'use strict';
// v2.3.1 の B3・C5（質問 q223 の答え「案A 画面を直接並べる」）: 右のパネルの［移動先］の選択欄に、この画面設計の画面を番号付きで直接並べる。
// 「ほかの画面設計の画面…」を選んだ時だけ、今までの 2 つの選択欄（画面設計・画面）を表示する。条件別移動先・行移動先・タブ移動先・タイル移動先・
// 実行後移動先・列ボタンの移動先も同じ形。保存データの形（props.to・designId・screenId、移り先 { designId, screenId }）は変えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const plain = (v) => JSON.parse(JSON.stringify(v));
function setValue(el, value) {
  assert.ok(el, '欄がある');
  el.value = value;
  assert.equal(el.value, value, `選択肢 ${value} がある`);
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
}

// 顧客管理（一覧・入力・詳細の 3 画面）と経費精算（精算の入力・精算の一覧）を作り、顧客管理の一覧を開いた状態で起動する
async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const A = api.actions.createDesign('顧客管理', 'kintone');
  const d = (id) => api.store.state.designs.find((x) => x.id === id);
  const s1 = d(A).screens[0].id;
  api.actions.updateScreen(A, s1, { name: '一覧' });
  const s2 = api.actions.addScreen(A, 'blank', s1);
  api.actions.updateScreen(A, s2, { name: '入力' });
  const s3 = api.actions.addScreen(A, 'blank', s2);
  api.actions.updateScreen(A, s3, { name: '詳細' });
  const B = api.actions.createDesign('経費精算', 'kintone');
  const b1 = d(B).screens[0].id;
  api.actions.updateScreen(B, b1, { name: '精算の入力' });
  const b2 = api.actions.addScreen(B, 'blank', b1);
  api.actions.updateScreen(B, b2, { name: '精算の一覧' });
  api.openDesign(A);
  api.openScreen(s1);
  const side = (sel) => app.document.querySelector('#side-settings ' + sel);
  const sides = (sel) => [...app.document.querySelectorAll('#side-settings ' + sel)];
  const add = (type) => {
    click(app.document.querySelector(`.pal-btn[data-type="${type}"]`));
    const parts = api.currentScreen().parts;
    return parts[parts.length - 1].id;
  };
  const props = (pid, sid = s1) => plain(d(A).screens.find((s) => s.id === sid).parts.find((p) => p.id === pid).props);
  // 選択欄の選択肢の文字（組の見出しは［］で囲む）
  const opts = (sel) => [...side(sel).children].flatMap((c) => (c.tagName === 'OPTGROUP' ? [`［${c.label}］`, ...[...c.children].map((o) => o.textContent)] : [c.textContent]));
  const shown = (sel) => { const el = side(sel); return el.options[el.selectedIndex].textContent; };
  const undoCount = () => api.store.undoStack.length;
  return { app, api, A, B, s1, s2, s3, b1, b2, d, side, sides, add, props, opts, shown, undoCount };
}
const TO = '[data-pf="props.to"]';

test('ボタンの［移動先］: この画面設計の画面を番号付きで並べ、1 回選ぶと移動先が設定される（選択欄は 1 つ）', async (t) => {
  const { s2, side, add, props, opts, shown, undoCount } = await boot(t);
  const b = add('button');
  assert.deepEqual(opts(TO), ['（なし）', '［この画面設計（顧客管理）の画面］', '2 入力', '3 詳細', '前の画面に戻る', 'ほかの画面設計の画面…', 'URL を書く'], '開いている画面（1 一覧）は並べない');
  assert.equal(side('[data-pf="props.designId"]'), null);
  assert.equal(side('[data-pf="props.screenId"]'), null);
  const n = undoCount();
  setValue(side(TO), `screen:${s2}`);
  assert.deepEqual([props(b).to, props(b).designId, props(b).screenId], ['screen', '', s2]);
  assert.equal(undoCount(), n + 1, '1 回の変更');
  assert.equal(shown(TO), '2 入力');
  assert.equal(side('[data-pf="props.designId"]'), null, '下の 2 つの選択欄は表示しない');
  setValue(side(TO), '');
  assert.equal(props(b).to, '');
});

test('ボタンの［移動先］: 「ほかの画面設計の画面…」を選んだ時だけ、画面設計と画面の 2 つの選択欄を表示する', async (t) => {
  const { B, b2, s3, side, add, props, opts, shown } = await boot(t);
  const b = add('button');
  setValue(side(TO), `screen:${s3}`);
  setValue(side(TO), 'screen');
  assert.deepEqual([props(b).to, props(b).designId, props(b).screenId], ['screen', '', ''], 'この画面設計の画面は外す');
  assert.equal(shown(TO), 'ほかの画面設計の画面…');
  assert.deepEqual(opts('[data-pf="props.designId"]'), ['この画面設計（顧客管理）', '経費精算']);
  setValue(side('[data-pf="props.designId"]'), B);
  assert.deepEqual(opts('[data-pf="props.screenId"]'), ['（選んでください）', '1 精算の入力', '2 精算の一覧']);
  setValue(side('[data-pf="props.screenId"]'), b2);
  assert.deepEqual([props(b).to, props(b).designId, props(b).screenId], ['screen', B, b2]);
  assert.equal(shown(TO), 'ほかの画面設計の画面…');
  assert.equal(shown('[data-pf="props.screenId"]'), '2 精算の一覧');
  // 下の選択欄で、この画面設計の画面を選ぶと、上の選択欄 1 つに戻る
  setValue(side('[data-pf="props.designId"]'), '');
  setValue(side('[data-pf="props.screenId"]'), s3);
  assert.deepEqual([props(b).to, props(b).designId, props(b).screenId], ['screen', '', s3]);
  assert.equal(shown(TO), '3 詳細');
  assert.equal(side('[data-pf="props.designId"]'), null);
});

test('同じ名前の画面は、番号で区別できる（C5）。削除された画面を指す移動先は「（ない画面）」と表示する', async (t) => {
  const { api, A, s1, s3, side, add, opts, shown } = await boot(t);
  api.actions.updateScreen(A, s3, { name: '入力' });
  const b = add('button');
  assert.deepEqual(opts(TO).slice(2, 4), ['2 入力', '3 入力']);
  api.actions.updatePart(A, s1, b, { props: { to: 'screen', designId: '', screenId: 's-gone' } });
  assert.equal(shown(TO), '（ない画面）');
  assert.equal(side('[data-pf="props.screenId"]'), null);
  assert.deepEqual(opts(TO).slice(1, 5), ['［この画面設計（顧客管理）の画面］', '2 入力', '3 入力', '（ない画面）']);
});

test('条件別移動先・タブ移動先・行移動先: 選択欄は 1 つで、この画面設計の画面を番号付きで並べる。「ほかの画面設計の画面…」で 2 つの選択欄を表示する', async (t) => {
  const { app, api, A, B, b1, s2, s3, side, sides, add, props, opts, shown, undoCount } = await boot(t);
  const b = add('button');
  click(side('[data-action="mt-route-add"]'));
  const R = '[data-mt="route"][data-i="0"]';
  assert.deepEqual(sides(`${R}[data-f]`).map((e) => e.dataset.f), ['when', 'screen'], '選択欄は 1 つ');
  assert.deepEqual(opts(`${R}[data-f="screen"]`), ['（なし）', '［この画面設計（顧客管理）の画面］', '1 一覧', '2 入力', '3 詳細', 'ほかの画面設計の画面…']);
  setValue(side(`${R}[data-f="screen"]`), s2);
  assert.deepEqual(props(b).routes, [{ when: '', designId: '', screenId: s2 }]);
  assert.equal(shown(`${R}[data-f="screen"]`), '2 入力');
  // 「ほかの画面設計の画面…」を選んだ直後は保存せず、その場で 2 つの選択欄を表示する
  const n = undoCount();
  side(`${R}[data-f="screen"]`).focus();
  setValue(side(`${R}[data-f="screen"]`), '__other__');
  assert.equal(undoCount(), n, '保存しない');
  assert.deepEqual(sides(`${R}[data-f]`).map((e) => e.dataset.f), ['when', 'to', 'design', 'screen']);
  assert.equal(app.document.activeElement, side(`${R}[data-f="to"]`), 'フォーカスは上の選択欄に残る');
  assert.equal(shown(`${R}[data-f="to"]`), 'ほかの画面設計の画面…');
  assert.deepEqual(opts(`${R}[data-f="design"]`), ['この画面設計（顧客管理）', '経費精算']);
  setValue(side(`${R}[data-f="design"]`), B);
  assert.deepEqual(props(b).routes, [{ when: '', designId: B, screenId: '' }]);
  assert.deepEqual(opts(`${R}[data-f="screen"]`), ['（なし）', '1 精算の入力', '2 精算の一覧']);
  setValue(side(`${R}[data-f="screen"]`), b1);
  assert.deepEqual(props(b).routes, [{ when: '', designId: B, screenId: b1 }]);
  assert.equal(shown(`${R}[data-f="to"]`), 'ほかの画面設計の画面…');
  // 「ほかの画面設計の画面…」を選んだ直後に、上の選択欄で元の画面を選び直すと、保存せずに選択欄 1 つに戻る
  setValue(side(`${R}[data-f="to"]`), '__other__');
  setValue(side(`${R}[data-f="to"]`), '');
  setValue(side(`${R}[data-f="screen"]`), s2);
  setValue(side(`${R}[data-f="screen"]`), '__other__');
  const m = undoCount();
  setValue(side(`${R}[data-f="to"]`), s2);
  assert.equal(undoCount(), m);
  assert.deepEqual(sides(`${R}[data-f]`).map((e) => e.dataset.f), ['when', 'screen']);
  assert.equal(shown(`${R}[data-f="screen"]`), '2 入力');
  // 上の選択欄で、この画面設計の画面を選び直すと、選択欄 1 つに戻る
  setValue(side(`${R}[data-f="screen"]`), '__other__');
  setValue(side(`${R}[data-f="design"]`), B);
  setValue(side(`${R}[data-f="screen"]`), b1);
  setValue(side(`${R}[data-f="to"]`), s3);
  assert.deepEqual(props(b).routes, [{ when: '', designId: '', screenId: s3 }]);
  assert.deepEqual(sides(`${R}[data-f]`).map((e) => e.dataset.f), ['when', 'screen']);

  // タブ移動先
  const tabs = add('tabs');
  const T0 = '[data-mt="tab"][data-i="0"]';
  assert.deepEqual(sides(T0).map((e) => e.dataset.f), ['screen']);
  setValue(side(`${T0}[data-f="screen"]`), s3);
  assert.deepEqual(props(tabs).tabTargets[0], { designId: '', screenId: s3 });
  setValue(side(`${T0}[data-f="screen"]`), '');
  assert.deepEqual(props(tabs).tabTargets, []);

  // 表の行移動先（前の画面に戻るは、同じ選択欄に並べる）
  const ls = api.actions.addScreen(A, 'list', s3);
  api.openScreen(ls);
  const table = api.currentScreen().parts.find((p) => p.type === 'table' && p.tableKind === 'records').id;
  api.selectPart(table);
  const ROW = '[data-mt="row"]';
  assert.deepEqual(opts(`${ROW}[data-f="screen"]`), ['（なし）', '［この画面設計（顧客管理）の画面］', '1 一覧', '2 入力', '3 詳細', '4 一覧 2', '前の画面に戻る', 'ほかの画面設計の画面…']);
  setValue(side(`${ROW}[data-f="screen"]`), '__back__');
  assert.deepEqual(props(table, ls).rowTo, { designId: '', screenId: '', back: true });
  assert.equal(shown(`${ROW}[data-f="screen"]`), '前の画面に戻る');
  assert.deepEqual(sides(ROW).map((e) => e.dataset.f), ['screen']);
  // 「ほかの画面設計の画面…」を選んだ後も、「前の画面に戻る」を選べる
  setValue(side(`${ROW}[data-f="screen"]`), '__other__');
  assert.ok(opts(`${ROW}[data-f="to"]`).includes('前の画面に戻る'));
  setValue(side(`${ROW}[data-f="to"]`), '__back__');
  assert.deepEqual(sides(ROW).map((e) => e.dataset.f), ['screen']);
  assert.equal(shown(`${ROW}[data-f="screen"]`), '前の画面に戻る');
  setValue(side(`${ROW}[data-f="screen"]`), s3);
  assert.deepEqual(props(table, ls).rowTo, { designId: '', screenId: s3 });
});

test('今ある画面設計: ほかの画面設計の画面を指す条件別移動先を開くと、2 つの選択欄に正しい選択肢を表示する', async (t) => {
  const { api, A, B, b2, s1, side, sides, add, shown } = await boot(t);
  const b = add('button');
  api.actions.updatePart(A, s1, b, { props: { routes: [{ when: '法人', designId: B, screenId: b2 }, { when: '個人', designId: '', screenId: 's-gone' }] } });
  assert.deepEqual(sides('[data-mt="route"][data-i="0"][data-f]').map((e) => e.dataset.f), ['when', 'to', 'design', 'screen']);
  assert.deepEqual(['to', 'design', 'screen'].map((f) => shown(`[data-mt="route"][data-i="0"][data-f="${f}"]`)), ['ほかの画面設計の画面…', '経費精算', '2 精算の一覧']);
  assert.deepEqual(sides('[data-mt="route"][data-i="1"][data-f]').map((e) => e.dataset.f), ['when', 'screen']);
  assert.equal(shown('[data-mt="route"][data-i="1"][data-f="screen"]'), '（ない画面）');
  assert.ok(side('[data-mt="route"][data-i="0"][data-f="design"]').dataset.pair);
});

// 段階監査の指摘: 移動先の画面を削除すると、to: 'screen' が残り、画面の id だけが空になる（前からの動作）。この時に「ほかの画面設計の画面…」と表示すると、
// ほかの画面設計を選んだように読める。画面を選んでいないことが分かる表示にする。利用者が「ほかの画面設計の画面…」を選んだ直後は、2 つの選択欄を表示する
test('移動先の画面を削除した後は、「（画面を選んでください）」と表示し、2 つの選択欄は表示しない。選び直すと、1 回で設定される', async (t) => {
  const { api, A, s2, s3, side, add, props, opts, shown } = await boot(t);
  const b = add('button');
  setValue(side(TO), `screen:${s3}`);
  api.actions.deleteScreen(A, s3);
  api.selectPart(b);
  assert.deepEqual([props(b).to, props(b).designId, props(b).screenId], ['screen', '', ''], '削除した後の形（保存データの動作は変えない）');
  assert.equal(shown(TO), '（画面を選んでください）');
  assert.deepEqual(opts(TO), ['（画面を選んでください）', '（なし）', '［この画面設計（顧客管理）の画面］', '2 入力', '前の画面に戻る', 'ほかの画面設計の画面…', 'URL を書く']);
  assert.equal(side('[data-pf="props.designId"]'), null);
  assert.equal(side('[data-pf="props.screenId"]'), null);
  setValue(side(TO), `screen:${s2}`);
  assert.deepEqual([props(b).to, props(b).designId, props(b).screenId], ['screen', '', s2]);
  assert.equal(shown(TO), '2 入力');
  assert.ok(!opts(TO).includes('（画面を選んでください）'), '画面を選んだ後は、並べない');
  // 利用者が「ほかの画面設計の画面…」を選んだ直後は、今までどおり 2 つの選択欄を表示する
  setValue(side(TO), 'screen');
  assert.equal(shown(TO), 'ほかの画面設計の画面…');
  assert.ok(side('[data-pf="props.designId"]') && side('[data-pf="props.screenId"]'));
  // ほかのアイテムを選んで戻っても、この画面設計を開いている間は、選んだ表示のまま
  const c = add('button');
  assert.equal(shown(TO), '（なし）');
  api.selectPart(b);
  assert.equal(shown(TO), 'ほかの画面設計の画面…');
  void c;
});
