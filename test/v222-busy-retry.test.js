'use strict';
// ウイルス対策ソフトなどがファイルを開いている間の、一時的な EPERM・EBUSY・EACCES のやり直し（v2.2.2）の試験。
// 対象は、データの保存先の設定・追加ルール・資料の追加・壊れたコピーの退避・フォルダのコピーと削除（designs.json は storage.test.js と v222-storage-stop.test.js）

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const L = require('../data-location');
const { prepareDataLocation, QUESTIONS } = require('../data-location-startup');
const { saveWritingRules, readWritingRules } = require('../mcp-writing-rules');
const { createMaterialFiles } = require('../material-files');
const { chooseRescue } = require('../storage-rescue-choice');
const { rescueDir, writeRescue, hashOf } = require('../storage-rescue');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const CODES = ['EPERM', 'EBUSY', 'EACCES'];
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-busy-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
// target[name] を、match に合うファイルで times 回失敗させる。戻り値は失敗した回数を返す関数
function failing(t, target, name, times, code, match = () => true) {
  let failed = 0;
  const real = target[name];
  const isAsync = target === fs.promises;
  t.mock.method(target, name, function call(...args) {
    if (failed >= times || !match(String(args[0]))) return real.apply(target, args);
    failed += 1;
    const err = Object.assign(new Error(`${code}: operation not permitted`), { code });
    if (isAsync) return Promise.reject(err);
    throw err;
  });
  return () => failed;
}
const read = (f) => fs.readFileSync(f, 'utf8');

test('データの保存先の設定: 書き込み・名前の変更・削除が一時的に失敗しても、やり直して保存する', async (t) => {
  for (const code of CODES) {
    for (const name of ['writeFileSync', 'renameSync', 'unlinkSync']) {
      const userData = tmpDir(t);
      L.writeLocation(userData, { dir: path.join(userData, 'old') });
      const failed = failing(t, fs, name, 2, code, (f) => f.includes(L.LOCATION_FILE));
      const next = name === 'unlinkSync' ? null : path.join(userData, 'new');
      L.writeLocation(userData, { dir: next });
      t.mock.restoreAll();
      assert.equal(failed(), 2);
      assert.equal(L.readLocation(userData).dir, next);
    }
  }
});

test('データの保存先の設定: やり直しても失敗した時は、例外で知らせ、前の設定を残し、途中のファイルを残さない', async (t) => {
  const userData = tmpDir(t);
  const old = path.join(userData, 'old');
  L.writeLocation(userData, { dir: old });
  failing(t, fs, 'renameSync', Infinity, 'EPERM');
  assert.throws(() => L.writeLocation(userData, { dir: path.join(userData, 'new') }), { code: 'EPERM' });
  t.mock.restoreAll();
  assert.equal(L.readLocation(userData).dir, old);
  assert.deepEqual(fs.readdirSync(userData), [L.LOCATION_FILE]);
});

test('データの保存先の設定: 読み取りが一時的に失敗しても、読めない設定と判定しない。書き直しで AI の出力の保存先が消えない', async (t) => {
  const userData = tmpDir(t);
  const [dir, aiDir] = [path.join(userData, 'data1'), path.join(userData, 'ai')];
  L.writeLocation(userData, { dir, aiDir });
  failing(t, fs, 'readFileSync', 2, 'EBUSY', (f) => f.endsWith(L.LOCATION_FILE));
  assert.equal(L.readLocation(userData).dir, dir);
  t.mock.restoreAll();
  failing(t, fs, 'readFileSync', 1, 'EBUSY', (f) => f.endsWith(L.LOCATION_FILE));
  L.writeLocation(userData, { dir: null });
  t.mock.restoreAll();
  assert.equal(L.readLocation(userData).aiDir, aiDir);
});

test('起動: ［既定の場所に戻す］で設定を書けない時は、例外で起動が止まらずに聞く（再試行・終了する）', async (t) => {
  const userData = tmpDir(t);
  const missing = path.join(userData, 'none');
  for (const last of ['quit', 'retry']) {
    L.writeLocation(userData, { dir: missing });
    const answers = ['default', 'default', last];
    const asked = [];
    const ask = async (kind, ...args) => {
      asked.push(kind);
      assert.ok(QUESTIONS[kind](...args).message);
      if (kind === 'resetFailed') t.mock.restoreAll();
      return answers.shift();
    };
    failing(t, fs, 'unlinkSync', Infinity, 'EPERM', (f) => f.endsWith(L.LOCATION_FILE));
    const r = await prepareDataLocation({ userData, ask, appVersion: 'test' });
    assert.deepEqual(asked, ['unreachable', 'useDefault', 'resetFailed']);
    if (last === 'quit') {
      assert.deepEqual([r, L.readLocation(userData).dir], [{ quit: true }, missing]);
    } else {
      assert.equal(r.dir, L.defaultDataDir(userData));
      await r.holder.stop();
    }
  }
});

test('追加ルール: 一時的な失敗はやり直す。失敗が続く時は、前のルールを残し、英語のエラーを表示せずに知らせる', async (t) => {
  const userData = tmpDir(t);
  assert.equal(saveWritingRules(userData, '前のルール').ok, true);
  failing(t, fs, 'renameSync', 2, 'EPERM');
  assert.equal(saveWritingRules(userData, '次のルール').ok, true);
  t.mock.restoreAll();
  failing(t, fs, 'readFileSync', 2, 'EBUSY', (f) => f.endsWith('writing-rules.json'));
  assert.deepEqual(readWritingRules(userData), ['次のルール']);
  t.mock.restoreAll();
  failing(t, fs, 'renameSync', Infinity, 'EPERM');
  const r = saveWritingRules(userData, '保存できないルール');
  t.mock.restoreAll();
  assert.deepEqual(r, { ok: false, error: '追加ルールを保存できませんでした（ほかのアプリで開かれているか、書き込む権限がありません）。' });
  assert.deepEqual(readWritingRules(userData), ['次のルール']);
  assert.deepEqual(fs.readdirSync(L.defaultDataDir(userData)), ['writing-rules.json']);
});

test('資料の追加: 名前の変更とコピーが一時的に失敗しても、やり直して追加する', async (t) => {
  const root = tmpDir(t);
  const source = path.join(root, 'memo.txt');
  fs.writeFileSync(source, '架空の業務の資料');
  const files = createMaterialFiles({ root: path.join(root, 'files') });
  for (const name of ['copyFile', 'rename']) {
    const failed = failing(t, fs.promises, name, 2, 'EPERM');
    const r = await files.addFromPaths('y-1', [source]);
    t.mock.restoreAll();
    assert.equal(failed(), 2);
    assert.equal(JSON.stringify(r).includes('error'), false, JSON.stringify(r));
  }
});

test('壊れたコピーの退避: 名前の変更が一時的に失敗しても、やり直して退避し、通知する', async (t) => {
  const userData = tmpDir(t);
  const copy = path.join(rescueDir(userData), 'designs.json');
  fs.mkdirSync(rescueDir(userData), { recursive: true });
  fs.writeFileSync(copy, '{壊れた');
  failing(t, fs.promises, 'rename', 2, 'EPERM');
  const r = await chooseRescue({ userData, dir: L.defaultDataDir(userData) });
  t.mock.restoreAll();
  assert.equal(r.use, null);
  assert.match(r.notices.join(), /壊れているため、読み込みませんでした/);
  assert.equal(fs.existsSync(copy), false);
});

// まだ読み込んでいない前のコピー old があり、その読み取りが times 回失敗する間に、新しい変更 late のコピーを残す
async function leaveOverOld(t, times) {
  const userData = tmpDir(t);
  const dir = path.join(userData, 'shared');
  const S = (id) => JSON.stringify({ schemaVersion: 4, settings: {}, systems: [], designs: [{ id, name: id }] });
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'designs.json'), S('base'));
  const args = { dir, dataHashes: [hashOf(S('base'))] };
  const first = await writeRescue(userData, { ...args, json: S('old') });
  failing(t, fs.promises, 'readFile', times, 'EBUSY', (f) => f === first);
  const second = await writeRescue(userData, { ...args, json: S('late') });
  t.mock.restoreAll();
  return { userData, dir, first, second, S, kept: () => fs.readdirSync(rescueDir(userData)).filter((n) => n.startsWith('designs-not-loaded-')).map((n) => read(path.join(rescueDir(userData), n))) };
}

test('終了時のコピー: 前のコピーの読み取りが一時的に失敗しても、上書きせずに別の名前で残す', async (t) => {
  const r = await leaveOverOld(t, 1);
  assert.equal(r.second, r.first);
  assert.deepEqual([read(r.first), r.kept()], [r.S('late'), [r.S('old')]]);
});

test('終了時のコピー: 前のコピーを読めないままの時は、上書きせずに、2 つ目のコピーを残す。次の起動で新しい方から読み込む', async (t) => {
  const r = await leaveOverOld(t, Infinity);
  assert.notEqual(r.second, r.first);
  assert.deepEqual([read(r.first), read(r.second), r.kept()], [r.S('old'), r.S('late'), []]);
  const a = await chooseRescue({ userData: r.userData, dir: r.dir, ask: async () => assert.fail('聞かれるはずがない') });
  assert.deepEqual([a.use.text, a.use.file], [r.S('late'), r.second]);
  assert.equal(a.notices.length, 1, '別のデータの保存先のコピーとは通知しない');
  // 別の保存先で起動した時は、2 つとも、別のデータの保存先のコピーとして通知する
  const other = path.join(r.userData, 'other');
  fs.mkdirSync(other);
  const b = await chooseRescue({ userData: r.userData, dir: other });
  assert.deepEqual([b.use, b.notices.length], [null, 2]);
});

test('フォルダのコピーと削除: 1 つのファイルが一時的に失敗しても、やり直して続ける', async (t) => {
  const root = tmpDir(t);
  const [from, to] = [path.join(root, 'from'), path.join(root, 'to')];
  fs.mkdirSync(path.join(from, 'files'), { recursive: true });
  fs.writeFileSync(path.join(from, 'files', 'a.txt'), 'a');
  failing(t, fs.promises, 'copyFile', 1, 'EBUSY');
  await F.copyFolder(from, to);
  t.mock.restoreAll();
  assert.equal(read(path.join(to, 'files', 'a.txt')), 'a');
  failing(t, fs.promises, 'unlink', 1, 'EPERM');
  assert.deepEqual(await F.removeCopiedFiles(from, to), { removed: 1, left: 0 });
  t.mock.restoreAll();
  failing(t, fs.promises, 'unlink', 1, 'EBUSY');
  await F.removeFolder(to);
  t.mock.restoreAll();
  assert.deepEqual([fs.existsSync(from), fs.existsSync(to)], [false, false]);
});
