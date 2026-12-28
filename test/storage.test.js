'use strict';
// storage.js（メインプロセス側のファイル保存）のテスト。
// Electron を起動せず、app と ipcMain を差し替えて IPC の受け口を直接呼ぶ。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMainStorage } = require('./harness');

test('storage.js — ファイルへの保存', async (t) => {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const file = path.join(st.dataDir, 'designs.json');
  const state = (id) => JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id }] });

  await t.test('初めての読み込みは json: null を返す', async () => {
    const r = await st.ipc('storage:load');
    assert.equal(r.ok, true);
    assert.equal(r.json, null);
  });

  await t.test('保存して読むと同じ中身が返る（designs.json に書かれる）', async () => {
    assert.equal((await st.ipc('storage:save', state('a'))).ok, true);
    assert.equal((await st.ipc('storage:load')).json, state('a'));
    assert.equal(fs.readFileSync(file, 'utf8'), state('a'));
  });

  await t.test('2 回目の保存で、直前の中身が .bak に残る', async () => {
    await st.ipc('storage:save', state('b'));
    assert.equal(fs.readFileSync(file + '.bak', 'utf8'), state('a'));
  });

  await t.test('本体の JSON が壊れていたら .bak を読み、知らせを返し、壊れた本体を別の名前で残す', async () => {
    fs.writeFileSync(file, '{broken');
    const r = await st.ipc('storage:load');
    assert.equal(r.ok, true);
    assert.equal(r.json, state('a'));
    assert.match(r.notice, /読めなかった/);
    const kept = fs.readdirSync(st.dataDir).filter((n) => n.startsWith('designs.json.unreadable-'));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(st.dataDir, kept[0]), 'utf8'), '{broken');
  });

  await t.test('空や文字列でないデータは保存しない', async () => {
    assert.equal((await st.ipc('storage:save', '')).ok, false);
    assert.equal((await st.ipc('storage:save', { a: 1 })).ok, false);
  });

  await t.test('同時に保存しても 1 つずつ書かれ、最後の中身が残る', async () => {
    await Promise.all([st.ipc('storage:save', state('x')), st.ipc('storage:save', state('y')), st.ipc('storage:save', state('z'))]);
    assert.equal((await st.ipc('storage:load')).json, state('z'));
  });

  await t.test('whenIdle は、並んでいる書き込みが終わってから解決する', async () => {
    st.ipc('storage:save', state('last'));
    await st.whenIdle();
    assert.equal(fs.readFileSync(file, 'utf8'), state('last'));
  });

  await t.test('本体が無く .bak だけあるときは .bak を読み、知らせを返す', async () => {
    fs.rmSync(file);
    const r = await st.ipc('storage:load');
    assert.equal(r.ok, true);
    assert.ok(r.json);
    assert.match(r.notice, /見つからない/);
  });

  await t.test('本体も .bak も読めないときは ok: false を返す（ページは保存を止める）', async () => {
    fs.writeFileSync(file, '{broken');
    fs.writeFileSync(file + '.bak', '{broken too');
    const r = await st.ipc('storage:load');
    assert.equal(r.ok, false);
    assert.match(r.error, /読めません/);
  });
});

// デバッグとリリースの見直し①-1: Windows では、ほかのアプリ（ウイルス対策・エクスプローラーのプレビューなど）が一瞬ファイルをつかんでいると、
// rename・writeFile が EPERM・EBUSY・EACCES で失敗する。少し待ってやり直す。やり直しても本体へ置き換えられなかったときは、
// 書き終わった .tmp が残るので、次の起動で本体がなければ .tmp を読む（.bak より新しい）
test('storage.js — 一時的に書けないときのやり直しと、書きかけの .tmp からの読み込み（見直し①-1）', async (t) => {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const fsp = fs.promises;
  const file = path.join(st.dataDir, 'designs.json');
  const state = (id) => JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id }] });
  const busy = (code) => Object.assign(new Error(`${code}: resource busy or locked`), { code });
  // fs.promises の関数を、条件に合う呼び出しで n 回だけ失敗させる
  const failNext = (name, n, code, when = () => true) => {
    const orig = fsp[name];
    let left = n;
    fsp[name] = async (...args) => {
      if (left > 0 && when(...args)) { left -= 1; throw busy(code); }
      return orig.apply(fsp, args);
    };
    return () => { fsp[name] = orig; };
  };
  assert.equal((await st.ipc('storage:save', state('a'))).ok, true);

  await t.test('tmp を本体へ置き換える rename が 2 回 EPERM で失敗しても、やり直して保存できる', async () => {
    const restore = failNext('rename', 2, 'EPERM', (from) => from.endsWith('.tmp'));
    try {
      assert.equal((await st.ipc('storage:save', state('b'))).ok, true);
    } finally { restore(); }
    assert.equal(fs.readFileSync(file, 'utf8'), state('b'));
    assert.equal(fs.readFileSync(file + '.bak', 'utf8'), state('a'));
    assert.equal(fs.existsSync(file + '.tmp'), false);
  });

  await t.test('tmp を書く writeFile が EBUSY で 1 回失敗しても、やり直して保存できる', async () => {
    const restore = failNext('writeFile', 1, 'EBUSY');
    try {
      assert.equal((await st.ipc('storage:save', state('c'))).ok, true);
    } finally { restore(); }
    assert.equal(fs.readFileSync(file, 'utf8'), state('c'));
  });

  await t.test('本体を .bak へ回した後に置き換えられず本体がないときは、次の起動で書き終わった .tmp を読む', async () => {
    fs.writeFileSync(file + '.tmp', state('d'));
    fs.renameSync(file, file + '.bak');
    const r = await st.ipc('storage:load');
    assert.equal(r.ok, true);
    assert.equal(r.json, state('d'), '.bak（c）より新しい .tmp（d）を読む');
  });

  await t.test('.tmp が書きかけ（JSON が壊れている）なら、今までどおり .bak を読む', async () => {
    fs.writeFileSync(file + '.tmp', '{"schemaVersion":1,"desi');
    const r = await st.ipc('storage:load');
    assert.equal(r.json, state('c'));
    assert.match(r.notice, /見つからない/);
  });
});

// デバッグとリリースの見直し①-6: 本体が読めず .bak から起動した後の最初の保存で、読めない本体が .bak に回り、良い .bak を上書きしていた
test('storage.js — 本体が読めず .bak から起動した後の最初の保存では、良い .bak を残す（見直し①-6）', async (t) => {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const file = path.join(st.dataDir, 'designs.json');
  const state = (id) => JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id }] });
  await st.ipc('storage:save', state('a'));
  await st.ipc('storage:save', state('b'));
  fs.writeFileSync(file, '{broken');
  const r = await st.ipc('storage:load');
  assert.equal(r.json, state('a'), '.bak から読む');
  assert.equal((await st.ipc('storage:save', state('c'))).ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), state('c'));
  assert.equal(fs.readFileSync(file + '.bak', 'utf8'), state('a'), '読めない本体を .bak へ回さない');
  assert.equal((await st.ipc('storage:save', state('d'))).ok, true);
  assert.equal(fs.readFileSync(file + '.bak', 'utf8'), state('c'), '2 回目からは今までどおり本体を .bak へ回す');
});

// v2.2.2 の K4: 本体が一瞬使用中なだけで .bak を読むと、最後の保存が消える。使用中の間は待って、本体を読む
test('storage.js — 本体が一時的に使用中でも、少し待って本体を読む。.bak に切り替えない（K4）', async (t) => {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const fsp = fs.promises;
  const file = path.join(st.dataDir, 'designs.json');
  const state = (id) => JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id }] });
  await st.ipc('storage:save', state('a'));
  await st.ipc('storage:save', state('b'));
  const orig = fsp.readFile;
  t.after(() => { fsp.readFile = orig; });
  // names のファイル（データのフォルダの中）の読み取りを、合わせて n 回だけ失敗させる
  const failRead = (names, n, code) => {
    const files = [].concat(names).map((x) => path.join(st.dataDir, x));
    let left = n;
    let calls = 0;
    fsp.readFile = async (f, ...rest) => {
      if (!files.includes(String(f))) return orig(f, ...rest);
      calls += 1;
      if (left > 0) { left -= 1; throw Object.assign(new Error(code), { code }); }
      return orig(f, ...rest);
    };
    return () => calls;
  };
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    failRead('designs.json', 2, code);
    const r = await st.ipc('storage:load');
    assert.deepEqual([r.ok, r.json, r.notice], [true, state('b'), null], code);
  }
  assert.equal(fs.readdirSync(st.dataDir).filter((n) => n.includes('unreadable')).length, 0, '読めない本体の写しを作らない');
  // 待っても使用中の時は、.bak を開かずに失敗を返す（保存を止める。v2.2.2 の検査の指摘で、.bak を読む動作から変更した。test/v222-storage-busy.test.js）
  failRead('designs.json', Infinity, 'EBUSY');
  const t0 = Date.now();
  const r2 = await st.ipc('storage:load');
  assert.ok(Date.now() - t0 >= 3000, '約 3 秒は読み直す');
  assert.deepEqual([r2.ok, r2.busy, r2.json], [false, true, undefined]);
  // ファイルがない時は、待たずに .bak を読む
  fs.unlinkSync(file);
  const calls = failRead('designs.json', 0, '');
  assert.equal((await st.ipc('storage:load')).json, state('a'));
  assert.equal(calls(), 1);
  // 本体も .bak も使用中のままの時は、合わせて約 3 秒で失敗を返す（保存を止める）
  fs.writeFileSync(file, state('b'));
  failRead(['designs.json', 'designs.json.bak'], Infinity, 'EPERM');
  const t1 = Date.now();
  assert.equal((await st.ipc('storage:load')).ok, false);
  assert.ok(Date.now() - t1 < 5000, `待ちは、ファイルごとに約 3 秒ずつではなく、合わせて約 3 秒（${Date.now() - t1} ms）`);
});
