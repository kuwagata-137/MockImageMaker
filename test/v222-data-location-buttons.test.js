'use strict';
// ウィンドウ「データの保存先」の 3 つのボタン（v2.2.2 のフォルダ作成ルールの見直し。質問 q219）の試験。
// main の窓口（preload.js の dataLocationAPI）は身代わり。保存先と画面設計は架空のものだけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, createMainStorage } = require('./harness');

const tick = () => new Promise((r) => setTimeout(r, 30));
const plain = (v) => JSON.parse(JSON.stringify(v));
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const SHARE = '\\\\server\\share\\共有データ';
const DIR = `${SHARE}\\データ\\モックイメージメーカー`;
const AI = { dir: `${DIR}\\AI の出力`, files: 300, bytes: 1.2 * 1024 ** 3, custom: false, unreachable: false, loose: 298 };
const INFO = {
  ok: true, dir: DIR, isDefault: false, defaultDir: `${SHARE}\\既定`, network: true, designsBytes: 1024, materials: { files: 1, bytes: 1024 },
  total: { files: 305, bytes: 1.3 * 1024 ** 3 }, ai: AI, aiLeft: null, up: { show: true, ok: true, reason: '', target: `${SHARE}\\データ` },
};
const PLAN = {
  ok: true, root: AI.dir,
  folders: [
    { folder: 'kintone_営業アプリ', files: [{ from: '商談.html', to: 'kintone_営業アプリ\\旧版\\商談_20261201-100000.html', latest: false }, { from: '商談 (2).html', to: 'kintone_営業アプリ\\商談.html', latest: true }] },
    { folder: 'Salesforce_システム全体', files: [{ from: 'Salesforce_操作確認.html', to: 'Salesforce_システム全体\\Salesforce_操作確認.html', latest: true }] },
  ],
  left: [{ name: '<メモ>.txt', reason: '判別できません' }],
};
const CALLS = ['choose', 'apply', 'moveUp', 'chooseAi', 'applyAi', 'organizePlan', 'organize', 'moveAi'];

async function boot(over = {}) {
  const calls = [];
  const api = { info: async () => over.info || INFO, onProgress: (cb) => { api.cb = cb; } };
  CALLS.forEach((name) => {
    api[name] = async (...args) => {
      calls.push([name, ...plain(args)]);
      if (over.during) over.during(name, api);
      return over[name] || { ok: true };
    };
  });
  const app = bootApp({ storage: createMainStorage(over.state), dataLocationAPI: api });
  const T = await app.api();
  const $ = (s) => app.document.querySelector(s);
  T.runCommand('dataLocation');
  await tick();
  return { app, T, $, api, calls, press: async (s) => { $(s).click(); await tick(); await tick(); }, modal: () => text($('#dialog-root .modal')) };
}
const buttons = ($) => [...$('#dialog-root .dl-buttons').querySelectorAll('button')].map(text);
const actions = ($) => [...$('#dialog-root .modal-actions').querySelectorAll('button')].map(text);

test('ボタンの並びと表示の条件: 1 段上へ移すボタンは、フォルダ名が「モックイメージメーカー」の時だけ。移せない時は、押せないようにして理由を表示する', async () => {
  const a = await boot();
  assert.deepEqual(buttons(a.$), ['保存先を変更する…', '既定の場所に戻す', '1 段上のフォルダへ移す…', '出力ファイルを整理する…']);
  a.app.close();
  const reason = '1 段上のフォルダに、モックイメージメーカーの物でないファイルかフォルダがあるため、移せません（別の業務.xlsx）。';
  const b = await boot({ info: { ...INFO, up: { show: true, ok: false, reason, target: 'x' }, ai: { ...AI, custom: true, loose: 0 } } });
  assert.equal(b.$('[data-dl-up]').disabled, true);
  assert.ok(b.modal().includes(reason));
  assert.equal(b.$('[data-dl-organize]').disabled, true, '直下にファイルがない時は、整理できない');
  assert.match(b.modal(), /「AI の出力」の直下にファイルがないため、［出力ファイルを整理する…］を押せません。/);
  assert.deepEqual(buttons(b.$).slice(3), ['AI の出力の保存先を既定に戻す…', '出力ファイルを整理する…']);
  assert.match(b.modal(), /AI の出力を、データの保存先と別のフォルダに保存しています。v2\.2\.3 から、AI の出力はデータの保存先の中に保存します。/);
  b.app.close();
  const c = await boot({ info: { ...INFO, up: { show: false, ok: false, reason: '', target: '' }, ai: { ...AI, custom: true, unreachable: true, files: 0, loose: 0 } } });
  assert.equal(c.$('[data-dl-up]'), null);
  assert.match(c.modal(), /AI の出力 ?接続できません/);
  assert.match(c.modal(), /AI の出力の保存先に接続できないため、［出力ファイルを整理する…］を押せません。/);
  c.app.close();
  const d = await boot({ info: { ...INFO, up: { show: false, ok: false, reason: '', target: '' }, ai: { ...AI, custom: true, unreachable: true, missing: true, files: 0, loose: 0 } } });
  assert.match(d.modal(), /AI の出力 ?見つかりません/);
  assert.match(d.modal(), /AI の出力の保存先が見つからないため、［出力ファイルを整理する…］を押せません。フォルダを移動したか削除した可能性があります。元の場所に戻すか、［AI の出力の保存先を既定に戻す…］で、データの保存先の中に戻してください。/);
  assert.doesNotMatch(d.modal(), /接続できない|接続できません/);
  d.app.close();
});

test('［1 段上のフォルダへ移す…］: ほかのパソコンの切り替えと、前のフォルダが残ることを書く。移している間は保存を止め、失敗したら戻す', async () => {
  let held = null;
  let a = null;
  const during = (name, api) => {
    if (name !== 'moveUp') return;
    api.cb({ done: 2, total: 5, bytes: 1024, totalBytes: 2048 });
    held = [a.T.store.blockReason, text(a.$('#dl-progress'))];
  };
  a = await boot({ moveUp: { ok: false, error: { message: '移せませんでした。' } }, during });
  await a.press('[data-dl-up]');
  assert.match(a.modal(), /^データを 1 段上のフォルダへ移す/);
  assert.ok(a.modal().includes(`${SHARE}\\データ`));
  assert.match(a.modal(), /前のフォルダ（.*モックイメージメーカー）は、削除せずに残します/);
  assert.match(a.modal(), /同じ保存先を使う全部のパソコンを v2\.2\.2 に更新し、保存先の切り替えが終わった後に、エクスプローラーで削除してください/);
  assert.match(a.modal(), /移す前に、同じ保存先を使う全部のパソコンのモックイメージメーカーを v2\.2\.2 に更新し、終了してください。/);
  assert.match(a.modal(), /この操作は、1 台のパソコンだけで行ってください。/);
  assert.doesNotMatch(a.modal(), /AI の出力の保存先を変更する/, 'v2.2.3 から、AI の出力の保存先を別に選ぶ案内を表示しない');
  assert.deepEqual(actions(a.$), ['移す', 'キャンセル']);
  await a.press('[data-dlg="ok"]');
  assert.deepEqual(a.calls, [['moveUp']]);
  assert.deepEqual(held, ['データの保存先を変更しています。', 'コピーしています… 2／5 件（1.0 KB／2.0 KB）']);
  assert.match(a.modal(), /移せませんでした。/);
  assert.equal(a.T.store.blockReason, null);
  a.app.close();
});

test('v2.2.3: AI の出力の保存先を別に選ぶボタンはない。別に選んだままの時は［AI の出力の保存先を既定に戻す…］で、データの保存先の中へ戻す', async () => {
  const a = await boot();
  assert.equal(a.$('[data-dl-ai="choose"]'), null);
  assert.equal(a.$('[data-dl-ai="default"]'), null, '別に選んでいない時は、既定に戻すボタンも表示しない');
  assert.doesNotMatch(a.modal(), /別に選べます/);
  a.app.close();
  const from = `${SHARE}\\別\\AI の出力`;
  const plan = { ok: true, target: AI.dir, isDefault: true, from, fromUnreachable: false, files: 300, bytes: AI.bytes, removesOld: false, network: true };
  let comparing = '';
  let b = null;
  const during = (name, api) => { if (name === 'applyAi') { api.cb({ comparing: true, done: 3, total: 9 }); comparing = text(b.$('#dl-progress')); } };
  b = await boot({ info: { ...INFO, ai: { ...AI, dir: from, custom: true } }, during, chooseAi: plan, applyAi: { ok: true, files: 0, skipped: 300, removed: false, target: AI.dir, from } });
  await b.press('[data-dl-ai="default"]');
  assert.match(b.modal(), /^AI の出力の保存先を既定に戻す/);
  assert.ok(b.modal().includes(AI.dir));
  assert.match(b.modal(), /今ある出力（300 件・1\.20 GB）を、新しい場所へコピーします/);
  assert.match(b.modal(), /前の場所（.*）の出力は、削除せずに残します。/);
  assert.deepEqual(actions(b.$), ['戻す', 'キャンセル']);
  await b.press('[data-dlg="ok"]');
  assert.equal(comparing, '新しい場所にあるファイルと比べています… 3／9 件');
  assert.deepEqual(b.calls, [['chooseAi', true], ['applyAi']]);
  assert.equal(b.$('#dialog-root .modal'), null);
  assert.match(text(b.$('#toast')), /AI の出力の保存先を変更しました。すでにある 300 件は、コピーしませんでした。/);
  b.app.close();
  const c = await boot({ info: { ...INFO, ai: { ...AI, custom: true, unreachable: true } }, chooseAi: { ...plan, fromUnreachable: true, files: 0, bytes: 0 } });
  await c.press('[data-dl-ai="default"]');
  assert.deepEqual(c.calls, [['chooseAi', true]]);
  assert.match(c.modal(), /今の保存先（.*）に接続できないため、今ある出力はコピーしません/);
  c.app.close();
});

test('［出力ファイルを整理する…］: フォルダごとに件数を表示し、開くと移動前と移動後の場所が全部分かる。最新版と旧版を見分けられる', async () => {
  const a = await boot({ organizePlan: PLAN, organize: { ok: true, latest: 2, old: 1, failed: [] } });
  await a.press('[data-dl-organize]');
  assert.match(a.modal(), /^出力ファイルを整理する/);
  assert.match(a.modal(), /3 件を移します（最新版 2 件、旧版 1 件）/);
  const groups = [...a.$('#dialog-root .modal').querySelectorAll('details')];
  assert.deepEqual(groups.map((d) => [text(d.querySelector('summary')), d.open]),
    [['kintone_営業アプリ2 件（最新版 1 件、旧版 1 件）', false], ['Salesforce_システム全体1 件（最新版 1 件）', false], ['動かさずに残すファイル1 件', false]]);
  const cells = [...groups[0].querySelectorAll('tbody tr')].map((tr) => [...tr.children].map(text));
  assert.deepEqual(cells, [['最新版', '商談 (2).html', 'kintone_営業アプリ\\商談.html'], ['旧版', '商談.html', 'kintone_営業アプリ\\旧版\\商談_20261201-100000.html']]);
  assert.deepEqual([...groups[0].querySelectorAll('thead th')].map(text), ['区分', '移動前', '移動後']);
  assert.ok(text(groups[2]).includes('<メモ>.txt'));
  assert.deepEqual(actions(a.$), ['整理する', 'キャンセル']);
  await a.press('[data-dlg="ok"]');
  assert.deepEqual(a.calls.map((c) => c[0]), ['organizePlan', 'organize']);
  assert.match(text(a.$('#toast')), /出力ファイル 3 件を整理しました/);
  a.app.close();
});

test('整理: 移せるファイルがない時は［整理する］を表示しない。移せなかったファイルは、理由と一緒に一覧で知らせる', async () => {
  const a = await boot({ organizePlan: { ...PLAN, folders: [] } });
  await a.press('[data-dl-organize]');
  assert.equal(a.$('[data-dlg="ok"]').hidden, true);
  assert.match(a.modal(), /移すファイルはありません/);
  a.app.close();
  const b = await boot({ organizePlan: PLAN, organize: { ok: true, latest: 1, old: 1, failed: [{ name: '商談 (2).html', reason: '開かれています' }] } });
  await b.press('[data-dl-organize]');
  await b.press('[data-dlg="ok"]');
  assert.match(b.modal(), /^整理の結果.*2 件を整理しました。.*1 件は、動かしていません.*商談 \(2\)\.html ?開かれています/);
  b.app.close();
  const c = await boot({ organizePlan: PLAN, organize: { ok: false, error: { message: '接続できません。' } } });
  await c.press('[data-dl-organize]');
  await c.press('[data-dlg="ok"]');
  assert.match(c.modal(), /接続できません。/);
  assert.equal(c.$('[data-dlg="ok"]').disabled, true, '同じ一覧では、もう一度実行できない');
  c.app.close();
});

test('整理に渡す一覧: 今のデータの全部の画面設計・アプリ・システムの、出力の名前と分け方。AI の出力と同じ関数で決める', async () => {
  const OLD = '2026-10-01T00:00:00.000Z';
  const base = { description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [] };
  const screen = (id, name) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
  const design = (id, name, extra = {}) => ({ id, name, target: 'kintone', ...base, items: [], screens: [screen(`s-${id}`, '一覧')], mapPos: {}, processPos: {}, flowPos: {}, ...extra });
  const system = { id: 'y1', name: '営業アプリ', target: 'kintone', ...base, designIds: ['d1'], roles: [], swimlane: { steps: [], edges: [] }, materials: [], notes: {} };
  const page = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify({
    schemaVersion: 4, settings: { customTargets: ['試作システム'], mapPos: {} }, designs: [design('d1', '顧客/台帳'), design('d2', '捨てた物', { trashedAt: OLD })], systems: [system],
  }) } });
  const T = await page.api();
  const list = plain(T.aiOutputCatalog(T.store.state));
  const of = (name) => list.filter((e) => e.name === name);
  assert.deepEqual(of('顧客_台帳.html'), [{ name: '顧客_台帳.html', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'design', id: 'd1', output: 'html' } }]);
  assert.deepEqual(of('顧客_台帳_01_一覧.png').map((e) => e.part), ['s-d1']);
  assert.deepEqual(of('捨てた物.pdf').map((e) => e.place.app), [null], 'ごみ箱の画面設計も、名前の重なりを見分けるために入れる');
  assert.deepEqual(['営業アプリ_アプリ設計書.pdf', '営業アプリ_システム設計書.pdf', '営業アプリ_説明書.pdf'].map((n) => of(n)[0].source.id), ['y1', 'y1', 'y1']);
  assert.equal(of('営業アプリ_スイムレーン.html')[0].source.output, 'mpd');
  assert.deepEqual(of('試作システム_操作確認.html')[0].source, { kind: 'target', id: '試作システム', output: 'walkthrough' });
  page.close();
});
