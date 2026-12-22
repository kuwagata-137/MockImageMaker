// ai-memory-runs.js — AI サイドバー（v2.2.0 段階 6）の送信の記録と、AI が register_memory で登録する時の検査
// - 送信ごとに番号 key（推測できない乱数）を作り、サイドバーから起動した AI の入口だけに渡す（環境変数 MIM_RUN_KEY）。入口が main につないだ時に名乗るので、
//   main は、どの送信からの依頼かが分かる。ページへの依頼には、ページが決めた runId を付ける。利用者が別に接続した AI には付かない
// - 登録できるのは、動いている送信からの依頼だけ。「質問だけ」の送信・資料を読んだ送信では登録しない
// - 根拠にした指示文が今回送った指示文に含まれるかを照合し、資料や画面設計に書かれた文章が決まりとして登録されるのを防ぐ
'use strict';

const crypto = require('crypto');
const M = require('./ai-memory-files');
const { SCOPES, checkScope } = require('./ai-memory-rules');

const { MemoryError } = M;
const MAX_AUTO = 2; // 1 回の指示で自動登録する数の上限（決まりと語の置き換えを合わせて）
const EVIDENCE_MIN = 4; // 根拠にした指示文の最小の字数（指示文の全部を渡した時は、これより短くてもよい）。「を」のような短い文字は、どの指示文にも含まれるため
const KEEP_ENDED = 20; // 終わった送信の記録を残す数（中止した後に遅れて届いた依頼に、runId を付けるため）
const MATERIAL_TOOLS = new Set(['read_material', 'swimlane_from_bdm']); // 資料の内容を AI に返すツール
const MEMORY_TOOL = 'register_memory';
// 会話の結果に、登録しなかった理由として表示する code（ほかは、AI が直して登録し直すことがあるので表示しない）
const SHOW_CODES = new Set(['full', 'words_full', 'run_limit', 'material_read', 'storage']);

function createRuns() {
  const runs = new Map(); // key → 送信の記録
  const prune = () => {
    const ended = [...runs.values()].filter((r) => !r.active);
    ended.slice(0, Math.max(0, ended.length - KEEP_ENDED)).forEach((r) => runs.delete(r.key));
  };
  return {
    start({ runId, text, designId, readOnly = false }) {
      const run = { key: crypto.randomBytes(16).toString('hex'), runId, text, designId, readOnly, active: true, readMaterial: false, slots: 0, learned: [], notLearned: [] };
      runs.set(run.key, run);
      return run;
    },
    byKey: (key) => (typeof key === 'string' && runs.get(key)) || null,
    end(run) {
      run.active = false;
      prune();
    },
    // 依頼を行う前に呼ぶ。資料を読んだことを記録する
    noteTool(run, tool) {
      if (run && MATERIAL_TOOLS.has(tool)) run.readMaterial = true;
    },
  };
}

// 比べるために、改行と空白を除く（AI が指示文を引用する時に、改行を空白にしたり、つなげたりするため）
const squash = (s) => String(s == null ? '' : s).replace(/[\s\u0000-\u001f\u007f-\u009f\u200b\ufeff]+/g, '');
function evidenceIn(text, evidence) {
  const whole = squash(text);
  const e = squash(evidence);
  return e !== '' && whole.includes(e) && (M.charCount(e) >= EVIDENCE_MIN || e === whole);
}

function checkRun(run) {
  if (!run) throw new MemoryError('sidebar_only', 'AI メモリに登録できるのは、モックイメージメーカーの「AI に指示する」欄から送った指示の時だけです。登録が必要な時は、利用者に、モックイメージメーカーのウィンドウ「AI メモリ」で追加するよう伝えてください。');
  if (!run.active) throw new MemoryError('run_ended', 'この指示は終わっているため、AI メモリに登録しませんでした。');
  if (run.readOnly) throw new MemoryError('read_only', '「質問だけ」で送った指示のため、AI メモリに登録しませんでした。');
  if (run.readMaterial) throw new MemoryError('material_read', '資料を読んだ指示のため、AI メモリに登録しませんでした。登録が必要な時は、利用者がウィンドウ「AI メモリ」で追加します。');
  if (run.slots >= MAX_AUTO) throw new MemoryError('run_limit', `自動で登録できるのは、1 回の指示につき ${MAX_AUTO} 件までです。`);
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
    if (word && !squash(run.text).includes(squash(a.from) || '\n')) throw new MemoryError('no_evidence', '直す前の語 from が、今回送られた指示文に含まれていないため、登録しませんでした。');
    run.slots += 1; // 登録が終わる前に、次の依頼が上限を超えないように、先に数える
    reserved = true;
    const item = word ? await memory.registerWord({ designId: run.designId, from: a.from, to: a.to }) : await memory.registerRule({ scope: checkScope(a.scope), text: a.text, conflictsWith: Array.isArray(a.conflictsWith) ? a.conflictsWith.map(String) : [] });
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

module.exports = { createRuns, registerMemory, evidenceIn, MEMORY_TOOL, MATERIAL_TOOLS, MAX_AUTO, EVIDENCE_MIN, SCOPES };
