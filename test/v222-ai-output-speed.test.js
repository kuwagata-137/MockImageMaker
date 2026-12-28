'use strict';
// AI の出力の保存先の変更と、出力ファイルの整理の処理時間を短くした所の試験（v2.2.2）。
// 読む量と回数を減らしても、元を削除する時の照合・違う中身の見分け・記録が正しいことを確かめる。
// 一時フォルダ（.devdata/test-tmp）だけを使う。見本は架空の業務だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const D = require('../data-ai-output');
const A = require('../data-ai-location');
const L = require('../data-location');
const O = require('../ai-output-organize');
const R = require('../ai-output-record');
const { dropMissingOutputs } = require('../data-moved-outputs');
const { knownFilesOf } = require('../data-moved-files');
const { createOutputWriter } = require('../ai-output-files');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const at = (n) => new Date(2026, 11, 1, 10, 0, n, 250);
const PLACE = 'kintone_営業アプリ';
const PDF = { name: '商談.pdf', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'design', id: 'd1', output: 'pdf' } };
const KB = 1024;
// 先頭と末尾は同じで、真ん中だけが違う 300 KB の中身
const middle = (c) => Buffer.concat([Buffer.alloc(140 * KB, 'a'), Buffer.alloc(20 * KB, c), Buffer.alloc(140 * KB, 'z')]);

function setup(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const base = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-speed-'));
  t.after(() => F.removeFolder(base));
  const [from, to] = [path.join(base, '前', 'AI の出力'), path.join(base, '後', 'AI の出力')];
  const put = (file, data, date) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); if (date) fs.utimesSync(file, date, date); };
  return { base, from, to, put };
}
const names = async (dir) => (await F.listFiles(dir)).map((f) => f.rel.split(path.sep).join('/')).filter((n) => !n.endsWith(R.RECORD_FILE)).sort();
function replace(t, name, make) {
  const orig = fs.promises[name];
  fs.promises[name] = make(orig);
  t.after(() => { fs.promises[name] = orig; });
}
// 出力ファイル（記録ファイルのほか）の中身を読んだ場所を控える
function watchReads(t) {
  const read = [];
  const note = (file) => { if (path.basename(String(file)) !== R.RECORD_FILE) read.push(path.basename(String(file))); };
  replace(t, 'open', (orig) => async (file, flags, ...a) => { if (flags === 'r') note(file); return orig(file, flags, ...a); });
  replace(t, 'readFile', (orig) => async (file, ...a) => { note(file); return orig(file, ...a); });
  const stream = fs.createReadStream;
  fs.createReadStream = (file, ...a) => { note(`全部:${path.basename(file)}`); return stream(file, ...a); };
  t.after(() => { fs.createReadStream = stream; });
  return read;
}
// 段階ごとに、何件中の何件まで知らせたか
const stepsOf = (seen) => Object.fromEntries(seen.map((p) => [p.comparing ? 'compare' : p.step || 'copy', [p.done, p.total]]));

test('変更先にそろっている時: 整理して名前とフォルダが変わっていても、中身を比べて、同じファイルと判別する', async (t) => {
  const s = setup(t);
  for (let n = 1; n <= 9; n += 1) s.put(path.join(s.from, n === 1 ? '商談.pdf' : `商談 (${n}).pdf`), `版 ${n}`, at(n));
  await D.moveAiOutput({ from: s.from, to: s.to, keepSource: true });
  await O.organize({ root: s.to, plan: await O.planOrganize({ root: s.to, catalog: [PDF] }) });
  const before = await names(s.to);
  const read = watchReads(t);
  const seen = [];
  const r = await D.moveAiOutput({ from: s.from, to: s.to, keepSource: true, onProgress: (p) => seen.push(p) });
  assert.deepEqual([r.files, r.skipped, read.length], [0, 9, 18], '名前が変わったファイルは、両方の中身を 1 回ずつ読む');
  assert.deepEqual(await names(s.to), before);
  assert.deepEqual([stepsOf(seen).list, stepsOf(seen).compare], [[10, 10], [9, 9]], '変更先の一覧は、記録ファイルを含む');
});

test('名前が同じ時: フォルダと大文字・小文字が違っていても、出力ファイルの中身を読まずに、同じファイルと判別する', async (t) => {
  const s = setup(t);
  for (let n = 1; n <= 5; n += 1) {
    s.put(path.join(s.from, 'AI の出力', `a${n}.pdf`), '同じ大きさ', at(1));
    s.put(path.join(s.to, PLACE, `A${n}.PDF`), '同じ大きさ', at(1));
  }
  const known = await knownFilesOf(s.from);
  const read = watchReads(t);
  const r = await D.moveAiOutput({ from: path.join(s.from, 'AI の出力'), to: s.to, keepSource: true });
  assert.deepEqual([r.files, r.skipped, read], [0, 5, []]);
  assert.deepEqual([await dropMissingOutputs({ from: s.from, to: s.to, files: known }), read], [known, []]);
});

test('更新日時が違う時は、中身で見分ける。先頭と末尾が違うファイルは全文を読まず、真ん中だけが違うファイルは別のファイルとしてコピーする', async (t) => {
  const s = setup(t);
  s.put(path.join(s.from, '端が違う.pdf'), Buffer.alloc(300 * KB, 'a'), at(1));
  s.put(path.join(s.to, 'x', '端が違う.pdf'), Buffer.alloc(300 * KB, 'b'), at(2));
  s.put(path.join(s.from, '中が違う.pdf'), Buffer.concat([middle('1'), Buffer.from('!')]), at(1));
  s.put(path.join(s.to, 'x', '中が違う.pdf'), Buffer.concat([middle('2'), Buffer.from('!')]), at(2));
  s.put(path.join(s.from, '同じ.pdf'), Buffer.concat([middle('3'), Buffer.from('!!')]), at(1));
  s.put(path.join(s.to, 'x', '同じ.pdf'), Buffer.concat([middle('3'), Buffer.from('!!')]), at(2));
  const read = watchReads(t);
  const r = await D.moveAiOutput({ from: s.from, to: s.to, keepSource: true });
  assert.deepEqual([r.files, r.skipped], [2, 1]);
  assert.deepEqual(read.filter((n) => n.startsWith('全部:')).sort(), ['全部:中が違う.pdf', '全部:中が違う.pdf', '全部:同じ.pdf', '全部:同じ.pdf'].sort());
  assert.deepEqual(await names(s.to), ['x/端が違う.pdf', 'x/中が違う.pdf', 'x/同じ.pdf', '端が違う.pdf', '中が違う.pdf'].sort());
});

test('大きさと更新日時が同じファイルが 2 つ以上ある時は、中身で見分ける', async (t) => {
  const s = setup(t);
  s.put(path.join(s.from, 'a.pdf'), 'いち', at(1));
  s.put(path.join(s.from, 'b.pdf'), 'にに', at(1));
  s.put(path.join(s.to, 'x', 'c.pdf'), 'にに', at(1));
  const r = await D.moveAiOutput({ from: s.from, to: s.to, keepSource: true });
  assert.deepEqual([r.files, r.skipped], [1, 1]);
  assert.deepEqual((await names(s.to)).map((n) => fs.readFileSync(path.join(s.to, n), 'utf8')).sort(), ['いち', 'にに'].sort());
});

test('元を削除する時: 大きさと更新日時と先頭と末尾が同じでも、中身が違えばコピーしてから削除する', async (t) => {
  const s = setup(t);
  for (const keepSource of [false, true]) {
    s.put(path.join(s.from, '商談.pdf'), middle('1'), at(1));
    s.put(path.join(s.to, 'x', '商談.pdf'), middle('2'), at(1));
    const seen = [];
    const r = await D.moveAiOutput({ from: s.from, to: s.to, keepSource, verify: true, onProgress: (p) => seen.push(p) });
    assert.deepEqual([r.files, r.skipped, r.removed], [1, 0, !keepSource]);
    assert.ok(fs.readFileSync(path.join(s.to, '商談.pdf')).equals(middle('1')));
    assert.deepEqual([stepsOf(seen).check, stepsOf(seen).merge, stepsOf(seen).remove], [[1, 1], [1, 1], keepSource ? undefined : [1, 1]]);
    await F.removeFolder(s.to);
  }
});

test('元を削除する時: コピーしたファイルの中身が違えば（大きさは同じ）、中止して元を残す', async (t) => {
  const s = setup(t);
  const userData = path.join(s.base, 'pc');
  const documentsDir = path.join(s.base, 'docs');
  const docs = D.documentsAiDir(documentsDir);
  s.put(path.join(docs, '商談.pdf'), middle('1'), at(1));
  fs.mkdirSync(userData);
  fs.mkdirSync(path.join(s.base, '共有'));
  replace(t, 'copyFile', (orig) => async (a, b, ...x) => { await orig(a, b, ...x); fs.writeFileSync(b, middle('9')); });
  const pc = { userData, dataDir: L.defaultDataDir(userData), documentsDir };
  const plan = await A.checkAiTarget(pc, { chosen: path.join(s.base, '共有') });
  assert.equal(plan.removesOld, true);
  await assert.rejects(A.changeAiDir(pc, plan), /中身が、元のファイルと違います/);
  await assert.rejects(D.moveAiOutput({ from: docs, to: s.to }), /中身が、元のファイルと違います/);
  assert.ok(fs.readFileSync(path.join(docs, '商談.pdf')).equals(middle('1')));
  assert.equal(D.aiOutputDirOf(pc), docs);
});

test('整理: ファイルの全文を読まず、記録はフォルダごとにまとめて書く。整理した後の出力は、記録で前の出力を見分けて番号を付けない', async (t) => {
  const s = setup(t);
  const catalog = Array.from({ length: 8 }, (_, i) => ({ ...PDF, name: `商談${i}.pdf`, source: { ...PDF.source, id: `d${i}` } }));
  for (let i = 0; i < 8; i += 1) for (let n = 1; n <= 3; n += 1) s.put(path.join(s.to, n === 1 ? `商談${i}.pdf` : `商談${i} (${n}).pdf`), `${i}-${n}`, at(n));
  const read = watchReads(t);
  const writes = [];
  replace(t, 'writeFile', (orig) => async (file, ...a) => { writes.push(path.basename(file)); return orig(file, ...a); });
  const r = await O.organize({ root: s.to, plan: await O.planOrganize({ root: s.to, catalog }) });
  assert.deepEqual([r.latest, r.old, r.failed, read], [8, 16, [], []]);
  assert.equal(writes.filter((n) => n.startsWith(R.RECORD_FILE)).length, 1);
  // 2 回目の一覧も、記録済みのファイルを読まない
  s.put(path.join(s.to, '商談0.pdf'), '直下に増えた出力', new Date(Date.now() + 60000));
  const again = await O.planOrganize({ root: s.to, catalog });
  assert.deepEqual([again.folders[0].files.map((f) => [f.from, f.latest]), read], [[[`${PLACE}\\商談0.pdf`, false], ['商談0.pdf', true]], []]);
  await O.organize({ root: s.to, plan: again });
  const next = (i, data) => createOutputWriter(s.to, catalog[i]).write(`商談${i}.pdf`, Buffer.from(data), 'x');
  assert.equal(path.basename(await next(0, '次')), '商談0.pdf');
  // 利用者が書き換えたファイル（大きさが同じ時も）は、動かさずに番号を付ける
  s.put(path.join(s.to, PLACE, '商談1.pdf'), '9-9');
  assert.equal(path.basename(await next(1, '次')), '商談1 (2).pdf');
  assert.equal(fs.readFileSync(path.join(s.to, PLACE, '商談1.pdf'), 'utf8'), '9-9');
});

test('整理: 移せなかった最新版は、記録に残さない。前の版の記録（大きさと更新日時がない）は、中身で確かめる', async (t) => {
  const s = setup(t);
  s.put(path.join(s.to, '商談.pdf'), '直下', at(1));
  replace(t, 'rename', (orig) => async (a, b) => { if (path.basename(a) === '商談.pdf') throw Object.assign(new Error('開かれている'), { code: 'EBUSY' }); return orig(a, b); });
  const r = await O.organize({ root: s.to, plan: await O.planOrganize({ root: s.to, catalog: [PDF] }) });
  assert.deepEqual(r.failed.map((f) => f.name), ['商談.pdf']);
  const dir = path.join(s.to, PLACE);
  assert.deepEqual((await R.readRecord(dir)).files, []);
  s.put(path.join(dir, 'a.pdf'), '中身');
  const old = { name: 'a.pdf', source: 'design:d1:pdf', part: '', hash: R.hashOf(Buffer.from('中身')) };
  assert.deepEqual([await R.isUnchanged(dir, old), await R.isUnchanged(dir, { ...old, hash: R.hashOf(Buffer.from('別')) })], [true, false]);
});

test('整理の一覧: 判別に関係する HTML だけを数えて、調べた数を知らせる。書いた時のままの記録済みの HTML は読まない', async (t) => {
  const s = setup(t);
  const html = (id) => `<script type="application/json" id="mim-embedded">${JSON.stringify({ format: 'mockimagemaker-design', data: { designs: [{ id }] } })}</script>`;
  const HTML = { ...PDF, name: '商談.html', source: { ...PDF.source, output: 'html' } };
  const write = (n) => createOutputWriter(s.to, HTML).write('商談.html', Buffer.from(html('d1') + n), 'x');
  await write(1);
  await write(2); // 1 つ目は「旧版」へ移る
  s.put(path.join(s.to, PLACE, '打合せ.html'), html('他'));
  s.put(path.join(s.to, '商談.pdf'), '直下', at(1));
  const read = watchReads(t);
  const seen = [];
  const plan = await O.planOrganize({ root: s.to, catalog: [HTML, PDF], onProgress: (p) => seen.push(p) });
  assert.equal(plan.folders[0].files.length, 1);
  assert.deepEqual(stepsOf(seen), { copy: [1, 1], namesakes: [2, 2] });
  assert.equal(read.length, 1);
  assert.match(read[0], /^商談_\d{8}-\d{6}\.html$/);
});

test('同時に処理する時: 1 つが失敗したら新しい物を始めず、始めた物が終わってから例外を投げる', async () => {
  const [started, ended] = [[], []];
  await assert.rejects(F.eachLimit([1, 2, 3, 4, 5, 6], async (n) => {
    started.push(n);
    if (n === 1) throw new Error('失敗');
    await new Promise((r) => setTimeout(r, 20));
    ended.push(n);
  }, 3), /失敗/);
  assert.deepEqual([started, ended], [[1, 2, 3], [2, 3]]);
});
