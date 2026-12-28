'use strict';
// 保存データの一部（画面設計・アプリ・業務フロー図）だけが壊れている時の検査（v2.2.2 の K37）。
//  - storage.js: 壊れたファイルを別の名前で残し、1 つ前の保存（.bak）を読む。新しい版のデータは検査しない
//  - mock_v*.html の migrate(): 1 つ前の保存も壊れている時（とブラウザで開いた時）に、保存を止めて通知する

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMainStorage, bootApp, waitFor } = require('./harness');

const design = (id) => ({ id, name: `画面設計 ${id}`, screens: [] });
const good = (id) => ({ schemaVersion: 4, settings: { customTargets: [] }, systems: [], designs: [design(id)] });
const BROKEN = {
  '画面設計が配列でない': { ...good('x'), designs: { 0: design('x') } },
  '画面設計が null': { ...good('x'), designs: null },
  '画面設計の欄がない': { schemaVersion: 4, settings: {}, systems: [] },
  '画面設計が全件壊れている': { ...good('x'), designs: ['d-1', null] },
  'アプリが配列でない': { ...good('x'), systems: 'y-1' },
  '業務フロー図が配列でない': { ...good('x'), bizFlows: { a: 1 } },
  '全体が null': null,
};
function seeded(t, main, bak) {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  fs.mkdirSync(st.dataDir, { recursive: true });
  const file = path.join(st.dataDir, 'designs.json');
  fs.writeFileSync(file, JSON.stringify(main));
  if (bak !== undefined) fs.writeFileSync(`${file}.bak`, JSON.stringify(bak));
  return { st, file };
}
const keptOf = (st) => fs.readdirSync(st.dataDir).filter((n) => n.startsWith('designs.json.unreadable-'));

test('K37: 一部が壊れている時は、壊れたファイルを別の名前で残し、1 つ前の保存で開いて通知する', async (t) => {
  for (const [label, broken] of Object.entries(BROKEN)) {
    const { st, file } = seeded(t, broken, good('a'));
    const r = await st.ipc('storage:load');
    assert.deepEqual([r.ok, r.json], [true, JSON.stringify(good('a'))], label);
    assert.match(r.notice, /1 つ前の保存（\.bak）から読み込みました/, label);
    const kept = keptOf(st);
    assert.equal(kept.length, 1, label);
    assert.equal(fs.readFileSync(path.join(st.dataDir, kept[0]), 'utf8'), JSON.stringify(broken), label);
    // 次の保存で、良い .bak を壊れた本体で上書きしない
    assert.equal((await st.ipc('storage:save', JSON.stringify(good('b')))).ok, true);
    assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), JSON.stringify(good('a')), label);
  }
});

test('K37: 新しい版のデータは、形が違っても壊れていると判定しない（.bak に切り替えず、ページが保存を止める）', async (t) => {
  const newer = { schemaVersion: 99, settings: {}, designs: { d1: design('d1') }, systems: { y: 1 } };
  const { st } = seeded(t, newer, good('a'));
  const r = await st.ipc('storage:load');
  assert.deepEqual([r.ok, r.json, r.notice], [true, JSON.stringify(newer), null]);
  assert.deepEqual(keptOf(st), []);
});

test('K37: 正しいデータ（アプリと業務フロー図の欄がない古い形・空の一覧・業務フロー図がある形・形の違う要素が混ざっているだけの形）は、そのまま読む', async (t) => {
  for (const data of [{ designs: [design('d')] }, { schemaVersion: 1, designs: [] }, { ...good('d'), bizFlows: [] }, { ...good('d'), bizFlows: [{ id: 'bf-1' }] }, { ...good('d'), designs: [design('d'), 'd-2'] }]) {
    const { st } = seeded(t, data, good('a'));
    const r = await st.ipc('storage:load');
    assert.deepEqual([r.ok, r.json, r.notice], [true, JSON.stringify(data), null]);
  }
});

test('K37: storage-read.js の検査対象の版は、アプリのデータの形の版と同じ', async (t) => {
  const { KNOWN_SCHEMA_VERSION } = require('../storage-read');
  const app = bootApp();
  t.after(() => app.close());
  assert.equal(KNOWN_SCHEMA_VERSION, (await app.api()).SCHEMA_VERSION);
});

test('K37: migrate は、一部が壊れている時に保存を止め、読める部分は表示する', async (t) => {
  const app = bootApp();
  t.after(() => app.close());
  const api = await app.api();
  for (const [label, broken] of Object.entries(BROKEN)) {
    if (broken === null) continue; // 保存データがない時の null は、初めての起動
    const r = api.migrate(broken);
    assert.match(String(r.blockReason), /保存データの一部（.+）が壊れています。/, label);
  }
  assert.match(api.migrate(BROKEN['アプリが配列でない']).blockReason, /（アプリ）/);
  assert.equal(api.migrate(BROKEN['アプリが配列でない']).state.designs.length, 1, '読める部分は残す');
  assert.match(api.migrate({ schemaVersion: 99, designs: null }).blockReason, /新しい版/, '新しい版のデータの通知は変えない');
  for (const ok of [{ designs: [] }, good('d'), { ...good('d'), bizFlows: [] }, { ...good('d'), systems: [{ id: 'y-1' }, 'y-2'] }]) assert.equal(api.migrate(ok).blockReason, null);
});

test('K37: 1 つ前の保存も壊れている時は、保存を止めて通知し、2 つのファイルを変えない', async (t) => {
  const { st, file } = seeded(t, BROKEN['アプリが配列でない'], BROKEN['画面設計が null']);
  const app = bootApp({ storage: st });
  t.after(() => app.close());
  const api = await app.api();
  const banner = app.document.querySelector('#banner');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /保存データの一部（アプリ）が壊れています。.*保存を止めています/);
  assert.equal(api.store.state.designs.length, 1, '読める部分は表示する');
  api.actions.createDesign('新しい画面設計', 'kintone');
  await api.store.whenSaved();
  await st.whenIdle();
  assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(BROKEN['アプリが配列でない']));
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), JSON.stringify(BROKEN['画面設計が null']));
});

test('K37: ブラウザで開いた時も、一部が壊れたデータを空の一覧として上書きしない', async (t) => {
  const raw = JSON.stringify(BROKEN['画面設計が配列でない']);
  const app = bootApp({ localStorage: { 'mockimagemaker.v1': raw } });
  t.after(() => app.close());
  const api = await app.api();
  api.actions.createDesign('新しい画面設計', 'kintone');
  await waitFor(() => !app.document.querySelector('#banner').hidden, { label: '赤いバー' });
  assert.match(app.document.querySelector('#banner').textContent, /保存データの一部（画面設計）が壊れています。/);
  assert.equal(app.window.localStorage.getItem('mockimagemaker.v1'), raw);
});
