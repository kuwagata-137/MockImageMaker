'use strict';
// AI の出力の整理と保存先の変更で、ファイルを上書きしない・別の画面設計の最新版にしない・重複させないことの試験（v2.2.2。検査役の指摘）。
// 一時フォルダ（.devdata/test-tmp）だけを使う。見本は架空の業務だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../data-location');
const F = require('../data-folder');
const D = require('../data-ai-output');
const A = require('../data-ai-location');
const O = require('../ai-output-organize');
const R = require('../ai-output-record');
const { dropMissingOutputs } = require('../data-moved-outputs');
const { knownFilesOf } = require('../data-moved-files');
const { createOutputWriter, writeOutputFile } = require('../ai-output-files');
const { applyInbox } = require('../ai-output-inbox');
const { FOLDERS_FILE } = require('../ai-output-folders');

const TMP_ROOT = path.join(__dirname, '..', '.devdata', 'test-tmp');
const at = (day) => new Date(2026, 11, day, 10, 0, 0);
const html = (id, text = '') => `<html><script type="application/json" id="mim-embedded">${JSON.stringify({ format: 'mockimagemaker-design', data: { designs: [{ id }] } })}</script>${text}`;
const entry = (id, name, app, output) => ({ name: `${name}.${output}`, place: { system: 'kintone', app }, source: { kind: 'design', id, output } });
const both = (id, name, app) => [entry(id, name, app, 'html'), entry(id, name, app, 'pdf')];
const write = (file, text, date) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); if (date) fs.utimesSync(file, date, date); };
const read = (file) => fs.readFileSync(file, 'utf8');
const busy = (code) => Object.assign(new Error(`${code}: のまね`), { code });

function setup(t) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const base = fs.mkdtempSync(path.join(TMP_ROOT, 'v222-no-loss-'));
  t.after(() => F.removeFolder(base));
  const root = path.join(base, 'AI の出力');
  fs.mkdirSync(root);
  return { base, root };
}
// fs.promises の関数を、試験の間だけ差し替える
function replace(t, name, make) {
  const orig = fs.promises[name];
  fs.promises[name] = make(orig);
  t.after(() => { fs.promises[name] = orig; });
  return () => { fs.promises[name] = orig; };
}
const all = async (dir) => (await F.listFiles(dir)).map((f) => f.rel.split(path.sep).join('/')).filter((n) => !n.endsWith(R.RECORD_FILE)).sort();
const contents = async (dir) => (await all(dir)).map((n) => read(path.join(dir, n))).sort();
const plan = (root, catalog) => O.planOrganize({ root, catalog });
const PLACE = 'kintone_営業アプリ';

test('整理: 分け先の名前を確かめた後に、ほかのパソコンが同じ名前のファイルを作った時も、上書きせずに番号を付ける', async (t) => {
  const s = setup(t);
  write(path.join(s.root, '商談.pdf'), '古い', at(1));
  write(path.join(s.root, '商談 (2).pdf'), '新しい', at(2));
  const list = await plan(s.root, both('d1', '商談', '営業アプリ'));
  const dir = path.join(s.root, PLACE);
  // 名前の一覧を読んだ直後に、ほかのパソコンの出力が入る
  const restore = replace(t, 'readdir', (orig) => async (d, ...a) => {
    const names = await orig(d, ...a);
    if (path.resolve(d) === path.resolve(dir) && !fs.existsSync(path.join(dir, '商談.pdf'))) write(path.join(dir, '商談.pdf'), 'ほかのパソコンの出力');
    const old = path.join(dir, '旧版', '商談_20261201-100000.pdf');
    if (path.resolve(d) === path.resolve(path.dirname(old)) && !fs.existsSync(old)) write(old, 'ほかのパソコンの旧版');
    return names;
  });
  const r = await O.organize({ root: s.root, plan: list });
  restore();
  assert.deepEqual(r.failed, []);
  assert.deepEqual(await contents(s.root), ['ほかのパソコンの出力', 'ほかのパソコンの旧版', '古い', '新しい'].sort());
  assert.equal(read(path.join(dir, '商談 (2).pdf')), '新しい');
  const kept = await R.readRecord(dir);
  assert.deepEqual(kept.files.map((f) => f.name), ['商談 (2).pdf'], '記録は、実際に付けた名前と同じ');
  assert.equal(fs.statSync(path.join(dir, '商談 (2).pdf')).mtimeMs, at(2).getTime(), '更新日時を保つ');
});

test('整理: 分け先のフォルダの一覧を読めない時は、そのフォルダへ移さず、理由を返す（一覧を作る時も、移す時も）', async (t) => {
  const s = setup(t);
  const catalog = both('d1', '商談', '営業アプリ');
  const dir = path.join(s.root, PLACE);
  write(path.join(s.root, '商談.html'), html('d1', '直下'), at(1));
  write(path.join(dir, '商談.html'), html('d1', '分け先'), at(1));
  const ok = await plan(s.root, catalog);
  assert.equal(ok.folders[0].files.length, 1);
  const restore = replace(t, 'readdir', (orig) => async (d, ...a) => { if (path.resolve(d) === path.resolve(dir)) throw busy('EIO'); return orig(d, ...a); });
  const r = await O.organize({ root: s.root, plan: ok });
  assert.deepEqual([r.latest, r.failed.length], [0, 1]);
  assert.match(r.failed[0].reason, /分け先のフォルダを読めない/);
  const blind = await plan(s.root, catalog);
  assert.deepEqual([blind.folders.length, blind.left.map((f) => f.name)], [0, ['商談.html']]);
  assert.match(blind.left[0].reason, /分け先のフォルダを読めない/);
  restore();
  assert.deepEqual(await contents(s.root), [html('d1', '分け先'), html('d1', '直下')].sort());
});

test('整理: ハードリンクを使えない保存先では、コピーして照らし合わせた後に元を削除する。中身が合わない時は、元を残して理由を返す', async (t) => {
  const s = setup(t);
  write(path.join(s.root, '商談.pdf'), '中身', at(1));
  write(path.join(s.root, '商談.html'), html('d1'), at(1));
  replace(t, 'link', () => async () => { throw busy('ENOTSUP'); });
  replace(t, 'copyFile', (orig) => async (a, b, ...x) => { await orig(a, b, ...x); if (b.endsWith('.pdf')) fs.writeFileSync(b, '壊れた'); });
  const r = await O.organize({ root: s.root, plan: await plan(s.root, both('d1', '商談', '営業アプリ')) });
  assert.deepEqual([r.latest, r.failed.map((f) => f.name)], [1, ['商談.pdf']]);
  assert.match(r.failed[0].reason, /中身が、元のファイルと違います/);
  assert.deepEqual(await all(s.root), ['kintone_営業アプリ/商談.html', '商談.pdf']);
  assert.equal(read(path.join(s.root, '商談.pdf')), '中身');
  assert.equal(fs.statSync(path.join(s.root, PLACE, '商談.html')).mtimeMs, at(1).getTime());
});

test('通常の出力: 「旧版」の名前を確かめた後に、ほかのパソコンが同じ名前のファイルを作った時も、上書きしない', async (t) => {
  const s = setup(t);
  const dir = path.join(s.root, PLACE);
  const opts = { source: 'design:d1:pdf' };
  await writeOutputFile(dir, '商談.pdf', '1 回目', opts);
  fs.utimesSync(path.join(dir, '商談.pdf'), at(1), at(1));
  const old = path.join(dir, '旧版', '商談_20261201-100000.pdf');
  const put = (p) => { if (path.resolve(String(p)) === path.resolve(old) && !fs.existsSync(old)) write(old, 'ほかのパソコンの旧版'); };
  replace(t, 'lstat', (orig) => async (p, ...a) => { try { return await orig(p, ...a); } finally { put(p); } });
  replace(t, 'link', (orig) => async (a, b) => { put(b); return orig(a, b); });
  await writeOutputFile(dir, '商談.pdf', '2 回目', opts);
  assert.deepEqual(await contents(s.root), ['1 回目', '2 回目', 'ほかのパソコンの旧版'].sort());
  assert.equal(read(path.join(dir, '商談.pdf')), '2 回目');
});

test('保存先の変更: 変更先の名前を確かめた後に、ほかのパソコンが同じ名前のファイルを作った時も、上書きしない', async (t) => {
  const s = setup(t);
  write(path.join(s.root, '商談.pdf'), '前の場所の出力');
  const to = path.join(s.base, '共有', 'AI の出力');
  const file = path.join(to, '商談.pdf');
  const put = (p) => { if (path.resolve(String(p)) === path.resolve(file) && !fs.existsSync(file)) write(file, 'ほかのパソコンの出力'); };
  const [existsSync, rename] = [fs.existsSync, fs.promises.rename];
  replace(t, 'rename', () => async (a, b) => { put(b); return rename(a, b); });
  replace(t, 'link', (orig) => async (a, b) => { put(b); return orig(a, b); });
  assert.equal(existsSync(file), false);
  await D.moveAiOutput({ from: s.root, to, keepSource: true });
  assert.deepEqual(await contents(to), ['ほかのパソコンの出力', '前の場所の出力'].sort());
});

test('保存先の変更: コピーしたファイルが途中で減った時は、成功とせず、元を削除しない', async (t) => {
  const s = setup(t);
  write(path.join(s.root, 'a.pdf'), 'A');
  write(path.join(s.root, 'b.pdf'), 'BB');
  const to = path.join(s.base, '共有', 'AI の出力');
  const staging = `${to}（コピー中）`;
  const stats = F.folderStats;
  t.after(() => { F.folderStats = stats; });
  // 数を照らし合わせた後に、同時に変更したほかのパソコンが、コピー中のフォルダを片付ける
  F.folderStats = async (...a) => { const r = await stats(...a); if (a[0] === staging) fs.unlinkSync(path.join(staging, 'b.pdf')); return r; };
  await assert.rejects(D.moveAiOutput({ from: s.root, to }));
  assert.deepEqual(await contents(s.root), ['A', 'BB']);
});

test('2 回目の整理: 1 回目に判別できないとしたファイルを、別の画面設計の最新版にしない（移した HTML・旧版の HTML・記録で見分ける）', async (t) => {
  const s = setup(t);
  // X は「申請」から「経費申請」へ名前を変えた。今は Z が「申請」
  const catalog = [...both('x', '経費申請', '経理アプリ'), ...both('z', '申請', '人事アプリ')];
  write(path.join(s.root, '申請.html'), html('x'), at(1));
  write(path.join(s.root, '申請.pdf'), 'X の PDF', at(1));
  for (let n = 1; n <= 2; n += 1) {
    const p = await plan(s.root, catalog);
    assert.deepEqual(p.left.map((f) => f.name), ['申請.pdf'], `${n} 回目`);
    assert.match(p.left[0].reason, /同じ名前/);
    await O.organize({ root: s.root, plan: p });
  }
  // X をもう一度出力すると、「申請.html」は「旧版」へ移り、記録からも消える
  await createOutputWriter(s.root, catalog[0]).write('経費申請.html', Buffer.from(html('x', '新')), 'x');
  assert.ok((await all(s.root)).some((n) => /^kintone_経理アプリ\/旧版\/申請_\d{8}-\d{6}\.html$/.test(n)));
  assert.deepEqual((await plan(s.root, catalog)).left.map((f) => f.name), ['申請.pdf'], '「旧版」の HTML でも見分ける');
});

test('2 回目の整理: HTML がなくても、記録ファイルに同じ名前の別の画面設計の出力があれば、判別できないとする。同じ画面設計の記録は妨げない', async (t) => {
  const s = setup(t);
  const catalog = [...both('x', '経費申請', '経理アプリ'), ...both('z', '申請', '人事アプリ'), ...both('d1', '商談', '営業アプリ')];
  await createOutputWriter(s.root, entry('x', '申請', '経理アプリ', 'pdf')).write('申請.pdf', Buffer.from('分けた後'), 'x');
  await createOutputWriter(s.root, catalog[5]).write('商談.pdf', Buffer.from('分けた後'), 'x');
  write(path.join(s.root, '申請.pdf'), 'どちらか分からない', at(1));
  write(path.join(s.root, '商談.pdf'), '直下', at(1));
  const p = await plan(s.root, catalog);
  assert.deepEqual(p.left.map((f) => f.name), ['申請.pdf']);
  assert.deepEqual(p.folders.map((f) => [f.folder, f.files.map((x) => x.from)]), [['kintone_営業アプリ', ['商談.pdf']]]);
});

// 同じデータの保存先を使う 2 台のパソコン（userData だけが別）。どちらも v2.2.2 で、AI の出力の保存先を、データの保存先の外の同じ場所（custom）に選んでいた。
// v2.2.3 で既定に戻すと、出力は受け入れのフォルダ（<データの保存先>\AI の出力）へコピーされ、整理（applyInbox）でデータの保存先の直下のアプリごとのフォルダへ移る
function twoPcs(t) {
  const s = setup(t);
  const share = path.join(s.base, '共有');
  const dataDir = path.join(share, 'データ', 'モックイメージメーカー');
  const custom = path.join(share, '出力', 'AI の出力');
  fs.mkdirSync(dataDir, { recursive: true });
  const pcs = [1, 2].map((n) => { const userData = path.join(s.base, `pc${n}`); fs.mkdirSync(userData); L.writeLocation(userData, { dir: dataDir, aiDir: custom }); return { userData, dataDir, documentsDir: path.join(userData, 'docs') }; });
  for (let n = 1; n <= 3; n += 1) {
    const no = n === 1 ? '' : ` (${n})`;
    write(path.join(custom, `商談${no}.html`), html('d1', n), at(n));
    write(path.join(custom, `商談${no}.pdf`), `pdf${n}`, at(n));
  }
  write(path.join(custom, '打合せ.txt'), 'メモ', at(1));
  const inbox = D.inboxDirOf(pcs[0]);
  // Windows の copyFile は更新日時を保つが、Linux では複製した時刻になる。更新日時で最新版を選ぶため、Linux で動かす時も Windows と同じ状態にそろえる
  const keepTimes = async () => {
    for (const f of await F.listFiles(custom)) {
      const to = path.join(inbox, f.rel);
      if (fs.existsSync(to) && read(to) === read(path.join(custom, f.rel))) fs.utimesSync(to, f.mtimeMs / 1000, f.mtimeMs / 1000);
    }
  };
  const restore = async (pc) => { const r = await A.changeAiDir(pc, await A.checkAiTarget(pc, { useDefault: true })); await keepTimes(); return r; };
  const organize = (pc) => applyInbox({ root: D.aiOutputDirOf(pc), inbox: D.inboxDirOf(pc), catalog: both('d1', '商談', '営業アプリ') });
  // データの保存先の中の出力ファイル（記録ファイルと出力フォルダの一覧ファイルを除く）
  const outputs = async () => (await all(dataDir)).filter((n) => n !== FOLDERS_FILE);
  return { ...s, share, dataDir, custom, inbox, pcs, restore, organize, outputs };
}

test('2 台で使う時: 1 台目が既定に戻して整理した後に、2 台目が既定に戻しても、整理済みの出力をもう一度コピーしない', async (t) => {
  const s = twoPcs(t);
  const first = await s.restore(s.pcs[0]);
  assert.deepEqual([first.files, first.skipped], [7, 0]);
  const done = await s.organize(s.pcs[0]);
  assert.deepEqual([done.latest, done.old, done.failed, done.left.map((f) => f.name)], [2, 4, [], ['打合せ.txt']]);
  const after = await s.outputs();
  assert.equal(after.length, 7);
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.pdf')), 'pdf3', '直下のアプリごとのフォルダに最新版を置く');
  const r = await s.restore(s.pcs[1]);
  assert.deepEqual([r.files, r.skipped], [0, 7]);
  assert.equal(D.aiOutputDirOf(s.pcs[1]), s.dataDir);
  assert.equal((await all(s.custom)).length, 7, '別の場所は残す');
  const again = await s.organize(s.pcs[1]);
  assert.deepEqual([again.merged, again.latest, again.old, again.failed], [0, 0, 0, []]);
  assert.deepEqual(await s.outputs(), after);
  await createOutputWriter(s.dataDir, entry('d1', '商談', '営業アプリ', 'pdf'), { listFolder: true }).write('商談.pdf', Buffer.from('次の出力'), 'x');
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.pdf')), '次の出力', '番号が付かない');
});

test('2 台で使う時: 2 台目だけにある出力はコピーする。同じ名前で中身が違うファイルは上書きしない。同じ中身が 2 つある時は 2 つとも残す', async (t) => {
  const s = twoPcs(t);
  write(path.join(s.custom, '写し A.txt'), '同じ中身');
  await s.restore(s.pcs[0]);
  await s.organize(s.pcs[0]);
  // 2 台目は、まだ別の場所に出力している
  await createOutputWriter(s.custom, entry('d1', '商談', '営業アプリ', 'pdf')).write('商談.pdf', Buffer.from('2 台目の新しい出力'), 'x');
  write(path.join(s.custom, '写し B.txt'), '同じ中身');
  const r = await s.restore(s.pcs[1]);
  assert.equal(r.skipped, 8);
  await s.organize(s.pcs[1]);
  const names = await s.outputs();
  assert.ok(names.includes('AI の出力/写し A.txt') && names.includes('AI の出力/写し B.txt'), '判別できないファイルは「AI の出力」に残す');
  assert.equal(names.length, 10);
  assert.equal(read(path.join(s.dataDir, PLACE, '商談.pdf')), 'pdf3');
  assert.equal(read(path.join(s.dataDir, PLACE, '商談 (2).pdf')), '2 台目の新しい出力');
});

test('2 台で使う時: 全部のパソコンで既定に戻した後に 1 台で整理する順序（案内の順序）でも、重複しない', async (t) => {
  const s = twoPcs(t);
  await s.restore(s.pcs[0]);
  const r = await s.restore(s.pcs[1]);
  assert.deepEqual([r.files, r.skipped], [0, 7]);
  const done = await s.organize(s.pcs[0]);
  assert.deepEqual([done.latest, done.old], [2, 4]);
  assert.equal((await s.outputs()).length, 7);
});

test('保存先の変更: 既定に戻す先を読めない時は中止し、前の保存先のままにする。エラーの文に英語の文を入れない', async (t) => {
  const s = twoPcs(t);
  await s.restore(s.pcs[0]);
  await s.organize(s.pcs[0]);
  const before = await s.outputs();
  const plan2 = await A.checkAiTarget(s.pcs[1], { useDefault: true });
  assert.equal(plan2.target, s.inbox);
  const restore = replace(t, 'readdir', (orig) => async (d, ...a) => { if (path.resolve(String(d)) === path.resolve(s.inbox)) throw busy('EIO'); return orig(d, ...a); });
  await assert.rejects(A.changeAiDir(s.pcs[1], plan2), (e) => /今の AI の出力の保存先は変わっていません/.test(e.message) && !/のまね/.test(e.message) && /EIO/.test(e.message));
  restore();
  assert.equal(D.aiOutputDirOf(s.pcs[1]), s.custom);
  assert.deepEqual(await s.outputs(), before);
});

test('保存先の変更: コピーしなかったファイルの記録も引き継ぐ（途中で止まった変更をやり直した後の出力に、番号が付かない）', async (t) => {
  const s = setup(t);
  await createOutputWriter(s.root, entry('d1', '商談', '営業アプリ', 'pdf')).write('商談.pdf', Buffer.from('1'), 'x');
  const to = path.join(s.base, '共有', 'AI の出力');
  write(path.join(to, PLACE, '商談.pdf'), '1'); // ファイルだけが入り、記録の前に止まった
  assert.equal((await D.moveAiOutput({ from: s.root, to, keepSource: true })).skipped, 1);
  await createOutputWriter(to, entry('d1', '商談', '営業アプリ', 'pdf')).write('商談.pdf', Buffer.from('2'), 'x');
  assert.equal(read(path.join(to, PLACE, '商談.pdf')), '2');
});

test('大きさ・更新日時・拡張子が同じでも、名前と中身が違うファイルは、コピーを省略しない（元を残す変更と、後から追加された出力の一覧）', async (t) => {
  const { base, root } = setup(t);
  const old = path.join(base, '前');
  const from = path.join(old, 'AI の出力');
  write(path.join(from, '見積.pdf'), 'いち', at(1));
  write(path.join(root, 'kintone_商談アプリ', '商談.pdf'), 'にに', at(1));
  const files = await knownFilesOf(old);
  assert.equal(Object.keys(files).length, 1);
  assert.deepEqual(await dropMissingOutputs({ from: old, to: root, files }), {}, '後でコピーする出力として残す');
  const r = await D.moveAiOutput({ from, to: root, keepSource: true });
  assert.deepEqual([r.files, r.skipped], [1, 0]);
  assert.equal(read(path.join(root, '見積.pdf')), 'いち');
  assert.deepEqual(await dropMissingOutputs({ from: old, to: root, files }), files, 'コピーした後は、同じ中身があると判別する');
});
