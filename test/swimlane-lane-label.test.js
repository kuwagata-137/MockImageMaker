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

// 2026-12-21（グラフの横軸の分類の名前の検査で決めた言葉の区切り。グラフと同じ swimLaneWords を使う）:
// 長音・小さい仮名は前の字と同じ言葉。数字の前の「第」「約」「各」「全」は数字と同じ言葉。数字の後ろには単位の字だけを 2 字までまとめ、単位でない漢字の前で区切る。「〜」の後ろで区切る
test('言葉の区切り（2026-12-21）: 長音・小さい仮名、「第」と数字、数字と単位（2 字まで）、「〜」の後ろ', async (t) => {
  const { api } = await boot(t);
  const W = (s) => plain(api.swimLaneWords(s));
  const table = [
    ['第1営業課', ['第1', '営業課']],
    ['第1四半期', ['第1', '四半期']],
    ['2025年度第1四半期', ['2025年度', '第1', '四半期']],
    ['2026年度計画', ['2026年度', '計画']],
    ['1次審査担当者', ['1次', '審査担当者']],
    ['10月〜12月', ['10月〜', '12月']],
    ['営業1課', ['営業', '1課']],
    ['2026年4月', ['2026年', '4月']],
    ['らーめん屋', ['らーめん', '屋']],
    ['約10件の受付', ['約10件の', '受付']],
    ['カスタマー課', ['カスタマー', '課']],
  ];
  for (const [name, words] of table) assert.deepEqual(W(name), words, name);
});

test('見出しの行（2026-12-21）: 縦向き・太さ 80 の「第1営業課」は「第1／営業課」。字 9 でも言葉が入らず字の幅で分ける時も、長音・小さい仮名・「・」を行の先頭にしない', async (t) => {
  const { api } = await boot(t);
  const L = (name, w, h) => plain(api.swimLaneLabel(name, w, h));
  assert.deepEqual(L('第1営業課', 80, 44), { lines: ['第1', '営業課'], fs: 13 }, '「第／1営業課」にしない');
  assert.deepEqual(L('カスタマー課', 60, 120), { lines: ['カスタ', 'マー課'], fs: 9 }, '「カスタマ／ー課」にしない');
  assert.deepEqual(L('カスタマーサポートセンター', 80, 120), { lines: ['カスタマーサ', 'ポートセン', 'ター'], fs: 9 }, '「ポートセンタ／ー」にしない');
  assert.deepEqual(L('受注管理・新規顧客獲得', 60, 120), { lines: ['受注管', '理・', '新規顧客', '獲得'], fs: 9 }, '「・」だけの行にしない（前の行の末尾に付ける）');
  assert.deepEqual(L('2026年度第1四半期', 80, 120), { lines: ['2026年度', '第1', '四半期'], fs: 13 });
  assert.deepEqual(L('FY2026年度', 64, 120), { lines: ['FY', '2026年度'], fs: 9 }, '字の幅で分ける時も、数字の途中・数字と単位の字の間で分けず、数字の前で分ける');
  assert.deepEqual(L('2026年度', 60, 120), { lines: ['2026', '年度'], fs: 9 }, '避けた位置がない時は、最後の手段として数字と直後の単位の字の間で分ける（「2026年／度」にしない。3 回目の判定）');
});

test('言葉の区切り（2026-12-21）: 数字の続きの中の「,」「:」では分けない。数字の後ろの単位の字は 2 字まで。【】は 1 つの言葉', async (t) => {
  const { api } = await boot(t);
  const W = (s) => plain(api.swimLaneWords(s));
  assert.deepEqual(W('1,000円'), ['1,000円']);
  assert.deepEqual(W('10:00開始'), ['10:00', '開始']);
  assert.deepEqual(W('全3回'), ['全3回']);
  assert.deepEqual(W('10%増加'), ['10%', '増加']);
  assert.deepEqual(W('3千万円台'), ['3千万円', '台'], '4 字目の単位の字の前で分ける（単位の字は 3 字までまとめる）');
  assert.deepEqual(W('2026年度月次'), ['2026年度', '月次'], '2 字の単位の言葉の後ろはまとめない');
  // 3 回目の判定（2026-12-21）: 単位の字に「万」「千」「億」「兆」「目」を追加した。「約」「全」などは、言葉の先頭にある時だけ数字とまとめる
  assert.deepEqual(W('10万円未満'), ['10万円', '未満']);
  assert.deepEqual(W('1回目以上'), ['1回目', '以上']);
  assert.deepEqual(W('3千万円'), ['3千万円']);
  assert.deepEqual(W('契約1年未満'), ['契約', '1年', '未満']);
  assert.deepEqual(W('安全10箇条'), ['安全', '10', '箇条']);
  assert.deepEqual(W('2025年度第1四半期'), ['2025年度', '第1', '四半期'], '数字の後ろの単位の字に続く「第」は、言葉の先頭');
  // 4 回目の判定（2026-12-21）: 2 字の単位の言葉（号機・年生・日間・部門・か月など）は数字とまとめる
  for (const w of ['1号機', '1年生', '14日間', '第1部門', '3か月', '3ヶ月', '3カ月', '2番目', '3丁目']) assert.deepEqual(W(w), [w], w);
  assert.deepEqual(W('1年生の担当'), ['1年生の', '担当']);
  assert.deepEqual(W('3か月点検'), ['3か月', '点検']);
  assert.deepEqual(W('【重要】連絡'), ['【重要】', '連絡']);
  assert.deepEqual(W('受付の約10件'), ['受付の', '約10件']);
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
