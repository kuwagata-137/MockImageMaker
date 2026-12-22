// AI サイドバーの会話の結果・［元に戻す］と、ウィンドウ「AI メモリ」の場面（v2.2.0 段階 6）。tools/shoot-app-ai-sidebar.js から呼ぶ（--only=ai-sidebar）。
// 画像は「v2.2.0_段階6_…」の名前で保存する。撮るたびに、横にはみ出した所がないかを調べて OK / NG を出す。
// 本物の Claude Code と保存先は使わない（preload の窓口の身代わりだけ）。中身は架空の業務（顧客管理）だけ。
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { sampleState, systemState } = require('../test/ai-fixtures');
const { plainReply } = require('../ai-sidebar-reply');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [[1264, 735], [1584, 895]]; // 枠を含めて 1280 × 800・1600 × 960 のウィンドウの中身
const SID = '11111111-2222-3333-4444-555555555555';
const SCOPES = [{ id: 'common', label: '共通' }, { id: 'screen', label: '画面' }, { id: 'item', label: 'データベースの項目' }, { id: 'diagram', label: '図' }, { id: 'text', label: '説明文' }];
const LONG = '登録する画面では、関係する入力欄を見出しごとにまとめ、見出しの順は、業務で入力する順（受付・確認・承認・完了）にそろえる。英数字だけの長い名前（例: CustomerRegistrationNumberForExternalPartnerSystem2026）も、途中で切らずに表示する。';

const rule = (id, scope, text, extra = {}) => ({
  id, scope, scopeLabel: SCOPES.find((s) => s.id === scope).label, text, origin: 'auto', createdAt: '2026-12-22T01:10:00.000Z', lastUsedAt: '2026-12-22T02:30:00.000Z',
  enabled: true, author: '設計 太郎', evidence: `これからは、${text}`, rev: 1, status: 'active', suspendedBy: null, ...extra,
});
const RULES = [
  rule('m1', 'item', '数値の項目には、単位を付ける'),
  rule('m2', 'screen', '登録する画面の入力欄は、2 列に並べる', { createdAt: '2026-12-21T05:00:00.000Z' }),
  rule('m3', 'text', '文末は「です・ます」にする', { origin: 'manual', evidence: '', createdAt: '2026-12-20T05:00:00.000Z', author: '設計 花子' }),
  rule('m4', 'diagram', '画面遷移図は、左から右へ並べる', { enabled: false, status: 'disabled', createdAt: '2026-12-19T05:00:00.000Z', lastUsedAt: null }),
];
const memoryList = (rules = RULES, extra = {}) => ({
  ok: true, rules, conflicts: [], broken: 0, brokenFiles: [], brokenWritingFile: null, notice: '', limits: { rules: 100, ruleChars: 200 }, scopes: SCOPES, ...extra,
});
const ref = (r) => ({ id: r.id, scope: r.scope, scopeLabel: r.scopeLabel, text: r.text });

async function openPage(browser, { ROOT, HTML_NAME }, [width, height], { memory = memoryList(), words = [], state = sampleState() } = {}) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('NG ページのエラー', e.message));
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((data, list, wordList) => {
    window.__test__ = {};
    window.aiAPI = { onRequest() {}, ready() {}, onStatus(cb) { window.__aiStatus = cb; }, connectInfo: async () => ({ claudeCommand: 'claude mcp add mockimagemaker', json: '{}', dev: false }), copyText: async () => true };
    window.aiSidebarAPI = {
      status: async () => ({ found: true, version: '2.1.263' }), send: async (req) => { window.__aisReq = req; return { ok: true }; }, stop: async () => ({ ok: true }), onEvent: (cb) => { window.__aisEmit = cb; },
    };
    const done = async () => ({ ok: true });
    window.aiMemoryAPI = {
      list: async () => list, words: async () => ({ ok: true, words: wordList, limits: { words: 300, wordChars: 60 }, notice: '', broken: 0, brokenFiles: [] }), onChanged() {},
      add: done, update: done, setEnabled: done, remove: done, removeBroken: done, resolve: done,
      undo: async () => ({ ok: true, restored: [{ id: 'm9', scope: 'item', scopeLabel: 'データベースの項目', text: '数値の項目には、単位を付けない' }] }), addWord: done, removeWord: done,
    };
    localStorage.clear();
    localStorage.setItem('mockimagemaker.v1', data);
    localStorage.setItem('mockimagemaker.panels.v1', '{"aiOpen":true}');
  }, JSON.stringify(state), memory, words);
  await page.goto(pathToFileURL(path.join(ROOT, HTML_NAME)).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__test__ && window.__test__.ready);
  await page.evaluate(() => window.__test__.openDesign('d1'));
  await sleep(150);
  return page;
}
const run = (page, fn, ...args) => page.evaluate(fn, ...args);
async function send(page, text, mode = 'auto') {
  await run(page, (v, m) => {
    document.querySelector('#ais-mode').value = m;
    document.querySelector('#ais-mode').dispatchEvent(new Event('change', { bubbles: true }));
    const area = document.querySelector('#ais-text');
    area.value = v;
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }, text, mode);
  await page.click('#ais-send');
  await sleep(60);
}
const emit = (page, ev) => run(page, (e) => window.__aisEmit({ runId: window.__aisReq.runId, ...e }), ev);
async function ai(page, tool, args) {
  const r = await run(page, (t, a) => window.__test__.aiDispatch(t, a, { session: 'side-1', client: 'claude-code', runId: window.__aisReq.runId }), tool, args);
  if (!r.ok) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
}
const ASK = '項目「宿泊数」を追加して、顧客名の右に置いて。これからは、数値の項目には単位を付けて';
const EDITS = { design: 'd1', ops: [{ op: 'add', name: '宿泊数', type: 'number', props: { unit: '泊' } }, { op: 'update', item: '区分', required: true }] };
const LEARNED = { kind: 'rule', id: 'm1', scope: 'item', scopeLabel: 'データベースの項目', text: '数値の項目には単位を付けて', evidence: 'これからは、数値の項目には単位を付けて', conflicts: [] };
async function sendAndFinish(page, memory = {}, extra = {}) {
  await send(page, ASK);
  await ai(page, 'edit_items', EDITS);
  await ai(page, 'layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { columns: 2, rows: [[{ item: '宿泊数' }]] } });
  await emit(page, {
    type: 'done', ok: true, text: '項目「宿泊数」を追加し、画面「新規登録」に置きました。', sessionId: SID,
    results: [
      { instruction: '項目「宿泊数」を追加する', status: 'done', statusLabel: '対応済み', note: '' },
      { instruction: '顧客名の右に置く', status: 'partial', statusLabel: '一部だけ対応', note: '右に空きがないため、下の行に置きました。' },
    ],
    memory: { used: [ref(RULES[1]), ref(RULES[2])], learned: [LEARNED], notLearned: [], ...memory }, ...extra,
  });
  await sleep(700);
}
const logTo = (page, where) => run(page, (w) => { const el = document.querySelector('#ais-log'); el.scrollTop = w === 'top' ? 0 : el.scrollHeight; }, where);
// 横にはみ出した所・ウィンドウの外に出た所を調べる
async function check(page, name) {
  const bad = await run(page, () => {
    const out = [];
    const root = document.querySelector('#dialog-root .modal') || document.querySelector('#side-panel');
    const box = root.getBoundingClientRect();
    if (box.right > innerWidth + 1 || box.bottom > innerHeight + 1 || box.top < -1) out.push('ウィンドウの外');
    root.querySelectorAll('*').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).position === 'absolute') return;
      if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`${el.className || el.id || el.tagName}: はみ出し ${Math.round(r.right - box.right)}`);
      if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1) out.push(`ボタン「${el.textContent}」の文字が切れている`);
    });
    return out.slice(0, 5);
  });
  console.log(`${bad.length ? 'NG' : 'OK'} ${name}`, bad.length ? JSON.stringify(bad) : '');
}

async function sidebarScenes(browser, env, size, save) {
  let page = await openPage(browser, env, size);
  await save(page, '01_開いた直後');
  await run(page, () => window.__test__.selectPart('p1'));
  await page.click('#ais-target-btn');
  await save(page, '02_対象の選び直し');
  await page.keyboard.press('Escape');
  await run(page, () => window.__test__.selectPart(null));
  await send(page, ASK);
  await run(page, () => window.__aiStatus({ clients: [{ session: 'side-1', client: 'claude-code' }] }));
  await emit(page, { type: 'progress', text: '画面設計を読んでいます（get_design）' });
  await ai(page, 'edit_items', EDITS);
  await emit(page, { type: 'progress', text: '項目を変更しています（edit_items）' });
  await run(page, () => { window.__test__.aiSide.run.startedAt = Date.now() - 14000; });
  await sleep(1100);
  await save(page, '03_作業中');
  await page.close();

  page = await openPage(browser, env, size);
  await sendAndFinish(page);
  await logTo(page, 'top');
  await save(page, '04_完了_変更結果');
  await logTo(page, 'end');
  await save(page, '05_完了_学習した内容');
  await logTo(page, 'top');
  await page.click('[data-action="ais-undo"]');
  await sleep(150);
  await save(page, '06_元に戻した後');
  await page.close();

  page = await openPage(browser, env, size);
  await sendAndFinish(page);
  await run(page, () => window.__test__.actions.updateDesignInfo('d1', { description: '人が書いた説明' }));
  await run(page, () => document.querySelector('.ais-why').scrollIntoView({ block: 'center' }));
  await save(page, '07_元に戻せない時');
  await page.close();

  page = await openPage(browser, env, size);
  await send(page, '移動先のないボタンはどれですか', 'ask');
  await emit(page, { type: 'done', ok: true, text: '移動先のないボタンは、画面「新規登録」の「キャンセル」1 個です。\n画面「一覧」には、ボタンがありません。', sessionId: SID, results: [], memory: { used: [], learned: [], notLearned: [] } });
  await sleep(80);
  await save(page, '08_質問だけ');
  await send(page, '画面「詳細」を追加して');
  await emit(page, { type: 'done', ok: false, text: 'Failed to authenticate: OAuth session expired and could not be refreshed', sessionId: null });
  await sleep(80);
  await save(page, '09_失敗');
  await page.close();

  page = await openPage(browser, env, size);
  await sendAndFinish(page, { learned: [{ ...LEARNED, conflicts: [{ id: 'm9', scope: 'item', scopeLabel: 'データベースの項目', text: '数値の項目に単位を付けない' }] }], notLearned: [{ kind: 'rule', text: '承認欄を必ず置く', code: 'evidence', message: '指示文に、今後も守る決まりだと分かる言葉がないため、登録しませんでした。' }] });
  await run(page, () => document.querySelector('.ais-conf').scrollIntoView({ block: 'center' }));
  await save(page, '10_矛盾');
  await page.close();

  page = await openPage(browser, env, size);
  await send(page, LONG);
  await ai(page, 'edit_items', { design: 'd1', ops: Array.from({ length: 8 }, (_, i) => ({ op: 'add', name: `${i + 1} 番目の、とても長い名前の項目（CustomerRegistrationNumberForExternalPartner${i}）`, type: 'text1' })) });
  await emit(page, { type: 'done', ok: true, text: LONG.repeat(2), sessionId: SID, results: [{ instruction: LONG, status: 'impossible', statusLabel: '対応できない', note: LONG }], memory: { used: [{ ...ref(RULES[0]), text: LONG }], learned: [{ ...LEARNED, text: LONG, evidence: LONG }], notLearned: [] } });
  await sleep(700);
  await logTo(page, 'top');
  await save(page, '11_長い文');
  await page.close();
}

// 指示の直後（スクロールする前）に、会話の［元に戻す］と［修正を指示する］が全部見えているか
async function checkButtons(page, name) {
  const r = await run(page, () => {
    const log = document.querySelector('#ais-log').getBoundingClientRect();
    const list = [...document.querySelectorAll('#ais-log .ais-btns')];
    const b = list[list.length - 1].getBoundingClientRect();
    return { over: Math.round(b.bottom - log.bottom), above: Math.round(log.top - b.top), logH: Math.round(log.height), changes: document.querySelector('#ais-log .ais-badge').textContent };
  });
  console.log(`${r.over <= 0 && r.above <= 0 ? 'OK' : 'NG'} ${name} ボタンの下端は会話の範囲の下端から ${-r.over} ドット上（会話の高さ ${r.logH}・${r.changes}）`);
}
// 2 回目の監査で直した場面
async function fixedScenes(browser, env, size, save) {
  for (const [name, ask] of [['19_直後_変更3件と長い返事', ASK], ['20_直後_長い指示', LONG.repeat(6)]]) {
    const page = await openPage(browser, env, size);
    await send(page, ask);
    await ai(page, 'edit_items', EDITS);
    await ai(page, 'layout_screen', { design: 'd1', screen: '新規登録', mode: 'append', layout: { columns: 2, rows: [[{ item: '宿泊数' }]] } });
    await emit(page, { type: 'done', ok: true, text: LONG.repeat(6), sessionId: SID, results: [], memory: { used: [], learned: [], notLearned: [] } });
    await sleep(700);
    await checkButtons(page, `${name}_${size.join('x')}`);
    await save(page, name);
    await page.close();
  }
  let page = await openPage(browser, env, size);
  await sendAndFinish(page);
  await run(page, () => window.__test__.runCommand('undo'));
  await save(page, '21_一部だけ戻した後');
  await page.click('[data-action="ais-undo"]');
  await run(page, () => window.__test__.actions.updateDesignInfo('d1', { description: '人が書いた説明' }));
  await save(page, '22_元に戻した後の編集');
  await page.close();

  page = await openPage(browser, env, size);
  await sendAndFinish(page, { notLearned: [
    { kind: 'rule', id: 'm4', text: '画面遷移図は、左から右へ並べる', code: 'duplicate_off', message: '同じ決まりが、無効の状態で登録されています。使う時は、有効に戻してください。' },
    { kind: 'rule', text: 'この画面だけ、見出しを消して', code: 'one_time', message: '「今回だけ」「この画面だけ」のような、その場限りを表す言葉がある文のため、登録しませんでした。今後の指示にも適用する時は、ウィンドウ「AI メモリ」で追加してください。' },
  ] });
  await page.click('[data-action="ais-mem-undo"]');
  await sleep(100);
  await run(page, () => document.querySelector('.ais-restored').scrollIntoView({ block: 'center' }));
  await save(page, '23_取消で戻した決まり');
  await logTo(page, 'end');
  await save(page, '24_登録しなかった内容と無効の決まり');
  await page.close();
}

// 3 回目の監査と、本物の Claude Code での確認の後に直した場面
const finish = (page, text, results = []) => emit(page, { type: 'done', ok: true, text, sessionId: SID, results, memory: { used: [], learned: [], notLearned: [] } });
async function recheckScenes(browser, env, size, save) {
  let page = await openPage(browser, env, size, { state: systemState() });
  await sendAndFinish(page);
  await send(page, 'アプリの説明を書いて');
  await ai(page, 'update_system', { system: 'y1', description: '営業の仕事をまとめる' });
  await finish(page, 'アプリの説明を書きました。');
  await sleep(700);
  await logTo(page, 'end');
  await save(page, '25_次の指示の後の帯');
  await page.close();

  page = await openPage(browser, env, size, { state: systemState() });
  await send(page, '宿泊数を追加して、受注管理とアプリの説明も書いて');
  await ai(page, 'edit_items', EDITS);
  await ai(page, 'update_design', { design: 'd2', description: '受注から請求まで' });
  await ai(page, 'update_system', { system: 'y1', description: '営業の仕事をまとめる' });
  await finish(page, '宿泊数を追加し、2 つの説明を書きました。');
  await sleep(700);
  await save(page, '26_複数の対象の帯');
  await page.close();

  page = await openPage(browser, env, size);
  await send(page, '登録画面を並べ直して');
  await ai(page, 'layout_screen', { design: 'd1', screen: '新規登録', mode: 'replace', layout: { columns: 1, rows: [[{ item: '顧客名' }], [{ item: '顧客コード' }], [{ item: '区分' }]] } });
  await finish(page, plainReply('## 変更した内容\n\n画面「新規登録」を **1 列** に並べ直しました。\n\n| 順 | 項目名 | 必須 |\n|---|---|---|\n| 1 | 顧客名 | なし |\n| 2 | 顧客コード | 必須 |\n\n- 項目と設定は、変更していません。'),
    [{ instruction: '登録画面を 1 列に並べ直す', status: 'done', statusLabel: '対応済み', note: '' }]);
  await sleep(700);
  await logTo(page, 'top');
  await save(page, '27_並べ直しと返事の表示');
  await page.close();

  page = await openPage(browser, env, size);
  await sendAndFinish(page, { used: [], learned: [], notLearned: [{ kind: 'rule', code: 'mixed_task', text: '項目「宿泊数」を追加して、区分を必須にして、これからは数値の項目には単位を付けて',
    message: '今後の決まりの前に、「〜して、」のような作業の指示がある文のため、登録しませんでした。今後の決まりだけを 1 つの文にして指示すると、登録できます。' }] });
  await logTo(page, 'end');
  await save(page, '28_作業の指示が混ざった決まり');
  await page.close();
}

async function memoryScenes(browser, env, size, save) {
  const open = async (opts) => {
    const page = await openPage(browser, env, size, opts);
    await run(page, () => window.__test__.runCommand('openAiMemory'));
    await page.waitForFunction(() => window.__test__.aiMem.data);
    await sleep(120);
    return page;
  };
  let page = await open({ words: [{ id: 'w1', from: '得意先名', to: '顧客名', origin: 'auto', createdAt: '2026-12-22T01:10:00.000Z', author: '設計 太郎', evidence: '' }] });
  await save(page, '12_AIメモリ');
  await page.click('[data-mem="add"]');
  await page.type('#aim-text', '見出しは、名詞で終える');
  await save(page, '13_AIメモリ_決まりの追加');
  await page.click('[data-mem="cancel"]');
  await page.click('#aim-list [data-mem="ask"]');
  await save(page, '14_AIメモリ_削除の確認');
  await page.click('[data-mem="ask-cancel"]');
  await page.click('[data-mem="tab"][data-tab="words"]');
  await sleep(120);
  await save(page, '15_AIメモリ_語の置き換え');
  await page.close();

  const newer = rule('m5', 'screen', '登録する画面の入力欄は、1 列に並べる');
  const older = { ...RULES[1], status: 'suspended', suspendedBy: 'm5' };
  page = await open({ memory: memoryList([newer, RULES[0], older, RULES[2]], { conflicts: [{ newer: ref(newer), older: ref(older) }] }) });
  await save(page, '16_AIメモリ_矛盾');
  await page.close();

  const many = Array.from({ length: 100 }, (_, i) => rule(`n${i}`, SCOPES[i % 5].id, i === 1 ? LONG : `架空の決まりその ${i + 1} を守る`, { createdAt: new Date(Date.UTC(2026, 11, 22) - i * 3600000).toISOString() }));
  page = await open({ memory: memoryList(many, { broken: 1, brokenFiles: [{ id: 'm-broken', file: 'm-broken.json', removable: true }] }) });
  await save(page, '17_AIメモリ_上限の100件と長い文');
  await page.close();

  page = await openPage(browser, env, size);
  await run(page, () => window.__test__.runCommand('aiConnect'));
  await sleep(150);
  await run(page, () => document.querySelector('#aic-memory').scrollIntoView({ block: 'center' }));
  await save(page, '18_AIと連携のウィンドウ');
  await page.close();
}

module.exports = async function shootAiMemory(browser, env) {
  for (const size of SIZES) {
    const save = async (page, name) => {
      const full = `段階6_${name}_${size.join('x')}`;
      await check(page, full);
      await env.shot(page, full);
    };
    await sidebarScenes(browser, env, size, save);
    await fixedScenes(browser, env, size, save);
    await recheckScenes(browser, env, size, save);
    await memoryScenes(browser, env, size, save);
  }
};
