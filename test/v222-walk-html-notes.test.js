'use strict';
// v2.2.2 の K5: 操作確認用 HTML に、画面に表示されない説明・メモ・吹き出しと、作る人だけが使う記録（改訂履歴・設計ノート・資料など）が残らないこと。
// 欄ごとに違う目印の文字を入れ、出力した HTML の文字列全体を検索する。見本は架空の業務（備品の貸出）

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const AT = '2026-12-01T00:00:00.000Z';
const part = (id, type, extra) => ({ id, type, x: 40, y: 60, w: 200, h: 40, no: 1, ...extra });

// 操作確認用 HTML に入れない文字（目印 → 入れた欄）
const HIDDEN = {
  'かくし画面設計の説明': '画面設計の説明', 'かくし項目のメモ': '項目のメモ', 'かくし列のメモ': 'テーブルの列のメモ', 'かくしボタンのメモ': 'アイテムのメモ',
  'かくし残った項目のメモ': '項目を削除した後に残ったアイテムのメモ', 'かくし残った列のメモ': '項目を削除した後に残ったテーブルの列のメモ', 'かくし吹き出し': '吹き出し',
  'かくし改訂内容': '改訂履歴の改訂内容', 'かくし写しの説明': '改訂履歴の写し', 'かくしアプリの説明': 'アプリの説明', 'かくし役割のメモ': '役割のメモ',
  'かくし工程': 'スイムレーン図の工程', 'かくし資料': '資料の名前', 'かくし資料のメモ': '資料のメモ', 'かくし読み取り': '設計ノートの読み取ったこと',
  'かくし決定': '設計ノートの決めたこと', 'かくし質問': '設計ノートのまだ決まっていないこと', 'かくしノートのメモ': '設計ノートのメモ', 'かくしアプリの履歴': 'アプリの履歴',
  'かくしシステムの説明': 'システムの説明', 'かくし相関図の工程': 'アプリ相関図の工程', 'かくし業務フロー': '業務フロー図',
  'かくしごみ箱の画面設計': 'ごみ箱の画面設計', 'かくしほかのシステム': 'ほかのシステムの画面設計',
};
const SHOWN = ['備品の貸出', '貸出の登録', '備品の名前', '数量の列', '貸出を登録するボタン', '残った項目'];

function sampleState() {
  const design = (id, name, extra = {}) => ({
    id, name, target: 'kintone', look: 'kintone', description: '', createdAt: AT, updatedAt: AT, items: [],
    screens: [{ id: `s-${id}`, name: '一覧', device: 'pc', parts: [], callouts: [] }], revisions: [], ...extra,
  });
  const step = (id, text) => ({ id, roleId: 'l-1', col: 0, kind: 'task', text, memo: text, ref: {} });
  const swim = (id, text) => ({ steps: [step(id, text)], edges: [] });
  const rent = design('d-rent', '備品の貸出', {
    description: 'かくし画面設計の説明',
    items: [
      { id: 'i-name', name: '備品の名前', type: 'text1', memo: 'かくし項目のメモ', props: {} },
      { id: 'i-tbl', name: '明細', type: 'table', memo: '', props: { columns: [{ id: 'c-1', name: '数量の列', type: 'number', memo: 'かくし列のメモ', props: {} }] } },
    ],
    screens: [{
      id: 's-rent', name: '貸出の登録', device: 'pc',
      parts: [
        part('p-name', 'text1', { itemId: 'i-name' }),
        part('p-tbl', 'table', { itemId: 'i-tbl', tableKind: 'subtable', y: 120, w: 600, h: 200 }),
        part('p-btn', 'button', { label: '貸出を登録するボタン', memo: 'かくしボタンのメモ', y: 360, props: {} }),
        part('p-old', 'text1', { itemId: 'i-gone', label: '残った項目', memo: 'かくし残った項目のメモ', y: 420, props: {} }),
        part('p-oldtbl', 'table', { itemId: 'i-gone2', tableKind: 'subtable', label: '残った明細', y: 480, w: 600, h: 200,
          props: { columns: [{ id: 'c-2', name: '残った列', type: 'text1', memo: 'かくし残った列のメモ', props: {} }] } }),
      ],
      callouts: [{ id: 'k-1', x: 300, y: 60, w: 200, h: 80, text: 'かくし吹き出し', color: 'yellow', target: 'p-name', tip: 'dot' }],
    }],
  });
  rent.revisions = [{ id: 'r-1', kind: 'version', no: 1, date: AT, note: 'かくし改訂内容', snapshot: { ...rent, description: 'かくし写しの説明', revisions: undefined } }];
  return {
    schemaVersion: 4,
    settings: { customTargets: [], mapPos: {}, targets: { kintone: { description: 'かくしシステムの説明', lanes: [], swimlane: { steps: [{ ...step('w-r', 'かくし相関図の工程'), roleId: 'y-1' }], edges: [] } } } },
    systems: [{
      id: 'y-1', name: '備品管理', description: 'かくしアプリの説明', target: 'kintone', createdAt: AT, updatedAt: AT, designIds: ['d-rent'],
      roles: [{ id: 'l-1', name: '貸出の係', memo: 'かくし役割のメモ' }], swimlane: swim('w-1', 'かくし工程'),
      materials: [{ id: 'm-1', name: 'かくし資料.pdf', kind: 'pdf', size: 1, addedAt: AT, memo: 'かくし資料のメモ', file: 'm-1.pdf' }],
      notes: { findings: 'かくし読み取り', memo: 'かくしノートのメモ', decisions: [{ id: 'nd-1', date: AT, stage: 'read', text: 'かくし決定', reason: '' }],
        questions: [{ id: 'nq-1', date: AT, stage: 'read', text: 'かくし質問', answer: '' }] },
      revisions: [{ id: 'r-2', kind: 'ai', date: AT, note: 'かくしアプリの履歴', snapshot: null }],
    }],
    designs: [rent, design('d-trash', 'かくしごみ箱の画面設計', { trashedAt: AT }), design('d-other', 'かくしほかのシステム', { target: 'salesforce', look: 'salesforce' })],
    bizFlows: [{ id: 'bf-1', name: 'かくし業務フロー', description: '', createdAt: AT, updatedAt: AT, roles: [{ id: 'l-1', name: '係', memo: '' }], swimlane: swim('w-b', 'かくし業務フロー'), revisions: [] }],
  };
}
async function boot(t, opts = {}) {
  const a = bootApp({ localStorage: { [KEY]: JSON.stringify(sampleState()) }, ...opts });
  t.after(() => a.close());
  return { a, api: await a.api() };
}

test('操作確認用 HTML: 説明・メモ・吹き出しと、改訂履歴・設計ノート・資料などの記録が、HTML の文字列のどこにも残らない', async (t) => {
  const { api } = await boot(t);
  const before = JSON.stringify(api.store.state);
  Object.entries(HIDDEN).forEach(([mark, field]) => assert.ok(before.includes(mark), `見本の保存データに「${field}」がある`));
  const html = api.buildWalkHtml(api.store.state, 'kintone');
  const left = Object.entries(HIDDEN).filter(([mark]) => html.includes(mark)).map(([, field]) => field);
  assert.deepEqual(left, [], '操作確認用 HTML に残った欄');
  SHOWN.forEach((s) => assert.ok(html.includes(s), `画面に表示する「${s}」は入る`));
  assert.equal(JSON.stringify(api.store.state), before, '元の保存データは変わらない');
});

test('操作確認用 HTML: 説明・メモ・吹き出しを外しても、開いて画面を表示できる', async (t) => {
  const { api } = await boot(t);
  const v = bootApp({ html: api.buildWalkHtml(api.store.state, 'kintone'), url: 'https://localhost/vendor/kintone_操作確認.html' });
  t.after(() => v.close());
  const api2 = await v.api();
  const [d] = api2.store.state.designs;
  assert.equal(d.description, '');
  assert.deepEqual([d.items.length, d.screens[0].parts.length, d.screens[0].callouts.length], [2, 5, 0]);
  assert.ok(v.document.querySelector('#walk-root'));
});

test('編集用の HTML: 画面設計の説明・メモ・吹き出しは、今までどおり入る', async (t) => {
  const { api } = await boot(t);
  const html = api.buildStandaloneHtml(api.store.state.designs[0], api.store.state);
  ['かくし画面設計の説明', 'かくし項目のメモ', 'かくし列のメモ', 'かくしボタンのメモ', 'かくし残った項目のメモ', 'かくし残った列のメモ', 'かくし吹き出し', 'かくし改訂内容']
    .forEach((s) => assert.ok(html.includes(s), HIDDEN[s]));
});

test('入る内容の案内: 操作確認の画面には入らないこと、画面設計の出力の HTML には入ることを書く', async (t) => {
  const { a, api } = await boot(t, { exportAPI: { savePdf: async () => ({ ok: false, canceled: true }) } });
  const text = (sel) => a.document.querySelector(sel).textContent.replace(/\s+/g, ' ');
  api.openSystem('rel:kintone', { panel: 'walk' });
  assert.match(text('#sys-view'), /操作確認用 HTML には、操作確認の画面に表示する内容だけが入ります。画面設計の説明、メモ、吹き出し、改訂履歴、ボタンの「押したとき」に書いた内容、画面に表示しない項目の名前は入りません。/);
  const done = api.openExportDialog('d-rent');
  assert.match(text('.modal [data-xbox="html"]'), /画面設計の説明、項目のメモ、吹き出し、改訂履歴の改訂内容も入ります。/);
  a.document.querySelector('.modal [data-dlg="cancel"]').click();
  await done;
});
