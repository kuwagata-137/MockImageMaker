'use strict';
// 今までの出力ファイルの整理（v2.2.2 のフォルダ作成ルールの見直し。質問 q219）の試験。
// 「AI の出力」の直下のファイルを、中の id と今のデータの名前で判別し、アプリごとのフォルダと「旧版」へ移す。見本は架空の業務だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const { detachableFolder } = require('./detachable-folder');
const R = require('../ai-output-record');
const O = require('../ai-output-organize');
const { readEmbedded } = require('../ai-output-embedded');
const { writeOutputFile } = require('../ai-output-files');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const at = (day, hour = 10) => new Date(2026, 11, day, hour, 0, 0);
const STYLE = `<style>${'.a{color:#123456}'.repeat(12000)}</style>`; // 約 200 KB（実際の出力と同じくらいの位置に、埋め込みがある）
const tag = (json) => `<!DOCTYPE html>\n<html><head>${STYLE}\n<script type="application/json" id="mim-embedded">${JSON.stringify(json).replace(/</g, '\\u003c')}</script></head><body>`;
const designHtml = (id, text = '') => tag({ format: 'mockimagemaker-design', data: { settings: { id: 'x' }, designs: [{ id, name: '商談' }] } }) + text;
const walkHtml = (target) => tag({ format: 'mockimagemaker-walkthrough', target, data: { designs: [{ id: 'd1' }] } });

function setup(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = path.join(fs.mkdtempSync(path.join(TMP_ROOT, 'v222-organize-')), 'AI の出力');
  const folder = detachableFolder(root, path.join(path.dirname(root), 'real'));
  t.after(() => F.removeFolder(path.dirname(root)));
  const put = (name, text, date) => { const f = path.join(root, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); fs.utimesSync(f, date, date); };
  const all = async () => (await F.listFiles(root)).map((f) => f.rel.split(path.sep).join('/')).filter((n) => !n.endsWith(R.RECORD_FILE)).sort();
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  return { root, folder, put, all, read };
}
const D = (id, name, app, output, ext) => ({ name: `${name}.${ext}`, place: { system: 'kintone', app }, source: { kind: 'design', id, output } });
const CATALOG = [
  D('d1', '商談', '営業アプリ', 'pdf', 'pdf'), D('d1', '商談', '営業アプリ', 'html', 'html'),
  { name: '商談_01_一覧.png', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'design', id: 'd1', output: 'png' }, part: 's1' },
  D('d2', '訪問メモ', null, 'pdf', 'pdf'), D('d2', '訪問メモ', null, 'html', 'html'),
  D('d3', '申請', '人事アプリ', 'pdf', 'pdf'), D('d3', '申請', '人事アプリ', 'html', 'html'),
  D('d4', '申請', '経理アプリ', 'pdf', 'pdf'), D('d4', '申請', '経理アプリ', 'html', 'html'),
  { name: '営業アプリ_アプリ設計書.pdf', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'app', id: 'y1', output: 'pdf' } },
  { name: '営業アプリ_システム設計書.pdf', place: { system: 'kintone', app: '営業アプリ' }, source: { kind: 'app', id: 'y1', output: 'pdf' } },
  { name: 'Salesforce_操作確認.html', place: { system: 'Salesforce', app: null }, source: { kind: 'target', id: 'salesforce', output: 'walkthrough' } },
];
const rows = (plan) => plan.folders.flatMap((f) => f.files.map((x) => [x.from, x.to, x.latest]));

test('埋め込みの読み取り: 前から必要な所だけを読み、画面設計の id かシステムの値を返す。ほかの HTML は null', async (t) => {
  const s = setup(t);
  s.put('a.html', designHtml('d1', 'x'.repeat(3e6)), at(1));
  s.put('b.html', walkHtml('salesforce'), at(1));
  s.put('c.html', '<html><body>メモ</body></html>', at(1));
  // id より前に大きい値と、まぎらわしい文字がある古い形
  s.put('d.html', tag({ data: { memo: ['"designs":[{"id":"偽物"}]', { designs: [{ id: '偽物 2' }] }], designs: [{ parts: [{ id: 'p1' }], image: 'あ"\\'.repeat(90000), id: 'd9' }] }, format: 'mockimagemaker-design' }), at(1));
  const orig = fs.promises.open;
  let bytes = 0;
  fs.promises.open = async (...a) => { const h = await orig(...a); const r0 = h.read.bind(h); h.read = async (...b) => { const r = await r0(...b); bytes += r.bytesRead; return r; }; return h; };
  t.after(() => { fs.promises.open = orig; });
  assert.deepEqual(await readEmbedded(path.join(s.root, 'a.html')), { kind: 'design', id: 'd1' });
  assert.ok(bytes > 0 && bytes <= 512 * 1024, `3 MB のうち ${bytes} バイトだけ読む`);
  fs.promises.open = orig;
  assert.deepEqual(await readEmbedded(path.join(s.root, 'b.html')), { kind: 'target', id: 'salesforce' });
  assert.equal(await readEmbedded(path.join(s.root, 'c.html')), null);
  assert.deepEqual(await readEmbedded(path.join(s.root, 'd.html')), { kind: 'design', id: 'd9' });
});

test('整理の一覧: 移動前と移動後の場所を、フォルダごとに返す。番号違いは、更新日時が最も新しい物を番号のない名前にし、残りを「旧版」へ', async (t) => {
  const s = setup(t);
  s.put('商談.html', designHtml('d1'), at(1));
  s.put('商談 (2).html', designHtml('d1'), at(3));
  s.put('商談 (3).html', designHtml('d1'), at(2));
  s.put('前の名前.html', designHtml('d1'), at(1, 9)); // 名前を変える前の出力
  s.put('商談.pdf', 'p1', at(1));
  s.put('商談_01_一覧.png', 'png', at(1));
  s.put('訪問メモ.pdf', 'm', at(1));
  s.put('営業アプリ_システム設計書.pdf', 'old', at(1));
  s.put('営業アプリ_アプリ設計書.pdf', 'new', at(5));
  s.put('Salesforce_操作確認 (29).html', walkHtml('salesforce'), at(6));
  const plan = await O.planOrganize({ root: s.root, catalog: CATALOG });
  assert.deepEqual(plan.left, []);
  assert.deepEqual(plan.folders.map((f) => [f.folder, f.files.length]), [['kintone_営業アプリ', 8], ['kintone_アプリ未登録', 1], ['Salesforce_システム全体', 1]].sort((a, b) => a[0].localeCompare(b[0], 'ja')));
  const list = rows(plan);
  const has = (row) => assert.ok(list.some((r) => JSON.stringify(r) === JSON.stringify(row)), `${row} がない: ${JSON.stringify(list, null, 1)}`);
  has(['商談 (2).html', 'kintone_営業アプリ\\商談.html', true]);
  has(['商談 (3).html', 'kintone_営業アプリ\\旧版\\商談_20261202-100000.html', false]);
  has(['商談.html', 'kintone_営業アプリ\\旧版\\商談_20261201-100000.html', false]);
  has(['前の名前.html', 'kintone_営業アプリ\\旧版\\前の名前_20261201-090000.html', false]);
  has(['営業アプリ_システム設計書.pdf', 'kintone_営業アプリ\\旧版\\営業アプリ_システム設計書_20261201-100000.pdf', false]);
  has(['Salesforce_操作確認 (29).html', 'Salesforce_システム全体\\Salesforce_操作確認.html', true]);
  assert.equal((await s.all()).length, 10, '一覧を作るだけでは動かさない');
  const before = (await s.all()).map(s.read).sort();
  const r = await O.organize({ root: s.root, plan });
  assert.deepEqual([r.latest, r.old, r.failed], [6, 4, []]);
  assert.deepEqual(await s.all(), list.map((x) => x[1].split('\\').join('/')).sort(), '一覧のとおりの場所に移る');
  assert.deepEqual((await s.all()).map(s.read).sort(), before, '1 つも失わず、中身も変わらない');
  // 次の出力は、整理したファイルを同じ物と確かめて「旧版」へ移す
  const next = await writeOutputFile(path.join(s.root, 'kintone_営業アプリ'), '商談.pdf', 'p2', { source: 'design:d1:pdf' });
  assert.equal(path.basename(next), '商談.pdf');
  assert.equal(s.read('kintone_営業アプリ/旧版/商談_20261201-100000.pdf'), 'p1');
});

test('判別できないファイルは動かさず、理由を返す', async (t) => {
  const s = setup(t);
  s.put('メモ.txt', 'x', at(1));
  s.put('削除した画面設計.pdf', 'x', at(1));
  s.put('商談 (4).html', designHtml('d-消えた'), at(1)); // 同じ名前の、今のデータにない画面設計
  s.put('商談 (2).pdf', 'どちらの商談か分からない', at(1));
  s.put('申請.pdf', '2 つのアプリに同じ名前がある', at(1));
  s.put('申請.html', designHtml('d4'), at(1));
  s.put('kintone_営業アプリ/手で置いた.pdf', 'x', at(1));
  const plan = await O.planOrganize({ root: s.root, catalog: CATALOG });
  assert.deepEqual(rows(plan), [['申請.html', 'kintone_経理アプリ\\申請.html', true]], 'HTML は、名前が同じでも中の id で分かる');
  const reason = Object.fromEntries(plan.left.map((x) => [x.name, x.reason]));
  assert.deepEqual(Object.keys(reason).sort(), ['メモ.txt', '削除した画面設計.pdf', '商談 (2).pdf', '商談 (4).html', '申請.pdf'].sort());
  assert.match(reason['申請.pdf'], /同じ名前/);
  assert.match(reason['商談 (2).pdf'], /同じ名前/);
  assert.match(reason['商談 (4).html'], /今のデータにない/);
  assert.match(reason['メモ.txt'], /一致する/);
});

test('名前に「(2)」が付く画面設計と、「(2)」の番号が付いたファイルを取り違えない', async (t) => {
  const s = setup(t);
  s.put('見積 (2).pdf', 'x', at(1));
  s.put('見積 (3).pdf', 'y', at(2));
  const two = D('d6', '見積 (2)', 'B', 'pdf', 'pdf');
  const only = await O.planOrganize({ root: s.root, catalog: [two] });
  assert.deepEqual(rows(only), [['見積 (2).pdf', 'kintone_B\\見積 (2).pdf', true]]);
  const both = await O.planOrganize({ root: s.root, catalog: [two, D('d5', '見積', 'A', 'pdf', 'pdf')] });
  assert.deepEqual([rows(both), both.left.map((x) => x.name)], [[['見積 (3).pdf', 'kintone_A\\見積.pdf', true]], ['見積 (2).pdf']]);
});

test('すでに分けて出力したファイルがある時: 新しい方を残し、古い方を「旧版」へ。確かめられないファイルには触れない', async (t) => {
  const s = setup(t);
  const dir = path.join(s.root, 'kintone_営業アプリ');
  await writeOutputFile(dir, '商談.pdf', '分けた後の出力', { source: 'design:d1:pdf' });
  s.put('商談.pdf', '直下の古い出力', at(1));
  s.put('kintone_アプリ未登録/訪問メモ.pdf', '利用者のファイル', at(1));
  s.put('訪問メモ.pdf', '直下の出力', at(2));
  const plan = await O.planOrganize({ root: s.root, catalog: CATALOG });
  assert.deepEqual(rows(plan).find((r) => r[0] === '商談.pdf'), ['商談.pdf', 'kintone_営業アプリ\\旧版\\商談_20261201-100000.pdf', false]);
  assert.deepEqual(rows(plan).find((r) => r[0] === '訪問メモ.pdf'), ['訪問メモ.pdf', 'kintone_アプリ未登録\\訪問メモ (2).pdf', true]);
  await O.organize({ root: s.root, plan });
  assert.deepEqual([s.read('kintone_営業アプリ/商談.pdf'), s.read('kintone_アプリ未登録/訪問メモ.pdf'), s.read('kintone_アプリ未登録/訪問メモ (2).pdf')],
    ['分けた後の出力', '利用者のファイル', '直下の出力']);
  // 直下の方が新しい時は、分けた後の出力を「旧版」へ移すことも、一覧に入れる
  const later = new Date(Date.now() + 60000);
  s.put('商談 (9).pdf', 'もっと新しい', later);
  const plan2 = await O.planOrganize({ root: s.root, catalog: CATALOG });
  assert.equal(rows(plan2).length, 2);
  const moved = rows(plan2).find((r) => r[0] === 'kintone_営業アプリ\\商談.pdf');
  assert.match(moved[1], /^kintone_営業アプリ\\旧版\\商談_\d{8}-\d{6}\.pdf$/);
  await O.organize({ root: s.root, plan: plan2 });
  assert.equal(s.read('kintone_営業アプリ/商談.pdf'), 'もっと新しい');
});

test('途中で止まっても、もう一度実行すると続きから進む。開かれているファイルは動かさず、理由を返す', async (t) => {
  const s = setup(t);
  for (let n = 1; n <= 6; n += 1) s.put(n === 1 ? '商談.pdf' : `商談 (${n}).pdf`, `v${n}`, at(n));
  const orig = fs.promises.rename;
  t.after(() => { fs.promises.rename = orig; });
  const locked = (name) => async (a, b) => { if (path.basename(a) === name) throw Object.assign(new Error('開かれている'), { code: 'EBUSY' }); return orig(a, b); };
  fs.promises.rename = locked('商談 (6).pdf');
  const r = await O.organize({ root: s.root, plan: await O.planOrganize({ root: s.root, catalog: CATALOG }) });
  assert.deepEqual([r.latest, r.old, r.failed.map((f) => f.name)], [0, 5, ['商談 (6).pdf']]);
  assert.match(r.failed[0].reason, /開かれている/);
  fs.promises.rename = orig;
  const plan = await O.planOrganize({ root: s.root, catalog: CATALOG });
  assert.deepEqual(rows(plan), [['商談 (6).pdf', 'kintone_営業アプリ\\商談.pdf', true]]);
  await O.organize({ root: s.root, plan });
  assert.equal((await s.all()).length, 6);
  assert.equal(s.read('kintone_営業アプリ/商談.pdf'), 'v6');
});

test('一覧を確認した後に変わったファイルは動かさない。接続が切れた時は止めて、エラーを返す', async (t) => {
  const s = setup(t);
  s.put('商談.pdf', 'v1', at(1));
  s.put('訪問メモ.pdf', 'v1', at(1));
  const plan = await O.planOrganize({ root: s.root, catalog: CATALOG });
  s.put('商談.pdf', '書き換えた中身', at(8));
  const progress = [];
  const r = await O.organize({ root: s.root, plan, onProgress: (p) => progress.push(p) });
  assert.deepEqual([r.latest, r.failed.map((f) => f.name)], [1, ['商談.pdf']]);
  assert.match(r.failed[0].reason, /変わった/);
  assert.deepEqual(progress.at(-1), { done: 2, total: 2 });
  const plan2 = await O.planOrganize({ root: s.root, catalog: CATALOG });
  s.folder.detach();
  await assert.rejects(O.organize({ root: s.root, plan: plan2 }), /接続できない/);
  assert.equal(fs.existsSync(s.root), false, '接続できない場所に、フォルダを作らない');
});
