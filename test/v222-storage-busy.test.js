'use strict';
// 保存データを、ほかのパソコンかソフトが約 3 秒より長く使用している時の読み込み（v2.2.2。K4 の検査の指摘）の試験。
// 使用中は、壊れているとは判定しない。1 つ前の保存も開かず、保存を止めて、画面設計が消えていないことを表示する。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMainStorage, bootApp } = require('./harness');

const fsp = fs.promises;
const state = (id) => JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id, name: `画面設計 ${id}` }] });
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

async function saved(t) {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  await st.ipc('storage:save', state('a'));
  await st.ipc('storage:save', state('b'));
  return { st, file: path.join(st.dataDir, 'designs.json') };
}
// names のファイルの、読み取り・複製・名前の変更を失敗させる（Windows の使用中のファイルと同じ）。戻り値は、使用中を終える関数
function lock(t, dataDir, names, code = 'EBUSY') {
  const files = names.map((n) => path.join(dataDir, n));
  const orig = {};
  for (const name of ['readFile', 'copyFile', 'rename']) {
    orig[name] = fsp[name];
    fsp[name] = async (f, ...rest) => {
      if (files.includes(String(f))) throw Object.assign(new Error(`${code}: resource busy or locked, ${name} '${f}'`), { code });
      return orig[name](f, ...rest);
    };
  }
  const release = () => Object.assign(fsp, orig);
  t.after(release);
  return release;
}

for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
  test(`本体が使用中のまま（${code}）の時は、1 つ前の保存を開かず、使用中として失敗を返す。使用が終わると、最新の保存を読む`, async (t) => {
    const { st, file } = await saved(t);
    const release = lock(t, st.dataDir, ['designs.json'], code);
    const r = await st.ipc('storage:load');
    release();
    assert.deepEqual(r, { ok: false, busy: true, error: 'データの保存先の designs.json を、ほかのパソコンかソフトが使用しています' });
    assert.deepEqual(fs.readdirSync(st.dataDir).sort(), ['designs.json', 'designs.json.bak'], '別の名前の写しを作らない');
    assert.deepEqual([read(file), read(`${file}.bak`)], [state('b'), state('a')]);
    const again = await st.ipc('storage:load');
    assert.deepEqual([again.ok, again.json, again.notice], [true, state('b'), null]);
  });
}

test('本体がなく .tmp が使用中の時と、本体が壊れていて .bak が使用中の時も、使用中として失敗を返す', async (t) => {
  const { st, file } = await saved(t);
  fs.renameSync(file, `${file}.tmp`);
  let release = lock(t, st.dataDir, ['designs.json.tmp']);
  const r = await st.ipc('storage:load');
  release();
  assert.deepEqual([r.ok, r.busy], [false, true], '.tmp より古い .bak を開かない');
  assert.match(r.error, /designs\.json\.tmp/);
  assert.equal((await st.ipc('storage:load')).json, state('b'));
  fs.writeFileSync(file, '{壊れた');
  release = lock(t, st.dataDir, ['designs.json.bak']);
  assert.equal((await st.ipc('storage:load')).busy, true);
  release();
  // 壊れている時の動作は変えない（1 つ前の保存で開いて通知する）
  const bak = await st.ipc('storage:load');
  assert.deepEqual([bak.ok, bak.json], [true, state('a')]);
  assert.match(bak.notice, /JSON が壊れています/);
});

test('ページ: 使用中の時は、保存を止め、消えていないことと次の操作を、日本語で帯と一覧に表示する', async (t) => {
  const { st, file } = await saved(t);
  const release = lock(t, st.dataDir, ['designs.json']);
  const app = bootApp({ storage: st });
  const { store } = await app.api();
  release();
  const banner = app.document.querySelector('#banner');
  assert.equal(banner.hidden, false);
  assert.equal(banner.textContent, '保存データを読み込めませんでした（データの保存先の designs.json を、ほかのパソコンかソフトが使用しています）。'
    + '画面設計は削除されていません。しばらく待ってから、モックイメージメーカーを終了して、もう一度起動してください。'
    + '何度起動しても読み込めない時は、データの保存先のフォルダを読み取る権限を確認してください。 今のデータを消さないように、保存を止めています。');
  const body = app.document.querySelector('.home-body').textContent;
  assert.match(body, /保存データが使用中のため、一覧を表示できません。画面設計は削除されていません。/);
  assert.doesNotMatch(body, /まだ(アプリと)?画面設計がありません|アプリはまだありません/);
  assert.ok(store.blockReason);
  app.document.querySelector('[data-action="home-map"]').click();
  assert.match(app.document.querySelector('#home-map').textContent, /画面設計は削除されていません。/);
  assert.equal(read(file), state('b'));
  assert.deepEqual(app.errors, []);
});
