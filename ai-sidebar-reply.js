// ai-sidebar-reply.js — AI サイドバー（v2.2.0 段階 6）: AI の返事の最後にある決まった形の JSON（使った決まりの id と、指示ごとの対応）を取り出す
// 形: ```json {"mockimagemaker_report":{"usedMemory":["m…"],"results":[{"instruction":"…","status":"done","note":"…"}]}} ```
// 読めない時は、report を null にする。どちらの時も、JSON の部分を返事の文章から取り除く。
'use strict';

const { cleanText, isObj } = require('./ai-memory-files');

const REPORT_KEY = 'mockimagemaker_report';
const STATUSES = { done: '対応済み', partial: '一部対応', impossible: '対応不可', confirm: '内容確認' };
const MAX_RESULTS = 30;
const RESULT_CHARS = 300;
const START_RE = new RegExp(`\\{\\s*"${REPORT_KEY}"\\s*:`, 'g');
const FENCE_BEFORE = /`{3,}[ \t]*(?:json)?\s*$/i;

// 指示文に書く、返事の最後の形の説明
const REPORT_LINES = [
  '返事の最後に、次の形の JSON を 1 つだけ、```json の欄に書いてください。JSON はモックイメージメーカーが読み取り、返事の文章からは取り除きます。',
  `{"${REPORT_KEY}":{"usedMemory":["使った決まりの id"],"results":[{"instruction":"指示の要約","status":"done","note":"補足（ない時は空）"}]}}`,
  `usedMemory は、実際に使った利用者の決まりの id だけを書きます（ない時は []）。results は、指示を 1 つずつ分けて書きます。status は ${Object.entries(STATUSES).map(([k, v]) => `${k}（${v}）`).join('・')}のどれかです。対応不可と内容確認の時は、理由か確認したい内容を note に書きます。`,
];

// text の start（"{" の位置）から始まる JSON のオブジェクトの終わりの次の位置。閉じていなければ -1
function objectEnd(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

const clip = (v) => [...cleanText(v)].slice(0, RESULT_CHARS).join('');
const statusOf = (v) => (Object.hasOwn(STATUSES, String(v)) ? v : Object.keys(STATUSES).find((k) => STATUSES[k] === v) || null);

const PARTIAL_RE = /\{\s*"mockimagemaker_[^"]*$/; // 名前の途中で切れた JSON

// text の start から始まる JSON を取り除く。閉じていない時は、```json の欄の終わりか、返事の終わりまでを取り除く
function cutReport(text, start) {
  const end = objectEnd(text, start);
  const fence = end < 0 ? text.indexOf('\n```', start) : -1;
  const next = end >= 0 ? end : fence >= 0 ? fence + 1 : text.length;
  const before = text.slice(0, start).replace(FENCE_BEFORE, '').trimEnd();
  const after = text.slice(next).replace(/^\s*`{3,}/, '').trim();
  return [before, after].filter(Boolean).join('\n\n');
}
function parseReport(text, start) {
  try {
    const body = JSON.parse(text.slice(start, objectEnd(text, start)))[REPORT_KEY];
    return isObj(body) ? body : null;
  } catch (_) {
    return null;
  }
}

// 戻り値 { text: 表示する返事の文章, report: { usedMemory: [id], results: [{ instruction, status, statusLabel, note }] } か null }
function splitReport(reply) {
  let text = String(reply == null ? '' : reply);
  let body = null;
  const starts = [...text.matchAll(START_RE)].map((m) => m.index);
  const partial = text.search(PARTIAL_RE);
  if (partial >= 0) starts.push(partial);
  // 後ろから順に取り除き、読めたもののうち最後の 1 つを使う
  for (const start of starts.reverse()) {
    body = body || parseReport(text, start);
    text = cutReport(text, start);
  }
  if (!body) return { text, report: null };
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    text,
    report: {
      usedMemory: [...new Set(list(body.usedMemory).filter((x) => typeof x === 'string'))],
      results: list(body.results).filter((r) => isObj(r) && statusOf(r.status) && clip(r.instruction)).slice(0, MAX_RESULTS)
        .map((r) => ({ instruction: clip(r.instruction), status: statusOf(r.status), statusLabel: STATUSES[statusOf(r.status)], note: clip(r.note) })),
    },
  };
}

// 進み具合の行に、JSON の部分を表示しない（途中で切れた JSON も除く）
function hideReport(text) {
  const s = String(text == null ? '' : text);
  const at = s.search(new RegExp(START_RE.source));
  return at < 0 ? s : s.slice(0, at).replace(FENCE_BEFORE, '');
}

module.exports = { splitReport, hideReport, REPORT_LINES, REPORT_KEY, STATUSES };
