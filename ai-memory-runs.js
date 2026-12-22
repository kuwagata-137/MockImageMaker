// ai-memory-runs.js — AI サイドバー（v2.2.0 段階 6）の送信の記録と、AI が register_memory で登録する時の検査
// - 送信ごとに番号 key（推測できない乱数）を作り、サイドバーから起動した AI の入口だけに渡す（環境変数 MIM_RUN_KEY）。入口が main につないだ時に名乗るので、
//   main は、どの送信からの依頼かが分かる。ページへの依頼には、ページが決めた runId を付ける。利用者が別に接続した AI には付かない
// - 登録できるのは、動いている送信からの依頼だけ。「質問だけ」の送信と、資料に由来する文章を読んだ会話では登録しない
// - 資料を読んだ印は、会話の番号（Claude Code の session_id）ごとに覚え、会話の続きの送信に引き継ぐ。覚えていない番号は、資料を読んだ扱いにする
// - 根拠にした指示文と、決まりの言葉を、今回送った指示文と照合する（ai-memory-check.js）
'use strict';

const crypto = require('crypto');
const M = require('./ai-memory-files');
const { SCOPES, checkScope } = require('./ai-memory-rules');
const { evidenceIn, evidenceSentence, evidenceClause, outsideWords, negationProblem, squash, EVIDENCE_MIN } = require('./ai-memory-check');
const { returnsMaterial } = require('./mcp-tools');

const { MemoryError } = M;
const MAX_AUTO = 2; // 1 回の指示で自動登録する数の上限（決まりと語の置き換えを合わせて）
const KEEP_ENDED = 20; // 終わった送信の記録を残す数（中止した後に遅れて届いた依頼に、runId を付けるため）
const KEEP_SESSIONS = 1000; // 資料を読んだかを覚える会話の数。古い会話から忘れ、忘れた会話は資料を読んだ扱いになる
const MEMORY_TOOL = 'register_memory';
// 会話の結果に、登録しなかった理由として表示する code（ほかは、AI が直して登録し直すことがあるので表示しない）
const SHOW_CODES = new Set(['full', 'words_full', 'run_limit', 'material_read', 'storage']);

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
    start({ runId, text, designId, readOnly = false, sessionId = null }) {
      const readMaterial = !sessionId ? false : sessions.has(sessionId) ? sessions.get(sessionId) : 'unknown';
      const run = { key: crypto.randomBytes(16).toString('hex'), runId, text, designId, readOnly, active: true, readMaterial, sessionIds: new Set(sessionId ? [sessionId] : []), slots: 0, learned: [], notLearned: [] };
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
  };
}

// 利用者にも表示する文なので、利用者ができることを書く
const WHAT_TO_DO = '新しい会話で送るか、ウィンドウ「AI メモリ」で追加してください。';
const MATERIAL_MESSAGES = {
  read: `この会話で資料（設計ノート・業務フロー図・スイムレーン図を含む）を読んでいるため、登録しませんでした。${WHAT_TO_DO}`,
  unknown: `この会話で資料を読んだかを確認できないため、登録しませんでした。${WHAT_TO_DO}`,
};

function checkRun(run) {
  if (!run) throw new MemoryError('sidebar_only', 'AI メモリに登録できるのは、モックイメージメーカーの「AI に指示する」欄から送った指示の時だけです。登録が必要な時は、利用者に、モックイメージメーカーのウィンドウ「AI メモリ」で追加するよう伝えてください。');
  if (!run.active) throw new MemoryError('run_ended', 'この指示は終わっているため、AI メモリに登録しませんでした。');
  if (run.readOnly) throw new MemoryError('read_only', '「質問だけ」で送った指示のため、AI メモリに登録しませんでした。');
  if (run.readMaterial) throw new MemoryError('material_read', MATERIAL_MESSAGES[run.readMaterial]);
  if (run.slots >= MAX_AUTO) throw new MemoryError('run_limit', `自動で登録できるのは、1 回の指示につき ${MAX_AUTO} 件までです。`);
}

const quote = (words) => words.slice(0, 10).map((w) => `「${[...w].slice(0, 40).join('')}」`).join('');
// 決まりの言葉と否定を、根拠を含む節と比べる。食い違う時は、AI が書き直せるように、違う所を示して断る
function checkRuleText(said, evidence, text) {
  const refuse = (message) => { throw new MemoryError('not_in_instruction', message); };
  const outside = outsideWords(said, text);
  if (outside.length) refuse(`登録する決まりに書かれた${quote(outside)}が、今回送られた指示文にないため、登録しませんでした。指示文の言葉だけで書き直してください。`);
  const clause = evidenceClause(said, evidence);
  const away = outsideWords(clause, text);
  if (away.length) refuse(`登録する決まりに書かれた${quote(away)}が、evidence の部分にないため、登録しませんでした。evidence には、決まりの言葉をすべて含む部分を、指示文からそのまま写してください。`);
  const negation = negationProblem(clause, text);
  if (negation === 'added') refuse('登録する決まりに、evidence の部分にない否定（「しない」など）があるため、登録しませんでした。指示文と同じ意味で書き直してください。');
  if (negation === 'dropped') refuse('evidence の部分にある否定（「しない」など）が、登録する決まりにないため、登録しませんでした。指示文と同じ意味で書き直すか、evidence には、決まりの根拠になる部分だけを写してください。');
}

// AI の依頼を検査して登録する。memory は ai-memory-main.js の createMemory の戻り値。戻り値は AI への返事 { ok, result } か { ok: false, error }
async function registerMemory({ args, run, memory }) {
  const a = M.isObj(args) ? args : {};
  const word = a.kind === 'word';
  let reserved = false;
  try {
    if (!word && a.kind !== 'rule') throw new MemoryError('bad_kind', 'kind は "rule"（決まり）か "word"（語の置き換え）にしてください。');
    checkRun(run);
    if (!evidenceIn(run.text, a.evidence)) {
      throw new MemoryError('no_evidence', `evidence の文が、今回送られた指示文に含まれていないため、登録しませんでした。指示文から、根拠になる部分（${EVIDENCE_MIN} 字以上）をそのまま写してください。資料と画面設計の中の文は、根拠にできません。`);
    }
    if (!word) checkRuleText(run.text, a.evidence, a.text);
    if (word && !squash(run.text).includes(squash(a.from) || '\n')) throw new MemoryError('no_evidence', '直す前の語 from が、今回送られた指示文に含まれていないため、登録しませんでした。');
    run.slots += 1; // 登録が終わる前に、次の依頼が上限を超えないように、先に数える
    reserved = true;
    const item = word ? await memory.registerWord({ designId: run.designId, from: a.from, to: a.to }) : await memory.registerRule({ scope: checkScope(a.scope), text: a.text, evidence: evidenceSentence(run.text, a.evidence), conflictsWith: Array.isArray(a.conflictsWith) ? a.conflictsWith.map(String) : [] });
    run.learned.push(item);
    return { ok: true, result: { registered: item, remainingInThisInstruction: MAX_AUTO - run.slots } };
  } catch (err) {
    if (reserved) run.slots -= 1;
    const known = err instanceof MemoryError;
    if (!known) console.warn('AI メモリに登録できませんでした:', err);
    const error = known ? { code: err.code, message: err.message } : { code: 'storage', message: `AI メモリに登録できませんでした（${(err && err.message) || err}）。` };
    if (run && SHOW_CODES.has(error.code) && !run.notLearned.some((x) => x.code === error.code && x.kind === (word ? 'word' : 'rule'))) {
      run.notLearned.push({ kind: word ? 'word' : 'rule', text: word ? `${M.cleanText(a.from)} → ${M.cleanText(a.to)}` : M.cleanText(a.text), ...error });
    }
    return { ok: false, error };
  }
}

module.exports = { createRuns, registerMemory, evidenceIn, MEMORY_TOOL, MAX_AUTO, EVIDENCE_MIN, SCOPES };
