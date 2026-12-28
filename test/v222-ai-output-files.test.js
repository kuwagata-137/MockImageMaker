'use strict';
// AI の出力のフォルダ分けと旧版（v2.2.2 のフォルダ作成ルールの見直し）の試験。
//  - 「システム名_アプリ名」のフォルダに 1 段だけ分ける。フォルダ名とファイル名は、使えない文字・予約名・長さを処理する
//  - 最新版を番号のない名前で保存し、同じ画面設計・アプリ・システムの同じ種類の出力だと確かめた前のファイルだけを「旧版」へ移す
// 一時フォルダ（.devdata/test-tmp）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../data-folder');
const AI = require('../data-ai-output');
const { createRenderFinisher } = require('../automation-render');
const { outputFolderName, outputFileName, NAME_LIMITS } = require('../ai-output-names');
const { RECORD_FILE } = require('../ai-output-record');
const { timing } = require('../ai-output-files');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
function tmpDir(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-ai-output-'));
  t.after(() => F.removeFolder(dir));
  return dir;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, 'utf8');
// フォルダの中のファイル名（記録ファイルを除く。「旧版」は中の数を付ける）
function names(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.name !== RECORD_FILE)
    .map((e) => (e.isDirectory() ? `${e.name}/${fs.readdirSync(path.join(dir, e.name)).length}` : e.name)).sort();
}
const oldOnes = (dir) => fs.readdirSync(path.join(dir, '旧版')).sort();
function startFinisher(t, root) {
  const saved = process.env.MIM_AI_EXPORT_DIR;
  process.env.MIM_AI_EXPORT_DIR = root;
  t.after(() => { if (saved === undefined) delete process.env.MIM_AI_EXPORT_DIR; else process.env.MIM_AI_EXPORT_DIR = saved; });
  const renderer = { renderPng: async ({ html }) => { if (html === 'bad') throw new Error('描けない'); return Buffer.from(html); } };
  return createRenderFinisher({ app: { isPackaged: false, getPath: () => root }, renderer, headless: true }).finish;
}
const place = (app = '顧客管理アプリ', system = 'kintone') => ({ system, app });
const designHtml = (id, name, text, at = place()) => ({
  ok: true, result: {}, render: { kind: 'files', place: at, source: { kind: 'design', id, output: 'html' }, files: [{ name: `${name}.html`, text }] },
});
const designPng = (id, screens, at = place()) => ({
  ok: true, result: {}, render: { kind: 'png', place: at, source: { kind: 'design', id, output: 'png' }, files: screens.map(([part, name, html]) => ({ part, name, html, width: 1, height: 1 })) },
});
async function ok(p) {
  const r = await p;
  assert.equal(r.ok, true, JSON.stringify(r.error));
  return r.result;
}
// 名前の変更を断る（ほかのアプリが開いているファイルの再現）。戻り値は、元に戻す関数
function lockFile(t, file) {
  const orig = fs.promises.rename;
  const limit = timing.LOCKED_LIMIT_MS;
  timing.LOCKED_LIMIT_MS = 0;
  fs.promises.rename = async (a, b) => { if (path.resolve(a) === path.resolve(file)) throw Object.assign(new Error('開いている'), { code: 'EBUSY' }); return orig(a, b); };
  const restore = () => { fs.promises.rename = orig; timing.LOCKED_LIMIT_MS = limit; };
  t.after(restore);
  return restore;
}

// ── フォルダ名とファイル名 ──
test('フォルダ名: システム名_アプリ名。アプリに入っていない画面設計・システム全体・システムなしの名前', () => {
  assert.equal(outputFolderName(place(), 'design'), 'kintone_顧客管理アプリ');
  assert.equal(outputFolderName(place(null), 'design'), 'kintone_アプリ未登録');
  assert.equal(outputFolderName({ system: 'Salesforce', app: null }, 'target'), 'Salesforce_システム全体');
  assert.equal(outputFolderName({ system: 'システムなし', app: null }, 'design'), 'システムなし_アプリ未登録');
  assert.equal(outputFolderName(undefined, 'design'), 'システムなし_アプリ未登録', '名前が届かない時も、直下に書かない');
});

test('フォルダ名とファイル名: 使えない文字・「..」・予約名・末尾の点と空白を、安全な 1 つの名前にする', () => {
  const root = path.resolve('AI の出力');
  const bad = ['..', '.', '../../外', '..\\..\\外', 'C:\\外', '/外', '\\\\server\\share\\外', 'a\0b', 'CON', 'nul.txt', 'COM1', '末尾. . ', '', '  ', 'x:stream', '<>|?*"'];
  for (const s of bad) {
    for (const folder of [outputFolderName({ system: s, app: s }, 'design'), outputFolderName({ system: 'kintone', app: s }, 'design')]) {
      assert.equal(path.win32.basename(folder), folder, folder);
      assert.equal(path.dirname(path.resolve(root, folder)), root, folder);
      assert.doesNotMatch(folder, /[\\/:*?"<>|\u0000-\u001f]|[. ]$/);
      assert.doesNotMatch(folder, /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
    }
    const file = outputFileName(`${s}.pdf`, 'export.pdf');
    assert.equal(path.win32.basename(file), file);
    assert.doesNotMatch(file, /[\\/:*?"<>|\u0000-\u001f]|[. ]$/);
    assert.doesNotMatch(file, /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
  }
  assert.equal(outputFileName('NUL.pdf', 'export'), '_NUL.pdf');
  assert.equal(outputFileName('顧客管理.pdf', 'export'), '顧客管理.pdf');
});

test('長い名前: 260 文字の制限に収め、違う名前は短くした後も違う名前にし、アプリ未登録と拡張子を残す', () => {
  const root = `C:\\${'r'.repeat(100)}\\AI の出力`;
  const long = 'あ'.repeat(99);
  const a = outputFolderName({ system: 'え'.repeat(60), app: `${long}1` }, 'design', root);
  const b = outputFolderName({ system: 'え'.repeat(60), app: `${long}2` }, 'design', root);
  assert.notEqual(a, b);
  assert.equal(a, outputFolderName({ system: 'え'.repeat(60), app: `${long}1` }, 'design', root), '同じ名前からは、いつも同じフォルダ名');
  assert.match(outputFolderName({ system: 'え'.repeat(90), app: null }, 'design', root), /_アプリ未登録/);
  const file = outputFileName(`${long}_01_${long}.png`, 'export', path.win32.join(root, a).length);
  assert.match(file, /\.png$/);
  const archived = path.win32.join(root, a, '旧版', `${file.slice(0, -4)} (99)_20261228-153012 (99).png`);
  assert.ok(archived.length < 260, `旧版の場所 ${archived.length} 文字`);
  assert.notEqual(outputFileName(`${long}_01_${long}.png`, 'x', 150), outputFileName(`${long}_02_${long}.png`, 'x', 150));
  assert.ok(outputFolderName({ system: 'k', app: long }, 'design', root).length <= NAME_LIMITS.folder);
  assert.doesNotMatch(outputFileName(`${'😀'.repeat(80)}.pdf`, 'x'), /[\ud800-\udbff](?![\udc00-\udfff])/, '絵文字の途中で切らない');
});

// ── 旧版 ──
test('出力: フォルダを分けて書き、応答の files は絶対パス、folder は書いたフォルダ。同じ画面設計を出力し直すと、前のファイルを日時付きの名前で「旧版」へ移す', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const r1 = await ok(finish(designHtml('d1', '顧客管理', '1')));
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  const file = path.join(dir, '顧客管理.html');
  assert.deepEqual(r1, { files: [file], folder: dir });
  const at = new Date(2026, 11, 28, 15, 30, 12);
  fs.utimesSync(file, at, at);
  assert.deepEqual((await ok(finish(designHtml('d1', '顧客管理', '2')))).files, [file]);
  assert.equal(read(file), '2');
  assert.deepEqual(oldOnes(dir), ['顧客管理_20261228-153012.html']);
  assert.equal(read(path.join(dir, '旧版', '顧客管理_20261228-153012.html')), '1');
  assert.deepEqual(fs.readdirSync(root), ['kintone_顧客管理アプリ'], 'AI の出力の直下にはファイルを作らない');
  assert.deepEqual(names(dir), ['旧版/1', '顧客管理.html'].sort(), '一時ファイルを残さない');
});

test('出力: 同じ秒に 2 回出力しても、2 つの接続が同時に出力しても、どの中身も失わない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  const texts = Array.from({ length: 8 }, (_, i) => `中身 ${i}`);
  const rs = await Promise.all(texts.map((x) => finish(designHtml('d1', '顧客管理', x))));
  rs.forEach((r) => assert.deepEqual(r.result.files, [path.join(dir, '顧客管理.html')]));
  assert.deepEqual(names(dir), ['旧版/7', '顧客管理.html'].sort());
  const all = [read(path.join(dir, '顧客管理.html')), ...oldOnes(dir).map((n) => read(path.join(dir, '旧版', n)))];
  assert.deepEqual(all.sort(), texts);
});

test('PNG: 1 回で複数のファイルを出力し、出力し直すと全部の前のファイルを「旧版」へ移す。画面の順番を変えた後も、今の画像だけが残る', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  await ok(finish(designPng('d1', [['s1', '顧客管理_01_一覧.png', 'a1'], ['s2', '顧客管理_02_詳細.png', 'b1']])));
  const r = await ok(finish(designPng('d1', [['s1', '顧客管理_01_一覧.png', 'a2'], ['s2', '顧客管理_02_詳細.png', 'b2']])));
  assert.equal(r.files.length, 2);
  assert.deepEqual(names(dir), ['旧版/2', '顧客管理_01_一覧.png', '顧客管理_02_詳細.png'].sort());
  // 画面の順番を入れ替え、名前が前の別の画面の画像と重なる時も、番号を付けない
  await ok(finish(designPng('d1', [['s2', '顧客管理_01_詳細.png', 'b3'], ['s1', '顧客管理_02_一覧.png', 'a3']])));
  assert.deepEqual(names(dir), ['旧版/4', '顧客管理_01_詳細.png', '顧客管理_02_一覧.png'].sort());
  await ok(finish(designPng('d2', [['s1', '同名_01_画面.png', '1'], ['s2', '同名_02_画面.png', '2']], place('入れ替え'))));
  await ok(finish(designPng('d2', [['s2', '同名_01_画面.png', '2'], ['s1', '同名_02_画面.png', '1']], place('入れ替え'))));
  const dir2 = path.join(root, 'kintone_入れ替え');
  assert.deepEqual(names(dir2), ['旧版/2', '同名_01_画面.png', '同名_02_画面.png'].sort());
  assert.deepEqual([read(path.join(dir2, '同名_01_画面.png')), read(path.join(dir2, '同名_02_画面.png'))], ['2', '1']);
});

test('PNG: 一部の画面だけを出力した時は、ほかの画面の画像に触れない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  await ok(finish(designPng('d1', [['s1', '顧客管理_01_一覧.png', 'a1'], ['s2', '顧客管理_02_詳細.png', 'b1']])));
  await ok(finish(designPng('d1', [['s2', '顧客管理_02_詳細.png', 'b2']])));
  assert.deepEqual(names(dir), ['旧版/1', '顧客管理_01_一覧.png', '顧客管理_02_詳細.png'].sort());
  assert.equal(read(path.join(dir, '顧客管理_01_一覧.png')), 'a1');
});

// ── 別の物のファイルに触れない ──
test('同名の 2 つの未登録の画面設計: 後の画面設計は番号を付けて保存し、前のファイルに触れない。出力し直しても番号は増えない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_アプリ未登録');
  const out = async (id, text) => path.basename((await ok(finish(designHtml(id, '一覧', text, place(null))))).files[0]);
  assert.equal(await out('d1', 'A1'), '一覧.html');
  assert.equal(await out('d2', 'B1'), '一覧 (2).html');
  assert.equal(await out('d2', 'B2'), '一覧 (2).html');
  assert.equal(await out('d1', 'A2'), '一覧.html');
  assert.equal(await out('d2', 'B3'), '一覧 (2).html');
  assert.deepEqual(names(dir), ['旧版/3', '一覧 (2).html', '一覧.html'].sort());
  assert.deepEqual([read(path.join(dir, '一覧.html')), read(path.join(dir, '一覧 (2).html'))], ['A2', 'B3']);
});

test('同名の 2 つのアプリ: 同じフォルダに書くが、アプリ設計書（PDF）も、同名の画面設計も、前のファイルに触れずに番号を付ける', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const doc = (id, text) => ({ ok: true, result: {}, render: { kind: 'files', place: place('申請'), source: { kind: 'app', id, output: 'pdf' }, files: [{ name: '申請_アプリ設計書.pdf', text }] } });
  const file = async (r) => path.basename((await ok(finish(r))).files[0]);
  assert.equal(await file(doc('y1', '1')), '申請_アプリ設計書.pdf');
  assert.equal(await file(doc('y2', '2')), '申請_アプリ設計書 (2).pdf');
  assert.equal(await file(doc('y1', '3')), '申請_アプリ設計書.pdf');
  assert.equal(await file(doc('y2', '4')), '申請_アプリ設計書 (2).pdf');
  assert.equal(await file(designHtml('d1', '申請', 'a', place('申請'))), '申請.html');
  assert.equal(await file(designHtml('d2', '申請', 'b', place('申請'))), '申請 (2).html');
});

test('種類が違う出力（同じ画面設計の同じ名前）は、「旧版」へ移さず番号を付ける', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const r = (output, text) => ({ ok: true, result: {}, render: { kind: 'files', place: place(), source: { kind: 'app', id: 'y1', output }, files: [{ name: '申請.html', text }] } });
  await ok(finish(r('mpd', '1')));
  assert.equal(path.basename((await ok(finish(r('html', '2')))).files[0]), '申請 (2).html');
});

test('利用者が置いたファイル・書き換えたファイル: 触れずに番号を付け、出力し直しても番号は増えない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  write(path.join(dir, '顧客管理.html'), '手で置いた');
  for (const text of ['1', '2', '3']) assert.equal(path.basename((await ok(finish(designHtml('d1', '顧客管理', text)))).files[0]), '顧客管理 (2).html');
  assert.equal(read(path.join(dir, '顧客管理.html')), '手で置いた');
  assert.equal(oldOnes(dir).length, 2);
  write(path.join(dir, '顧客管理 (2).html'), '書き換えた');
  assert.equal(path.basename((await ok(finish(designHtml('d1', '顧客管理', '4')))).files[0]), '顧客管理 (3).html');
  assert.equal(read(path.join(dir, '顧客管理 (2).html')), '書き換えた');
});

test('記録がない時・壊れている時・書けない時は、番号を付けて保存し、前のファイルに触れない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  const record = path.join(dir, RECORD_FILE);
  const out = async (text) => path.basename((await ok(finish(designHtml('d1', '顧客管理', text)))).files[0]);
  await out('1');
  fs.unlinkSync(record);
  assert.equal(await out('2'), '顧客管理 (2).html', '記録がない');
  write(record, '{壊れた');
  assert.equal(await out('3'), '顧客管理 (3).html', '記録が壊れている');
  assert.equal(await out('4'), '顧客管理 (3).html', '記録を作り直した後は、番号が増えない');
  write(record, JSON.stringify({ version: 99, files: [] }));
  assert.equal(await out('5'), '顧客管理 (4).html', '新しい版の記録は読まない');
  assert.equal(JSON.parse(read(record)).version, 99, '新しい版の記録を書き換えない');
  fs.unlinkSync(record);
  fs.mkdirSync(record); // 記録ファイルの場所にフォルダがあるので、読めず、書けない
  assert.equal(await out('6'), '顧客管理 (5).html', '記録を書けない');
  assert.equal(read(path.join(dir, '顧客管理.html')), '1');
  assert.equal(read(path.join(dir, '顧客管理 (3).html')), '4');
  fs.rmdirSync(record);
});

test('前のファイルが開かれていて移せない時は番号を付ける。閉じた後の出力は番号のない名前に戻り、番号の付いたファイルも「旧版」へ移す', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  const file = path.join(dir, '顧客管理.html');
  const out = async (text) => path.basename((await ok(finish(designHtml('d1', '顧客管理', text)))).files[0]);
  await out('1');
  const unlock = lockFile(t, file);
  assert.equal(await out('2'), '顧客管理 (2).html');
  assert.equal(await out('3'), '顧客管理 (2).html', '開いたままでも、番号は増えない');
  assert.equal(read(file), '1');
  unlock();
  assert.equal(await out('4'), '顧客管理.html');
  assert.deepEqual(names(dir), ['旧版/3', '顧客管理.html'].sort());
  assert.deepEqual(oldOnes(dir).map((n) => read(path.join(dir, '旧版', n))).sort(), ['1', '2', '3']);
});

test('画面設計の名前を変えて出力し直すと、新しい名前で保存し、前の名前のファイルを「旧版」へ移す。アプリの名前を変えた時は、新しいフォルダに書き、前のフォルダに触れない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  await ok(finish(designHtml('d1', '顧客管理', '1')));
  await ok(finish(designHtml('d2', '商談', 'x')));
  await ok(finish(designHtml('d1', '得意先管理', '2')));
  assert.deepEqual(names(dir), ['旧版/1', '商談.html', '得意先管理.html'].sort());
  assert.match(oldOnes(dir)[0], /^顧客管理_\d{8}-\d{6}\.html$/);
  // 名前を空けた所に、別の画面設計が入る。元の名前に戻した画面設計は、別の画面設計のファイルに触れない
  await ok(finish(designHtml('d2', '顧客管理', 'y')));
  assert.equal(path.basename((await ok(finish(designHtml('d1', '顧客管理', '3')))).files[0]), '顧客管理 (2).html');
  assert.equal(read(path.join(dir, '顧客管理.html')), 'y');
  const r = await ok(finish(designHtml('d1', '顧客管理', '4', place('得意先アプリ'))));
  assert.equal(r.folder, path.join(root, 'kintone_得意先アプリ'));
  assert.equal(read(path.join(dir, '顧客管理 (2).html')), '3');
});

// ── 途中の失敗 ──
test('途中で失敗した時: 新しい中身を書けない時も、名前を変えられない時も、前のファイルが元の場所に残り、一時ファイルを残さない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  await ok(finish(designHtml('d1', '顧客管理', '1')));
  const orig = { writeFile: fs.promises.writeFile, link: fs.promises.link, copyFile: fs.promises.copyFile };
  const full = async () => { throw Object.assign(new Error('空きがない'), { code: 'ENOSPC' }); };
  t.after(() => Object.assign(fs.promises, orig));
  fs.promises.writeFile = full;
  let r = await finish(designHtml('d1', '顧客管理', '2'));
  assert.deepEqual([r.ok, r.error.code], [false, 'render_failed']);
  assert.deepEqual(names(dir), ['顧客管理.html']);
  Object.assign(fs.promises, orig);
  fs.promises.link = full;
  fs.promises.copyFile = full;
  r = await finish(designHtml('d1', '顧客管理', '3'));
  assert.equal(r.ok, false);
  assert.equal(read(path.join(dir, '顧客管理.html')), '1', '「旧版」へ移した前のファイルを、元の場所に戻す');
  assert.deepEqual(names(dir), ['旧版/0', '顧客管理.html'].sort());
  Object.assign(fs.promises, orig);
  assert.deepEqual((await ok(finish(designHtml('d1', '顧客管理', '4')))).files, [path.join(dir, '顧客管理.html')], '戻した後も、同じ画面設計のファイルだと確かめられる');
});

test('共有フォルダがハードリンクに対応していない時は、上書きしないコピーで保存する', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  const orig = fs.promises.link;
  t.after(() => { fs.promises.link = orig; });
  fs.promises.link = async () => { throw Object.assign(new Error('対応していない'), { code: 'ENOTSUP' }); };
  await ok(finish(designHtml('d1', '顧客管理', '1')));
  await ok(finish(designHtml('d1', '顧客管理', '2')));
  await ok(finish(designHtml('d2', '顧客管理', '3')));
  assert.deepEqual(names(dir), ['旧版/1', '顧客管理 (2).html', '顧客管理.html'].sort());
  assert.equal(read(path.join(dir, '顧客管理.html')), '2');
});

test('PNG の途中で描けない時は、書けたファイルの場所を知らせ、残りの画面の前の画像に触れない', async (t) => {
  const root = tmpDir(t);
  const finish = startFinisher(t, root);
  const dir = path.join(root, 'kintone_顧客管理アプリ');
  const screens = (a, b) => designPng('d1', [['s1', '顧客管理_01_一覧.png', a], ['s2', '顧客管理_02_詳細.png', b]]);
  await ok(finish(screens('a1', 'b1')));
  const r = await finish(screens('a2', 'bad'));
  assert.equal(r.ok, false);
  assert.ok(r.error.message.includes(path.join(dir, '顧客管理_01_一覧.png')));
  assert.deepEqual([read(path.join(dir, '顧客管理_01_一覧.png')), read(path.join(dir, '顧客管理_02_詳細.png'))], ['a2', 'b1']);
});

test('フォルダがリンク（ジャンクション）の時は、AI の出力の外へ書かずに断る。「旧版」がリンクの時は番号を付ける', async (t) => {
  const root = tmpDir(t);
  const outside = tmpDir(t);
  const finish = startFinisher(t, root);
  fs.symlinkSync(outside, path.join(root, 'kintone_顧客管理アプリ'), 'junction');
  assert.equal((await finish(designHtml('d1', '顧客管理', '1'))).ok, false);
  assert.deepEqual(fs.readdirSync(outside), []);
  const dir = path.join(root, 'kintone_商談アプリ');
  await ok(finish(designHtml('d1', '商談', '1', place('商談アプリ'))));
  fs.symlinkSync(outside, path.join(dir, '旧版'), 'junction');
  assert.equal(path.basename((await ok(finish(designHtml('d1', '商談', '2', place('商談アプリ'))))).files[0]), '商談 (2).html');
  assert.deepEqual(fs.readdirSync(outside), []);
});

// ── ドキュメントの AI の出力の移動 ──
test('AI の出力の移動: 同じ名前のフォルダは中身を統合し、「旧版」も統合する。移した後も、記録で同じ画面設計のファイルだと確かめられる', async (t) => {
  const base = tmpDir(t);
  const from = path.join(base, 'docs', 'AI の出力');
  const to = path.join(base, 'share', 'AI の出力');
  const [atFrom, atTo] = [startFinisher(t, from), (r) => { process.env.MIM_AI_EXPORT_DIR = to; return startFinisher(t, to)(r); }];
  process.env.MIM_AI_EXPORT_DIR = from;
  await ok(atFrom(designHtml('d1', '顧客管理', '元 1')));
  await ok(atFrom(designHtml('d1', '顧客管理', '元 2')));
  await ok(atFrom(designHtml('d3', '元だけ', 'z')));
  await ok(atFrom(designHtml('d4', '商談', 's', place('商談アプリ'))));
  write(path.join(from, '古い出力.pdf'), '直下');
  await ok(atTo(designHtml('d1', '顧客管理', '先 1')));
  await ok(atTo(designHtml('d2', '別の画面設計', 'w')));
  const before = await F.folderStats(from);
  const r = await AI.moveAiOutput({ from, to });
  assert.deepEqual([r.files, r.removed, fs.existsSync(from)], [before.files, true, false]);
  assert.deepEqual(fs.readdirSync(to).sort(), ['kintone_商談アプリ', 'kintone_顧客管理アプリ', '古い出力.pdf'].sort(), '「(2)」のフォルダを作らない');
  const dir = path.join(to, 'kintone_顧客管理アプリ');
  assert.deepEqual(names(dir), ['旧版/1', '元だけ.html', '別の画面設計.html', '顧客管理 (2).html', '顧客管理.html'].sort());
  assert.deepEqual([read(path.join(dir, '顧客管理.html')), read(path.join(dir, '顧客管理 (2).html'))], ['先 1', '元 2']);
  assert.equal(fs.readdirSync(dir).filter((n) => n.includes('output-records')).length, 1, '記録ファイルは 1 つにまとめる');
  // 移した後の出力: 同じ画面設計の 2 つのファイルが、どちらも「旧版」へ移り、番号のない名前になる
  await ok(atTo(designHtml('d1', '顧客管理', '先 2')));
  await ok(atTo(designHtml('d3', '元だけ', 'z2')));
  assert.deepEqual(names(dir), ['旧版/4', '元だけ.html', '別の画面設計.html', '顧客管理.html'].sort());
});

test('件数と大きさの集計・データの移動の後の削除は、下の階層のファイルも対象にする', async (t) => {
  const base = tmpDir(t);
  const [from, copy] = [path.join(base, 'docs', 'AI の出力'), path.join(base, 'share', 'AI の出力')];
  const finish = startFinisher(t, from);
  await ok(finish(designHtml('d1', '顧客管理', '1')));
  await ok(finish(designHtml('d1', '顧客管理', '2')));
  assert.equal((await F.folderStats(from)).files, 3, '最新・旧版・記録');
  await F.copyFolder(from, copy);
  await ok(finish(designHtml('d1', '顧客管理', '3'))); // コピーの後に AI が出力した
  const r = await F.removeCopiedFiles(from, copy);
  assert.deepEqual([r.removed, read(path.join(from, 'kintone_顧客管理アプリ', '顧客管理.html'))], [1, '3'], 'コピーにない中身は残す');
});
