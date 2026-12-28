'use strict';
// 保存の途中で停止した時の復旧（v2.2.2 の K38）。
// 停止は、fs.promises の関数が途中で失敗した後に、もう一度読み込む形で再現する（その時点のファイルが、起動し直した時のファイルと同じになる）。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMainStorage } = require('./harness');

const fsp = fs.promises;
const state = (id) => JSON.stringify({ schemaVersion: 1, settings: { customTargets: [] }, designs: [{ id }] });
const failure = (code) => Object.assign(new Error(`${code}: 失敗`), { code });
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

// 本体を .bak へ回した後に停止した状態（本体なし・.tmp に d・.bak に c）を作り、起動して d を読む
async function stopped(t) {
  const st = createMainStorage();
  t.after(() => st.cleanup());
  const file = path.join(st.dataDir, 'designs.json');
  await st.ipc('storage:save', state('c'));
  fs.writeFileSync(`${file}.tmp`, state('d'));
  fs.renameSync(file, `${file}.bak`);
  assert.equal((await st.ipc('storage:load')).json, state('d'));
  return { st, file };
}
// fs.promises の関数を差し替える。戻すのは t.after と戻り値の関数
function patch(t, name, make) {
  const orig = fsp[name];
  fsp[name] = make(orig);
  const restore = () => { fsp[name] = orig; };
  t.after(restore);
  return restore;
}

test('K38: .tmp から復旧した後の最初の保存で、.tmp を書いている途中に停止しても、復旧した内容が残る', async (t) => {
  const { st, file } = await stopped(t);
  const restore = patch(t, 'writeFile', (orig) => async (f, text, ...rest) => {
    if (!String(f).endsWith('designs.json.tmp')) return orig(f, text, ...rest);
    await orig(f, String(text).slice(0, 20), ...rest); // 書きかけで停止
    throw failure('EIO');
  });
  assert.equal((await st.ipc('storage:save', state('e'))).ok, false);
  restore();
  const r = await st.ipc('storage:load');
  assert.deepEqual([r.ok, r.json, r.notice], [true, state('d'), null], '1 つ前の保存（c）に戻らない');
});

test('K38: 復旧した .tmp を正式な名前に変えてから保存する。1 つ前の保存（.bak）には、復旧した内容が残る', async (t) => {
  const { st, file } = await stopped(t);
  assert.equal((await st.ipc('storage:save', state('e'))).ok, true);
  assert.deepEqual([read(file), read(`${file}.bak`), read(`${file}.tmp`)], [state('e'), state('d'), null]);
});

for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
  test(`K38: 復旧した .tmp の名前を変えられない時（${code}）は、上書きせずに保存の失敗とし、変えられるようになったら保存する`, async (t) => {
    const { st, file } = await stopped(t);
    const restore = patch(t, 'rename', (orig) => async (from, to) => {
      if (String(from).endsWith('designs.json.tmp')) throw failure(code);
      return orig(from, to);
    });
    const r = await st.ipc('storage:save', state('e'));
    restore();
    assert.equal(r.ok, false);
    assert.deepEqual([read(file), read(`${file}.tmp`)], [null, state('d')], '.tmp を上書きしない');
    assert.equal((await st.ipc('storage:load')).json, state('d'));
    assert.equal((await st.ipc('storage:save', state('e'))).ok, true);
    assert.deepEqual([read(file), read(`${file}.bak`)], [state('e'), state('d')]);
  });
}

test('K38: .tmp が使用中で中身を確認できない時も、上書きせずに保存の失敗とする', async (t) => {
  const { st, file } = await stopped(t);
  const restore = patch(t, 'readFile', (orig) => async (f, ...rest) => {
    if (String(f).endsWith('designs.json.tmp')) throw failure('EBUSY');
    return orig(f, ...rest);
  });
  assert.equal((await st.ipc('storage:save', state('e'))).ok, false);
  restore();
  assert.equal(read(`${file}.tmp`), state('d'));
});

test('K38: 書きかけの .tmp（読めない中身）は、正式な名前に変えずに上書きする。本体がある時の .tmp も、正式な名前に変えない', async (t) => {
  const { st, file } = await stopped(t);
  fs.writeFileSync(`${file}.tmp`, '{"schemaVersion":1,"desi');
  assert.equal((await st.ipc('storage:save', state('e'))).ok, true);
  assert.deepEqual([read(file), read(`${file}.bak`)], [state('e'), state('c')], '良い .bak を残す');
  fs.writeFileSync(`${file}.tmp`, state('古い'));
  assert.equal((await st.ipc('storage:save', state('f'))).ok, true);
  assert.deepEqual([read(file), read(`${file}.bak`)], [state('f'), state('e')]);
});

test('K38: どの書き込み・改名の途中で停止しても、直前の保存か新しい保存のどちらかを読む', async (t) => {
  // 2 回の保存（d の復旧 → e → f）で、書き込みと改名を合わせて何回目に停止するかを、順に全部試す
  for (let stopAt = 1; stopAt <= 7; stopAt += 1) {
    const { st, file } = await stopped(t);
    let n = 0;
    const count = (orig, partial) => async (...args) => {
      if (!String(args[0]).startsWith(file)) return orig(...args);
      n += 1;
      if (n < stopAt) return orig(...args);
      if (n === stopAt && partial) await orig(args[0], String(args[1]).slice(0, 30), ...args.slice(2));
      throw failure('EIO'); // 停止した後は、何も書けない
    };
    const undo = [patch(t, 'writeFile', (o) => count(o, true)), patch(t, 'rename', (o) => count(o, false))];
    let last = 'd';
    let next = 'd';
    for (const id of ['e', 'f']) {
      next = id;
      if (!(await st.ipc('storage:save', state(id))).ok) break;
      last = id;
    }
    undo.forEach((f) => f());
    const r = await st.ipc('storage:load');
    assert.ok(r.ok && [state(last), state(next)].includes(r.json), `${stopAt} 回目で停止: ${r.json}（直前 ${last}・途中 ${next}）`);
    st.cleanup();
  }
});
