// ai-memory-files.js — AI メモリ（v2.2.0 段階 6）のファイルの共通処理。利用者の決まりと語の置き換えを、データのフォルダに 1 件 1 ファイルで保存する
//   <データのフォルダ>/ai-memory/rules/m<16 進 12 字>.json … 利用者の決まり（ai-memory-rules.js）
//   <データのフォルダ>/ai-memory/words/w<16 進 12 字>.json … 語の置き換え（ai-memory-words.js）
//   <データのフォルダ>/ai-memory/writing-rules-imported.json … 追加ルール（writing-rules.json）を取り込んだ記録
//   <データのフォルダ>/ai-memory/.lock … 書き込み中の印
// - 書くのは main の 1 か所だけ（ai-memory-main.js）。AI の入口（mcp-server.js）は読むだけ（ai-memory-text.js）
// - ファイル名は、このファイルの newId が作った id だけから作る。外から受け取った id は、形を確かめてから使う
// - データの保存先は共有フォルダのことがあり、ほかのパソコンの main も書く。書く前に .lock を作り、件数の確認から書き込みまでを 1 つずつ行う。
//   .lock を使わない書き込み（手での編集など）に備えて、置き換える直前にファイルの更新日時も確かめる
// - 読めないファイルは飛ばし、削除しない
'use strict';

const path = require('path');
const os = require('os');
const crypto = require('crypto');
const fsp = require('fs').promises;

const MEMORY_FOLDER = 'ai-memory';
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const BUSY_WAITS = [50, 100, 200, 400, 800, 1600]; // ほかのアプリ（ウイルス対策など）が一瞬ファイルを開いている時のやり直し（合わせて約 3 秒）
const LOCK_FILE = '.lock';
const LOCK = { retryMs: 50, staleMs: 15000, waitMs: 30000, busyMs: 3000 }; // 15 秒変わらない印は、書いている途中で止まったものとみなす
const READ_WAITS = [50, 100, 200, 400]; // 読む時のやり直し（合わせて約 0.8 秒。送信の前に読むので、書く時より短くする）
const READ_AT_ONCE = 32;

class MemoryError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retryBusy(fn, waits = BUSY_WAITS) {
  for (let i = 0; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!BUSY_CODES.has(err && err.code) || i >= waits.length) throw err;
      await sleep(waits[i]);
    }
  }
}
const charCount = (s) => [...s].length;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 改行と制御文字を空白にし、見えない文字（幅のない空白・文字の向きの指定）を除き、続く空白を 1 つにする
const cleanText = (v) => (typeof v === 'string' ? v : '')
  .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const newId = (prefix) => prefix + crypto.randomBytes(6).toString('hex');
const isId = (prefix, id) => typeof id === 'string' && new RegExp(`^${prefix}[0-9a-f]{12}$`).test(id);
// 登録者（このパソコンのユーザー名）
function userName() {
  try {
    return cleanText(os.userInfo().username);
  } catch (_) {
    return '';
  }
}

const memoryDir = (dataDir) => path.join(dataDir, MEMORY_FOLDER);
const recordFile = (dir, id) => path.join(dir, `${id}.json`);
const idOfFile = (prefix, name) => (name.endsWith('.json') && isId(prefix, name.slice(0, -5)) ? name.slice(0, -5) : null);

// dir の中の記録の id の並び。フォルダがなければ空
async function listIds(dir, prefix) {
  try {
    return (await fsp.readdir(dir)).map((n) => idOfFile(prefix, n)).filter(Boolean).sort();
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

// 1 件を読む。parse(中身, id) は、形が正しければ記録、違えば null を返す。
// 戻り値 { record, mtimeMs, opened }。record が null の時は読めないファイルで、opened は、ファイルを開けたか（開けたのに読めないのは、内容が壊れている時）。ファイルがなければ null
async function readRecord(dir, id, parse) {
  const file = recordFile(dir, id);
  try {
    const { mtimeMs } = await retryBusy(() => fsp.stat(file), READ_WAITS);
    const body = await retryBusy(() => fsp.readFile(file, 'utf8'), READ_WAITS);
    try {
      return { record: parse(JSON.parse(body), id), mtimeMs, opened: true };
    } catch (_) {
      return { record: null, mtimeMs, opened: true };
    }
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    return { record: null, mtimeMs: null, opened: false };
  }
}

// ids を読む。戻り値 { records, broken: 読めないファイルの並び [{ id, opened }] }
async function readRecords(dir, ids, parse) {
  const records = [];
  const broken = [];
  for (let i = 0; i < ids.length; i += READ_AT_ONCE) {
    const some = ids.slice(i, i + READ_AT_ONCE);
    const got = await Promise.all(some.map((id) => readRecord(dir, id, parse)));
    got.forEach((r, k) => {
      if (r && r.record) records.push(r.record);
      else if (r) broken.push({ id: some[k], opened: r.opened });
    });
  }
  return { records, broken };
}

const mtimeOf = (file) => fsp.stat(file).then((s) => s.mtimeMs, (err) => {
  if (err.code === 'ENOENT') return null;
  throw err;
});

// 1 件を書く（tmp に書いてから置き換える）。mtimeMs は読んだ時の更新日時（新しい記録は null）。書く直前に更新日時が違えば、書かずに conflict
async function writeRecord(file, data, mtimeMs) {
  // 上のフォルダは作らない（書いている間にデータの保存先が移動か削除された時に、作り直さないため。ai-memory のフォルダは withLock が作る）
  await fsp.mkdir(path.dirname(file)).catch((err) => { if (err.code !== 'EEXIST') throw err; });
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await retryBusy(() => fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8'));
    if ((await mtimeOf(file)) !== mtimeMs) throw new MemoryError('conflict', 'ほかの操作で内容が変わったため、保存しませんでした。一覧を読み直してから、もう一度操作してください。');
    await retryBusy(() => fsp.rename(tmp, file));
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}
// 印を書いたプロセスが、このパソコンで動いていないか（ほかのパソコンの印は分からないので false）
function ownerGone(text) {
  try {
    const m = JSON.parse(text);
    return m.host === os.hostname() && Number.isInteger(m.pid) && !pidAlive(m.pid);
  } catch (_) {
    return false;
  }
}

// 印の中身。書いている間は count を増やして書き直す（30 件の取り込みのように長くかかる時に、途中で止まったものと間違えられないように）
const lockText = (token, count) => JSON.stringify({ host: os.hostname(), pid: process.pid, token, count });
const tokenOf = (text) => {
  try {
    return JSON.parse(text).token;
  } catch (_) {
    return null;
  }
};

// dir に書き込み中の印を作ってから task を行う。ほかの main が書いている間は待つ
async function withLock(dir, task, opts = {}) {
  const o = { ...LOCK, ...opts };
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, LOCK_FILE);
  const token = crypto.randomBytes(8).toString('hex');
  const t0 = Date.now();
  let seen = null;
  let since = t0;
  let deniedSince = null; // 印を作る時の EPERM・EACCES が、いつから続いているか
  for (;;) {
    try {
      await fsp.writeFile(file, lockText(token, 0), { encoding: 'utf8', flag: 'wx' });
      break;
    } catch (err) {
      // 前の印の削除が終わっていない間も EPERM になる（Windows）。続いた時間が短い間は待ち、長く続く時は、書き込む権限がないものとして待つのをやめる
      if (err.code === 'EEXIST') deniedSince = null;
      else if (!BUSY_CODES.has(err.code)) throw err;
      else if (deniedSince === null) deniedSince = Date.now();
      else if (Date.now() - deniedSince >= o.busyMs) throw err;
    }
    const now = await fsp.readFile(file, 'utf8').catch(() => null);
    if (now !== seen) {
      seen = now;
      since = Date.now();
    }
    if (now !== null && (ownerGone(now) || Date.now() - since > o.staleMs)) {
      const gone = await fsp.unlink(file).then(() => true, (err) => err.code === 'ENOENT');
      if (gone) {
        seen = null;
        continue;
      }
      // 印を削除できない時は、待つ上限を確かめ、少し待ってからやり直す
    }
    if (Date.now() - t0 > o.waitMs) throw new MemoryError('busy', 'ほかのパソコンが AI メモリを保存しています。少し待ってから、もう一度操作してください。');
    await sleep(o.retryMs);
  }
  const isMine = async () => tokenOf(await fsp.readFile(file, 'utf8').catch(() => null)) === token;
  let count = 0;
  let beat = Promise.resolve();
  const timer = setInterval(() => {
    beat = beat.then(async () => {
      if (await isMine()) await fsp.writeFile(file, lockText(token, count += 1), 'utf8');
    }).catch(() => {});
  }, Math.max(20, Math.floor(o.staleMs / 4)));
  try {
    return await task();
  } finally {
    clearInterval(timer);
    await beat;
    if (await isMine()) await retryBusy(() => fsp.unlink(file)).catch((err) => console.warn('AI メモリの書き込み中の印を削除できませんでした:', err));
  }
}

module.exports = {
  MEMORY_FOLDER, LOCK_FILE, MemoryError, charCount, isObj, cleanText, newId, isId, userName, memoryDir, recordFile, idOfFile,
  retryBusy, listIds, readRecord, readRecords, writeRecord, withLock,
};
