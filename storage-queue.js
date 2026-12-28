// storage-queue.js — designs.json の書き込みの列（2026-12-21・v2.1.0 の計画外の追加。storage.js から分けた）
//  - 1 つずつ書く（rename の順が入れ替わると .bak が壊れるため）
//  - 書いている間に届いた保存は、最新の中身だけを次に書き、間の依頼も、その書き込みの結果で答える
//    （ネットワークの共有フォルダでは 1 回の書き込みに時間がかかり、全部を並べると遅れが積み重なるため）
//  - 書けなかった最新の中身（unsaved）は、retryMs ごとに書き直し、書けたら onRecovered を呼ぶ
//  - whenIdle(timeoutMs) は、上限を過ぎたら false を返す。newest() は、並んでいる最新の中身か、書いている途中の中身か、書けなかった中身
'use strict';

// 並べる物は、保存する内容 1 回分（storage-history-payload.js の job）。列は中身を見ない。
// write(json) は 1 回の書き込み（Promise）。afterWrite() は書けた後の片付け。isFrozen() が true の間は書き直さない
function createSaveQueue({ write, afterWrite = async () => {}, retryMs = 30000, onRecovered = null, isFrozen = () => false }) {
  let latest = null;
  let waiters = [];
  let writing = null;
  let unsaved = null;
  let inFlight = null;

  async function run() {
    while (latest !== null) {
      const json = latest;
      const ws = waiters;
      latest = null;
      waiters = [];
      inFlight = json;
      try {
        await write(json);
        inFlight = null;
        unsaved = null;
        await afterWrite();
        ws.forEach((w) => w.resolve());
      } catch (err) {
        inFlight = null;
        unsaved = json;
        ws.forEach((w) => w.reject(err));
      }
    }
    writing = null; // 最後の確認と同じ区切りで戻す（間に届いた保存を取り残さない）
  }

  function enqueue(json) {
    return new Promise((resolve, reject) => {
      latest = json;
      waiters.push({ resolve, reject });
      if (!writing) writing = run();
    });
  }

  // 書き込みが全部終わるのを待つ。timeoutMs を過ぎたら false（終わったら true）
  async function whenIdle(timeoutMs = 0) {
    const idle = (async () => { while (writing) await writing; return true; })();
    if (!timeoutMs) return idle;
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
    try {
      return await Promise.race([idle, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  const newest = () => (latest !== null ? latest : inFlight !== null ? inFlight : unsaved);

  const timer = setInterval(() => {
    if (unsaved === null || writing || isFrozen()) return;
    enqueue(unsaved).then(() => { if (onRecovered) onRecovered(); }, () => {});
  }, retryMs);
  if (timer.unref) timer.unref();

  return { enqueue, whenIdle, newest, unsaved: () => unsaved, stop: () => clearInterval(timer) };
}

module.exports = { createSaveQueue };
