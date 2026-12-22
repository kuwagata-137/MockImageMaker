'use strict';
// v2.1.0: check_walkthrough の返事を分ける（画面の数が増えても、AI の 1 回の返事の目安〔AI_REPLY_BUDGET〕に収める）。
// 件数の要約 summary（種類ごと・画面設計ごと）・cursor で分けて返す一覧・画面設計 design とアプリ system で絞る引数。見本は架空の業務

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const SAMPLE = require('../tools/system-walk-sample-real');

const plain = (v) => JSON.parse(JSON.stringify(v));
// 見本の 1 つ目の kintone の画面設計の最初の画面に、移動先のないボタンを n 個追加する（押しても移らない所を増やす）
function withDeadButtons(n) {
  const st = SAMPLE.buildRealState();
  const d = st.designs.find((x) => x.target === 'kintone' && x.screens.length);
  const s = d.screens[0];
  for (let i = 0; i < n; i++) {
    s.parts.push({ id: `p-dead-${i}`, type: 'button', x: 40, y: 2000 + i * 48, w: 160, h: 40, no: null, label: `移動先のないボタン${i}`,
      props: { style: 'normal', action: '', to: '', designId: '', screenId: '', url: '' } });
  }
  s.height = 2000 + n * 48 + 80;
  return { st, d };
}
async function boot(t, st) {
  const a = bootApp({ localStorage: { [SAMPLE.STORAGE_KEY]: JSON.stringify(st) } });
  t.after(() => a.close());
  const api = await a.api();
  const call = async (args) => { const r = plain(await api.aiDispatch('check_walkthrough', args, { session: 's', client: 'claude-code' })); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.result; };
  return { api, call };
}

test('check_walkthrough: 件数の要約 summary を先に返し、目安を超える一覧は cursor で分けて返す。続きを全部読むと、要約の件数と同じ', async (t) => {
  const { st, d } = withDeadButtons(400);
  const { api, call } = await boot(t, st);
  const first = await call({ target: 'kintone' });
  assert.ok(first.summary.deadEnds >= 400, '追加したボタンを数える');
  assert.ok(first.nextCursor, '目安を超えるので分ける');
  assert.ok(JSON.stringify(first).length <= 24000, '1 回の返事は目安（AI_REPLY_BUDGET の 24000 字）以内');
  const mine = first.summary.byDesign.find((x) => x.design.id === d.id);
  assert.ok(mine && mine.deadEnds >= 400, '画面設計ごとの件数');
  const all = { unreachable: [], noDetail: [], deadEnds: [], branchGaps: [] };
  let r = first, n = 0;
  for (;;) {
    Object.keys(all).forEach((k) => all[k].push(...r[k]));
    if (!r.nextCursor || ++n > 50) break;
    r = await call({ target: 'kintone', cursor: r.nextCursor });
  }
  Object.keys(all).forEach((k) => assert.equal(all[k].length, first.summary[k], `${k} の件数`));
  assert.equal(new Set(all.deadEnds.map((x) => JSON.stringify(x))).size, all.deadEnds.length, '同じ行を 2 回返さない');
});

test('check_walkthrough: design・system で絞ると、その画面設計の行だけを返す。範囲の外と、2 つを一緒に書いた時は断る', async (t) => {
  const { st, d } = withDeadButtons(3);
  const { api, call } = await boot(t, st);
  const byD = await call({ target: 'kintone', design: d.name });
  assert.deepEqual(byD.only, { design: { id: d.id, name: d.name } });
  assert.ok(byD.deadEnds.length >= 3 && [...byD.deadEnds, ...byD.branchGaps, ...byD.unreachable].every((x) => x.design.id === d.id));
  assert.equal(byD.screens, d.screens.length);
  const y = st.systems.find((x) => x.designIds.includes(d.id));
  const byY = await call({ target: 'kintone', system: y.id });
  assert.equal(byY.only.system.id, y.id);
  assert.ok([...byY.deadEnds, ...byY.branchGaps].every((x) => y.designIds.includes(x.design.id)));
  const sf = st.designs.find((x) => x.target === 'salesforce');
  const ng = async (args) => plain(await api.aiDispatch('check_walkthrough', args, { session: 's', client: 'claude-code' }));
  assert.equal((await ng({ target: 'kintone', design: sf.id })).ok, false, 'kintone の範囲の外の画面設計は断る');
  assert.equal((await ng({ target: 'kintone', design: d.id, system: y.id })).ok, false, '2 つを一緒に書くと断る');
});
