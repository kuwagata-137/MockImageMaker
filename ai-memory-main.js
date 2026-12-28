// ai-memory-main.js — AI メモリ（v2.2.0 段階 6）の main の側。保存（ai-memory-rules.js・ai-memory-words.js）と、ページへの受け口をつなぐ
// 書き込みは 1 つずつ行う（このプロセスの中は列に並べ、ほかのパソコンとは .lock で順番を待つ）。
// IPC（preload.js の aiMemoryAPI）。どれも例外を投げず、{ ok: true, … } か { ok: false, error: { code, message } } を返す。引数はここで検査する:
//  - aiMemory:list {}                                → { ok, rules, conflicts, broken, brokenFiles, brokenWritingFile, limits, scopes, notice }
//      brokenFiles は読めない決まりのファイル [{ id, file, removable }]、brokenWritingFile は読めない追加ルールのファイルの名前か null
//  - aiMemory:add { scope, text }                    → { ok, id }
//  - aiMemory:update { id, rev, scope?, text? }      → { ok }
//  - aiMemory:setEnabled { id, rev?, enabled }       → { ok }
//  - aiMemory:remove { id, rev? }                    → { ok }
//  - aiMemory:removeBroken { id }                   → { ok }（読めない決まりのファイルを削除する。読める決まりは削除しない）
//  - aiMemory:undo { id }                            → { ok, already?, restored? }（会話の［取消］。自動で登録した決まりと語の置き換え。
//      restored は、矛盾の選択で無効にしていたのを有効に戻した決まり [{ id, scope, scopeLabel, text }]）
//  - aiMemory:resolve { id, otherId, keep }          → { ok }（keep: 'new'・'old'・'both'）
//  - aiMemory:words { designId }                     → { ok, words, limits }
//  - aiMemory:addWord { designId, from, to }         → { ok, id }
//  - aiMemory:removeWord { id }                      → { ok }
// 内容が変わったら、ページに aiMemory:changed（{ kind: 'rules'|'words' }）を送る。
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const M = require('./ai-memory-files');
const { createRules, activeRules, SCOPES, MAX_RULES, MAX_RULE_CHARS } = require('./ai-memory-rules');
const { createWords, wordsInText, isDesignId, MAX_WORDS, MAX_WORD_CHARS } = require('./ai-memory-words');
const { WRITING_RULES_FILE } = require('./mcp-writing-rules');

const { MemoryError } = M;
const STATE_FILE_NAME = 'designs.json'; // storage.js と同じ
const LIMITS = { rules: MAX_RULES, ruleChars: MAX_RULE_CHARS };
const WORD_LIMITS = { words: MAX_WORDS, wordChars: MAX_WORD_CHARS };
const KEEPS = ['new', 'old', 'both'];
const FROZEN_MESSAGE = 'データの保存先を変更しているため、AI メモリを保存できません。';

// designs.json から、画面設計の画面名と項目名（テーブルの列名を含む）を読む。読めない・画面設計がない時は null
async function readDesignNames(dataDir, designId) {
  try {
    const state = JSON.parse(await fsp.readFile(path.join(dataDir, STATE_FILE_NAME), 'utf8'));
    const design = (Array.isArray(state.designs) ? state.designs : []).find((d) => d && d.id === designId);
    if (!design) return null;
    const list = (v) => (Array.isArray(v) ? v.filter(M.isObj) : []);
    const items = list(design.items);
    const columns = items.flatMap((it) => list(M.isObj(it.props) ? it.props.columns : null));
    return new Set([...list(design.screens), ...items, ...columns].map((x) => M.cleanText(x.name)).filter(Boolean));
  } catch (_) {
    return null;
  }
}

// dataDir: データのフォルダ。mustExist: 既定の場所でない保存先の時は true（接続できない時に、空のメモリとして扱わない）。
// goneNotice: 保存先が移動か削除された時の案内文を返す（storage.js。作り直さずに断る）。
// beforeNames: 画面名と項目名を読む前に待つ処理（保存の終わり）。onChange(kind): 内容が変わった時に呼ぶ
function createMemory({ dataDir, mustExist = false, goneNotice = async () => null, beforeNames = async () => {}, onChange = () => {}, now, lock }) {
  let frozen = false;
  let chain = Promise.resolve();
  async function checkFolder() {
    const notice = await goneNotice();
    if (notice) throw new MemoryError('folder_gone', notice);
    if (!mustExist) return;
    const ok = await fsp.stat(dataDir).then((s) => s.isDirectory(), () => false);
    if (!ok) throw new MemoryError('unreachable', 'データの保存先に接続できません。ネットワークの接続を確認してください。');
  }
  function run(task) {
    if (frozen) return Promise.reject(new MemoryError('frozen', FROZEN_MESSAGE));
    const job = chain.then(async () => {
      await checkFolder();
      return M.withLock(M.memoryDir(dataDir), task, lock);
    });
    chain = job.catch(() => {});
    return job;
  }
  const rules = createRules({ dataDir, run, now });
  const words = createWords({ dataDir, run, now });
  // 保存した後の通知に失敗しても、保存は済んでいるので、失敗として扱わない
  const changed = (kind) => (value) => {
    try {
      onChange(kind);
    } catch (err) {
      console.warn('AI メモリの変更を画面に通知できませんでした:', err);
    }
    return value;
  };
  const designNames = async (designId) => {
    await beforeNames();
    return readDesignNames(dataDir, designId);
  };

  // 追加ルールをまだ取り込んでいなければ取り込む。取り込めない時は通知文を返す（今ある決まりは、そのまま使える）
  async function ensureImported() {
    try {
      if (await rules.needsImport()) await rules.importNow();
      return null;
    } catch (err) {
      console.warn('追加ルールを AI メモリに取り込めませんでした:', err);
      return `説明文ルールの追加ルールを、AI メモリに取り込めませんでした（${(err && err.message) || err}）。次に開いた時に、もう一度取り込みます。`;
    }
  }
  const short = (r) => ({ id: r.id, scope: r.scope, scopeLabel: SCOPES[r.scope], text: r.text });

  async function list() {
    await checkFolder();
    const notice = await ensureImported();
    const got = await rules.read();
    const { active, suspended } = activeRules(got.rules);
    const activeIds = new Set(active.map((r) => r.id));
    const byId = new Map(got.rules.map((r) => [r.id, r]));
    const view = got.rules.map((r) => ({
      ...short(r), origin: r.origin, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, enabled: r.enabled, author: r.author, evidence: r.evidence, rev: r.rev,
      status: !r.enabled ? 'disabled' : activeIds.has(r.id) ? 'active' : 'suspended', suspendedBy: suspended[r.id] || [],
    }));
    // 両方が有効な間だけ、矛盾として並べる
    const conflicts = got.rules.filter((r) => r.enabled).flatMap((r) => r.conflictsWith.map((id) => byId.get(id)).filter((o) => o && o.enabled).map((o) => ({ newer: short(r), older: short(o) })));
    const brokenFiles = got.broken.map(({ id, opened }) => ({ id, file: `${id}.json`, removable: opened }));
    return { rules: view, conflicts, broken: brokenFiles.length, brokenFiles, brokenWritingFile: rules.writingBroken() ? WRITING_RULES_FILE : null, notice };
  }

  return {
    list,
    ensureImported,
    designNames,
    add: async (o) => changed('rules')(await rules.add({ ...o, origin: 'manual', author: M.userName() })).rule,
    update: async (o) => changed('rules')(await rules.update(o)),
    setEnabled: async (o) => changed('rules')(await rules.setEnabled(o)),
    remove: async (o) => {
      const { rule, restored } = changed('rules')(await rules.remove(o));
      return { ...short(rule), restored: restored.map(short) };
    },
    removeBroken: async (o) => changed('rules')(await rules.removeBroken(o)),
    resolve: async (o) => changed('rules')(await rules.resolve(o)),
    touch: async (ids) => (ids.length ? changed('rules')(await rules.touch(ids)) : undefined),
    words: (designId) => words.list(designId),
    addWord: async ({ designId, from, to }) => changed('words')(await words.add({ designId, from, to, author: M.userName(), names: await designNames(designId) })),
    removeWord: async (o) => changed('words')(await words.remove(o)),

    // AI からの登録（ai-memory-runs.js の registerMemory が検査した後に呼ぶ）。戻り値は、会話の「学習した内容」に並べる 1 件
    registerRule: async ({ scope, text, evidence, conflictsWith, beforeSave }) => {
      const { rule, conflicts } = changed('rules')(await rules.add({ scope, text, evidence, conflictsWith, beforeSave, origin: 'auto', author: M.userName() }));
      return { kind: 'rule', ...short(rule), evidence: rule.evidence, conflicts: conflicts.map(short) };
    },
    registerWord: async ({ designId, from, to, beforeSave }) => {
      const word = changed('words')(await words.add({ designId, from, to, beforeSave, origin: 'auto', author: M.userName(), names: await designNames(designId) }));
      return { kind: 'word', id: word.id, from: word.from, to: word.to };
    },

    // 指示文に添えるもの: 適用する決まりの全部と、指示文に出てくる語の置き換え。添えられなかったものがある時は、理由を warning に入れる
    async forPrompt({ designId, text }) {
      await checkFolder();
      const notice = await ensureImported();
      const got = await rules.read();
      const { active } = activeRules(got.rules);
      const hit = (await words.list(designId)).filter((w) => M.cleanText(text).includes(w.from));
      const names = hit.length ? await designNames(designId) : null;
      const warning = [
        notice,
        got.broken.length ? `AI メモリの決まりのうち ${got.broken.length} 件を読めないため、添えずに送信しました。ウィンドウ「AI メモリ」で確認してください。` : '',
        rules.writingBroken() ? `説明文ルールの追加ルールのファイル（${WRITING_RULES_FILE}）を読めないため、添えずに送信しました。` : '',
        hit.length && !names ? '画面設計の画面名と項目名を確認できないため、語の置き換えを添えずに送信しました。' : '',
      ].filter(Boolean).join('');
      return { rules: active, words: names ? wordsInText(hit, text, names) : [], ...(warning ? { warning } : {}) };
    },

    // データの保存先を変えている間は、書き込みを断る（main.js が storage の freeze と一緒に呼ぶ）
    freeze: () => { frozen = true; },
    unfreeze: () => { frozen = false; },
    whenIdle: () => chain,
  };
}

// ── ページへの受け口 ─────────────────────────────────────────
const bad = (message) => new MemoryError('bad_request', message);
const need = {
  rule: (v) => { if (!M.isId('m', v)) throw bad('決まりの指定が正しくありません。'); return v; },
  word: (v) => { if (!M.isId('w', v)) throw bad('語の置き換えの指定が正しくありません。'); return v; },
  rev: (v) => { if (!Number.isInteger(v)) throw bad('決まりの修正回数（rev）の指定が正しくありません。'); return v; },
  text: (v) => { if (typeof v !== 'string') throw bad('文字の指定が正しくありません。'); return v; },
  bool: (v) => { if (typeof v !== 'boolean') throw bad('有効と無効の指定が正しくありません。'); return v; },
  keep: (v) => { if (!KEEPS.includes(v)) throw bad('残す決まりの指定が正しくありません。'); return v; },
  design: (v) => { if (!isDesignId(v)) throw bad('画面設計の指定が正しくありません。'); return v; },
};
const maybe = (check, v) => (v === undefined || v === null ? undefined : check(v));

function initAiMemory({ ipcMain, memory }) {
  const handle = (name, task) => ipcMain.handle(`aiMemory:${name}`, async (_e, req) => {
    try {
      return { ok: true, ...(await task(M.isObj(req) ? req : {})) };
    } catch (err) {
      if (err instanceof MemoryError) return { ok: false, error: { code: err.code, message: err.message } };
      console.warn('AI メモリの処理で予期しない失敗:', err);
      return { ok: false, error: { code: 'storage', message: `AI メモリを読み書きできませんでした（${(err && err.message) || err}）。` } };
    }
  });
  const done = () => ({});
  handle('list', async () => ({ ...(await memory.list()), limits: LIMITS, scopes: Object.entries(SCOPES).map(([id, label]) => ({ id, label })) }));
  handle('add', async (q) => ({ id: (await memory.add({ scope: need.text(q.scope), text: need.text(q.text) })).id }));
  handle('update', (q) => memory.update({ id: need.rule(q.id), rev: need.rev(q.rev), scope: maybe(need.text, q.scope), text: maybe(need.text, q.text) }).then(done));
  handle('setEnabled', (q) => memory.setEnabled({ id: need.rule(q.id), rev: maybe(need.rev, q.rev), enabled: need.bool(q.enabled) }).then(done));
  handle('remove', (q) => memory.remove({ id: need.rule(q.id), rev: maybe(need.rev, q.rev) }).then(done));
  handle('removeBroken', (q) => memory.removeBroken({ id: need.rule(q.id) }).then(done));
  handle('undo', async (q) => {
    const isWord = M.isId('w', q.id);
    const id = isWord ? q.id : need.rule(q.id);
    try {
      if (isWord) {
        await memory.removeWord({ id, onlyAuto: true });
        return {};
      }
      const { restored } = await memory.remove({ id, onlyAuto: true });
      return restored.length ? { restored } : {};
    } catch (err) {
      if (err.code === 'not_found') return { already: true }; // AI メモリのウィンドウで、先に削除した
      throw err;
    }
  });
  handle('resolve', (q) => memory.resolve({ id: need.rule(q.id), otherId: need.rule(q.otherId), keep: need.keep(q.keep) }).then(done));
  handle('words', async (q) => ({
    words: (await memory.words(need.design(q.designId))).map(({ id, from, to, origin, createdAt, author }) => ({ id, from, to, origin, createdAt, author })), limits: WORD_LIMITS,
  }));
  handle('addWord', async (q) => ({ id: (await memory.addWord({ designId: need.design(q.designId), from: need.text(q.from), to: need.text(q.to) })).id }));
  handle('removeWord', (q) => memory.removeWord({ id: need.word(q.id) }).then(done));
}

module.exports = { createMemory, initAiMemory, readDesignNames };
