'use strict';
// v2.3.1 の C6: ページ送りの「1 ページの件数」「サンプルの総件数」に、負の数・小数・極端に大きい数・数でない文字を保存しない。
// 検査は、変更を受ける側（actions.updatePart と、AI の書くツールの設定の検査 aiProps）に置き、人と AI で同じにする。
// 人の操作では、元の値のままにして通知する。AI のツールでは、誤りとして返す。今ある保存データの値は書き換えない。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const BAD = ['-5', '1.5', '1e308', '12345678901234567890', '1000001', 'abc', '', ' ', '1,000'];

async function boot(t, opts = {}) {
  const app = bootApp(opts);
  t.after(() => app.close());
  const api = await app.api();
  const $ = (sel) => app.document.querySelector(sel);
  const id = api.actions.createDesign('顧客管理', 'kintone');
  api.openDesign(id);
  const sid = api.currentScreen().id;
  const pid = api.actions.addPart(id, sid, 'pager', { x: 40, y: 80 });
  api.selectPart(pid);
  const props = () => plain(api.currentScreen().parts.find((p) => p.id === pid).props);
  const toast = () => { const el = $('#toast'); return el.hidden ? '' : el.textContent; };
  const hideToast = () => { $('#toast').hidden = true; };
  // 右のパネルの欄に入力して、欄を離れる
  const set = (key, value) => {
    const el = $(`#side-settings [data-pf="props.${key}"]`);
    el.focus();
    el.value = value;
    el.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    el.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    return el;
  };
  const text = () => $('#stage .ppager').textContent;
  const call = async (tool, args = {}) => plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
  return { app, api, $, id, sid, pid, props, toast, hideToast, set, text, call };
}

test('人の操作: 1 ページの件数に、1〜1,000,000 の整数でない値を入力すると、保存せずに元の値に戻して通知する', async (t) => {
  const { api, props, toast, hideToast, set, text } = await boot(t);
  assert.deepEqual([props().perPage, props().total], ['20', '200']);
  for (const v of BAD) {
    hideToast();
    const undo = api.store.undoStack.length;
    const el = set('perPage', v);
    assert.equal(props().perPage, '20', `「${v}」を保存しない`);
    assert.equal(el.value, '20', `「${v}」: 欄も元の値に戻す`);
    assert.equal(toast(), '1 ページの件数には、1〜1,000,000 の整数を入力します。元の値（20）に戻しました。', `「${v}」の通知`);
    assert.equal(api.store.undoStack.length, undo, `「${v}」: 元に戻すの履歴を追加しない`);
  }
  assert.match(text(), /200 件中 1〜20 件/);
});

test('人の操作: サンプルの総件数は、0〜1,000,000 の整数（0 は「0 件」の表示に使う）', async (t) => {
  const { props, toast, hideToast, set, text } = await boot(t);
  for (const v of BAD.filter((x) => x !== '1000001').concat('1000001', '-1')) {
    hideToast();
    const el = set('total', v);
    assert.equal(props().total, '200', `「${v}」を保存しない`);
    assert.equal(el.value, '200');
    assert.equal(toast(), 'サンプルの総件数には、0〜1,000,000 の整数を入力します。元の値（200）に戻しました。');
  }
  hideToast();
  set('total', '0');
  assert.equal(props().total, '0');
  assert.equal(toast(), '');
  assert.equal(text().includes('0 件'), true);
});

test('人の操作: 正しい値は保存する。先頭の 0 は取り、欄も直した値にする', async (t) => {
  const { props, toast, set, text } = await boot(t);
  assert.equal(set('perPage', '50').value, '50');
  assert.equal(props().perPage, '50');
  set('perPage', '1000000');
  assert.equal(props().perPage, '1000000');
  assert.equal(set('total', '0500').value, '500', '欄も、直した値にする');
  assert.equal(props().total, '500');
  set('perPage', '25');
  assert.equal(toast(), '');
  assert.match(text(), /500 件中 1〜25 件/);
});

test('actions.updatePart: 全角の数字と前後の空白は、半角の整数の文字に直して保存する', async (t) => {
  const { api, id, sid, pid, props, toast } = await boot(t);
  api.actions.updatePart(id, sid, pid, { props: { perPage: ' １００ ', total: '３０００' } });
  assert.deepEqual([props().perPage, props().total], ['100', '3000']);
  assert.equal(toast(), '');
});

test('actions.updatePart: 誤りのある件数だけを保存せず、同じ変更のほかの設定は保存する', async (t) => {
  const { api, id, sid, pid, props, toast } = await boot(t);
  api.actions.updatePart(id, sid, pid, { props: { perPage: '-5', total: '300', showCount: false } });
  assert.deepEqual(props(), { perPage: '20', total: '300', showCount: false });
  assert.match(toast(), /^1 ページの件数には、/);
});

test('AI のツール edit_parts: 誤りのある件数は、誤りとして返し、何も変更しない', async (t) => {
  const { sid, pid, props, call } = await boot(t);
  for (const [key, v] of [['perPage', '-5'], ['perPage', 1.5], ['perPage', '1e308'], ['perPage', 0], ['total', '12345678901234567890'], ['total', -1], ['total', '']]) {
    const r = await call('edit_parts', { design: '顧客管理', screen: sid, ops: [{ op: 'update', part: pid, props: { [key]: v, showCount: false } }] });
    assert.equal(r.ok, false, `${key} = ${JSON.stringify(v)}`);
    assert.equal(r.error.code, 'bad_request');
    assert.match(r.error.message, key === 'perPage' ? /「perPage」（1 ページの件数）には、1〜1,000,000 の整数を書いてください/ : /「total」（サンプルの総件数）には、0〜1,000,000 の整数を書いてください/);
    assert.deepEqual(props(), { perPage: '20', total: '200', showCount: true }, 'ほかの設定も変更しない');
  }
});

test('AI のツール: 正しい件数は保存する（数で書いても、文字で保存する）。layout_screen で追加する時も同じ検査をする', async (t) => {
  const { api, sid, pid, props, call } = await boot(t);
  const r = await call('edit_parts', { design: '顧客管理', screen: sid, ops: [{ op: 'update', part: pid, props: { perPage: 50, total: '0' } }] });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual([props().perPage, props().total], ['50', '0']);
  const bad = await call('layout_screen', { design: '顧客管理', screen: sid, layout: { rows: [[{ type: 'pager', props: { perPage: '-5' } }]] } });
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /「perPage」/);
  const good = await call('layout_screen', { design: '顧客管理', screen: sid, layout: { rows: [[{ type: 'pager', props: { perPage: '10', total: '35' } }]] } });
  assert.equal(good.ok, true, JSON.stringify(good.error));
  const added = api.currentScreen().parts.filter((p) => p.type === 'pager').pop();
  assert.deepEqual([added.props.perPage, added.props.total], ['10', '35']);
});

test('今ある保存データの値は書き換えない。前の版で保存した範囲の外の値でも、画面を描ける', async (t) => {
  const { api, id, pid, props, text } = await boot(t);
  const odd = [['-5', '200'], ['1.5', '200'], ['1e308', '1e308'], ['12345678901234567890', '5'], ['', ''], ['abc', 'xyz']];
  for (const [perPage, total] of odd) {
    // 前の版で保存したデータの形にする（検査を通らない経路）
    api.store.commit((s) => { Object.assign(s.designs.find((d) => d.id === id).screens[0].parts.find((p) => p.id === pid).props, { perPage, total }); });
    assert.deepEqual([props().perPage, props().total], [perPage, total], '値は書き換えない');
    assert.ok(text().length > 0, `perPage ${perPage}・total ${total} でも描ける`);
  }
  // 保存したデータを読み込み直しても、値は書き換えない
  const again = bootApp({ localStorage: { [api.STORAGE_KEY]: JSON.stringify(plain(api.store.state)) } });
  t.after(() => again.close());
  const api2 = await again.api();
  const p = api2.store.state.designs[0].screens[0].parts.find((x) => x.id === pid);
  assert.deepEqual(plain([p.props.perPage, p.props.total]), ['abc', 'xyz']);
});

test('元の値が空の古いデータで、範囲の外の値を入力した時の通知は「元の値に戻しました。」にする（括弧の中が空の文にしない）', async (t) => {
  const { api, id, pid, props, toast, set } = await boot(t);
  api.store.commit((s) => { Object.assign(s.designs.find((d) => d.id === id).screens[0].parts.find((p) => p.id === pid).props, { perPage: '', total: '' }); });
  api.selectPart(pid);
  set('perPage', '-5');
  assert.equal(toast(), '1 ページの件数には、1〜1,000,000 の整数を入力します。元の値に戻しました。');
  assert.equal(props().perPage, '', '値は書き換えない');
  set('total', '1.5');
  assert.equal(toast(), 'サンプルの総件数には、0〜1,000,000 の整数を入力します。元の値に戻しました。');
});
