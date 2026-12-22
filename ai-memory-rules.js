// ai-memory-rules.js — AI メモリ（v2.2.0 段階 6）の「利用者の決まり」（利用者が AI に守らせる決まり）の保存
// 1 件の項目: 適用範囲 scope・決まり text・登録方法 origin（auto 自動・manual 手入力）・登録日 createdAt・最終使用日 lastUsedAt・
//   有効と無効 enabled・登録者 author・根拠にした指示文 evidence（自動で登録した決まりだけ。200 字まで。手入力は空）・
//   矛盾する決まり conflictsWith（id の並び）・修正回数 rev（一覧で読んだ後に変わっていないかを確かめる番号）
// - 上限は 100 件・1 件 200 字
// - 矛盾する決まりは、利用者が残す方を選ぶまで、新しい方を適用し、古い方の適用を止める（activeRules）。適用範囲の狭い決まりは、「共通」の決まりを止めない
//   （ほかの範囲でも適用されなくなるため。両方を AI に渡し、狭い範囲の決まりを優先させる。ai-memory-text.js）
// - 最初に使った時に、説明文ルールの追加ルール（writing-rules.json）を、適用範囲「説明文」・手入力の決まりとして 1 回だけ取り込む。元のファイルは残す
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const M = require('./ai-memory-files');
const { WRITING_RULES_FILE } = require('./mcp-writing-rules');
const { evidenceExcerpt, sharesWord } = require('./ai-memory-check');

const { MemoryError } = M;
const MAX_RULES = 100;
const MAX_RULE_CHARS = 200;
const MAX_CONFLICTS = 3; // 1 件の決まりに付ける、矛盾する決まりの数の上限
const READ_CHARS_MAX = 2000; // これより長い文のファイルは、読めないファイルとして扱う
const SCOPES = { common: '共通', screen: '画面', item: 'データベースの項目', diagram: '図', text: '説明文' };
const SCOPE_LIST = Object.values(SCOPES).join('・');
const IMPORTED_FILE = 'writing-rules-imported.json';

const isScope = (v) => typeof v === 'string' && Object.hasOwn(SCOPES, v);
const isoOrNull = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
const byCreated = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1);

// ファイルの中身を記録にする。形が違えば null（読めないファイル）
function parseRule(raw, id) {
  if (!M.isObj(raw) || raw.id !== id || !isScope(raw.scope)) return null;
  const text = M.cleanText(raw.text);
  const createdAt = isoOrNull(raw.createdAt);
  if (!text || M.charCount(text) > READ_CHARS_MAX || !createdAt) return null;
  return {
    ...raw, // 新しい版が追加した欄は、書き直す時に残す
    id,
    scope: raw.scope,
    text,
    origin: raw.origin === 'auto' ? 'auto' : 'manual',
    createdAt,
    lastUsedAt: isoOrNull(raw.lastUsedAt),
    enabled: raw.enabled !== false,
    author: M.cleanText(raw.author),
    evidence: evidenceExcerpt(raw.evidence),
    conflictsWith: (Array.isArray(raw.conflictsWith) ? raw.conflictsWith : []).filter((x) => M.isId('m', x) && x !== id),
    rev: Number.isInteger(raw.rev) && raw.rev > 0 ? raw.rev : 1,
  };
}

// 適用する決まり（有効で、適用が止まっていないもの）と、適用が止まっている決まり { 止まっている id: 止めている id の並び }。
// 新しい方から決め、適用する決まりと矛盾する、同じ適用範囲の古い決まりだけを止める
function activeRules(rules) {
  const active = [];
  const suspended = {};
  for (const r of rules.filter((x) => x.enabled).sort(byCreated).reverse()) {
    const by = active.filter((n) => n.scope === r.scope && n.conflictsWith.includes(r.id)).map((n) => n.id);
    if (by.length) suspended[r.id] = by;
    else active.push(r);
  }
  return { active: active.reverse(), suspended };
}

function checkText(text) {
  const t = M.cleanText(text);
  if (!t) throw new MemoryError('empty', '決まりを入力してください。');
  const n = M.charCount(t);
  if (n > MAX_RULE_CHARS) throw new MemoryError('too_long', `決まりは ${MAX_RULE_CHARS} 字までです（今は ${n} 字）。`);
  return t;
}
function checkScope(scope) {
  if (!isScope(scope)) throw new MemoryError('bad_scope', `適用範囲は、${SCOPE_LIST}（${Object.keys(SCOPES).join('・')}）のどれかにしてください。`);
  return scope;
}
// 矛盾する決まりの id を検査する。1 つでも外れていれば、理由を付けて断る（関係のない決まりの適用を止めないため）
function checkConflicts(rules, scope, text, ids) {
  const list = [...new Set(ids)];
  const why = (id) => {
    const r = rules.find((x) => x.id === id);
    if (!r) return '登録されていません';
    if (!r.enabled) return '無効です';
    if (r.scope !== scope && r.scope !== 'common') return '適用範囲が違います';
    return sharesWord(r.text, text) ? '' : '共通の言葉がないため、矛盾する決まりとして扱えません';
  };
  const wrong = list.map((id) => [id, why(id)]).filter(([, reason]) => reason);
  const rule = `矛盾する決まりに書けるのは、登録されていて有効な、同じ適用範囲か「共通」の、同じ事柄についての決まりだけです（${MAX_CONFLICTS} 件まで）。`;
  if (wrong.length) throw new MemoryError('bad_conflict', `${wrong.slice(0, 5).map(([id, reason]) => `${M.cleanText(id).slice(0, 20)} は${reason}。`).join('')}${rule}登録しませんでした。conflictsWith を直してください。`);
  if (list.length > MAX_CONFLICTS) throw new MemoryError('bad_conflict', `矛盾する決まりが ${list.length} 件あります。${rule}登録しませんでした。`);
  return list;
}
function checkDuplicate(rules, scope, text, exceptId = null) {
  const same = rules.find((r) => r.id !== exceptId && r.scope === scope && r.text === text);
  if (!same) return;
  throw new MemoryError('duplicate', same.enabled ? '同じ決まりが、すでに登録されています。' : '同じ決まりが、無効の状態で登録されています。');
}

// 追加ルールのファイル（writing-rules.json）に書かれたルールの並び。ファイルがない・読めない・形が違う時は null
function parseWritingFile(text) {
  try {
    const data = JSON.parse(text);
    return Array.isArray(data && data.rules) ? data.rules.map(M.cleanText).filter(Boolean) : null;
  } catch (_) {
    return null;
  }
}

// dataDir: データのフォルダ。run(task): 書き込みを 1 つずつ行う関数（ai-memory-main.js。.lock を作ってから task を呼ぶ）
function createRules({ dataDir, run, now = () => new Date() }) {
  const base = M.memoryDir(dataDir);
  const dir = path.join(base, 'rules');
  const importedFile = path.join(base, IMPORTED_FILE);
  const writingFile = path.join(dataDir, WRITING_RULES_FILE);
  let imported = false; // このプロセスで、取り込みが済んだことを確かめたか

  const readAll = async () => {
    const { records, broken } = await M.readRecords(dir, await M.listIds(dir, 'm'), parseRule);
    return { rules: records.sort(byCreated), broken };
  };
  const exists = (file) => fsp.stat(file).then(() => true, (err) => {
    if (err.code === 'ENOENT') return false;
    throw err;
  });
  const save = (rule, mtimeMs) => M.writeRecord(M.recordFile(dir, rule.id), { version: 1, ...rule }, mtimeMs);
  const build = (o, at = now()) => ({ id: M.newId('m'), scope: 'common', origin: 'manual', createdAt: at.toISOString(), lastUsedAt: null, enabled: true, author: '', evidence: '', conflictsWith: [], rev: 1, ...o });

  // 追加ルールの取り込みが必要か
  async function needsImport() {
    if (imported) return false;
    if (await exists(importedFile)) {
      imported = true;
      return false;
    }
    return exists(writingFile);
  }
  // 追加ルールを取り込む（書き込み中の印を作った後に呼ぶ）。途中で止まった時は、次に使った時に残りを取り込む（同じ決まりは飛ばす）。
  // 上限は確かめない（前から使っている追加ルールを落とさないため）。読めないファイルの時は、取り込んだ記録を書かず、次に使った時に読み直す
  async function importOnce() {
    if (!(await needsImport())) return;
    const texts = parseWritingFile(await fsp.readFile(writingFile, 'utf8'));
    if (!texts) return;
    const { rules } = await readAll();
    const t0 = now().getTime();
    let n = 0;
    for (const [i, text] of texts.entries()) {
      if (rules.some((r) => r.scope === 'text' && r.text === text)) continue;
      const rule = build({ scope: 'text', text, author: M.userName() }, new Date(t0 + i)); // 元の並びのまま表示するため、登録日を 1 ミリ秒ずつずらす
      await save(rule, null);
      rules.push(rule);
      n += 1;
    }
    await M.writeRecord(importedFile, { version: 1, importedAt: now().toISOString(), count: n }, null);
    imported = true;
  }
  const change = (task) => run(async () => {
    await importOnce();
    return task();
  });

  // id の記録を読み、rev が合えば edit(rule) の結果を書く
  async function edit(id, rev, fn) {
    if (!M.isId('m', id)) throw new MemoryError('not_found', '決まりが見つかりません。');
    const got = await M.readRecord(dir, id, parseRule);
    if (!got) throw new MemoryError('not_found', 'この決まりは、すでに削除されています。');
    if (!got.record) throw new MemoryError('broken', 'この決まりのファイルを読めません。');
    if (rev !== undefined && rev !== null && rev !== got.record.rev) throw new MemoryError('conflict', 'ほかの操作で決まりが変わったため、保存しませんでした。一覧を読み直してから、もう一度操作してください。');
    const next = await fn(got.record);
    if (next) await save(next, got.mtimeMs);
    return next || got.record;
  }
  const bump = (r, patch) => ({ ...r, ...patch, rev: r.rev + 1 });

  return {
    dir,
    needsImport,
    importNow: () => change(async () => {}),
    read: readAll,
    add: ({ scope, text, origin = 'manual', author = '', evidence = '', conflictsWith = [] }) => change(async () => {
      checkScope(scope);
      const t = checkText(text);
      const { rules } = await readAll();
      checkDuplicate(rules, scope, t);
      const others = checkConflicts(rules, scope, t, conflictsWith);
      if (rules.length >= MAX_RULES) throw new MemoryError('full', `AI メモリの決まりが上限の ${MAX_RULES} 件に達しているため、登録しませんでした。使わない決まりを削除してください。`);
      const rule = build({ scope, text: t, origin, author, evidence, conflictsWith: others });
      await save(rule, null);
      return rule;
    }),
    update: ({ id, rev, scope, text }) => change(() => edit(id, rev, async (r) => {
      const next = { scope: scope === undefined ? r.scope : checkScope(scope), text: text === undefined ? r.text : checkText(text) };
      if (next.scope === r.scope && next.text === r.text) return null;
      checkDuplicate((await readAll()).rules, next.scope, next.text, id);
      return bump(r, next);
    })),
    setEnabled: ({ id, rev, enabled }) => change(() => edit(id, rev, (r) => (r.enabled === enabled ? null : bump(r, { enabled })))),
    // onlyAuto: 会話の［取消］。自動で登録した決まりのうち、登録した後に修正していないものだけを削除する
    remove: ({ id, rev, onlyAuto = false }) => change(async () => {
      const r = await edit(id, rev, () => null);
      if (onlyAuto && (r.origin !== 'auto' || r.rev !== 1)) throw new MemoryError('edited', 'この決まりは、登録した後に修正されているため、取り消しませんでした。AI メモリのウィンドウで削除してください。');
      await M.retryBusy(() => fsp.unlink(M.recordFile(dir, id)));
      return r;
    }),
    // 矛盾の解決。id は新しい方、otherId は古い方。keep: new（古い方を無効にする）・old（新しい方を無効にする）・both（矛盾ではないので両方を適用する）
    resolve: ({ id, otherId, keep }) => change(async () => {
      if (!M.isId('m', id) || !M.isId('m', otherId)) throw new MemoryError('not_found', '決まりが見つかりません。');
      const newer = await edit(id, undefined, () => null);
      if (!newer.conflictsWith.includes(otherId)) throw new MemoryError('not_found', 'この 2 つの決まりの矛盾は、すでに解決されています。');
      if (keep === 'new') await edit(otherId, undefined, (r) => (r.enabled ? bump(r, { enabled: false }) : null));
      await edit(id, undefined, (r) => bump(r, { conflictsWith: r.conflictsWith.filter((x) => x !== otherId), enabled: keep === 'old' ? false : r.enabled }));
    }),
    // 最終使用日を書く。日付が同じ記録は書かない。修正回数は変えない（利用者の修正とぶつからないように）
    touch: (ids) => change(async () => {
      const at = now().toISOString();
      for (const id of new Set(ids)) {
        await edit(id, undefined, (r) => (r.lastUsedAt && r.lastUsedAt.slice(0, 10) === at.slice(0, 10) ? null : { ...r, lastUsedAt: at }))
          .catch((err) => { if (err.code !== 'not_found') throw err; });
      }
    }),
  };
}

module.exports = { createRules, activeRules, parseRule, parseWritingFile, checkScope, SCOPES, SCOPE_LIST, MAX_RULES, MAX_RULE_CHARS, IMPORTED_FILE };
