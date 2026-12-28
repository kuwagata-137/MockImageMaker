// ai-output-embedded.js — 出力した HTML に埋め込んだデータから、画面設計の id かシステムの値を取り出す（v2.2.2 の出力ファイルの整理）
// 1 個 5 MB 前後の HTML が数百個、共有フォルダにあるため、全文を読まない。埋め込み（<script … id="mim-embedded">）は HTML の前の方（約 200 KB の所）にあり、
// id はその先頭近くにあるので、256 KB ずつ読み、分かった所で止める（多くは 1 回）。古い形で id が後ろにある時も読めるように、JSON を前から順に調べる。
'use strict';

const fsp = require('fs').promises;
const { StringDecoder } = require('string_decoder');

const CHUNK = 256 * 1024;
const MARK = 'id="mim-embedded">';
const MARK_LIMIT = 4 * 1024 * 1024; // ここまでに埋め込みがなければ、モックイメージメーカーの HTML でない
const EMBED_LIMIT = 64 * 1024 * 1024;
const TEXT_MAX = 300; // 控える文字の長さ（画像のデータは控えない）
const FORMATS = { 'mockimagemaker-design': 'design', 'mockimagemaker-walkthrough': 'target' };
const PATHS = { format: 'format', target: 'target', 'data.designs.0.id': 'id' };

// 前から順に渡した JSON の文字から、PATHS の場所の文字列だけを取り出す
function createPicker() {
  const found = {};
  const stack = []; // { key: 今の名前か番号, array }
  let inText = false;
  let escaped = false;
  let text = '';
  let isKey = false; // 次の文字列は、項目の名前か
  let ended = false;

  function endText() {
    let value = null;
    try { value = JSON.parse(`"${text}"`); } catch (_) { /* 長くて途中まで控えた文字列 */ }
    const top = stack[stack.length - 1];
    if (isKey) { top.key = value; return; }
    const name = PATHS[stack.map((s) => s.key).join('.')];
    if (name && value !== null) found[name] = value;
  }
  function readMark(c) {
    const top = stack[stack.length - 1];
    if (c === '{') { stack.push({ key: null, array: false }); isKey = true; }
    else if (c === '[') { stack.push({ key: 0, array: true }); isKey = false; }
    else if (c === '}' || c === ']') { stack.pop(); isKey = false; ended = !stack.length; }
    else if (c === ':') isKey = false;
    else if (c === ',' && top) { if (top.array) top.key += 1; else isKey = true; }
  }
  return {
    found,
    feed(chunk) {
      for (let i = 0; i < chunk.length && !ended; i += 1) {
        const c = chunk[i];
        if (!inText) {
          if (c === '"') { inText = true; text = ''; } else readMark(c);
        } else if (escaped) { escaped = false; if (text.length < TEXT_MAX) text += c; }
        else if (c === '"') { inText = false; endText(); }
        else {
          if (c === '\\') escaped = true;
          if (text.length < TEXT_MAX) text += c;
        }
      }
      return ended;
    },
  };
}

const resultOf = ({ format, target, id }) => {
  const kind = FORMATS[format];
  if (kind === 'design' && id) return { kind, id };
  return kind === 'target' && target ? { kind, id: target } : null;
};

// 戻り値 { kind: 'design'・'target', id } か null（モックイメージメーカーの HTML でない・取り出せない）
async function readEmbedded(file) {
  const handle = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK);
    const decoder = new StringDecoder('utf8');
    const picker = createPicker();
    let head = ''; // 埋め込みの始まりを探している間の文字
    let started = false;
    for (let pos = 0; pos < (started ? EMBED_LIMIT : MARK_LIMIT);) {
      const { bytesRead } = await handle.read(buf, 0, CHUNK, pos);
      if (!bytesRead) return null;
      pos += bytesRead;
      let part = decoder.write(buf.subarray(0, bytesRead));
      if (!started) {
        head = head.slice(-MARK.length) + part;
        const i = head.indexOf(MARK);
        if (i < 0) continue;
        started = true;
        part = head.slice(i + MARK.length);
      }
      const ended = picker.feed(part);
      const r = resultOf(picker.found);
      if (r || ended) return r;
    }
    return null;
  } finally {
    await handle.close();
  }
}

module.exports = { readEmbedded };
