'use strict';
// AI の窓口の指し方（設計書の 8-6）に、id の先頭の部分を追加した（2026-12-21。別セッションの報告: AI が長い id を「d-f0048778」のように縮めて書くと、
// not_found になった）。id がぴったり合うもの → 名前 → id の先頭の部分の順に探し、先頭の部分が 2 つ以上に当たる時は、候補を付けて断る。
// 画面設計・画面・アプリ（aiPick を使う指し方）で同じ。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');
const { sampleState, system, screen, STORAGE_KEY, plain } = require('./ai-fixtures');

const D1 = 'd-f0048778-ae39-4740-8118-b278639ee1df';
const D2 = 'd-ab12cd34-0000-4000-8000-000000000001';
const D3 = 'd-ab12ef56-0000-4000-8000-000000000002';
const S1 = 's-9c8b7a65-1111-4111-8111-111111111111';
const Y1 = 'y-77aa88bb-2222-4222-8222-222222222222';

function state() {
  const st = sampleState();
  st.schemaVersion = 3;
  const [a, b] = st.designs;
  st.designs[0] = { ...a, id: D1, screens: [{ ...screen(S1, '一覧') }, ...a.screens.slice(1)] };
  st.designs[1] = { ...b, id: D2 };
  st.designs.push({ ...b, id: D3, name: '在庫管理', screens: [screen('s-zaiko', '一覧')] });
  st.systems = [system(Y1, '販売管理', [D1, D2])];
  return st;
}
async function boot(t) {
  const app = bootApp({ localStorage: { [STORAGE_KEY]: JSON.stringify(state()) } });
  t.after(() => app.close());
  const T = await app.api();
  return (tool, args = {}) => T.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }).then(plain);
}

test('読む: 画面設計・画面・アプリを、id の先頭の部分で指せる', async (t) => {
  const call = await boot(t);
  const d = await call('get_design', { design: 'd-f0048778' });
  assert.equal(d.ok, true, JSON.stringify(d.error));
  assert.equal(d.result.id, D1);
  const s = await call('get_screen', { design: 'd-f0048778', screen: 's-9c8b7a65' });
  assert.equal(s.ok, true, JSON.stringify(s.error));
  assert.equal(s.result.id, S1);
  const y = await call('get_system', { system: 'y-77aa88bb' });
  assert.equal(y.ok, true, JSON.stringify(y.error));
  assert.equal(y.result.id, Y1);
  const full = await call('get_design', { design: D1 });
  assert.equal(full.result.id, D1, '完全な id は今までどおり');
});

test('書く: id の先頭の部分で指した画面設計を変更できる', async (t) => {
  const call = await boot(t);
  const before = await call('get_design', { design: 'd-f0048778' });
  const r = await call('update_design', { design: 'd-f0048778', expect: before.result.updatedAt, description: '短い id で書いた説明' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal((await call('get_design', { design: D1 })).result.description, '短い id で書いた説明');
});

test('先頭の部分が 2 つ以上に当たる時は候補を付けて断る。どれにも当たらない時は not_found。名前の指し方は今までどおり', async (t) => {
  const call = await boot(t);
  const two = await call('get_design', { design: 'd-ab12' });
  assert.equal(two.ok, false);
  assert.equal(two.error.code, 'ambiguous');
  assert.match(two.error.message, /「d-ab12」で始まる id の画面設計が 2 つあります/);
  assert.deepEqual(two.error.candidates.map((c) => c.id).sort(), [D2, D3]);
  const none = await call('get_design', { design: 'd-00000000' });
  assert.deepEqual(none.error, { code: 'not_found', message: '「d-00000000」という画面設計は見つかりません。' });
  const short = await call('get_design', { design: 'd-f0' });
  assert.equal(short.error.code, 'not_found', '印の後ろが 4 字より短い時は、先頭の部分として読まない');
  const byName = await call('get_design', { design: '在庫管理' });
  assert.equal(byName.result.id, D3);
});
