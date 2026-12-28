// test/v222-in-use-marks.test.js — データの保存先を 2 台以上で使用した時の、使用中の印と通知（v2.2.2 の K2）
// 印をパソコンごとのファイル in-use-<番号>.json に分け、使用中にも 10 分ごとに確認する。旧版（v2.2.1 まで）のために in-use.json も書く。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const U = require('../data-in-use');
const F = require('../data-folder');
const L = require('../data-location');
const { prepareDataLocation, QUESTIONS } = require('../data-location-startup');
const { moveData, finishCleanup } = require('../data-move');
const { bootApp } = require('./harness');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-in-use-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const pc = (host, extra = {}) => ({ host, user: `user-${host}`, pid: 4321, appVersion: '2.2.2', startedAt: ago(0), updatedAt: ago(0), ...extra });
const hostsOf = (marks) => marks.map((m) => m.host).sort().join();
const legacyOf = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'in-use.json'), 'utf8')).host; } catch (_) { return null; } };
const C = pc('PC-C');

test('K2: B が後から開いて先に終了しても、A の印が残り、C に使用中と分かる（旧版が読む in-use.json も、A のまま）', async (t) => {
  const dir = tmpDir(t);
  const [a, b] = [pc('PC-A'), pc('PC-B')];
  const holdA = U.holdMark(dir, a);
  await holdA.ready;
  const holdB = U.holdMark(dir, b);
  await holdB.ready;
  assert.equal(hostsOf(await U.otherUsers(dir, C)), 'PC-A,PC-B');
  assert.equal(legacyOf(dir), 'PC-A', '使用中のほかのパソコンの in-use.json を上書きしない');
  await holdB.stop();
  assert.equal(hostsOf(await U.otherUsers(dir, C)), 'PC-A');
  assert.equal(legacyOf(dir), 'PC-A');
  await holdA.stop();
  assert.deepEqual(fs.readdirSync(dir).filter(U.isMarkFile), [], '全員が終了すると、印は残らない');
});

test('K2: 先に開いた A が終了すると、in-use.json は使用中の B の内容になる（旧版の C にも警告が表示される）', async (t) => {
  const dir = tmpDir(t);
  const holdA = U.holdMark(dir, pc('PC-A'));
  await holdA.ready;
  const holdB = U.holdMark(dir, pc('PC-B'));
  await holdB.ready;
  await holdA.stop();
  assert.equal(legacyOf(dir), 'PC-B');
  assert.equal(hostsOf(await U.otherUsers(dir, C)), 'PC-B');
  await holdB.stop();
  assert.equal(legacyOf(dir), null);
});

test('K2: 10 分ごとの確認で、後から開いたパソコンを、先に使用していた A に 1 回だけ通知する。旧版の印も通知する', async (t) => {
  const dir = tmpDir(t);
  const told = [];
  const holdA = U.holdMark(dir, pc('PC-A'), { onJoined: (marks) => { told.push(hostsOf(marks)); return true; } });
  t.after(() => holdA.stop());
  await holdA.ready;
  await holdA.refresh();
  assert.deepEqual(told, [], '自分だけの時は通知しない');
  const holdB = U.holdMark(dir, pc('PC-B'));
  t.after(() => holdB.stop());
  await holdB.ready;
  await holdA.refresh();
  await holdA.refresh();
  assert.deepEqual(told, ['PC-B']);
  await U.writeMark(dir, pc('PC-OLD', { appVersion: '2.2.1' })); // 旧版は in-use.json を上書きする
  await holdA.refresh();
  assert.deepEqual(told, ['PC-B', 'PC-OLD']);
  assert.equal(legacyOf(dir), 'PC-OLD');
});

test('K2: 通知を表示できなかった時（ウィンドウがまだない時）は、次の確認で通知する', async (t) => {
  const dir = tmpDir(t);
  let shown = false;
  let n = 0;
  const holdA = U.holdMark(dir, pc('PC-A'), { onJoined: () => { n += 1; return shown; } });
  t.after(() => holdA.stop());
  await holdA.ready;
  fs.writeFileSync(path.join(dir, 'in-use-0123456789ab.json'), JSON.stringify(pc('PC-B')));
  await holdA.refresh();
  shown = true;
  await holdA.refresh();
  await holdA.refresh();
  assert.equal(n, 2);
});

test('K2: 30 分より前の印は使用中とみなさず、in-use.json を自分の印に書き換える。このパソコンの終わったプロセスの印は、起動の時に削除する', async (t) => {
  const dir = tmpDir(t);
  const me = U.ownMark('2.2.2');
  const old = pc('PC-B', { startedAt: ago(U.ACTIVE_MS * 2), updatedAt: ago(U.ACTIVE_MS + 1000) });
  await U.writeMark(dir, old);
  const dead = path.join(dir, 'in-use-aaaaaaaaaaaa.json');
  fs.writeFileSync(dead, JSON.stringify({ ...me, pid: 2147483000 }));
  const other = path.join(dir, 'in-use-bbbbbbbbbbbb.json');
  fs.writeFileSync(other, JSON.stringify(old));
  assert.deepEqual(await U.otherUsers(dir, me), []);
  const hold = U.holdMark(dir, me);
  await hold.ready;
  assert.equal(legacyOf(dir), me.host);
  assert.equal(fs.existsSync(dead), false);
  assert.equal(fs.existsSync(other), true, 'ほかのパソコンの印は削除しない');
  await hold.stop();
});

test('K2: 書き込みの途中の印と、一時的に使用中（EBUSY）の印は、読み直す。共有フォルダを一覧できない時は、ほかの印なしとして続ける', async (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'in-use-0123456789ab.json');
  fs.writeFileSync(file, '{"host":"PC-');
  setTimeout(() => fs.writeFileSync(file, JSON.stringify(pc('PC-B'))), 60);
  assert.equal(hostsOf(await U.otherUsers(dir, C)), 'PC-B');
  const orig = fs.promises.readFile;
  let failed = 0;
  fs.promises.readFile = async (...args) => {
    if (failed < 1) { failed += 1; throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); }
    return orig(...args);
  };
  try {
    assert.equal(hostsOf(await U.otherUsers(dir, C)), 'PC-B');
  } finally {
    fs.promises.readFile = orig;
  }
  assert.deepEqual(await U.otherUsers(path.join(dir, 'ない'), C), []);
});

test('K2: 終了の後に、途中だった印の更新が印を書き直さない', async (t) => {
  const dir = tmpDir(t);
  const hold = U.holdMark(dir, pc('PC-A'));
  await hold.ready;
  const running = hold.refresh();
  await hold.stop();
  await running;
  assert.deepEqual(fs.readdirSync(dir).filter(U.isMarkFile), []);
});

test('K2: 起動の時に、使用中のパソコンを全部表示して 1 回だけ聞く。［開く］を選んだ後は、聞いたパソコンを通知しない', async (t) => {
  const userData = tmpDir(t);
  const dir = path.join(userData, 'share', L.DATA_FOLDER_NAME);
  fs.mkdirSync(dir, { recursive: true });
  L.writeLocation(userData, { dir });
  fs.writeFileSync(path.join(dir, 'in-use-111111111111.json'), JSON.stringify(pc('PC-A')));
  fs.writeFileSync(path.join(dir, 'in-use-222222222222.json'), JSON.stringify(pc('PC-B')));
  await U.writeMark(dir, pc('PC-A')); // 旧版のための同じ印は、重ねて数えない
  const asked = [];
  const told = [];
  const place = await prepareDataLocation({ userData, ask: async (kind, ...args) => { asked.push([kind, ...args]); return 'open'; }, onJoined: (marks) => { told.push(hostsOf(marks)); return true; } });
  t.after(() => place.holder.stop());
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], 'inUse');
  assert.equal(hostsOf(asked[0][1]), 'PC-A,PC-B');
  await place.holder.refresh();
  assert.deepEqual(told, []);
  const q = QUESTIONS.inUse(asked[0][1], dir);
  assert.match(q.message, /PC-A（user-PC-A）、PC-B（user-PC-B）が、/);
  assert.equal(q.detail.split('始めた時刻').length - 1, 2);
  assert.match(QUESTIONS.inUse([pc('PC-A')], dir).message, /^PC-A（user-PC-A）が、データの保存先（/);
});

test('K2: データを移す時に、印をコピーしない。移す前のフォルダをほかのパソコンが使用中なら残す', async (t) => {
  const userData = tmpDir(t);
  const from = L.defaultDataDir(userData);
  fs.mkdirSync(from, { recursive: true });
  fs.writeFileSync(path.join(from, 'designs.json'), '{"schemaVersion":4,"designs":[]}');
  fs.writeFileSync(path.join(from, 'in-use.json'), JSON.stringify(pc('PC-B')));
  fs.writeFileSync(path.join(from, 'in-use-0123456789ab.json'), JSON.stringify(pc('PC-B')));
  const to = path.join(userData, 'share', L.DATA_FOLDER_NAME);
  await moveData({ from, to });
  assert.deepEqual(fs.readdirSync(to).filter((n) => n.startsWith('in-use')), []);
  assert.ok(fs.existsSync(path.join(to, 'designs.json')));
  fs.unlinkSync(path.join(from, 'in-use.json')); // 印がパソコンごとのファイルだけの時も、使用中と分かる
  L.writeLocation(userData, { dir: to, cleanup: from });
  assert.deepEqual(await finishCleanup({ userData, currentDir: to, me: U.ownMark('2.2.2') }), { kept: from, reason: 'inUse' });
});

test('K2: 使用中の通知を画面の帯に表示する。保存は止めず、保存の失敗の通知と重なっても、接続が戻った後に残る', async () => {
  let notify = null;
  let recovered = null;
  let fail = false;
  let saves = 0;
  const storage = {
    ipc: async (channel) => {
      if (channel === 'storage:load') return { ok: true, json: null, notice: null };
      saves += 1;
      return fail ? { ok: false, error: '接続できません' } : { ok: true };
    },
  };
  const app = bootApp({ storage });
  Object.assign(app.window.storageAPI, { onRecovered: (cb) => { recovered = cb; }, onJoined: (cb) => { notify = cb; } }); // ページが受け取りを始めるのは、読み込みの後
  const T = await app.api();
  const banner = app.document.querySelector('#banner');
  assert.equal(typeof notify, 'function');
  notify('PC-B（user-b）が、データの保存先を使っています。');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /PC-B/);
  T.actions.createDesign('顧客管理', 'kintone');
  await T.store.whenSaved();
  assert.ok(saves > 0, '保存は止めない');
  fail = true;
  T.actions.createDesign('受注管理', 'kintone');
  await T.store.whenSaved().catch(() => {});
  assert.match(banner.textContent, /接続できません/);
  recovered();
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /PC-B/);
  app.window.close();
});
