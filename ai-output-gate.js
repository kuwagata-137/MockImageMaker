// ai-output-gate.js — AI の出力の書き込みと、出力のフォルダの変更・整理を、同時に行わないための関門（v2.2.2）
//  - runOutput: 出力 1 回を実行する。停止している間は、日本語のエラーで断る（コピーの照らし合わせと整理の一覧から漏れるファイルを作らないため）
//  - pauseOutputs: 書いている途中の出力が終わるのを待ち、task の間、新しい出力を止める
'use strict';

let pausedBy = null; // 止めている理由（「AI の出力の保存先を変更している」など）
const running = new Set();

async function runOutput(task) {
  if (pausedBy) throw new Error(`モックイメージメーカーが${pausedBy}ため、ファイルを出力していません。終わってから、もう一度依頼してください。`);
  const p = Promise.resolve().then(task);
  running.add(p);
  try {
    return await p;
  } finally {
    running.delete(p);
  }
}

async function pauseOutputs(reason, task) {
  if (pausedBy) throw new Error(`モックイメージメーカーが${pausedBy}ため、実行できません。終わってから、もう一度実行してください。`);
  pausedBy = reason;
  try {
    await Promise.allSettled([...running]);
    return await task();
  } finally {
    pausedBy = null;
  }
}

module.exports = { runOutput, pauseOutputs };
