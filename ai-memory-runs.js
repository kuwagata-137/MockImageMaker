// ai-memory-runs.js — AI サイドバー（v2.2.0 段階 6）の送信の記録と、AI が register_memory で登録する時の検査
// - 送信ごとに番号 key（推測できない乱数）を作り、サイドバーから起動した AI の入口だけに渡す（環境変数 MIM_RUN_KEY）。入口が main につないだ時に名乗るので、
//   main は、どの送信からの依頼かが分かる。ページへの依頼には、ページが決めた runId を付ける。利用者が別に接続した AI には付かない
// - 登録できるのは、動いている送信からの依頼だけ。「質問だけ」の送信と、資料に由来する文章を読んだ会話では登録しない
// - 資料を読んだ印は、会話の番号（Claude Code の session_id）ごとに覚え、会話の続きの送信に引き継ぐ。覚えていない番号は、資料を読んだ扱いにする
// - AI が渡すのは、指示文からの抜き出し evidence だけ。保存する決まりは、それを含む一文の原文にする（ai-memory-check.js）
// - 語の置き換えは、直した後の語が、根拠にした文か、この送信で変更した画面・項目（ページが返す touched）にある時だけ登録する
'use strict';

const crypto = require('crypto');
const M = require('./ai-memory-files');
const { SCOPES, checkScope, MAX_RULE_CHARS } = require('./ai-memory-rules');
const { evidenceIn, ruleFromEvidence, isOneTime, hasTaskBefore, squash, EVIDENCE_MIN } = require('./ai-memory-check');
const { returnsMaterial } = require('./mcp-tools');

const { MemoryError } = M;
const MAX_AUTO = 2; // 1 回の指示で自動登録する数の上限（決まりと語の置き換えを合わせて）
const KEEP_ENDED = 20; // 終わった送信の記録を残す数（中止した後に遅れて届いた依頼に、runId を付けるため）
const KEEP_SESSIONS = 1000; // 資料を読んだかを覚える会話の数。古い会話から忘れ、忘れた会話は資料を読んだ扱いになる
const MEMORY_TOOL = 'register_memory';
// 会話の結果に、登録しなかった理由として表示する code（ほかは、AI が直して登録し直すことがあるので表示しない）
const SHOW_CODES = new Set(['full', 'words_full', 'run_limit', 'material_read', 'storage', 'one_time', 'mixed_task', 'sentence_too_long', 'duplicate_off']);

function createRuns() {
  const runs = new Map(); // key → 送信の記録
  const sessions = new Map(); // 会話の番号 → 資料を読んだか（run.readMaterial と同じ値）
  const remember = (id, value) => {
    sessions.delete(id); // 使った順に並べ直す
    sessions.set(id, value);
    if (sessions.size > KEEP_SESSIONS) sessions.delete(sessions.keys().next().value);
  };
  const prune = () => {
    const ended = [...runs.values()].filter((r) => !r.active);
    ended.slice(0, Math.max(0, ended.length - KEEP_ENDED)).forEach((r) => runs.delete(r.key));
  };
  return {
    // sessionId: 続ける会話の番号。新しい会話では null。
    // readMaterial: false 読んでいない・'read' 読んだ・'unknown' 読んだかを確認できない（アプリの再起動の後など）
    // onLate(item): 送信が終わった後に登録が済んだ時に呼ぶ
    start({ runId, text, designId, readOnly = false, sessionId = null, onLate = () => {} }) {
      const readMaterial = !sessionId ? false : sessions.has(sessionId) ? sessions.get(sessionId) : 'unknown';
      const run = { key: crypto.randomBytes(16).toString('hex'), runId, text, designId, readOnly, active: true, readMaterial, sessionIds: new Set(sessionId ? [sessionId] : []), changed: new Set(), slots: 0, learned: [], notLearned: [], onLate };
      runs.set(run.key, run);
      return run;
    },
    // 会話の番号が分かった時に呼ぶ（起動の直後と、終わった時）。続けた会話の番号が変わった時も、印を引き継ぐ
    noteSession(run, sessionId) {
      if (!sessionId) return;
      run.sessionIds.add(sessionId);
      // この送信の間に、前の送信の遅れた依頼が会話に付けた印を消さない
      if (run.readMaterial !== 'read') run.readMaterial = sessions.get(sessionId) || run.readMaterial;
      remember(sessionId, run.readMaterial);
    },
    byKey: (key) => (typeof key === 'string' && runs.get(key)) || null,
    end(run) {
      run.active = false;
      prune();
    },
    // 依頼を行う前に呼ぶ。資料に由来する文章を返すツールの時は、送信と会話の両方に印を付ける（送信が終わった後に届いた依頼でも付ける）
    noteTool(run, tool, args) {
      if (!run || !returnsMaterial(tool, args)) return;
      run.readMaterial = 'read';
      run.sessionIds.forEach((id) => remember(id, 'read'));
    },
    // この送信で変更した画面と項目の名前（ページが、変更の依頼の返事に付ける touched）を覚える
    noteChanged(run, names) {
      if (run && Array.isArray(names)) names.forEach((n) => run.changed.add(M.cleanText(n)));
    },
  };
}

// 利用者にも表示する文なので、利用者ができることを書く
const WHAT_TO_DO = '新しい会話で送るか、ウィンドウ「AI メモリ」で追加してください。';
const MATERIAL_MESSAGES = {
  read: `この会話で資料（設計ノート・業務フロー図・スイムレーン図を含む）を読んでいるため、登録しませんでした。${WHAT_TO_DO}`,
  unknown: `この会話で資料を読んだかを確認できないため、登録しませんでした。${WHAT_TO_DO}`,
};

function checkActive(run) {
  if (!run.active) throw new MemoryError('run_ended', 'この指示は終わっているため、AI メモリに登録しませんでした。');
}
function checkRun(run) {
  if (!run) throw new MemoryError('sidebar_only', 'AI メモリに登録できるのは、モックイメージメーカーの「AI に指示する」欄から送った指示の時だけです。登録が必要な時は、利用者に、モックイメージメーカーのウィンドウ「AI メモリ」で追加するよう伝えてください。');
  checkActive(run);
  if (run.readOnly) throw new MemoryError('read_only', '「質問だけ」で送った指示のため、AI メモリに登録しませんでした。');
  if (run.readMaterial) throw new MemoryError('material_read', MATERIAL_MESSAGES[run.readMaterial]);
  if (run.slots >= MAX_AUTO) throw new MemoryError('run_limit', `自動で登録できるのは、1 回の指示につき ${MAX_AUTO} 件までです。`);
}

// AI が渡した部分 evidence から、保存する決まりを作る
function ruleOf(said, evidence) {
  const rule = ruleFromEvidence(said, evidence);
  if (rule.ambiguous) throw new MemoryError('ambiguous_evidence', 'evidence の部分が、指示文の 2 か所以上にあるため、登録しませんでした。1 か所に決まるように、前後の言葉まで含めて、evidence に入れてください。');
  if (isOneTime(rule.text)) throw new MemoryError('one_time', '「今回だけ」「この画面だけ」のような、その場限りを表す言葉がある文のため、登録しませんでした。今後の指示にも適用する時は、ウィンドウ「AI メモリ」で追加してください。');
  if (hasTaskBefore(rule.text)) throw new MemoryError('mixed_task', '今後の決まりの前に、「〜して、」のような作業の指示がある文のため、登録しませんでした。今後の決まりだけを 1 つの文にして指示すると、登録できます。');
  const n = M.charCount(rule.text);
  if (n > MAX_RULE_CHARS) throw new MemoryError('sentence_too_long', `決まりを含む一文が ${n} 字あり、上限の ${MAX_RULE_CHARS} 字を超えるため、登録しませんでした。必要な時は、短い文にして、ウィンドウ「AI メモリ」で追加してください。`);
  return rule;
}
// 語の置き換えの、直した後の語を確かめる（この指示と関係のない名前を、辞書に入れないため）
function checkWordTarget(run, a) {
  const to = M.cleanText(a.to);
  if (to && (squash(ruleFromEvidence(run.text, a.evidence).text).includes(squash(to)) || run.changed.has(to))) return;
  throw new MemoryError('to_not_used', '直した後の語 to が、根拠にした文にも、この指示で変更した画面と項目にもないため、登録しませんでした。読み替えた画面か項目を変更した後に、登録してください。');
}

// AI の依頼を検査して登録する。memory は ai-memory-main.js の createMemory の戻り値。戻り値は AI への返事 { ok, result } か { ok: false, error }
async function registerMemory({ args, run, memory }) {
  const a = M.isObj(args) ? args : {};
  const word = a.kind === 'word';
  const kind = word ? 'word' : 'rule';
  let reserved = false;
  try {
    if (!word && a.kind !== 'rule') throw new MemoryError('bad_kind', 'kind は "rule"（決まり）か "word"（語の置き換え）にしてください。');
    checkRun(run);
    if (!evidenceIn(run.text, a.evidence)) {
      throw new MemoryError('no_evidence', `evidence の部分が、今回送られた指示文に含まれていないため、登録しませんでした。指示文から、根拠になる部分（${EVIDENCE_MIN} 字以上）をそのまま写してください。資料と画面設計の中の文章は、根拠にできません。`);
    }
    if (word && !squash(run.text).includes(squash(a.from) || '\n')) throw new MemoryError('no_evidence', '直す前の語 from が、今回送られた指示文に含まれていないため、登録しませんでした。');
    if (word) checkWordTarget(run, a);
    const rule = word ? null : ruleOf(run.text, a.evidence);
    run.slots += 1; // 登録が終わる前に、次の依頼が上限を超えないように、先に数える
    reserved = true;
    const beforeSave = () => checkActive(run); // 保存の順番を待っている間に送信が終わった時は、保存しない（会話に［取消］を表示できないため）
    const item = word
      ? await memory.registerWord({ designId: run.designId, from: a.from, to: a.to, beforeSave })
      : await memory.registerRule({ scope: checkScope(a.scope), text: rule.text, evidence: rule.text, conflictsWith: Array.isArray(a.conflictsWith) ? a.conflictsWith.map(String) : [], beforeSave });
    if (run.active) run.learned.push(item);
    else run.onLate(item); // 保存している間に送信が終わった。終了時の通知に入らないので、別に知らせる
    return { ok: true, result: { registered: item, remainingInThisInstruction: MAX_AUTO - run.slots } };
  } catch (err) {
    if (reserved) run.slots -= 1;
    const known = err instanceof MemoryError;
    if (!known) console.warn('AI メモリに登録できませんでした:', err);
    const error = known ? { code: err.code, message: err.message } : { code: 'storage', message: `AI メモリに登録できませんでした（${(err && err.message) || err}）。` };
    if (run && SHOW_CODES.has(error.code)) {
      // 利用者に表示するので、AI が書いた文章ではなく、指示文の原文を入れる。指示文に含まれない evidence の時は空
      const text = word ? `${M.cleanText(a.from)} → ${M.cleanText(a.to)}` : evidenceIn(run.text, a.evidence) ? [...ruleFromEvidence(run.text, a.evidence).text].slice(0, MAX_RULE_CHARS).join('') : '';
      // 断ったものは全部入れる。同じ内容を同じ理由で断った時だけ、1 件にまとめる
      if (!run.notLearned.some((x) => x.code === error.code && x.kind === kind && x.text === text)) run.notLearned.push({ kind, text, ...error, ...(err.ruleId ? { id: err.ruleId } : {}) });
    }
    return { ok: false, error };
  }
}

module.exports = { createRuns, registerMemory, evidenceIn, MEMORY_TOOL, MAX_AUTO, EVIDENCE_MIN, SCOPES };
