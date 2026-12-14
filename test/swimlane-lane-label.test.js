'use strict';
// レーンの見出しを、言葉の途中で改行させない（v2.0.1。CLAUDE.md の「ボタン・札の文字は、言葉の途中で改行させない」）。
// 見出しは、言葉の区切り（・→ などの後・かっこの前・空白・文字の種類の変わり目）でだけ折り返し、収まらない時は字を 13 から 9 まで小さくする。
// jsdom には canvas がないので、文字の幅は見積もり（全角＝字の大きさ・半角＝0.6 倍）で決まる（swimTextW）。
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';

async function boot(t, state) {
  const app = bootApp(state ? { localStorage: { [KEY]: JSON.stringify(state) } } : {});
  t.after(() => app.close());
  return { app, api: await app.api() };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test('言葉の区切り: ・→ の後・かっこの前・空白・文字の種類の変わり目で分け、送り仮名（漢字 → ひらがな）とカタカナの長音では分けない', async (t) => {
  const { api } = await boot(t);
  const W = (s) => plain(api.swimLaneWords(s));
  assert.deepEqual(W('問合せ→商談管理フロー'), ['問合せ→', '商談管理', 'フロー']);
  assert.deepEqual(W('部署・ワークフローマスター'), ['部署・', 'ワークフローマスター']);
  assert.deepEqual(W('在庫管理アプリ'), ['在庫管理', 'アプリ']);
  assert.deepEqual(W('取り替える人'), ['取り替える', '人'], '送り仮名（漢字 → ひらがな 1 字 → 漢字）では分けず、2 字以上のひらがな → 漢字で分ける');
  assert.deepEqual(W('営業課の担当者'), ['営業課の', '担当者'], '助詞 1 字 → 漢字で分ける');
  assert.deepEqual(W('申し込み受付'), ['申し込み受付'], '送り仮名が続く言葉は分けない');
  assert.deepEqual(W('顧客（kintone）'), ['顧客', '（kintone）'], 'かっこの前で分け、開きかっこは中の言葉から離さない');
});

test('見出しの行: 幅 136 の見出しで、言葉の途中で改行せず、収まらない言葉は字を小さくする', async (t) => {
  const { api } = await boot(t);
  const L = (name, w = api.SWIM_LABEL_W, h = 130) => plain(api.swimLaneLabel(name, w, h));
  // 字 13 の時、見出しの中の幅は 136 − 22 ＝ 114（全角 8 字）
  assert.deepEqual(L('申請者'), { lines: ['申請者'], fs: 13 });
  assert.deepEqual(L('問合せ→商談管理フロー'), { lines: ['問合せ→商談管理', 'フロー'], fs: 13 }, '「フロ／ー」にしない');
  assert.deepEqual(L('設備点検・新規顧客開拓'), { lines: ['設備点検・', '新規顧客開拓'], fs: 13 });
  // 「ワークフローマスター」（10 字）は字 13 では幅 130 で 114 に収まらないので、字 11（110）にする
  assert.deepEqual(L('部署・ワークフローマスター'), { lines: ['部署・', 'ワークフローマスター'], fs: 11 }, '「マス／ター」にしない');
  assert.deepEqual(L('営業課 受付担当者'), { lines: ['営業課 受付担当者'], fs: 13 }, '同じ行に収まる時は空白を残す');
  assert.deepEqual(L('営業課 外回り担当者の補助をする人'), { lines: ['営業課', '外回り担当者の', '補助をする人'], fs: 13 }, '行の頭と終わりには空白を残さず、ひらがな → 漢字の所で分ける');
});

test('見出しの行: 縦向きの見出し（高さ 44）は 2 行まで。3 行になる時は字を小さくし、字 9 でも収まらない言葉だけ字の幅で折り返す', async (t) => {
  const { api } = await boot(t);
  const L = (name, w, h) => plain(api.swimLaneLabel(name, w, h));
  assert.deepEqual(L('問合せ→商談管理フロー', 220, 44), { lines: ['問合せ→商談管理フロー'], fs: 13 }, '幅 220 なら 1 行');
  const three = L('問合せ→商談管理フロー・設備点検工事', 110, 44);
  assert.deepEqual(three, { lines: ['問合せ→商談管理', 'フロー・', '設備点検工事'], fs: 9 }, '高さ 44 に字 13 の 4 行は入らないので、3 行が入る字 9 にする');
  const long = L('アカウントマネージメントサービスセンター', 80, 130);
  assert.equal(long.fs, 9, '字 9 でも収まらない言葉は、字 9 のまま');
  assert.ok(long.lines.length > 1 && long.lines.join('') === 'アカウントマネージメントサービスセンター', '字の幅で折り返す（文字は欠けない）');
});

test('スイムレーン図の見出し: 行は <br> で分け、字を小さくした時だけ style に font-size を書く（端に残す見出しの写しも同じ）', async (t) => {
  const roles = [{ id: 'l-1', name: '問合せ→商談管理フロー', memo: '' }, { id: 'l-2', name: '部署・ワークフローマスター', memo: '' }];
  const now = '2026-12-14T00:00:00.000Z';
  const state = {
    version: 4,
    designs: [],
    systems: [{ id: 'y-1', name: '顧客管理システム', description: '', designs: [], roles, swimlane: { steps: [], edges: [] }, createdAt: now, updatedAt: now }],
    settings: {},
  };
  const { app, api } = await boot(t, state);
  const sys = api.store.state.systems.find((y) => y.id === 'y-1');
  const box = app.document.createElement('div');
  box.innerHTML = api.swimlaneHtml(api.store.state, sys);
  const labs = [...box.querySelectorAll('.swim-lab')];
  assert.deepEqual(labs.map((x) => x.innerHTML), ['問合せ→商談管理<br>フロー', '部署・<br>ワークフローマスター']);
  assert.deepEqual(labs.map((x) => x.textContent), ['問合せ→商談管理フロー', '部署・ワークフローマスター'], '文字だけを読むと名前のまま');
  assert.deepEqual(labs.map((x) => x.style.fontSize), ['', '11px']);
});
