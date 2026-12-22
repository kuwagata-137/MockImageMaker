// ai-memory-check.js — AI が登録しようとする決まりを、今回送った指示文の原文から取り出す処理（v2.2.0 段階 6。ai-memory-runs.js が使う）
// - evidenceIn: 根拠にした部分 evidence が、今回送った指示文に含まれるか
// - ruleFromEvidence: evidence を読点・句点・感嘆符・疑問符・改行の区切りまで広げた、指示文の原文（保存する決まり）と、それを含む一文
// - sharesWord: 2 つの決まりに共通の言葉があるか。関係のない決まりを「矛盾する決まり」にして、適用を止めるのを防ぐ
// AI には決まりの文章を書かせない。AI が書いた文章を指示文と照合する形では、資料の文章や逆の意味の文章が通る抜け道をなくせなかったため（2026-12-22）
'use strict';

const M = require('./ai-memory-files');

const EVIDENCE_MIN = 4; // 根拠にした部分の最小の字数（指示文の全部を渡した時は、これより短くてもよい）。「を」のような短い文字は、どの指示文にも含まれるため
const EVIDENCE_KEEP = 200; // 決まりと一緒に保存する、根拠にした指示文の字数

// 比べるために、改行と空白を除く（AI が指示文を引用する時に、改行を空白にしたり、つなげたりするため）
const squash = (s) => String(s == null ? '' : s).replace(/[\s\u0000-\u001f\u007f-\u009f\u200b\ufeff]+/g, '');

function evidenceIn(text, evidence) {
  const whole = squash(text);
  const e = squash(evidence);
  return e !== '' && whole.includes(e) && (M.charCount(e) >= EVIDENCE_MIN || e === whole);
}
const evidenceExcerpt = (evidence) => [...M.cleanText(evidence)].slice(0, EVIDENCE_KEEP).join('');

const SENTENCE_END = /[。｡！？!?\n\r\u2028\u2029]/;
const PAUSE = /[、，､,]/;
const PAUSE_TAIL = /[、，､,\s]+$/;
const NUMBER_CHAR = '[\\p{N}〇一二三四五六七八九十百千万]';
const NUMBER_BEFORE = new RegExp(`${NUMBER_CHAR}\\s*$`, 'u');
const NUMBER_AFTER = new RegExp(`^\\s*${NUMBER_CHAR}`, 'u');
const BRACKETS = { '「': '」', '『': '』', '（': '）', '(': ')', '【': '】', '“': '”' };

// 対になっているかっこの中の位置。閉じていないかっこは、かっことして扱わない
function insideBrackets(s) {
  const inside = new Uint8Array(s.length);
  const open = [];
  for (let i = 0; i < s.length; i += 1) {
    if (Object.hasOwn(BRACKETS, s[i])) open.push(i);
    const at = open.findLastIndex((p) => BRACKETS[s[p]] === s[i]);
    if (at >= 0) {
      inside.fill(1, open[at], i);
      open.length = at;
    }
  }
  return inside;
}

// 指示文を区切りで分ける。区切りの文字は、前の部分に付ける。pauses が false の時は、読点では分けない。
// 次の所では分けない（分けると、残った部分の意味が変わるため）: かっこの中（「見出しを消す。」のような文は書かない）・数字の間の読点（1,000 円、2、3 行）
function pieces(said, pauses) {
  const inside = insideBrackets(said);
  const out = [];
  let from = 0;
  for (let i = 0; i < said.length; i += 1) {
    const ends = !inside[i] && (SENTENCE_END.test(said[i])
      || (pauses && PAUSE.test(said[i]) && !(NUMBER_BEFORE.test(said.slice(Math.max(0, i - 10), i)) && NUMBER_AFTER.test(said.slice(i + 1, i + 11)))));
    if (!ends) continue;
    out.push(said.slice(from, i + 1));
    from = i + 1;
  }
  out.push(said.slice(from));
  return out;
}
// parts のうち、空白を除いた位置 at〜end に重なるものをつなぐ
function overlapping(parts, at, end) {
  let pos = 0;
  return parts.filter((part) => {
    const from = pos;
    pos += squash(part).length;
    return from < end && pos > at;
  }).join('');
}

// 根拠にした部分を区切りまで広げた原文 text と、text を含む一文 evidence（200 字を超える時は text と同じ）を返す。evidenceIn が true の時に呼ぶ。
// 改行と続く空白は空白 1 つにし、前後の空白と末尾の読点を除く。それ以外は変えない。
// ambiguous: 同じ部分が指示文の 2 か所以上にあり、広げた原文が違う（AI がどちらを指したのか分からない）
function ruleFromEvidence(said, evidence) {
  const s = String(said);
  const whole = squash(s);
  const e = squash(evidence);
  const clauses = pieces(s, true);
  const found = [];
  for (let at = whole.indexOf(e); at >= 0; at = whole.indexOf(e, at + 1)) {
    found.push({ at, text: M.cleanText(overlapping(clauses, at, at + e.length)).replace(PAUSE_TAIL, '') });
  }
  const { at, text } = found[0];
  const sentence = M.cleanText(overlapping(pieces(s, false), at, at + e.length));
  return { text, evidence: M.charCount(sentence) > EVIDENCE_KEEP ? text : sentence, ambiguous: found.some((f) => f.text !== text) };
}

// 決まりの言葉（ひらがな以外の文字の続き。適用範囲の名前と時期の言葉を除く）
const COMMON_WORDS = ['今後', '以後', '以降', '共通', '画面', 'データベース', '項目', '図', '説明文'];
const COMMON_RE = new RegExp([...COMMON_WORDS].sort((a, b) => b.length - a.length).join('|'), 'g');
const WORD_RE = /(?:(?!\p{Script=Hiragana})[\p{L}\p{N}])+/gu;
const contentWords = (text) => (M.cleanText(text).normalize('NFKC').toLowerCase().match(WORD_RE) || []).flatMap((w) => w.split(COMMON_RE)).filter(Boolean);
const sharesWord = (a, b) => {
  const other = contentWords(b);
  return contentWords(a).some((w) => other.some((o) => o.includes(w) || w.includes(o)));
};

module.exports = { evidenceIn, evidenceExcerpt, ruleFromEvidence, sharesWord, squash, EVIDENCE_MIN, EVIDENCE_KEEP };
