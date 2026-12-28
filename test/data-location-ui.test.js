'use strict';
// データの保存先のウィンドウ（2026-12-21・v2.1.0 の計画外の追加。ページの openDataLocationDialog）の試験。
// アプリのメニュー「ファイル > データの保存先…」→ 今の保存先と大きさ → ［保存先を変更する…］→ 確認のウィンドウ（移す・切り替える）→ 移す。
// main の窓口（preload.js の dataLocationAPI）は身代わり。ブラウザで開いた時は何もしない。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp, createMainStorage } = require('./harness');

const tick = () => new Promise((r) => setTimeout(r, 30));
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const INFO = {
  ok: true, dir: 'X:\\example\\MockImageMaker\\data', isDefault: true, defaultDir: 'X:\\example\\MockImageMaker\\data', network: false,
  designsBytes: 2.5 * 1024 * 1024, materials: { files: 12, bytes: 30 * 1024 * 1024 }, total: { files: 15, bytes: 33 * 1024 * 1024 },
};
const TARGET = '\\\\server\\share\\共有データ\\モックイメージメーカー';

// dataLocationAPI の身代わり。apply の結果は applyResult で決め、apply の間の store の状態を控える
function fakeApi({ info = INFO, choice = { ok: true, target: TARGET, hasData: false, network: true }, applyResult = { ok: true, moved: true } } = {}) {
  const f = {
    calls: [],
    progressCb: null,
    duringApply: null,
    info: async () => info,
    choose: async (useDefault) => { f.calls.push(['choose', useDefault]); return choice; },
    onProgress: (cb) => { f.progressCb = cb; },
    apply: async () => {
      f.calls.push(['apply']);
      f.progressCb({ done: 3, total: 15, bytes: 1024 * 1024, totalBytes: 33 * 1024 * 1024 });
      f.duringApply = { reason: f.T.store.blockReason, progress: text(f.doc.querySelector('#dl-progress')) };
      return applyResult;
    },
  };
  return f;
}
async function boot(api) {
  const storage = createMainStorage();
  const app = bootApp({ storage, dataLocationAPI: api });
  const T = await app.api();
  api.T = T;
  api.doc = app.document;
  const $ = (sel) => app.document.querySelector(sel);
  return { app, T, $, storage };
}

test('データの保存先のウィンドウ: 今の保存先と大きさを表示し、［保存先を変更する…］で選んだフォルダへ「データを移す」（最初のフォーカスはキャンセル）', async () => {
  const api = fakeApi();
  const { app, T, $, storage } = await boot(api);
  T.runCommand('dataLocation');
  await tick();
  const modal = $('#dialog-root .modal');
  assert.match(text(modal), /^データの保存先 画面設計のデータ・資料のファイル・AI の出力を保存するフォルダです/);
  assert.match(text(modal), /今の保存先 ?X:\\example\\MockImageMaker\\data ?既定の場所（このパソコンのアプリのデータのフォルダ）/);
  assert.match(text(modal), /画面設計のデータ ?2\.5 MB 資料 ?12 件・30\.0 MB 合計 ?15 件・33\.0 MB/);
  assert.equal($('[data-dl="default"]').disabled, true, '既定の場所の時は［既定の場所に戻す］を押せない');
  assert.equal(text($('[data-dlg="cancel"]')), '閉じる');
  $('[data-dl="choose"]').click();
  await tick();
  assert.deepEqual(api.calls, [['choose', false]]);
  const confirm = $('#dialog-root .modal');
  assert.equal(text(confirm.querySelector('h2')), 'データを移す');
  assert.match(text(confirm), /今のデータ（画面設計のデータと資料。15 件・33\.0 MB）を、次のフォルダへ移します。/);
  assert.match(text(confirm), /共有データ\\モックイメージメーカー/);
  assert.match(text(confirm), /ネットワークの共有フォルダへコピーするため、時間がかかります。/);
  assert.match(text(confirm), /元のフォルダ（X:\\example\\MockImageMaker\\data）のデータを削除します。/, 'ローカルのフォルダから移す時は、元のデータを削除する');
  const [ok, cancel] = [...confirm.querySelectorAll('.modal-actions button')];
  assert.deepEqual([text(ok), text(cancel)], ['移す', 'キャンセル'], '肯定を左に並べる');
  assert.equal(app.document.activeElement, cancel, '最初のフォーカスはキャンセル');
  ok.click();
  await tick();
  assert.deepEqual(api.calls.at(-1), ['apply']);
  assert.equal(api.duringApply.reason, 'データの保存先を変更しています。', '移している間は保存と AI の書き込みを止める');
  assert.match(api.duringApply.progress, /コピーしています… 3／15 件（1\.0 MB／33\.0 MB）/);
  assert.match(text($('#dl-progress')), /モックイメージメーカーを再起動します/);
  storage.cleanup();
  app.close();
});

test('データの保存先のウィンドウ: データのあるフォルダは「切り替える」。移せなかった時は、エラーメッセージを表示して保存を再開する', async () => {
  const api = fakeApi({ choice: { ok: true, target: 'D:\\共有\\モックイメージメーカー', hasData: true, network: false }, applyResult: { ok: false, error: { code: 'copy_failed', message: 'データを移せませんでした（接続が切れた）。今のデータの保存先は変わっていません。' } } });
  const { app, T, $, storage } = await boot(api);
  const adapter = T.store.adapter;
  T.runCommand('dataLocation');
  await tick();
  $('[data-dl="choose"]').click();
  await tick();
  const confirm = $('#dialog-root .modal');
  assert.equal(text(confirm.querySelector('h2')), 'データの保存先を切り替える');
  assert.match(text(confirm), /次のフォルダのデータに切り替えます。今のデータ（.*）は、そのまま残ります。/);
  confirm.querySelector('[data-dlg="ok"]').click();
  await tick();
  assert.match(text($('#dialog-root .modal-error')), /データを移せませんでした（接続が切れた）/);
  assert.equal(T.store.adapter, adapter, '保存を再開する');
  assert.equal(T.store.blockReason, null);
  assert.equal($('#dialog-root [data-dlg="ok"]').disabled, false);
  storage.cleanup();
  app.close();
});

test('データを移す確認のウィンドウ: 選んだフォルダに、ほかのファイルがある時だけ、ほかのファイルを残して直下に保存することを表示する。フォルダを作るとは表示しない（v2.2.3）', async () => {
  for (const hasOthers of [true, false]) {
    const api = fakeApi({ choice: { ok: true, target: '\\\\server\\share\\共有データ', hasData: false, network: true, hasOthers } });
    const { app, T, $, storage } = await boot(api);
    T.runCommand('dataLocation');
    await tick();
    $('[data-dl="choose"]').click();
    await tick();
    const shown = text($('#dialog-root .modal'));
    assert.equal(/選んだフォルダにある、ほかのファイルとフォルダは、動かさずに残します。データは、選んだフォルダの直下に保存します。/.test(shown), hasOthers);
    assert.equal(/フォルダ「モックイメージメーカー」を作成/.test(shown), false);
    storage.cleanup();
    app.close();
  }
});

test('ブラウザで開いた時（窓口がない時）は、データの保存先のウィンドウを開かない', async () => {
  const app = bootApp({});
  const T = await app.api();
  T.runCommand('dataLocation');
  await tick();
  assert.equal(app.document.querySelector('#dialog-root .modal'), null);
  app.close();
});

test('データの保存先のウィンドウ: ネットワークの共有フォルダから移す時は、元のフォルダのデータを残すと書く（質問 q210 の答え）', async () => {
  const info = { ...INFO, dir: TARGET, isDefault: false, network: true };
  const api = fakeApi({ info, choice: { ok: true, target: INFO.defaultDir, hasData: false, network: false } });
  const { app, T, $, storage } = await boot(api);
  T.runCommand('dataLocation');
  await tick();
  $('[data-dl="default"]').click();
  await tick();
  const confirm = $('#dialog-root .modal');
  assert.equal(text(confirm.querySelector('h2')), 'データを移す');
  assert.match(text(confirm), /ほかのパソコンでも使う可能性があるため、元のフォルダのデータは残します。/);
  assert.doesNotMatch(text(confirm), /データを削除します/);
  storage.cleanup();
  app.close();
});

test('データの保存先のウィンドウ: 既定の場所でないローカルのフォルダから移す時も、元のフォルダのデータを残すと書く（検査の指摘 N2）', async () => {
  const info = { ...INFO, dir: 'S:\\共有データ\\モックイメージメーカー', isDefault: false, network: false };
  const api = fakeApi({ info, choice: { ok: true, target: INFO.defaultDir, hasData: false, network: false } });
  const { app, T, $, storage } = await boot(api);
  T.runCommand('dataLocation');
  await tick();
  $('[data-dl="default"]').click();
  await tick();
  const confirm = $('#dialog-root .modal');
  assert.match(text(confirm), /元のフォルダ（S:\\共有データ\\モックイメージメーカー）のデータは残します（削除するのは、既定の場所から移す時だけです）。/);
  assert.doesNotMatch(text(confirm), /データを削除します/);
  assert.equal(text(confirm.querySelector('[data-dlg="ok"]')), '移す');
  assert.equal(app.document.activeElement, confirm.querySelector('[data-dlg="ok"]'), '元のデータを削除しないので、危ない操作の扱いにしない');
  storage.cleanup();
  app.close();
});
