'use strict';
// AI の出力のフォルダを、データの保存先へ移す処理の試験（2026-12-21・検査の指摘の直し）。
//  A1 データの保存先を ドキュメント\モックイメージメーカー にすると、2 つの AI の出力のフォルダが同じになる。重なる時は移さない・削除しない
//  B1 共有フォルダへ入れる時の名前の変更をやり直す。前に途中で失敗して入れ終わったファイル（名前と中身が同じ）は、「(2)」で入れ直さない
//  B2 再起動の後に削除するのは、複製して照らし合わせたファイル（名前と中身が同じ）だけ（照らし合わせの後に AI が書いたファイルは残す）
//  N-C1 同じフォルダを別の道（ジャンクション・割り当てたドライブ・ドキュメントのリダイレクト）で指す時も重なりと見分ける（実際の場所の比較と、一時ファイルによる確認）
// 一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const AI = require('../data-ai-output');
const { moveData, finishCleanup } = require('../data-move');
const { initDataLocation } = require('../data-location-main');
const { initStorage } = require('../storage');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'data-ai-output-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const seed = (dir) => { write(path.join(dir, 'designs.json'), JSON.stringify({ schemaVersion: 4, systems: [] })); write(path.join(dir, 'files', 'y-1', 'm.pdf'), 'x'.repeat(100)); };
const seedAi = (dir, n) => { for (let i = 0; i < n; i += 1) write(path.join(dir, `画面-${i}.png`), 'p'.repeat(50)); };

// ウィンドウ「データの保存先」の受け口（IPC）を、今の保存先 current で用意する
function openWindow(userData, docs, current) {
  L.writeLocation(userData, { dir: current });
  const handlers = {};
  const app = { getPath: (n) => (n === 'documents' ? docs : userData) };
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const storage = initStorage(app, ipcMain, { dataDir: current });
  initDataLocation({ app, ipcMain, storage, holder: { stop: async () => {} }, headless: true, restart: () => {} });
  return handlers;
}

test('A1: データの保存先が ドキュメント\\モックイメージメーカー の時は、ドキュメントに残っている AI の出力を表示せず、移す依頼も断る（ファイルは消えない）', async (t) => {
  const userData = tmpDir(t);
  const docs = path.join(userData, 'Documents');
  const current = path.join(docs, 'モックイメージメーカー');
  seed(current);
  const docsAi = AI.documentsAiDir(docs);
  seedAi(docsAi, 3);
  const h = openWindow(userData, docs, current);
  const info = await h['dataLocation:info']({});
  assert.equal(info.ai.dir, current, 'AI の出力は、データの保存先の直下に書く（v2.2.3）');
  assert.equal(info.ai.inbox, docsAi, 'ドキュメントの AI の出力は、保存先の中の「AI の出力」（整理を待つ受け入れのフォルダ）と同じ');
  assert.deepEqual([info.ai.files, info.aiLeft], [3, null]);
  const r = await h['dataLocation:moveAi']({});
  assert.deepEqual([r.ok, r.error.code], [false, 'no_target']);
  assert.equal(fs.readdirSync(docsAi).length, 3);
  await assert.rejects(AI.moveAiOutput({ from: docsAi, to: docsAi }), /同じフォルダ/);
  await assert.rejects(AI.moveAiOutput({ from: docs, to: docsAi }), /同じフォルダ/, '一方がもう一方の中にある時も断る');
  assert.equal(fs.readdirSync(docsAi).length, 3);
});

test('A1: 指し先の cleanupAi が今の保存先と重なる時は、再起動の後に何も削除しない', async (t) => {
  const userData = tmpDir(t);
  const docsAi = AI.documentsAiDir(path.join(userData, 'Documents'));
  seedAi(docsAi, 2);
  const to = path.join(docsAi, 'モックイメージメーカー'); // ドキュメントの AI の出力の中を保存先にした
  seed(to);
  seedAi(path.join(to, 'AI の出力'), 1);
  L.writeLocation(userData, { dir: to, cleanupAi: docsAi });
  assert.deepEqual(await finishCleanup({ userData, currentDir: to }), { aiRemoved: null });
  assert.equal(fs.readdirSync(docsAi).length, 3, '2 件と保存先のフォルダが残る');
  assert.equal(fs.readdirSync(path.join(to, 'AI の出力')).length, 1);
  assert.deepEqual(L.readLocation(userData), { dir: to, cleanup: null });
});

test('B1: 名前の変更が一時的に EPERM で失敗してもやり直す。途中で失敗した後にもう一度移しても、「(2)」の複製を作らない', async (t) => {
  const userData = tmpDir(t);
  const from = AI.documentsAiDir(path.join(userData, 'Documents'));
  seedAi(from, 3);
  const to = path.join(userData, 'share', 'モックイメージメーカー', 'AI の出力');
  const orig = fs.promises.rename;
  t.after(() => { fs.promises.rename = orig; F.timing.BUSY_LIMIT_MS = 30000; });
  let n = 0;
  fs.promises.rename = async (...a) => { n += 1; if (n === 2) throw Object.assign(new Error('EPERM のまね'), { code: 'EPERM' }); return orig(...a); };
  F.timing.BUSY_LIMIT_MS = 2000;
  const first = AI.documentsAiDir(path.join(userData, 'Documents2'));
  seedAi(first, 2);
  const r1 = await AI.moveAiOutput({ from: first, to: path.join(userData, 'share2', 'AI の出力') });
  assert.equal(r1.files, 2, '一時的な EPERM はやり直して移せる');
  assert.equal(fs.readdirSync(path.join(userData, 'share2', 'AI の出力')).length, 2);
  // 2 件目からずっと失敗する（共有フォルダの接続が切れた）
  n = 0;
  fs.promises.rename = async (...a) => { n += 1; if (n >= 2) throw Object.assign(new Error('EPERM のまね'), { code: 'EPERM' }); return orig(...a); };
  F.timing.BUSY_LIMIT_MS = 300;
  await assert.rejects(AI.moveAiOutput({ from, to }));
  fs.promises.rename = orig;
  assert.equal(fs.readdirSync(from).length, 3, '元は 3 件とも残る');
  assert.equal(fs.readdirSync(to).length, 1, '1 件目は入れ終わっている');
  const r2 = await AI.moveAiOutput({ from, to });
  assert.equal(r2.removed, true);
  assert.deepEqual(fs.readdirSync(to).sort(), ['画面-0.png', '画面-1.png', '画面-2.png'], '入れ終わった 1 件を「(2)」で入れ直さない');
  assert.equal(fs.existsSync(from), false);
});

test('B2: 既定の場所から移す時、照らし合わせの後に AI が書いたファイルは、再起動の後も削除しない（複製したファイルだけを削除する）', async (t) => {
  const userData = tmpDir(t);
  const from = L.defaultDataDir(userData);
  seed(from);
  const docsAi = AI.documentsAiDir(path.join(userData, 'Documents'));
  write(path.join(docsAi, '前の出力.pdf'), 'a');
  write(path.join(docsAi, '図', '前の図.png'), 'aa');
  const to = path.join(userData, 'share', 'モックイメージメーカー');
  await moveData({ from, to, aiFrom: docsAi });
  write(path.join(docsAi, '移す途中の出力.pdf'), 'b'); // 照らし合わせの後・指し先を書く前に、AI が export_design で書いた
  L.writeLocation(userData, { dir: to, cleanup: from, cleanupAi: docsAi });
  assert.deepEqual(await finishCleanup({ userData, currentDir: to }), { removed: from, aiRemoved: null, aiLeft: 1 });
  assert.deepEqual(fs.readdirSync(docsAi), ['移す途中の出力.pdf'], '複製したファイルと空になったフォルダだけを削除する');
  assert.deepEqual(L.readLocation(userData), { dir: to, cleanup: null });
  const h = openWindow(userData, path.join(userData, 'Documents'), to);
  const info = await h['dataLocation:info']({});
  assert.equal(info.aiLeft.files, 1, '残ったファイルは、ウィンドウの［AI の出力を保存先へ移す…］で移せる');
});

test('B1: 保存先に同じ名前・同じ大きさで中身が違うファイルがある時は、入れ終わったものとみなさず「名前 (2)」で入れる（元のファイルを失わない）', async (t) => {
  const userData = tmpDir(t);
  const from = AI.documentsAiDir(path.join(userData, 'Documents'));
  write(path.join(from, '画面-0.png'), 'p'.repeat(50));
  write(path.join(from, '画面-1.png'), 'p'.repeat(50));
  const to = path.join(userData, 'share', 'モックイメージメーカー', 'AI の出力');
  write(path.join(to, '画面-0.png'), 'q'.repeat(50)); // 同じ大きさで中身が違う
  write(path.join(to, '画面-1.png'), 'p'.repeat(50)); // 前に入れ終わった（中身も同じ）
  await AI.moveAiOutput({ from, to });
  assert.deepEqual(fs.readdirSync(to).sort(), ['画面-0 (2).png', '画面-0.png', '画面-1.png']);
  assert.equal(fs.readFileSync(path.join(to, '画面-0.png'), 'utf8'), 'q'.repeat(50));
  assert.equal(fs.readFileSync(path.join(to, '画面-0 (2).png'), 'utf8'), 'p'.repeat(50), 'ドキュメントのファイルの中身が残る');
});

test('B2: 再起動の後の削除では、保存先に同じ名前・同じ大きさで中身が違うファイルがある時は、ドキュメントのファイルを削除しない', async (t) => {
  const userData = tmpDir(t);
  const from = L.defaultDataDir(userData);
  seed(from);
  const docsAi = AI.documentsAiDir(path.join(userData, 'Documents'));
  write(path.join(docsAi, '出力-1.pdf'), 'a');
  write(path.join(docsAi, '出力-2.pdf'), 'b');
  const to = path.join(userData, 'share', 'モックイメージメーカー');
  await moveData({ from, to, aiFrom: docsAi });
  write(path.join(to, 'AI の出力', '出力-2.pdf'), 'c'); // 保存先の複製が、同じ大きさの別の中身になった
  L.writeLocation(userData, { dir: to, cleanup: from, cleanupAi: docsAi });
  assert.deepEqual(await finishCleanup({ userData, currentDir: to }), { removed: from, aiRemoved: null, aiLeft: 1 });
  assert.deepEqual(fs.readdirSync(docsAi), ['出力-2.pdf']);
  assert.equal(fs.readFileSync(path.join(docsAi, '出力-2.pdf'), 'utf8'), 'b');
});

// 同じフォルダを別の道で指す（割り当てたドライブ・ドキュメントのリダイレクトの代わりに、ジャンクションを使う）
function aliasOf(t, target, alias) {
  fs.symlinkSync(target, alias, 'junction');
  t.after(() => { try { fs.unlinkSync(alias); } catch (_) { /* tmpDir の片付けで消えた */ } });
  return alias;
}
// 実際の場所を解決できない時（割り当てたドライブを解決できない環境など）のまね
function failRealpath(t) {
  const orig = fs.promises.realpath;
  fs.promises.realpath = async () => { throw Object.assign(new Error('解決できない'), { code: 'EINVAL' }); };
  t.after(() => { fs.promises.realpath = orig; });
}
const leftNames = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null);

test('N-C1: ドキュメントの AI の出力と <保存先>\\AI の出力が、別の道で同じフォルダを指す時は、移さず何も削除しない', async (t) => {
  const root = tmpDir(t);
  const docs = path.join(root, 'Documents');
  const docsAi = AI.documentsAiDir(docs);
  seedAi(docsAi, 3);
  const alias = aliasOf(t, docs, path.join(root, 'H-drive'));
  const to = path.join(alias, 'モックイメージメーカー', AI.AI_OUTPUT_FOLDER);
  assert.equal(await AI.foldersOverlap(docsAi, to), true, '実際の場所で比べると重なる');
  await assert.rejects(AI.moveAiOutput({ from: docsAi, to }), /何も削除していません/);
  assert.deepEqual(leftNames(docsAi), ['画面-0.png', '画面-1.png', '画面-2.png']);
  const current = path.join(alias, 'モックイメージメーカー');
  seed(current);
  const h = openWindow(root, docs, current);
  assert.equal((await h['dataLocation:info']({})).aiLeft, null, '［AI の出力を保存先へ移す…］を表示しない');
  assert.equal((await h['dataLocation:moveAi']({})).error.code, 'no_target');
  assert.deepEqual(leftNames(docsAi).filter((n) => n.endsWith('.png')).length, 3);
});

test('N-C1: 実際の場所を解決できない時も、一時ファイルによる確認で同じフォルダと見分け、何も削除しない（一時ファイルは残さない）', async (t) => {
  const root = tmpDir(t);
  const docsAi = AI.documentsAiDir(path.join(root, 'Documents'));
  seedAi(docsAi, 3);
  const alias = aliasOf(t, path.join(root, 'Documents'), path.join(root, 'H-drive'));
  const to = path.join(alias, 'モックイメージメーカー', AI.AI_OUTPUT_FOLDER);
  failRealpath(t);
  assert.equal(await AI.foldersOverlap(docsAi, to), false, '文字だけでは見分けられない');
  assert.equal(await AI.maybeSameFolder(to, docsAi), true);
  assert.equal(await AI.maybeSameFolder(path.join(root, 'share'), docsAi), true, '一時ファイルを書けない時は、同じフォルダでないと確かめられない');
  fs.mkdirSync(path.join(root, 'share'));
  assert.equal(await AI.maybeSameFolder(path.join(root, 'share'), docsAi), false);
  await assert.rejects(AI.moveAiOutput({ from: docsAi, to }), /何も削除していません/);
  assert.deepEqual(leftNames(docsAi), ['画面-0.png', '画面-1.png', '画面-2.png'], '一時ファイルは残らない');
  assert.deepEqual(leftNames(path.join(root, 'share')), []);
});

test('N-C1: 再起動の後の削除で、cleanupAi が今の保存先の AI の出力と別の道で同じフォルダの時は、何も削除しない', async (t) => {
  const root = tmpDir(t);
  const to = path.join(root, 'share', 'モックイメージメーカー');
  seed(to);
  seedAi(path.join(to, AI.AI_OUTPUT_FOLDER), 3);
  const alias = aliasOf(t, path.join(to, AI.AI_OUTPUT_FOLDER), path.join(root, 'H-drive'));
  failRealpath(t);
  L.writeLocation(root, { dir: to, cleanupAi: alias });
  assert.deepEqual(await finishCleanup({ userData: root, currentDir: to }), { aiRemoved: null });
  assert.deepEqual(leftNames(path.join(to, AI.AI_OUTPUT_FOLDER)), ['画面-0.png', '画面-1.png', '画面-2.png']);
  assert.deepEqual(L.readLocation(root), { dir: to, cleanup: null });
});

test('B-C1: 移す先のフォルダに一時ファイルを書けない時は、「書き込めません」と知らせて断る（同じフォルダとは知らせない。何も削除しない）', async (t) => {
  const root = tmpDir(t);
  const from = AI.documentsAiDir(path.join(root, 'Documents'));
  seedAi(from, 2);
  const to = path.join(root, 'share', 'モックイメージメーカー', AI.AI_OUTPUT_FOLDER);
  const orig = fs.promises.writeFile;
  fs.promises.writeFile = async (file, ...a) => {
    if (String(file).includes('.mim-same-folder-check-')) throw Object.assign(new Error('書き込む権限がないまね'), { code: 'EACCES' });
    return orig(file, ...a);
  };
  t.after(() => { fs.promises.writeFile = orig; });
  await assert.rejects(AI.moveAiOutput({ from, to }), (e) => e.message.includes(`移す先のフォルダ（${to}）に書き込めません`) && !e.message.includes('同じフォルダ'));
  assert.equal(await AI.maybeSameFolder(to, from), true, '削除しない側に倒す動きは今のまま');
  assert.deepEqual(leftNames(from), ['画面-0.png', '画面-1.png']);
});
