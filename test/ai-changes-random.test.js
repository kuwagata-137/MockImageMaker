'use strict';
// AI サイドバーの指示 1 回分の［元に戻す］を、無作為な操作の組み合わせで確かめるテスト（v2.2.0 段階 6。2 回目の監査で行った確認を残したもの）。
// 人の編集・元に戻す（Ctrl+Z）・やり直す・AI の指示（ツール 1〜3 回）・作業の途中の人の操作・中止・中止の後に届く変更・別に接続した AI の変更・
// ［元に戻す］（会話と紫の帯）を、種を固定した乱数で並べ、人が書いた印（H-番号）が［元に戻す］で 1 つも消えないことを確かめる。
// 画面設計の名前は架空の業務（顧客管理・受注管理）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { systemState, STORAGE_KEY, plain, tick } = require('./ai-fixtures');

const SEEDS = [1, 2, 3, 4, 5, 6];
const STEPS = 36;
// 種から、毎回同じ並びになる 0 以上 1 未満の数を作る（mulberry32）
function randomOf(seed) {
  let a = seed * 7919;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

async function boot(t) {
  const sidebar = { cb: null, runId: null, status: async () => ({ found: true, version: '2.1.0' }), send: async (req) => { sidebar.runId = req.runId; return { ok: true }; }, stop: async () => ({ ok: true }), onEvent: (cb) => { sidebar.cb = cb; } };
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(systemState()), 'mockimagemaker.panels.v1': '{"aiOpen":true}' }, aiSidebarAPI: sidebar });
  t.after(() => app.close());
  const T = await app.api();
  T.openDesign('d1');
  await tick();
  await tick();
  return { app, T, sidebar, $: (sel) => app.document.querySelector(sel), $$: (sel) => [...app.document.querySelectorAll(sel)] };
}

// 1 つの種の操作の並び。log は、不合格の時に操作の並びを表示するため
function player(env, random) {
  const { app, T, sidebar, $ } = env;
  let no = 0;
  const w = { log: [], runs: [], pressed: 0, refused: 0, kept: 0 };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const mark = (kind) => `${kind}-${String(++no).padStart(3, '0')}`;
  // 改訂履歴の中の写しを除いた、今の中身
  const now = () => JSON.stringify(plain(T.store.state), (k, v) => (k === 'revisions' ? undefined : v));
  const marks = (json, re = /H-\d{3}/g) => new Set(json.match(re) || []);
  const ai = async (tool, args, runId) => {
    const r = await T.aiDispatch(tool, args, { session: runId || 'other', client: runId ? 'claude-code' : 'cursor', runId });
    assert.equal(r.ok, true, JSON.stringify(r.error));
  };
  // AI の変更には、指示ごとの印（A-番号）を付ける。説明の変更では、人が書いた文を上書きする
  const aiChange = (runId, tag) => pick([
    () => ai('edit_items', { design: 'd1', ops: [{ op: 'add', name: `${tag} ${mark('n')}`, type: 'text1' }] }, runId),
    () => ai('update_design', { design: 'd1', description: `${tag} ${mark('n')}` }, runId),
    () => ai('update_design', { design: 'd2', description: `${tag} ${mark('n')}` }, runId),
    () => ai('update_system', { system: 'y1', description: `${tag} ${mark('n')}` }, runId),
  ])();
  const human = () => pick([
    () => T.actions.updateDesignInfo('d1', { description: mark('H') }),
    () => T.actions.updateDesignInfo('d2', { description: mark('H') }),
    () => T.actions.updateItem('d1', T.actions.addItem('d1', 'text1'), { label: mark('H') }),
    () => T.actions.updateItem('d2', T.actions.addItem('d2', 'text1'), { label: mark('H') }),
    () => T.actions.updateSystem('y1', { description: mark('H') }),
  ])();
  const back = () => T.runCommand('undo');
  const again = () => T.runCommand('redo');
  // ［元に戻す］を押す。押せない時は、関数を直接呼んでも変わらないことを確かめる
  const press = () => {
    const btns = [...env.$$('[data-action="ais-undo"]'), ...env.$$('[data-action="ais-band-undo"]')];
    if (!btns.length) return;
    const ready = btns.filter((x) => !x.disabled);
    const b = pick(ready.length && random() < 0.8 ? ready : btns); // 戻せる時を多く確かめる
    const before = now();
    if (b.disabled) {
      assert.equal(T.aiUndoRun(b.dataset.run), false);
      assert.equal(now(), before);
      w.refused++;
      return;
    }
    b.click();
    const after = now();
    if (after === before) { w.refused++; return; }
    w.pressed++;
    const left = marks(after);
    marks(before).forEach((m) => assert.ok(left.has(m), `人の変更 ${m} が消えた`));
    w.kept += marks(before).size;
    const tag = w.runs.find((r) => r.runId === b.dataset.run).tag;
    assert.doesNotMatch(after, new RegExp(tag), 'この指示の変更が残っている');
    T.runCommand('undo');
    assert.equal(now(), before, '元に戻す（Ctrl+Z）で、押す前の状態に戻る');
    if (random() < 0.5) return; // 半分は、AI の変更の後の状態に戻したまま、次の操作へ進む
    T.runCommand('redo');
    assert.equal(now(), after);
  };
  const order = async () => {
    const area = $('#ais-text');
    area.value = '変更して';
    area.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    $('#ais-send').click();
    await tick();
    const { runId } = sidebar;
    const run = { runId, tag: mark('A') };
    w.runs.push(run);
    const n = 1 + Math.floor(random() * 3);
    for (let i = 0; i < n; i++) {
      if (random() < 0.15) { w.log.push('（途中）人の編集'); human(); }
      if (random() < 0.1) { w.log.push('（途中）Ctrl+Z'); back(); }
      await aiChange(runId, run.tag);
    }
    const stopped = random() < 0.2;
    w.log.push(`AI ${n} 回${stopped ? '・中止' : ''}`);
    sidebar.cb({ runId, type: stopped ? 'stopped' : 'done', ok: true, text: '終わりました。', sessionId: null, results: [] });
    if (stopped && random() < 0.5) { w.log.push('中止の後に届いた変更'); await aiChange(runId, run.tag); }
  };
  // 表示: 「元に戻しました」の指示は、印が今の中身に残っていない。「変更を保存」の指示は、［元に戻す］が必ずある（押せない時は理由がある）
  const checkCards = () => {
    const json = now();
    env.$$('.ais-card[data-run]').forEach((card) => {
      const run = w.runs.find((r) => r.runId === card.dataset.run);
      if (/^元に戻しました/.test(card.querySelector('.ais-badge').textContent)) { assert.ok(!json.includes(run.tag), `「元に戻しました」の指示 ${run.tag} の変更が残っている`); return; }
      const btn = card.querySelector('[data-action="ais-undo"]');
      if (btn && btn.disabled) assert.ok(card.querySelector('.ais-why') || btn.title, '押せない理由がない');
    });
  };
  w.step = async () => {
    const x = random();
    const [name, fn] = x < 0.2 ? ['人の編集', human] : x < 0.32 ? ['Ctrl+Z', back] : x < 0.4 ? ['やり直す', again] : x < 0.6 ? ['指示', order]
      : x < 0.63 ?['別の AI', () => aiChange(null, 'O-000')] : ['［元に戻す］', press];
    w.log.push(name);
    await fn();
    checkCards();
  };
  return w;
}

test('無作為な操作の組み合わせで、［元に戻す］が人の変更を 1 つも消さない', { timeout: 180000 }, async (t) => {
  const total = { pressed: 0, refused: 0, kept: 0 };
  for (const seed of SEEDS) {
    const w = player(await boot(t), randomOf(seed));
    for (let i = 0; i < STEPS; i++) {
      try {
        await w.step();
      } catch (e) {
        e.message = `種 ${seed}・${i + 1} 番目の操作で不合格: ${e.message}\n操作の並び: ${w.log.join(' → ')}`;
        throw e;
      }
    }
    Object.keys(total).forEach((k) => { total[k] += w[k]; });
  }
  t.diagnostic(`操作 ${SEEDS.length * STEPS} 回。［元に戻す］で戻せた回数 ${total.pressed}・断った回数 ${total.refused}。戻した時に残っていた人の変更 ${total.kept} 個（消えた数 0）`);
  assert.ok(total.pressed >= 20 && total.refused >= 5 && total.kept >= 20, JSON.stringify(total));
});
