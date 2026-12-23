// ai-memory-check.js — AI が登録しようとする決まりを、今回送った指示文の原文から取り出す処理（v2.2.0 段階 6。ai-memory-runs.js が使う）
// - evidenceIn: 根拠にした部分 evidence が、今回送った指示文に含まれるか
// - ruleFromEvidence: evidence を含む一文の全体（保存する決まり。指示文の原文のまま）。文の終わりは、句点・感嘆符・疑問符・改行。読点では区切らない
//   （読点で区切ると、「見出しを消して、というのは今回だけ」の打ち消しや条件が落ち、逆の意味の決まりになるため。2026-12-22 の 2 回目の監査）
// - isOneTime: その場限りを表す言葉（「今回だけ」「この画面だけ」など）があるか
// - hasTaskBefore: 今後を表す言葉（「これからは」など）の前に、作業の指示が混ざっているか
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
const PAUSE_TAIL = /[、，､,\s]+$/;
// その場限りを表す言葉。空白を除き、全角と半角をそろえてから調べる
const ONE_TIME_RE = /今回(?:だけ|のみ|は|限り|に限)|(?:この|選んだ|選択した)(?:画面設計|画面|アイテム|項目|アプリ|ボタン|一覧|図|表)(?:だけ|のみ|に限)|(?:今|今日|ここ)だけ|(?:一度|一回|1回|1度)(?:だけ|のみ|限り)|とりあえず|ひとまず/;
const NOT_ONLY_RE = /だけ(?:では?|じゃ)なく/g; // 「この画面だけでなく、ほかの画面も」は、その場限りではない
const isOneTime = (text) => ONE_TIME_RE.test(squash(text).normalize('NFKC').replace(NOT_ONLY_RE, ''));
// 今後を表す言葉の前に、作業の指示（「〜して、」「〜し、」「〜ください、」など）があるか。ある時は、済んだ作業の指示が決まりに残る。
// 後ろに続く作業の指示は、機械では見分けられないので、決まりに添える説明（ai-memory-text.js の DONE_NOTICE）で防ぐ
const FUTURE_RE = /これからは|今後[はも]|以後|いつも|次回?から|毎回/;
const TASK_END_RE = /(?:て|[いん]で|し|置き|並べ|入れ|変え|付け|ください|下さい|てほしい|て欲しい|お願いします|を(?:追加|削除|変更|配置))$/; // 「一覧の画面で、」の「で」は含めない
const TOPIC_END_RE = /(?:について|に関して|に対して|に対し|において|によって|にとって|として|しかし|ただし|もし|あわせて|合わせて|ようにして)$/;
// 「項目を追加して、画面に置く時は、いつも」「確認して、保存する画面では、いつも」は条件、「見づらくて、困っているので、今後は」は理由の言葉
const CONDITION_END_RE = /(?:(?:時|とき|場合|際|たら|なら|れば)(?:に?は|に|も)?|[るた](?:画面|項目|一覧|アイテム|ボタン|図|表|所)では|(?:ので|ため))$/;
function hasTaskBefore(text) {
  const s = squash(text).normalize('NFKC');
  const inside = insideBrackets(s);
  const plain = [...Array(s.length).keys()].map((i) => (inside[i] ? '・' : s[i])).join(''); // かっこの中は、名前や例なので調べない
  const at = plain.search(FUTURE_RE);
  if (at <= 0) return false;
  const clauses = plain.slice(0, at).split(/[、,。｡!?]/).filter(Boolean);
  const task = clauses.findLastIndex((c) => TASK_END_RE.test(c) && !TOPIC_END_RE.test(c));
  return task >= 0 && !clauses.slice(task + 1).some((c) => CONDITION_END_RE.test(c));
}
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

// 指示文を、文の終わりで分ける。終わりの文字は、前の文に付ける。かっこの中では分けない
// （「見出しを消す。」のような文は書かない、の打ち消しを落とさないため）
function sentences(said) {
  const inside = insideBrackets(said);
  const out = [];
  let from = 0;
  for (let i = 0; i < said.length; i += 1) {
    if (inside[i] || !SENTENCE_END.test(said[i])) continue;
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

// 根拠にした部分を含む一文の原文 text を返す（2 つの文にまたがる時は、その全部）。evidenceIn が true の時に呼ぶ。
// 改行と続く空白は空白 1 つにし、前後の空白と末尾の読点を除く。それ以外は変えない。
// ambiguous: 同じ部分が 2 つ以上の違う文にある（AI がどちらを指したのか分からない）
function ruleFromEvidence(said, evidence) {
  const s = String(said);
  const whole = squash(s);
  const e = squash(evidence);
  const list = sentences(s);
  const found = [];
  for (let at = whole.indexOf(e); at >= 0; at = whole.indexOf(e, at + 1)) {
    found.push(M.cleanText(overlapping(list, at, at + e.length)).replace(PAUSE_TAIL, ''));
  }
  return { text: found[0], ambiguous: found.some((text) => text !== found[0]) };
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

module.exports = { evidenceIn, evidenceExcerpt, ruleFromEvidence, isOneTime, hasTaskBefore, sharesWord, squash, EVIDENCE_MIN, EVIDENCE_KEEP };
