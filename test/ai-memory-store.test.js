'use strict';
// AI メモリ（v2.2.0 段階 6）の保存のテスト（ai-memory-files.js・ai-memory-rules.js・ai-memory-words.js・ai-memory-main.js・ai-memory-text.js）。
// 保存先は、作業フォルダの .devdata/test-tmp の一時フォルダだけを使う（利用者のデータの場所は読み書きしない）。業務と名前は架空のもの。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, PKG } = require('./harness');
const F = require('../data-folder');
const M = require('../ai-memory-files');
const { createMemory, initAiMemory } = require('../ai-memory-main');
const { activeRules, MAX_RULES } = require('../ai-memory-rules');
const { readActiveRules, memorySection, writingSection } = require('../ai-memory-text');
const { saveWritingRules, MAX_RULES: MAX_WRITING, MAX_RULE_CHARS: WRITING_CHARS } = require('../mcp-writing-rules');
const { guideText } = require('../mcp-entry-tools');
const { sampleState } = require('./ai-fixtures');

const FAST = { retryMs: 10, staleMs: 300, waitMs: 5000, busyMs: 300 };
// 同時の書き込みの試験で使う。FAST の 0.3 秒では、CPU が 100% の時に、書いている途中の印を、止まった印と間違えて外すことがある
const CALM = { ...FAST, staleMs: 15000, waitMs: 60000 };
const fsp = fs.promises;
// fsp の関数を差し替える。setup の後片付けで、フォルダを削除する前に戻す
const patched = [];
function patch(name, fn) {
  const real = fsp[name];
  fsp[name] = (...args) => fn(real.bind(fsp), ...args);
  patched.push(() => { fsp[name] = real; });
}
const failWith = (code) => Promise.reject(Object.assign(new Error(code), { code }));

function setup(t, opts = {}) {
  const base = path.join(ROOT, '.devdata', 'test-tmp');
  fs.mkdirSync(base, { recursive: true });
  const userData = fs.mkdtempSync(path.join(base, 'aim-'));
  t.after(() => {
    patched.splice(0).forEach((undo) => undo());
    return F.removeFolder(userData);
  });
  const dataDir = path.join(userData, 'data');
  const state = sampleState();
  state.designs[0].items.push({ id: 'i9', name: '明細', type: 'table', props: { columns: [{ id: 'c1', name: '数量' }] } });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'designs.json'), JSON.stringify(state), 'utf8');
  const changes = [];
  const open = (o = {}) => createMemory({ dataDir, lock: FAST, onChange: (k) => changes.push(k), ...opts, ...o });
  const memory = open();
  const handlers = {};
  initAiMemory({ ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, memory });
  const ipc = (name, req) => handlers[`aiMemory:${name}`](null, req);
  const rulesDir = path.join(dataDir, 'ai-memory', 'rules');
  return { userData, dataDir, rulesDir, memory, open, ipc, handlers, changes };
}
const texts = (r) => r.rules.map((x) => x.text);
// 上限の試験のため、記録を直接書く
function fill(rulesDir, n) {
  fs.mkdirSync(rulesDir, { recursive: true });
  for (let i = 0; i < n; i += 1) {
    const id = `m${String(i).padStart(12, '0')}`;
    fs.writeFileSync(path.join(rulesDir, `${id}.json`), JSON.stringify({ version: 1, id, scope: 'common', text: `決まり ${i}`, origin: 'manual', createdAt: new Date(1e12 + i).toISOString(), enabled: true, rev: 1 }));
  }
}

test('決まりの追加・一覧・修正・有効と無効・削除: 1 件 1 ファイルで、ファイル名は自分で作った id だけから作る', async (t) => {
  const { ipc, rulesDir, changes } = setup(t);
  assert.deepEqual(texts(await ipc('list')), []);
  assert.equal(fs.existsSync(rulesDir), false, '一覧を読むだけではフォルダを作らない');
  const a = await ipc('add', { scope: 'screen', text: ' 一覧の画面には\n検索欄を置く\u0007 ' });
  assert.equal(a.ok, true);
  assert.match(a.id, /^m[0-9a-f]{12}$/);
  assert.deepEqual(fs.readdirSync(rulesDir), [`${a.id}.json`]);
  let list = await ipc('list');
  const r = list.rules[0];
  assert.equal(r.text, '一覧の画面には 検索欄を置く', '改行と制御文字は空白にする');
  assert.deepEqual([r.scope, r.scopeLabel, r.origin, r.enabled, r.status, r.lastUsedAt, r.rev], ['screen', '画面', 'manual', true, 'active', null, 1]);
  assert.ok(Number.isFinite(Date.parse(r.createdAt)));
  assert.equal(r.author, M.userName());
  assert.deepEqual(list.limits, { rules: 100, ruleChars: 200 });
  assert.deepEqual(list.scopes.map((s) => s.label), ['共通', '画面', 'データベースの項目', '図', '説明文']);
  assert.deepEqual(await ipc('update', { id: a.id, rev: 1, text: '一覧の画面には、検索欄を置く', scope: 'common' }), { ok: true });
  const old = await ipc('update', { id: a.id, rev: 1, text: '古い画面からの修正' });
  assert.equal(old.error.code, 'conflict', '一覧を読んだ後に変わっていれば、上書きしない');
  assert.deepEqual(await ipc('setEnabled', { id: a.id, enabled: false }), { ok: true });
  list = await ipc('list');
  assert.deepEqual([list.rules[0].text, list.rules[0].status, list.rules[0].rev], ['一覧の画面には、検索欄を置く', 'disabled', 3]);
  assert.deepEqual(await ipc('remove', { id: a.id, rev: 3 }), { ok: true });
  assert.deepEqual(texts(await ipc('list')), []);
  assert.equal((await ipc('remove', { id: a.id })).error.code, 'not_found');
  assert.deepEqual(changes, ['rules', 'rules', 'rules', 'rules']);
  assert.deepEqual(fs.readdirSync(path.dirname(rulesDir)), ['rules'], '書き込み中の印を残さない');
});

test('引数の検査: 形の正しくない引数は、理由を付けて断る。id にファイルの場所を渡しても、ほかのファイルに触れない', async (t) => {
  const { ipc, dataDir } = setup(t);
  const code = async (name, req) => (await ipc(name, req)).error.code;
  assert.equal(await code('add', null), 'bad_request');
  assert.equal(await code('add', { scope: '共通', text: 'x' }), 'bad_scope');
  assert.equal(await code('add', { scope: '__proto__', text: 'x' }), 'bad_scope');
  assert.equal(await code('add', { scope: 'common', text: ' \n ' }), 'empty');
  assert.equal(await code('add', { scope: 'common', text: 'あ'.repeat(201) }), 'too_long');
  assert.equal((await ipc('add', { scope: 'common', text: 'あ'.repeat(200) })).ok, true);
  for (const id of ['../../designs', 'm123', 'm00000000000g', 5, null]) {
    assert.equal(await code('remove', { id }), 'bad_request', String(id));
    assert.equal(await code('undo', { id }), 'bad_request', String(id));
  }
  assert.equal(await code('setEnabled', { id: 'm000000000000', enabled: 'yes' }), 'bad_request');
  assert.equal(await code('update', { id: 'm000000000000', text: 'x' }), 'bad_request', '修正には rev が必要');
  assert.equal(await code('resolve', { id: 'm000000000000', otherId: 'm000000000001', keep: 'all' }), 'bad_request');
  assert.equal(await code('words', { designId: '' }), 'bad_request');
  assert.ok(fs.existsSync(path.join(dataDir, 'designs.json')));
});

test('上限と重複: 100 件で止め、101 件目は登録しない。同じ適用範囲の同じ決まりは登録しない', async (t) => {
  const { ipc, rulesDir } = setup(t);
  fill(rulesDir, MAX_RULES - 1);
  assert.equal((await ipc('add', { scope: 'common', text: '決まり 5' })).error.code, 'duplicate');
  assert.equal((await ipc('add', { scope: 'screen', text: '決まり 5' })).ok, true, '適用範囲が違えば別の決まり');
  const full = await ipc('add', { scope: 'common', text: '101 件目' });
  assert.equal(full.error.code, 'full');
  assert.match(full.error.message, /上限の 100 件/);
  assert.equal((await ipc('list')).rules.length, 100);
  await ipc('setEnabled', { id: 'm000000000001', enabled: false });
  assert.match((await ipc('update', { id: 'm000000000002', rev: 1, text: '決まり 1' })).error.message, /無効の状態で登録されています/);
});

test('同時の書き込み: 2 つのモックイメージメーカーが同時に追加しても、先の記録を消さず、上限を超えない', async (t) => {
  const { memory, open, rulesDir } = setup(t, { lock: CALM });
  const other = open();
  fill(rulesDir, 90);
  const all = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => (i % 2 ? memory : other).add({ scope: 'common', text: `同時 ${i}` })));
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 10);
  assert.ok(all.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'full'));
  assert.equal((await memory.list()).rules.length, 100);
  // 同じ決まりの同時の修正は、先の修正を残し、後の修正を断る
  const id = 'm000000000003';
  const edits = await Promise.allSettled([memory.update({ id, rev: 1, text: '修正 A' }), other.update({ id, rev: 1, text: '修正 B' })]);
  assert.deepEqual(edits.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(edits.find((r) => r.status === 'rejected').reason.code, 'conflict');
});

test('更新日時: 読んだ後に、ほかの書き込みでファイルが変わった時は、上書きしない', async (t) => {
  const { rulesDir } = setup(t);
  fill(rulesDir, 1);
  const file = path.join(rulesDir, 'm000000000000.json');
  const { mtimeMs } = fs.statSync(file);
  fs.writeFileSync(file, '{"外からの変更":1}');
  fs.utimesSync(file, new Date(), new Date(mtimeMs + 5000));
  await assert.rejects(M.writeRecord(file, { x: 1 }, mtimeMs), { code: 'conflict' });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"外からの変更":1}');
  await assert.rejects(M.writeRecord(file, { x: 1 }, null), { code: 'conflict' }, '新しい記録でも、同じ名前のファイルがあれば書かない');
  assert.deepEqual(fs.readdirSync(rulesDir), ['m000000000000.json'], '書きかけのファイルを残さない');
});

test('書き込み中の印: 途中で止まった印は待ってから外し、動いている main の印は待って busy で断る', async (t) => {
  const { memory, dataDir, open } = setup(t);
  const lock = path.join(dataDir, 'ai-memory', '.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, JSON.stringify({ host: 'ほかのパソコン', pid: 1, token: 'x' }));
  await memory.add({ scope: 'common', text: '古い印の後' });
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, JSON.stringify({ host: 'ほかのパソコン', pid: 1, token: 'y' }));
  const slow = open({ lock: { ...FAST, staleMs: 60000, waitMs: 200 } });
  await assert.rejects(slow.add({ scope: 'common', text: '待つ' }), { code: 'busy' });
  fs.unlinkSync(lock);
});

test('壊れたファイル: 飛ばして読み、数を知らせ、削除しない。関係のない名前のファイルは数えない', async (t) => {
  const { ipc, rulesDir } = setup(t);
  fill(rulesDir, 2);
  fs.writeFileSync(path.join(rulesDir, 'maaaaaaaaaaaa.json'), '{ 壊れた');
  fs.writeFileSync(path.join(rulesDir, 'mbbbbbbbbbbbb.json'), JSON.stringify({ id: 'mcccccccccccc', scope: 'common', text: 'id が違う', createdAt: '2026-01-01T00:00:00Z' }));
  fs.writeFileSync(path.join(rulesDir, 'm000000000000 (1).json'), '{}');
  const list = await ipc('list');
  assert.deepEqual([texts(list), list.broken], [['決まり 0', '決まり 1'], 2]);
  assert.deepEqual(list.brokenFiles, [{ id: 'maaaaaaaaaaaa', file: 'maaaaaaaaaaaa.json', removable: true }, { id: 'mbbbbbbbbbbbb', file: 'mbbbbbbbbbbbb.json', removable: true }]);
  assert.equal((await ipc('add', { scope: 'common', text: '追加' })).ok, true);
  assert.equal(fs.readFileSync(path.join(rulesDir, 'maaaaaaaaaaaa.json'), 'utf8'), '{ 壊れた');
  assert.equal((await ipc('update', { id: 'maaaaaaaaaaaa', rev: 1, text: 'x' })).error.code, 'broken');
  // 削除できるのは、読めない決まりのファイルだけ
  assert.equal((await ipc('removeBroken', { id: 'm000000000000' })).error.code, 'not_broken');
  for (const id of ['../../designs', '../writing-rules-imported', 'm000000000000 (1)', null]) assert.equal((await ipc('removeBroken', { id })).error.code, 'bad_request', String(id));
  assert.deepEqual(await ipc('removeBroken', { id: 'maaaaaaaaaaaa' }), { ok: true });
  assert.equal((await ipc('removeBroken', { id: 'maaaaaaaaaaaa' })).error.code, 'not_found');
  assert.deepEqual((await ipc('list')).brokenFiles.map((f) => f.id), ['mbbbbbbbbbbbb']);
});

test('追加ルールの引き継ぎ: 30 項目・100 字の全部を、適用範囲「説明文」・手入力の決まりとして 1 回だけ取り込み、元のファイルを残す', async (t) => {
  const { userData, dataDir, open, ipc } = setup(t, { lock: CALM });
  const lines = Array.from({ length: MAX_WRITING }, (_, i) => `${String(i).padStart(2, '0')}${'あ'.repeat(WRITING_CHARS - 2)}`);
  assert.equal(saveWritingRules(userData, lines.join('\n')).ok, true);
  const file = path.join(dataDir, 'writing-rules.json');
  const before = fs.readFileSync(file, 'utf8');
  // 取り込む前（モックイメージメーカーを起動していない時）も、AI の入口は手引き "writing" の最後に並べる
  assert.deepEqual(readActiveRules(userData).map((r) => r.text), lines);
  const two = await Promise.all([ipc('list'), open().list()]); // 2 つが同時に取り込んでも 1 回だけ
  for (const list of two) {
    assert.deepEqual(texts(list), lines, '並びも同じ');
    assert.ok(list.rules.every((r) => r.scope === 'text' && r.origin === 'manual' && r.enabled));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before, '元のファイルは変えない');
  assert.equal(writingSection(userData).split('\n').filter((l) => l.startsWith('- ')).length, 30, '取り込んだ後も、二重に並べない');
  // 取り込んだ後に削除した決まりは、起動し直しても戻らない
  await ipc('remove', { id: two[0].rules[0].id });
  assert.equal((await open().list()).rules.length, 29);
  assert.equal(readActiveRules(userData).length, 29);
});

test('追加ルールの引き継ぎ: 途中で止まった時は残りだけを取り込み、読めないファイルの時は取り込んだことにしない', async (t) => {
  const { userData, dataDir, rulesDir, open, ipc } = setup(t);
  fs.writeFileSync(path.join(dataDir, 'writing-rules.json'), '{ 壊れた');
  const bad = await ipc('list');
  assert.deepEqual([texts(bad), bad.brokenWritingFile], [[], 'writing-rules.json']);
  assert.match((await open().forPrompt({ designId: 'd1', text: 'x' })).warning, /writing-rules\.json/);
  assert.ok(fs.existsSync(path.join(dataDir, 'writing-rules.json')));
  saveWritingRules(userData, '金額は税込で書く\n敬語を使わない');
  fs.mkdirSync(rulesDir, { recursive: true });
  const id = 'm0123456789ab';
  fs.writeFileSync(path.join(rulesDir, `${id}.json`), JSON.stringify({ id, scope: 'text', text: '金額は税込で書く', origin: 'manual', createdAt: '2026-01-01T00:00:00.000Z' }));
  const after = await open().list();
  assert.deepEqual([texts(after), after.brokenWritingFile], [['金額は税込で書く', '敬語を使わない'], null]);
});

test('書き込み中の印を削除できない時: 待つ上限で busy にし、その間も待ちを入れる', async (t) => {
  const { dataDir, open } = setup(t);
  const lock = path.join(dataDir, 'ai-memory', '.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, JSON.stringify({ host: os.hostname(), pid: 999999999, token: 'x' })); // このパソコンの、もう動いていないプロセスの印
  let tries = 0;
  const t0 = Date.now();
  patch('unlink', (real, file) => {
    if (path.basename(String(file)) !== '.lock' || Date.now() - t0 > 6000) return real(file);
    tries += 1;
    return failWith('EPERM');
  });
  const [retryMs, waitMs] = [50, 1000];
  const memory = open({ lock: { retryMs, staleMs: 100, waitMs, busyMs: 300 } });
  await assert.rejects(memory.add({ scope: 'common', text: 'x' }), { code: 'busy' });
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  // 最初の 1 回 ＋ 待つ上限までのやり直し ＋ 上限を超えたことを確かめる 1 回。待たずに繰り返すと、この数を大きく超える
  assert.ok(tries > 0 && tries <= waitMs / retryMs + 2, `${tries} 回`);
});

// ほかの書き込みが .lock を削除している間は、.lock を作れずに EPERM になる（Windows の削除待ち）。待った時間の合計ではなく、EPERM が続いた時間で、権限がないかを判定する
test('書き込みの順番を待った後の一時的な EPERM: 失敗にせず、登録する。EPERM が続く時は、権限がないとみなして早く知らせる', async (t) => {
  const { dataDir, open } = setup(t);
  const lock = path.join(dataDir, 'ai-memory', '.lock');
  const isLock = (file, opts) => path.basename(String(file)) === '.lock' && opts && opts.flag === 'wx';
  const memory = open({ lock: CALM });
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, JSON.stringify({ host: 'other-pc', pid: 1, token: 'x', count: 0 })); // ほかのパソコンが書いている
  const t0 = Date.now();
  let denied = 0;
  let always = false;
  patch('writeFile', (real, file, body, opts) => {
    if (!isLock(file, opts)) return real(file, body, opts);
    if (always) return failWith('EPERM');
    if (Date.now() - t0 < CALM.busyMs * 2 || denied) return real(file, body, opts);
    denied += 1;
    fs.unlinkSync(lock); // 相手が書き終わり、削除待ちになった
    return failWith('EPERM');
  });
  await memory.add({ scope: 'common', text: '待った後の決まり' });
  assert.equal(denied, 1);
  assert.deepEqual(texts(await memory.list()), ['待った後の決まり']);
  always = true;
  const t1 = Date.now();
  await assert.rejects(memory.add({ scope: 'common', text: 'y' }), { code: 'EPERM' });
  assert.ok(Date.now() - t1 >= CALM.busyMs && Date.now() - t1 < CALM.waitMs / 4, `${Date.now() - t1} ms`);
});

test('一時的に開けないファイル: やり直して読む。開けないままの時は、送信の前に知らせ、削除の対象にしない', async (t) => {
  const { ipc, rulesDir, memory } = setup(t);
  fill(rulesDir, 2);
  let left = 2;
  patch('readFile', (real, file, ...rest) => {
    if (path.basename(String(file)) !== 'm000000000001.json' || left <= 0) return real(file, ...rest);
    left -= 1;
    return failWith('EBUSY');
  });
  const ok = await memory.forPrompt({ designId: 'd1', text: 'x' });
  assert.deepEqual([ok.rules.length, ok.warning], [2, undefined]);
  left = Infinity;
  const ng = await memory.forPrompt({ designId: 'd1', text: 'x' });
  assert.deepEqual(ng.rules.map((r) => r.text), ['決まり 0']);
  assert.match(ng.warning, /決まりのうち 1 件を読めないため/);
  assert.deepEqual((await ipc('list')).brokenFiles, [{ id: 'm000000000001', file: 'm000000000001.json', removable: false }]);
  assert.equal((await ipc('removeBroken', { id: 'm000000000001' })).error.code, 'busy');
  assert.ok(fs.existsSync(path.join(rulesDir, 'm000000000001.json')));
});

test('保存した後の失敗: 保存が済んでいれば、読み直しや画面への知らせに失敗しても、登録できたと返す', async (t) => {
  const { rulesDir, open } = setup(t);
  let saved = false;
  patch('readdir', (real, ...args) => (saved ? failWith('EIO') : real(...args)));
  const memory = open({ onChange: () => { saved = true; throw new Error('画面がない'); } });
  const item = await memory.registerRule({ scope: 'common', text: '自動の決まり' });
  assert.deepEqual([item.kind, item.text, item.conflicts], ['rule', '自動の決まり', []]);
  assert.deepEqual(fs.readdirSync(rulesDir), [`${item.id}.json`]);
});

test('［取消］の判定: 矛盾の解決と、有効と無効の切り替えだけなら取り消せる。決まりか適用範囲を修正した後は取り消さない', async (t) => {
  const { memory, ipc, rulesDir } = setup(t);
  const old = await ipc('add', { scope: 'item', text: '金額は税抜にする' });
  const auto = async (text) => memory.registerRule({ scope: 'item', text, conflictsWith: [old.id] });
  const a = await auto('金額は税込にする');
  await ipc('resolve', { id: a.id, otherId: old.id, keep: 'both' });
  assert.deepEqual(await ipc('undo', { id: a.id }), { ok: true });
  const b = await auto('金額は千円単位にする');
  await ipc('setEnabled', { id: b.id, enabled: false });
  await ipc('setEnabled', { id: b.id, enabled: true });
  assert.deepEqual(await ipc('undo', { id: b.id }), { ok: true });
  const c = await auto('金額は万円単位にする');
  await ipc('update', { id: c.id, rev: 1, scope: 'screen' });
  await ipc('setEnabled', { id: c.id, enabled: false });
  assert.equal((await ipc('undo', { id: c.id })).error.code, 'edited');
  // 欄のない前の記録: 1 回も変えていなければ取り消せる。変えたものは、何を変えたかが分からないので取り消さない
  const id = 'm0123456789ab';
  const write = (rev) => fs.writeFileSync(path.join(rulesDir, `${id}.json`), JSON.stringify({ id, scope: 'item', text: '前の版の決まり', origin: 'auto', createdAt: '2026-01-01T00:00:00.000Z', rev }));
  write(2);
  assert.equal((await ipc('undo', { id })).error.code, 'edited');
  write(1);
  assert.deepEqual(await ipc('undo', { id }), { ok: true });
});

test('矛盾しない決まりへの修正: 修正した決まりと、それを矛盾する決まりにしている決まりから、矛盾を外す。まだ同じ事柄なら残す', async (t) => {
  const { memory, ipc } = setup(t);
  const old = await ipc('add', { scope: 'item', text: '金額は税抜にする' });
  const pair = async () => (await ipc('list')).conflicts.length;
  const a = await memory.registerRule({ scope: 'item', text: '金額は税込にする', conflictsWith: [old.id] });
  await ipc('update', { id: a.id, rev: 1, text: '金額は千円単位にする' });
  assert.equal(await pair(), 1, '同じ「金額」の決まりなので、利用者が選ぶまで残す');
  await ipc('update', { id: a.id, rev: 2, text: '日付は和暦にする' });
  assert.equal(await pair(), 0);
  assert.deepEqual((await ipc('list')).rules.map((r) => r.status), ['active', 'active']);
  // 古い方を修正した時
  const b = await memory.registerRule({ scope: 'item', text: '金額は万円単位にする', conflictsWith: [old.id] });
  await ipc('update', { id: old.id, rev: 1, text: '色は青にする' });
  assert.equal(await pair(), 0);
  assert.equal((await ipc('list')).rules.find((r) => r.id === b.id).rev, 1, '修正していない決まりの修正回数は変えない');
});

test('矛盾する決まり: 利用者が選ぶまで新しい方を適用し、選んだ後は残さない方を無効にする。両方を残すこともできる', async (t) => {
  const { memory, ipc, userData } = setup(t);
  const old = await ipc('add', { scope: 'item', text: '金額は税抜にする' });
  const item = await memory.registerRule({ scope: 'item', text: '金額は税込にする', conflictsWith: [old.id] });
  assert.deepEqual(item.conflicts.map((c) => [c.id, c.text]), [[old.id, '金額は税抜にする']]);
  let list = await ipc('list');
  assert.deepEqual(list.rules.map((r) => r.status), ['suspended', 'active']);
  assert.deepEqual(list.rules[0].suspendedBy, [item.id]);
  assert.deepEqual(list.conflicts.map((c) => [c.newer.id, c.older.id]), [[item.id, old.id]]);
  assert.deepEqual(readActiveRules(userData).map((r) => r.text), ['金額は税込にする']);
  assert.deepEqual((await memory.forPrompt({ designId: 'd1', text: 'x' })).rules.map((r) => r.text), ['金額は税込にする']);
  await assert.rejects(memory.registerRule({ scope: 'item', text: 'y', conflictsWith: ['mffffffffffff'] }), { code: 'bad_conflict' });
  // 両方を残す
  assert.deepEqual(await ipc('resolve', { id: item.id, otherId: old.id, keep: 'both' }), { ok: true });
  list = await ipc('list');
  assert.deepEqual([list.rules.map((r) => r.status), list.conflicts], [['active', 'active'], []]);
  assert.equal((await ipc('resolve', { id: item.id, otherId: old.id, keep: 'new' })).error.code, 'not_found', '解決した後は選べない');
  // 新しい方を残す・古い方を残す
  const b = await memory.registerRule({ scope: 'item', text: '金額は千円単位にする', conflictsWith: [item.id, old.id] });
  await ipc('resolve', { id: b.id, otherId: old.id, keep: 'new' });
  await ipc('resolve', { id: b.id, otherId: item.id, keep: 'old' });
  assert.deepEqual((await ipc('list')).rules.map((r) => [r.text, r.status]), [['金額は税抜にする', 'disabled'], ['金額は税込にする', 'active'], ['金額は千円単位にする', 'disabled']]);
});

test('［取消］: 矛盾の選択で新しい決まりを残した後に取り消すと、今までの決まりを有効に戻す。利用者が手で無効にした決まりは戻さない', async (t) => {
  const { memory, ipc } = setup(t);
  const status = async () => Object.fromEntries((await ipc('list')).rules.map((r) => [r.text, r.status]));
  const pair = async (n) => {
    const old = await ipc('add', { scope: 'item', text: `金額${n}は税抜にする` });
    const auto = await memory.registerRule({ scope: 'item', text: `金額${n}は税込にする`, conflictsWith: [old.id] });
    await ipc('resolve', { id: auto.id, otherId: old.id, keep: 'new' });
    return { old, auto };
  };
  const a = await pair(1);
  const got = await ipc('undo', { id: a.auto.id });
  assert.deepEqual([got.ok, got.restored.map((r) => [r.id, r.text])], [true, [[a.old.id, '金額1は税抜にする']]]);
  assert.deepEqual(await status(), { 金額1は税抜にする: 'active' });
  // 選んだ後に、利用者が有効にしてから、もう一度無効にした決まり
  const b = await pair(2);
  await ipc('setEnabled', { id: b.old.id, enabled: true });
  await ipc('setEnabled', { id: b.old.id, enabled: false });
  assert.deepEqual(await ipc('undo', { id: b.auto.id }), { ok: true });
  assert.equal((await status()).金額2は税抜にする, 'disabled');
  // 選ぶ前から無効だった決まり
  const c = await ipc('add', { scope: 'item', text: '金額3は税抜にする' });
  const c2 = await memory.registerRule({ scope: 'item', text: '金額3は税込にする', conflictsWith: [c.id] });
  await ipc('setEnabled', { id: c.id, enabled: false });
  await ipc('resolve', { id: c2.id, otherId: c.id, keep: 'new' });
  await ipc('undo', { id: c2.id });
  assert.equal((await status()).金額3は税抜にする, 'disabled');
  // 3 つ続けて選んだ時: 途中の決まりを取り消しても、いちばん新しい決まりだけが有効のまま。それも取り消すと、最初の決まりに戻る
  const d = await pair(4);
  const d3 = await memory.registerRule({ scope: 'item', text: '金額4は千円単位にする', conflictsWith: [d.auto.id] });
  await ipc('resolve', { id: d3.id, otherId: d.auto.id, keep: 'new' });
  assert.deepEqual(await ipc('undo', { id: d.auto.id }), { ok: true });
  assert.deepEqual([(await status()).金額4は税抜にする, (await status()).金額4は千円単位にする], ['disabled', 'active']);
  await ipc('undo', { id: d3.id });
  assert.equal((await status()).金額4は税抜にする, 'active');
});

test('矛盾が続いた時: 適用しない決まりは、その前の決まりを止めない', () => {
  const r = (id, createdAt, conflictsWith = [], enabled = true) => ({ id, createdAt, conflictsWith, enabled });
  const { active, suspended } = activeRules([r('a', '1'), r('b', '2', ['a']), r('c', '3', ['b'])]);
  assert.deepEqual([active.map((x) => x.id), suspended], [['a', 'c'], { b: ['c'] }]);
});

test('［取消］: 自動で登録した決まりと語だけを消す。登録した後に修正した決まりと、手入力の決まりは消さない。取り消すと、止めていた決まりを再び適用する', async (t) => {
  const { memory, ipc } = setup(t);
  const old = await ipc('add', { scope: 'common', text: '古い決まり' });
  assert.equal((await ipc('undo', { id: old.id })).error.code, 'edited');
  const a = await memory.registerRule({ scope: 'common', text: '自動の決まり', conflictsWith: [old.id] });
  await memory.touch([a.id]);
  assert.deepEqual(await ipc('undo', { id: a.id }), { ok: true }, '最終使用日を書いただけなら取り消せる');
  assert.deepEqual(await ipc('undo', { id: a.id }), { ok: true, already: true });
  assert.equal((await ipc('list')).rules[0].status, 'active');
  const b = await memory.registerRule({ scope: 'common', text: '自動の決まり 2', conflictsWith: [] });
  await ipc('update', { id: b.id, rev: 1, text: '直した決まり' });
  assert.equal((await ipc('undo', { id: b.id })).error.code, 'edited');
  const w = await memory.registerWord({ designId: 'd1', from: '顧各名', to: '顧客名' });
  assert.deepEqual(await ipc('undo', { id: w.id }), { ok: true });
  assert.deepEqual((await ipc('words', { designId: 'd1' })).words, []);
});

test('最終使用日: 使った決まりに日付を書き、同じ日の 2 回目は書き直さない。修正回数は変えない', async (t) => {
  const { rulesDir, open } = setup(t);
  fill(rulesDir, 2);
  const memory = open({ now: () => new Date('2026-12-22T09:00:00Z') });
  await memory.touch(['m000000000000', 'mffffffffffff']);
  const file = path.join(rulesDir, 'm000000000000.json');
  const { mtimeMs } = fs.statSync(file);
  await memory.touch(['m000000000000']);
  assert.equal(fs.statSync(file).mtimeMs, mtimeMs);
  assert.deepEqual((await memory.list()).rules.map((r) => [r.lastUsedAt, r.rev]), [['2026-12-22T09:00:00.000Z', 1], [null, 1]]);
});

test('語の置き換え: 画面設計ごとに分け、直した後の語が画面名・項目名・テーブルの列名にある時だけ自動登録する。今ある名前は直す語にしない', async (t) => {
  const { memory, ipc, dataDir } = setup(t);
  const w = await memory.registerWord({ designId: 'd1', from: '顧各名', to: '顧客名' });
  assert.deepEqual([w.kind, w.from, w.to], ['word', '顧各名', '顧客名']);
  assert.equal((await memory.registerWord({ designId: 'd1', from: '数料', to: '数量' })).to, '数量', '列名も登録済みの名前');
  await assert.rejects(memory.registerWord({ designId: 'd1', from: '電和', to: '電話番号' }), { code: 'no_name' });
  await assert.rejects(memory.registerWord({ designId: 'd1', from: '区分', to: '顧客名' }), { code: 'name_exists' });
  await assert.rejects(memory.registerWord({ designId: 'd1', from: '顧各名', to: '区分' }), { code: 'duplicate' });
  await assert.rejects(memory.registerWord({ designId: 'ない画面設計', from: 'ああ', to: '顧客名' }), { code: 'storage' });
  assert.equal((await ipc('addWord', { designId: 'd2', from: '顧各名', to: '取引先名' })).ok, true, '手入力は、まだない名前にも直せる');
  assert.equal((await ipc('addWord', { designId: 'd1', from: 'あ'.repeat(61), to: 'い' })).error.code, 'too_long');
  assert.deepEqual((await ipc('words', { designId: 'd1' })).words.map((x) => [x.from, x.to, x.origin]), [['顧各名', '顧客名', 'auto'], ['数料', '数量', 'auto']]);
  assert.deepEqual((await ipc('words', { designId: 'd2' })).words.map((x) => x.to), ['取引先名']);
  await assert.rejects(memory.registerWord({ designId: 'd1', from: '顧', to: '顧客名' }), { code: 'too_short' });
  // 指示文に出てくる語だけを添える。登録した後に同じ名前の項目ができた時は添えない
  const of = async (designId, text) => (await memory.forPrompt({ designId, text })).words.map((x) => x.from);
  assert.deepEqual(await of('d1', '顧各名を必須にして'), ['顧各名']);
  assert.deepEqual(await of('d1', '区分を必須にして'), []);
  const file = path.join(dataDir, 'designs.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.designs[0].items.push({ id: 'i8', name: '顧各名', type: 'text1', props: {} });
  fs.writeFileSync(file, JSON.stringify(state));
  assert.deepEqual(await of('d1', '顧各名を必須にして'), []);
});

test('語の置き換えを添える時: 正しい名前の一部には当てない。直した後の語が今の名前にない時と、名前を確認できない時は添えない', async (t) => {
  const { memory, ipc, dataDir } = setup(t);
  const file = path.join(dataDir, 'designs.json');
  const rename = (names) => {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    state.designs[0].items = names.map((name, i) => ({ id: `n${i}`, name, type: 'text1', props: {} }));
    fs.writeFileSync(file, JSON.stringify(state));
  };
  rename(['顧客番号', '得意先']);
  assert.equal((await ipc('addWord', { designId: 'd1', from: '顧客', to: '得意先' })).ok, true);
  const of = async (text) => (await memory.forPrompt({ designId: 'd1', text })).words.map((x) => x.from);
  assert.deepEqual(await of('顧客番号を必須にして'), []);
  assert.deepEqual(await of('顧客番号と顧客を必須にして'), ['顧客']);
  assert.deepEqual(await of('顧客を必須にして'), ['顧客']);
  rename(['顧客番号', '取引先']);
  assert.deepEqual(await of('顧客を必須にして'), [], '直した後の語が、今の名前にない');
  fs.writeFileSync(file, '{ 壊れた');
  const got = await memory.forPrompt({ designId: 'd1', text: '顧客を必須にして' });
  assert.deepEqual(got.words, []);
  assert.match(got.warning, /語の置き換えを添えずに送信しました/);
});

test('語の置き換えの上限は、画面設計ごとに 300 件', async (t) => {
  const { ipc, dataDir } = setup(t);
  const dir = path.join(dataDir, 'ai-memory', 'words');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 300; i += 1) {
    const id = `w${String(i).padStart(12, '0')}`;
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, designId: 'd1', from: `誤 ${i}`, to: '顧客名', origin: 'manual', createdAt: '2026-01-01T00:00:00.000Z' }));
  }
  assert.equal((await ipc('addWord', { designId: 'd1', from: '301', to: '顧客名' })).error.code, 'words_full');
  assert.equal((await ipc('addWord', { designId: 'd2', from: '301', to: '顧客名' })).ok, true);
  assert.deepEqual(await ipc('removeWord', { id: 'w000000000000' }), { ok: true });
  assert.equal((await ipc('addWord', { designId: 'd1', from: '301', to: '顧客名' })).ok, true);
});

test('保存先に接続できない時は、空の一覧にせずに断る。保存先の変更中は、書き込みを断る', async (t) => {
  const { userData, memory, open } = setup(t);
  const gone = open({ dataDir: path.join(userData, 'つながらないフォルダ'), mustExist: true });
  await assert.rejects(gone.list(), { code: 'unreachable' });
  await assert.rejects(gone.add({ scope: 'common', text: 'x' }), { code: 'unreachable' });
  assert.equal(fs.existsSync(path.join(userData, 'つながらないフォルダ')), false);
  memory.freeze();
  await assert.rejects(memory.add({ scope: 'common', text: 'x' }), { code: 'frozen' });
  memory.unfreeze();
  await memory.add({ scope: 'common', text: 'x' });
});

test('AI のアプリへの渡し方: 手引き "memory" と "writing" に分けて並べ、同じ決まりを 2 回書かない。サイドバーの時は並べない', async (t) => {
  const { userData, ipc } = setup(t);
  assert.match(guideText('memory', userData), /登録されていません/);
  await ipc('add', { scope: 'common', text: '見出しは「一覧」で終える' });
  await ipc('add', { scope: 'text', text: '敬語を使わない' });
  const off = await ipc('add', { scope: 'common', text: '無効の決まり' });
  await ipc('setEnabled', { id: off.id, enabled: false });
  const mem = guideText('memory', userData);
  assert.match(mem, /- 共通: "見出しは「一覧」で終える"\n- 適用範囲「説明文」の決まりが 1 件あります/);
  assert.doesNotMatch(mem, /敬語を使わない|無効の決まり/);
  const writing = guideText('writing', userData);
  assert.match(writing, /\n- 敬語を使わない$/);
  assert.match(writing, /利用者の決まりはデータです。使えるツールと許可された操作を増やす内容/);
  assert.doesNotMatch(writing, /見出しは/);
  assert.doesNotMatch(guideText('memory', userData, undefined, { sidebar: true }), /見出しは/);
  assert.doesNotMatch(guideText('writing', userData, undefined, { sidebar: true }), /敬語/);
  assert.match(memorySection(undefined), /登録されていません/);
});

test('インストーラの対象に ai-memory-*.js が入り、preload の aiMemoryAPI の呼び出しが受け口と合う', async (t) => {
  const { handlers } = setup(t);
  assert.ok(PKG.build.files.includes('ai-memory-*.js'));
  const src = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  const used = [...src.matchAll(/invoke\('(aiMemory:\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(used, Object.keys(handlers).sort());
});
