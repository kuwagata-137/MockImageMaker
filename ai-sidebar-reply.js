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
  '返事は、見出し・表・太字を使わず、短い文と「・」の箇条書きで書いてください（画面では、# や ** などの記号がそのまま表示されます）。',
  '返事の文章と、下の JSON の instruction と note には、利用者の決まりの id・ツール名・引数名・エラーの code を書かないでください。',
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

// AI が文章の中に書いたツールの呼び出しの記述（<invoke name="…"> など）を取り除く。閉じていない時は、その後ろを全部取り除く。
// 前に英字の 1 語だけの行がある時は、呼び出しの前に付いた語（例「To」）なので、一緒に取り除く
const CALL_RE = /(?:^[ \t]*[A-Za-z]{1,12}[ \t]*\n?)?<((?:antml:)?(?:function_calls|invoke|parameter))(?:>|\s+name=")(?:[\s\S]*?<\/\1>|[\s\S]*$)/gm;
const hideToolCalls = (text) => (/<(?:antml:)?invoke\s+name="/.test(text) ? text.replace(CALL_RE, '') : text);

// 進み具合の行に、JSON の部分（途中で切れた JSON も）と、ツールの呼び出しの記述を表示しない
function hideReport(text) {
  const s = String(text == null ? '' : text);
  const at = s.search(new RegExp(START_RE.source));
  return hideToolCalls(at < 0 ? s : s.slice(0, at).replace(FENCE_BEFORE, ''));
}

// ツールのエラーの文から、末尾の JSON（{"code":"stale"} など、AI に渡す情報）を取り除く
function hideErrorJson(text) {
  const s = String(text == null ? '' : text).trim();
  for (let i = s.indexOf('{"'); i >= 0; i = s.indexOf('{"', i + 1)) {
    if (objectEnd(s, i) === s.length) return s.slice(0, i).trim();
  }
  return s;
}

// ── 返事の Markdown を文字にする（表示の時だけ使う。指示文でも、見出し・表・太字を使わないように書いてある）──
// 画面では HTML にせず、文字のまま表示する。コードの中（``` の欄と ` で囲んだ部分）と、「」『』の中（名前）は変えない
const KEEP_RE = /`[^`\n]+`|「[^「」\n]*」|『[^『』\n]*』/g;
const BOLD_RE = /(?<!\*)(\*{2,3})(?=\S)((?:[^*\n]|\*(?!\*))+?)(?<=\S)\1(?!\*)/g;
const MARK = '\uE000'; // 変えない部分の代わりに置く、文章に出てこない文字
function plainInline(line) {
  if (!line.includes('**') || line.includes(MARK)) return line;
  const kept = [];
  const masked = line.replace(KEEP_RE, (m) => `${MARK}${kept.push(m) - 1}${MARK}`);
  return masked.replace(BOLD_RE, '$2').replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'), (_m, i) => kept[Number(i)]);
}
const plainLine = (line) => plainInline(line.replace(/^ {0,3}#{1,6}[ \t]+(?=\S)/, '').replace(/^(\s*)-[ \t]+(?=\S)/, '$1・'));
const TABLE_RULE_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const isTableRule = (line) => line.includes('|') && TABLE_RULE_RE.test(line);
// 表の 1 行を欄に分ける（\| と、コードの中の | では分けない）
const tableCells = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').match(/(?:\\\||`[^`]*`|[^|])*(?:\||$)/g)
  .slice(0, -1).map((c) => plainInline(c.replace(/\|$/, (m, at, all) => (all[at - 1] === '\\' ? m : '')).replace(/\\\|/g, '|').trim()));
// 表の 1 行を「・列名: 値 ／ 列名: 値」にする（空の欄は書かない）
const tableRow = (head, line) => `・${tableCells(line).map((v, i) => (v && head[i] ? `${head[i]}: ${v}` : v)).filter(Boolean).join(' ／ ')}`;
function plainReply(text) {
  const lines = String(text == null ? '' : text).split('\n');
  const out = [];
  let code = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*```/.test(lines[i])) code = !code;
    else if (!code && lines[i].includes('|') && lines[i + 1] != null && isTableRule(lines[i + 1])) {
      const head = tableCells(lines[i]);
      for (i += 2; i < lines.length && lines[i].includes('|'); i += 1) out.push(tableRow(head, lines[i]));
      i -= 1;
      continue;
    }
    out.push(code || /^\s*```/.test(lines[i]) ? lines[i] : plainLine(lines[i]));
  }
  return out.join('\n');
}

module.exports = { splitReport, hideReport, hideToolCalls, hideErrorJson, plainReply, REPORT_LINES, REPORT_KEY, STATUSES };
