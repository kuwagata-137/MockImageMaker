'use strict';
// v2.3.1 段階 1（D5）: 履歴ファイルの見出しの版が、この版の知っている版より新しい時は、読まない。理由は「壊れている」と別にし、同じ名前で作り直さない。
// 一時フォルダ（.devdata/test-tmp）と架空の名前だけを使う

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const H = require('../storage-history');
const { initStorage } = require('../storage');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v231-hver-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const SNAPSHOT = JSON.stringify({ id: 'd1', name: '前の名前' });
// 見出しの版を version にした履歴ファイルを書く。戻り値は { name, key }
// body は、見出しの後ろに書く中身（省くと、今の版と同じ形。新しい版の、今の版では読めない形を試す時に渡す）
async function putHistory(dir, version, body = SNAPSHOT) {
  const entry = H.snapshotEntry(SNAPSHOT);
  const name = H.historyFileName('design-d1', [entry]);
  const head = JSON.stringify({ format: H.HISTORY_FORMAT, version, keys: [entry.key] });
  fs.mkdirSync(path.join(dir, 'history'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'history', name), await H.compressData(Buffer.from(`${head}\n${body}`)));
  return { name, key: entry.key, entry };
}
const stateText = (name, key) => JSON.stringify({ schemaVersion: 5, settings: { customTargets: [] }, systems: [], bizFlows: [], designs: [{ id: 'd1', name: '顧客管理', screens: [], items: [],
  revisions: [{ id: 'r-1', kind: 'revision', no: 1, date: '2026-12-01T00:00:00.000Z', note: '', snapshot: { $mimHistory: { file: name, key } } }] }] });

test('今の版（1）の履歴ファイルは、今までどおり読む', async (t) => {
  const dir = tmpDir(t);
  const { name, key } = await putHistory(dir, H.HISTORY_VERSION);
  const { text, lost } = await H.inflateHistory(dir, stateText(name, key));
  assert.equal(lost.size, 0);
  assert.deepEqual(JSON.parse(text).designs[0].revisions[0].snapshot, JSON.parse(SNAPSHOT));
});

test('新しい版（99）の履歴ファイルは読まず、理由を「壊れている」と別にして通知する', async (t) => {
  const dir = tmpDir(t);
  const { name, key } = await putHistory(dir, 99);
  const { text, lost } = await H.inflateHistory(dir, stateText(name, key));
  assert.deepEqual([...lost], [[name, 'newer']]);
  assert.deepEqual(JSON.parse(text).designs[0].revisions[0].snapshot, { $mimHistory: { file: name, key } }, '参照を残す');
  const notice = H.lostNotice(lost);
  assert.match(notice, /履歴ファイル 1 件を読み込めませんでした（新しい版のモックイメージメーカーで作成された: 1 件）/);
  assert.match(notice, /新しい版に更新すると、読み込めます/);
  assert.ok(!notice.includes('壊れている'));
});

test('新しい版の履歴ファイルは、保存の時に、同じ名前で作り直さない（上書きしない）', async (t) => {
  const userData = tmpDir(t);
  const dir = path.join(userData, 'data');
  // 今の版の読み方では中身を確認できない形にする（版を見ない時は「壊れている」と判定し、保存の時に同じ名前で作り直す）
  const { name, key } = await putHistory(dir, 99, JSON.stringify({ wrapped: SNAPSHOT }));
  const file = path.join(dir, 'history', name);
  const before = fs.readFileSync(file);
  fs.writeFileSync(path.join(dir, 'designs.json'), stateText(name, key));
  const h = {};
  const storage = initStorage({ getPath: () => userData }, { handle: (n, f) => { h[n] = f; } }, { dataDir: dir });
  const loaded = await h['storage:load']();
  assert.equal(loaded.ok, true); // 通知の文は、上の試験で確認する（ここでは、ファイルを書き換えないことだけを確認する）
  // 同じ写しを持つ行を保存する（履歴ファイルの名前が同じになる）
  const mark = 'ab'.repeat(16);
  const state = JSON.parse(stateText(name, key));
  state.designs[0].revisions[0].snapshot = { $mimSnapshot: `${mark}-1` };
  const r = await h['storage:save'](null, { json: JSON.stringify(state), mark, owners: [{ name: 'design-d1', nos: [1] }], snapshots: [[1, SNAPSHOT]] });
  assert.deepEqual(r, { ok: true });
  await storage.whenIdle();
  assert.ok(fs.readFileSync(file).equals(before), '新しい版のファイルを書き換えない');
});

test('照合（版 5 への移行の確認）でも、新しい版のファイルを、作り直す対象に入れない', async (t) => {
  const dir = tmpDir(t);
  const { name, entry } = await putHistory(dir, 99);
  const broken = new Set();
  await assert.rejects(H.verifyHistoryFiles(dir, new Map([[name, [entry]]]), broken), /照合できない/);
  assert.equal(broken.size, 0);
});

test('見つからない履歴ファイルの通知に、探す場所を書く（D3）', () => {
  const notice = H.lostNotice(new Map([['design-d1-0123456789abcdef.json.br', 'missing']]));
  assert.match(notice, /履歴ファイル 1 件を読み込めませんでした（見つからない: 1 件）/);
  assert.match(notice, /前のデータの保存先の「history」フォルダに残っている時は、今のデータの保存先の「history」フォルダへコピーしてから再起動すると、読み込めます。/);
  assert.ok(!H.lostNotice(new Map([['a.json.br', 'broken']])).includes('前のデータの保存先'));
});
