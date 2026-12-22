// ai-memory-words.js — AI メモリ（v2.2.0 段階 6）の「語の置き換え」（指示の中の誤表記を、登録済みの画面名・項目名に直す辞書）の保存
// 辞書は画面設計ごと。1 語 1 ファイルで、どの画面設計の語かはファイルの中（designId）に書く（画面設計の id は取り込んだ HTML から来ることがあるので、ファイル名に使わない）。
// 語は追加と削除だけで修正しないので、一度読んだファイルは読み直さない。
'use strict';

const path = require('path');
const fsp = require('fs').promises;
const M = require('./ai-memory-files');

const { MemoryError } = M;
const MAX_WORDS = 300; // 画面設計ごと
const MAX_WORD_CHARS = 60;
const MIN_AUTO_CHARS = 2; // 自動で登録する、直す前の語の最小の字数。1 字の語は、指示文のほかの言葉に当たるため
const DESIGN_ID_MAX = 200;

const isDesignId = (v) => typeof v === 'string' && v !== '' && v.length <= DESIGN_ID_MAX && !/[\u0000-\u001f\u007f]/.test(v);
const wordOk = (s) => s !== '' && M.charCount(s) <= MAX_WORD_CHARS;

function parseWord(raw, id) {
  if (!M.isObj(raw) || raw.id !== id || !isDesignId(raw.designId)) return null;
  const from = M.cleanText(raw.from);
  const to = M.cleanText(raw.to);
  const createdAt = typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : null;
  if (!wordOk(from) || !wordOk(to) || !createdAt) return null;
  return { id, designId: raw.designId, from, to, origin: raw.origin === 'auto' ? 'auto' : 'manual', createdAt, author: M.cleanText(raw.author) };
}

function checkWord(v, label) {
  const s = M.cleanText(v);
  if (!s) throw new MemoryError('empty', `${label}を入力してください。`);
  const n = M.charCount(s);
  if (n > MAX_WORD_CHARS) throw new MemoryError('too_long', `${label}は ${MAX_WORD_CHARS} 字までです（今は ${n} 字）。`);
  return s;
}

function createWords({ dataDir, run, now = () => new Date() }) {
  const dir = path.join(M.memoryDir(dataDir), 'words');
  const cache = new Map(); // id → 記録

  async function readAll() {
    const ids = await M.listIds(dir, 'w');
    const have = new Set(ids);
    for (const id of cache.keys()) if (!have.has(id)) cache.delete(id);
    const { records } = await M.readRecords(dir, ids.filter((id) => !cache.has(id)), parseWord);
    records.forEach((r) => cache.set(r.id, r));
    return [...cache.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  }
  const listOf = async (designId) => (await readAll()).filter((w) => w.designId === designId);

  return {
    dir,
    list: listOf,
    // names: 画面設計にある画面名・項目名（Set）。読めなかった時は null。origin が auto の時は、直した後の語が names にある時だけ登録する
    add: ({ designId, from, to, origin = 'manual', author = '', names = null, beforeSave = () => {} }) => run(async () => {
      if (!isDesignId(designId)) throw new MemoryError('bad_design', '画面設計を指定してください。');
      const f = checkWord(from, '直す前の語');
      const t = checkWord(to, '直した後の語');
      if (f === t) throw new MemoryError('same', '直す前の語と直した後の語が同じです。');
      if (origin === 'auto' && M.charCount(f) < MIN_AUTO_CHARS) throw new MemoryError('too_short', `直す前の語は ${MIN_AUTO_CHARS} 字以上にしてください。`);
      if (origin === 'auto' && !names) throw new MemoryError('storage', '画面設計の画面名と項目名を確認できないため、語の置き換えを登録しませんでした。');
      if (names && names.has(f)) throw new MemoryError('name_exists', `「${f}」は、この画面設計の画面名か項目名にあるため、語の置き換えに登録できません。`);
      if (origin === 'auto' && !names.has(t)) throw new MemoryError('no_name', `「${t}」は、この画面設計の画面名と項目名にないため、語の置き換えに登録できません。`);
      const words = await listOf(designId);
      const same = words.find((w) => w.from === f);
      if (same) throw new MemoryError('duplicate', `「${f}」は、「${same.to}」に直す語として、すでに登録されています。`);
      if (words.length >= MAX_WORDS) throw new MemoryError('words_full', `この画面設計の語の置き換えが上限の ${MAX_WORDS} 件に達しているため、登録しませんでした。使わない語を削除してください。`);
      const word = { id: M.newId('w'), designId, from: f, to: t, origin, createdAt: now().toISOString(), author };
      beforeSave();
      await M.writeRecord(M.recordFile(dir, word.id), { version: 1, ...word }, null);
      return word;
    }),
    // onlyAuto: 会話の［取消］
    remove: ({ id, onlyAuto = false }) => run(async () => {
      const word = M.isId('w', id) ? (await readAll()).find((w) => w.id === id) : null;
      if (!word) throw new MemoryError('not_found', 'この語の置き換えは、すでに削除されています。');
      if (onlyAuto && word.origin !== 'auto') throw new MemoryError('edited', '手入力の語の置き換えは、AI メモリのウィンドウで削除してください。');
      await M.retryBusy(() => fsp.unlink(M.recordFile(dir, id)));
      cache.delete(id);
      return word;
    }),
  };
}

// 指示文 text に出てくる語の置き換えのうち、AI に渡すもの。names は画面設計にある名前（Set）。次の語は除く:
// 直す前の語と同じ名前がある・直した後の語が今の名前にない・正しい名前の一部としてだけ出てくる（「顧客番号」の中の「顧客」）
function wordsInText(words, text, names) {
  const body = M.cleanText(text);
  return words.filter((w) => {
    if (!body.includes(w.from) || names.has(w.from) || !names.has(w.to)) return false;
    const longer = [...names].filter((n) => n.includes(w.from)).sort((a, b) => b.length - a.length);
    return longer.reduce((s, n) => s.split(n).join('\n'), body).includes(w.from);
  });
}

module.exports = { createWords, wordsInText, parseWord, isDesignId, MAX_WORDS, MAX_WORD_CHARS };
