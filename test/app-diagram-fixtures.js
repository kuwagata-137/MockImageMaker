'use strict';
// アプリ画面遷移図とアプリ関連図（v2.0.0 #v2-3）のテストで使う見本。架空の業務（アプリ「顧客管理」）だけを使う。
// アプリ「顧客管理」に、画面設計 顧客・商談・問い合わせ・作業指示（この並び）と、ごみ箱へ移した画面設計 旧顧客を入れる。
// 画面設計 ナレッジは、別のアプリ「ナレッジ管理」に入れる（このアプリに入っていない画面設計）。
// 移動先: 画面設計の中の行き来・画面設計をまたぐ移動先（顧客 ⇔ 問い合わせ・商談、問い合わせ ⇔ 作業指示）・このアプリに入っていない画面設計の画面への移動先
// （問い合わせの詳細 → ナレッジのホーム）・ごみ箱の画面設計との移動先（顧客の一覧 ⇔ 旧顧客の一覧。描かない）。
// 関連: 商談と問い合わせは顧客をルックアップし、問い合わせはナレッジをルックアップし、顧客は一覧にないデータベース「担当者マスタ」をルックアップする

const { bootApp } = require('./harness');

const STORAGE_KEY = 'mockimagemaker.v1';
const EMPTY = { schemaVersion: 4, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] };
const plain = (v) => JSON.parse(JSON.stringify(v));

// 見本を組み立てる。api はテスト用の窓口（window.__test__）。撮影の道具（tools/shoot-app-diagrams.js）がページの中でも動かすので、この関数の外の名前は使わない。
// 戻り値 { app（アプリ「顧客管理」の id）, other（アプリ「ナレッジ管理」の id）, ids（画面設計の名前 → id） }
async function buildAppSample(api) {
  const call = async (tool, args) => {
    const r = JSON.parse(JSON.stringify(await api.aiDispatch(tool, args, { session: 's-app', client: 'claude-code' })));
    if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
    return r.result;
  };
  const btn = (label, to) => ({ type: 'button', label, style: 'normal', to });
  const link = (label, to) => ({ type: 'link', label, to });
  const design = async (name, screens) => {
    await call('create_design', { name, target: 'Salesforce' });
    await call('edit_screen', { design: name, ops: [{ op: 'update', screen: '画面 1', name: screens[0] }] });
    for (const s of screens.slice(1)) await call('add_screen', { design: name, name: s });
  };
  await design('顧客', ['顧客の一覧', '顧客の詳細']);
  await design('商談', ['ホーム', '商談のかんばん', '商談の詳細']);
  await design('問い合わせ', ['問い合わせの詳細', '無償修理の承認申請']);
  await design('作業指示', ['作業指示の一覧', '作業報告']);
  await design('ナレッジ', ['ホーム', 'AI のアシスタント']);
  await design('旧顧客', ['旧顧客の一覧']);
  const lay = (d, screen, parts) => call('layout_screen', { design: d, screen, layout: { columns: 2, rows: parts.map((p) => [p]) } });
  await lay('顧客', '顧客の一覧', [btn('顧客の詳細を開く', '顧客の詳細'), link('旧顧客を見る', { design: '旧顧客', screen: '旧顧客の一覧' })]);
  await lay('顧客', '顧客の詳細', [btn('一覧へ戻る', '顧客の一覧'), link('問い合わせを開く', { design: '問い合わせ', screen: '問い合わせの詳細' }),
    link('商談を開く', { design: '商談', screen: '商談の詳細' })]);
  await lay('商談', 'ホーム', [btn('商談のかんばんを開く', '商談のかんばん')]);
  await lay('商談', '商談のかんばん', [btn('新規', '商談の詳細')]);
  await lay('商談', '商談の詳細', [btn('削除', '商談のかんばん'), link('顧客を開く', { design: '顧客', screen: '顧客の詳細' })]);
  await lay('問い合わせ', '問い合わせの詳細', [btn('無償修理の承認を申請する', '無償修理の承認申請'), btn('作業指示を出す', { design: '作業指示', screen: '作業指示の一覧' }),
    link('ナレッジを探す', { design: 'ナレッジ', screen: 'ホーム' })]);
  await lay('問い合わせ', '無償修理の承認申請', [btn('キャンセル', '問い合わせの詳細')]);
  await lay('作業指示', '作業指示の一覧', [btn('作業報告を書く', '作業報告'), link('問い合わせる', { design: '問い合わせ', screen: '問い合わせの詳細' })]);
  await lay('作業指示', '作業報告', [btn('キャンセル', '作業指示の一覧')]);
  await lay('ナレッジ', 'ホーム', [btn('AI に質問する', 'AI のアシスタント')]);
  await lay('旧顧客', '旧顧客の一覧', [btn('顧客の一覧へ', { design: '顧客', screen: '顧客の一覧' })]);
  // 関連図: ルックアップ
  await call('edit_items', { design: '顧客', ops: [{ op: 'add', name: '顧客名', type: 'text1' }, { op: 'add', name: '担当者', type: 'text1' }] });
  await call('edit_items', { design: '顧客', ops: [{ op: 'lookup', item: '担当者', lookup: { design: '担当者マスタ', key: '担当者名', copies: [] } }] });
  await call('edit_items', { design: 'ナレッジ', ops: [{ op: 'add', name: 'ナレッジ番号', type: 'text1' }] });
  for (const d of ['商談', '問い合わせ']) {
    await call('edit_items', { design: d, ops: [{ op: 'add', name: '顧客', type: 'text1' }] });
    await call('edit_items', { design: d, ops: [{ op: 'lookup', item: '顧客', lookup: { design: '顧客', key: '顧客名', copies: [] } }] });
  }
  await call('edit_items', { design: '問い合わせ', ops: [{ op: 'add', name: '参考のナレッジ', type: 'text1' }] });
  await call('edit_items', { design: '問い合わせ', ops: [{ op: 'lookup', item: '参考のナレッジ', lookup: { design: 'ナレッジ', key: 'ナレッジ番号', copies: [] } }] });
  // アプリ
  const a = api.actions;
  const id = (n) => api.store.state.designs.find((d) => d.name === n).id;
  const app = a.createSystem({ name: '顧客管理', target: 'Salesforce' });
  for (const n of ['顧客', '商談', '問い合わせ', '作業指示', '旧顧客']) a.addDesignToSystem(app, id(n));
  const other = a.createSystem({ name: 'ナレッジ管理', target: 'Salesforce' });
  a.addDesignToSystem(other, id('ナレッジ'));
  a.trashDesign(id('旧顧客'));
  return { app, other, ids: Object.fromEntries(api.store.state.designs.map((d) => [d.name, d.id])) };
}

// 見本を入れた状態でアプリを起動する。exportAPI は出力の窓口の身代わり（デスクトップ版のとき）。
// 戻り値 { app, api, sys（アプリ「顧客管理」を返す関数）, sysId, otherId, id（画面設計の名前 → id）, call }
async function bootAppSample(t, { exportAPI = null } = {}) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(EMPTY) }, exportAPI });
  t.after(() => app.close());
  const api = await app.api();
  const r = await buildAppSample(api);
  const call = async (tool, args) => plain(await api.aiDispatch(tool, args, { session: 's-app', client: 'claude-code' }));
  return { app, api, sysId: r.app, otherId: r.other, sys: () => api.findSystem(api.store.state, r.app), id: (n) => r.ids[n], call };
}

module.exports = { STORAGE_KEY, EMPTY, plain, buildAppSample, bootAppSample };
