// ai-memory-check.js — AI が登録しようとする決まりを、今回送った指示文と照合する処理（v2.2.0 段階 6。ai-memory-runs.js が使う）
// - evidenceIn: 根拠にした指示文が、今回送った指示文に含まれるか
// - outsideWords: 決まりの言葉のうち、今回送った指示文にないもの。資料や画面設計の文章が、正しい根拠を添えて登録されるのを防ぐ
// - negationProblem: 決まりと、根拠を含む指示文の節で、否定（「しない」など）の有無が食い違うか。「必須にする」が「必須にしない」として登録されるのを防ぐ
// - sharesWord: 2 つの決まりに共通の言葉があるか。関係のない決まりを「矛盾する決まり」にして、適用を止めるのを防ぐ
// 否定のほかのひらがなは照合しないので、ひらがなだけで意味を変えた文は見つけられない。そのため、根拠にした指示文（evidence）を決まりと一緒に保存し、利用者が並べて確認できるようにしている
'use strict';

const M = require('./ai-memory-files');

const EVIDENCE_MIN = 4; // 根拠にした指示文の最小の字数（指示文の全部を渡した時は、これより短くてもよい）。「を」のような短い文字は、どの指示文にも含まれるため
const EVIDENCE_KEEP = 200; // 決まりと一緒に保存する、根拠にした指示文の字数
// 指示文になくても使ってよい言葉: 時期の言葉と、適用範囲の名前。動作を表す言葉（出力・削除・表示など）は入れない
const FREE_WORDS = ['今後', '以後', '以降', '共通', '画面', 'データベース', '項目', '図', '説明文'];
const FREE_RE = new RegExp([...FREE_WORDS].sort((a, b) => b.length - a.length).join('|'), 'g');
// 照合する言葉: ひらがな以外の文字（漢字・カタカナ・英数字・ほかの言語の文字）の続き
const WORD_RE = /(?:(?!\p{Script=Hiragana})[\p{L}\p{N}])+/gu;

// 比べるために、改行と空白を除く（AI が指示文を引用する時に、改行を空白にしたり、つなげたりするため）
const squash = (s) => String(s == null ? '' : s).replace(/[\s\u0000-\u001f\u007f-\u009f\u200b\ufeff]+/g, '');
// 全角と半角・大文字と小文字の違いをそろえる
const fold = (s) => squash(s).normalize('NFKC').toLowerCase();

function evidenceIn(text, evidence) {
  const whole = squash(text);
  const e = squash(evidence);
  return e !== '' && whole.includes(e) && (M.charCount(e) >= EVIDENCE_MIN || e === whole);
}
const evidenceExcerpt = (evidence) => [...M.cleanText(evidence)].slice(0, EVIDENCE_KEEP).join('');

// 決まり text の言葉のうち、指示文 said にないものの並び。空なら登録してよい。
// どの言葉も、指示文にそのまま含まれるか、FREE_WORDS を除いた残りが含まれることを確かめる。「消す」の「消」のように、
// 1 字だけで動作が変わる言葉があるため、1 字の言葉も照合する。数字は、10 行と 1 行のように一部が一致する時も、同じ数字があることを確かめる
function outsideWords(said, text) {
  const whole = fold(said);
  const numbers = new Set(whole.match(/\p{N}+/gu) || []);
  const clean = M.cleanText(text).normalize('NFKC');
  const inSaid = (w) => whole.includes(fold(w));
  const out = new Set();
  let checked = 0; // 照合した言葉の数
  for (const word of clean.match(WORD_RE) || []) {
    const rest = word.split(FREE_RE).filter(Boolean);
    if (rest.length) checked += 1;
    const missing = inSaid(word) ? [] : rest.filter((w) => !inSaid(w));
    missing.forEach((w) => out.add(w));
    if (!missing.length) (word.match(/\p{N}+/gu) || []).filter((n) => !numbers.has(n)).forEach((n) => out.add(n));
  }
  // 照合できる言葉が 1 つもない文（ひらがなだけの決まりなど）は、指示文にそのまま含まれる時だけ認める
  if (!checked && !out.size && !inSaid(clean)) out.add(clean);
  return [...out];
}

// 指示文 said の中の、根拠 evidence を含む範囲を、区切り stops の前後まで広げて返す（含まれない時は ''）。
// AI が「必須にしないで」から「必須に」だけを抜き出して、意味の違う根拠にするのを防ぐ
function widen(said, evidence, stops) {
  const at = squash(said).indexOf(squash(evidence));
  if (at < 0 || !squash(evidence)) return '';
  const end = at + squash(evidence).length;
  let pos = 0;
  const inside = String(said).split(stops).filter((part) => {
    const from = pos;
    pos += squash(part).length;
    return from < end && pos > at;
  });
  return M.cleanText(inside.join(''));
}
const SENTENCE_END = /(?<=[。！？!?\n])/;
const CLAUSE_END = /(?<=[。、，,！？!?\n])/;
// 根拠を含む一文。決まりと一緒に保存し、画面に表示する
// 根拠を含む節（読点か句点か改行まで）。決まりの言葉と否定は、この範囲と比べる
const evidenceClause = (said, evidence) => widen(said, evidence, CLAUSE_END);
const evidenceSentence = (said, evidence) => evidenceExcerpt(widen(said, evidence, SENTENCE_END) || evidence);

// 否定の言葉のうち、ひらがなの物（「禁止」「不要」のような漢字の言葉は、outsideWords が照合する）。否定ではない「必ず」「まず」などは、先に除く
const NOT_NEGATION_RE = /必ず|かならず|ひとまず|まず|ずつ|ずっと|はず|わずか|いずれ|少な[いく]|すくな[いく]/g;
const NEGATION_RE = /ない|なく|なかっ|なけれ|なきゃ|なし|ません|ざる|ぬ|ず|やめ/;
const negates = (s) => NEGATION_RE.test(squash(s).replace(NOT_NEGATION_RE, ''));
// 決まり text と、根拠を含む節 clause の、否定の有無を比べる。
// 節にない否定を決まりに書いた時は 'added'、節にある否定を決まりから落とした時は 'dropped'、食い違いがなければ null
function negationProblem(clause, text) {
  if (negates(text) === negates(clause)) return null;
  return negates(text) ? 'added' : 'dropped';
}

// 決まりの言葉（ひらがな以外。適用範囲の名前と時期の言葉を除く）
const contentWords = (text) => (M.cleanText(text).normalize('NFKC').match(WORD_RE) || []).flatMap((w) => w.split(FREE_RE)).filter(Boolean).map(fold);
const sharesWord = (a, b) => {
  const other = contentWords(b);
  return contentWords(a).some((w) => other.some((o) => o.includes(w) || w.includes(o)));
};

module.exports = { evidenceIn, evidenceExcerpt, evidenceSentence, evidenceClause, outsideWords, negationProblem, sharesWord, squash, EVIDENCE_MIN, EVIDENCE_KEEP, FREE_WORDS };
