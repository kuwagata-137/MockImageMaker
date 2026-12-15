'use strict';
// v2.1.0 段階 6（v2.1.0_開発計画.md の 11 章）: 通しの動作確認。
// 見本の kintone と Salesforce のシステムで、ホーム画面から、画面に表示されている押せる所（data-wgo・移動先のあるアイテム・レコード一覧の行）を
// 順に全部押して、たどれる場所を全部回る。回った後に、画面一覧の判定（walkReach）で「たどり着ける」画面を、全部表示できたかを確かめる。
// 押すと何も起きない所がないこと（移るか、帯の下の通知が表示される）も確かめる。操作確認用 HTML でも同じ。
// 見本は架空の業務（顧客管理・案件管理・取引先・商談など）だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const plain = (v) => JSON.parse(JSON.stringify(v));
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));

const APPS = [['営業管理', 'kintone'], ['総務', 'kintone'], ['営業', 'Salesforce'], ['サポート', 'Salesforce']];
// 一覧・詳細・追加の 3 画面（一覧にはレコード一覧と［新規登録］、詳細には［編集］なし）。go は一覧に置くほかの画面設計へのボタン
const DESIGNS = [
  { name: '顧客管理', target: 'kintone', app: '営業管理', cols: ['顧客名', '担当者', '電話番号'], go: [['案件を見る', '案件管理']] },
  { name: '案件管理', target: 'kintone', app: '営業管理', cols: ['案件名', '顧客名', '金額'] },
  { name: '備品貸出', target: 'kintone', app: '総務', cols: ['備品名', '借りた人', '返す日'] },
  { name: '会議室予約', target: 'kintone', app: null, cols: ['会議室', '日時', '予約した人'] },
  { name: '取引先', target: 'Salesforce', app: '営業', cols: ['取引先名', '電話', '取引先 所有者'], go: [['商談を見る', '商談']] },
  { name: '商談', target: 'Salesforce', app: '営業', cols: ['商談名', '取引先名', 'フェーズ'] },
  { name: 'ケース', target: 'Salesforce', app: 'サポート', cols: ['ケース番号', '件名', '状況'] },
];

async function boot(t) {
  const app = bootApp();
  const api = await app.api();
  t.after(() => app.close());
  const call = async (tool, args) => {
    const r = plain(await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' }));
    assert.equal(r.ok, true, `${tool}: ${JSON.stringify(r.error)}`);
    return r.result;
  };
  for (const [name, target] of APPS) await call('create_system', { name, target });
  for (const d of DESIGNS) {
    await call('create_design', { name: d.name, target: d.target, ...(d.app ? { system: d.app } : {}) });
    await call('edit_screen', { design: d.name, ops: [{ op: 'update', screen: '画面 1', name: `${d.name}の一覧` }] });
    await call('add_screen', { design: d.name, name: `${d.name}の詳細` });
    await call('add_screen', { design: d.name, name: `${d.name}の新規登録` });
    await call('edit_items', { design: d.name, ops: d.cols.map((name) => ({ op: 'add', name, type: 'text1' })) });
  }
  for (const d of DESIGNS) {
    const buttons = [{ type: 'button', label: '新規登録', style: 'primary', to: `${d.name}の新規登録` }]
      .concat((d.go || []).map(([label, design]) => ({ type: 'button', label, to: { design, screen: `${design}の一覧` } })));
    await call('layout_screen', { design: d.name, screen: `${d.name}の一覧`, layout: { columns: 2, rows: [
      [{ type: 'table', label: `${d.name}の一覧`, tableKind: 'records', rows: 3, span: 2, props: { columns: d.cols } }],
      { align: 'right', parts: buttons },
    ] } });
    await call('layout_screen', { design: d.name, screen: `${d.name}の詳細`, layout: { columns: 2, rows: [
      [{ item: d.cols[0] }, { item: d.cols[1] }],
      { align: 'right', parts: [{ type: 'link', label: '一覧に戻る', to: `${d.name}の一覧` }] },
    ] } });
    await call('layout_screen', { design: d.name, screen: `${d.name}の新規登録`, layout: { columns: 2, rows: [
      [{ item: d.cols[0] }, { item: d.cols[1] }],
      { align: 'right', parts: [{ type: 'button', label: '保存', style: 'primary', to: `${d.name}の詳細` }] },
    ] } });
  }
  return { app, api };
}

// 今の場所で押せる所の数と、i 番目を押す
const goes = (a) => [...a.document.querySelectorAll('#wk-stage [data-wgo], #wk-stage .part.wk-go')];
const msgOf = (a) => { const m = a.document.querySelector('#wk-msg'); return m && !m.hidden ? m.textContent : ''; };

// ホーム画面から、押せる所を全部押してたどる（幅優先）。戻るには、始めからの道順を押し直す代わりに walkGoTo で場所へ直接移る
function clickThrough(a, api) {
  const key = (at) => JSON.stringify(at);
  const start = api.walkAtOf();
  const seenAt = new Set([key(start)]);
  const queue = [start];
  const silent = [];
  let pressed = 0;
  while (queue.length) {
    const at = queue.shift();
    const n = (() => { api.walkGoTo(at); return goes(a).length; })();
    // el を押して、移った先を覚える。移らず（同じ場所へ移った時は戻る先が 1 つ増える）、通知も表示されず、開いた窓もない時は「何も起きない」
    const pressOne = (el) => {
      const before = key(api.walkAtOf());
      const trail = api.walkState().trail.length;
      const label = (el.textContent || el.dataset.wgo || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      const fit = a.document.querySelector('#wk-stage .wk-fit');
      click(el);
      pressed += 1;
      const after = api.walkAtOf();
      // 戻る先の数が変わった時（［キャンセル］で戻った時）と、今の場所を描き直した時（今の場所と同じ場所へ移る所。戻る先は積まない。検査の B1）も移った
      const moved = key(after) !== before || api.walkState().trail.length !== trail || a.document.querySelector('#wk-stage .wk-fit') !== fit;
      // 開いた窓: Salesforce のクイックビュー（.wsf-quick）と「さらに表示」のメニュー（.wsf-more-menu）・kintone のサイドメニュー（.wkk-menu）・閉じる印のある窓
      const opened = '#wk-stage .wsf-quick, #wk-stage .wsf-more-menu, #wk-stage .wkk-menu, #wk-stage [data-wgo="close"]';
      if (!moved && !msgOf(a) && !a.document.querySelector(opened)) silent.push(`${before} の「${label}」`);
      if (!seenAt.has(key(after))) { seenAt.add(key(after)); queue.push(after); }
    };
    const quickItems = () => [...a.document.querySelectorAll('#wk-stage .wsf-quick [data-wgo], #wk-stage .wsf-more-menu [data-wgo]')];
    for (let i = 0; i < n; i++) {
      api.walkGoTo(at);
      const el = goes(a)[i];
      if (!el) continue;
      pressOne(el);
      // 開いたクイックビュー（Salesforce の 3×3 の点）と「さらに表示」のメニューの中も押す。アプリの切り替えは、3×3 の点 → アプリの行の 2 回で行う（v2.1.0 の受入修正）
      const m = quickItems().length;
      for (let j = 0; j < m; j++) {
        api.walkGoTo(at);
        click(goes(a)[i]);
        const q = quickItems()[j];
        if (q) pressOne(q);
      }
    }
  }
  return { visited: [...seenAt].map((k) => JSON.parse(k)), pressed, silent };
}

for (const target of ['kintone', 'salesforce']) {
  test(`通しの動作確認（${target}）: ホーム画面から押すだけで、たどり着ける画面を全部表示できる。押して何も起きない所がない`, async (t) => {
    const { app: a, api } = await boot(t);
    api.startSystemWalk(target);
    const { visited, pressed, silent } = clickThrough(a, api);
    const scope = api.walkScope(api.store.state, target);
    const reach = api.walkReach(scope);
    const shown = new Set(visited.filter((at) => at.designId).map((at) => api.walkScreenKey(at.designId, at.screenId)));
    const missing = [...reach].filter((k) => !shown.has(k));
    assert.deepEqual(missing, [], 'たどり着ける画面のうち、押して表示できなかった画面');
    const all = scope.designs.flatMap((d) => d.screens.map((s) => api.walkScreenKey(d.id, s.id)));
    assert.deepEqual(plain(all.filter((k) => !reach.has(k))), [], '見本では、全部の画面がたどり着ける（一覧・詳細〔行〕・新規登録〔ボタン〕）');
    assert.ok(pressed > all.length, `押した数 ${pressed}`);
    assert.deepEqual(silent, [], '押して何も起きない所');
  });
}

// 操作確認用 HTML（ベンダーに渡すファイル）でも、同じようにたどる
for (const target of ['kintone', 'salesforce']) {
  test(`通しの動作確認（${target} の操作確認用 HTML）: 開いたホーム画面から押すだけで、たどり着ける画面を全部表示できる。押して何も起きない所がない`, async (t) => {
    const { api } = await boot(t);
    const v = bootApp({ html: api.buildWalkHtml(api.store.state, target), url: `https://localhost/vendor/${target}_操作確認.html` });
    t.after(() => v.close());
    const api2 = await v.api();
    assert.equal(api2.isWalkOnly(), true);
    const { visited, silent } = clickThrough(v, api2);
    const scope = api2.walkScope(api2.store.state, target);
    const reach = api2.walkReach(scope);
    const shown = new Set(visited.filter((at) => at.designId).map((at) => api2.walkScreenKey(at.designId, at.screenId)));
    assert.deepEqual(plain([...reach].filter((k) => !shown.has(k))), [], 'たどり着ける画面のうち、押して表示できなかった画面');
    assert.equal(reach.size, scope.designs.reduce((n, d) => n + d.screens.length, 0), '見本では、全部の画面がたどり着ける');
    assert.deepEqual(silent, [], '押して何も起きない所');
  });
}
