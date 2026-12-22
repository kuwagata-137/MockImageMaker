'use strict';
// アプリ・システム・業務フロー図・最初の画面にある、押せる物と入力欄の採取（v2.2.0 段階 5。other-screens-frame.test.js が使う）。
// 場面（画面・左の入口・選んでいるもの）ごとに、data-* の組を文字にして集める。id のように毎回変わる値は * にそろえる。
// 見本 fixtures/other-screens-v2.1.0.json は、v2.1.0 の HTML から同じ処理で作った:
//   git show aa64e23:mock_v2.1.0.html > <一時ファイル>
//   node test/other-screens-controls.js <一時ファイル>
// 見本データ fixtures/other-screens-state.json は架空の業務（出張管理・支払管理）。rel は最初の画面・アプリ・システム、biz は業務フロー図に使う

const fs = require('fs');
const path = require('path');
const { bootApp } = require('./harness');

const KEY = 'mockimagemaker.v1';
const FIXTURES = path.join(__dirname, 'fixtures');
const STATE_FILE = path.join(FIXTURES, 'other-screens-state.json');
const EXPECTED_FILE = path.join(FIXTURES, 'other-screens-v2.1.0.json');
const APP_PANELS = ['overview', 'roles', 'swimlane', 'appflow', 'appmap', 'materials', 'notes', 'history'];
const no = async () => ({ ok: false, canceled: true });
const stubs = () => ({
  exportAPI: { saveHtml: no, savePdf: no, savePng: no, openHtml: no },
  materialsAPI: { available: true, pick: no, addDropped: no, read: no, bdmPlan: no, bdmExport: no, sweep: async () => ({ ok: true }), removeSystem: async () => ({ ok: true }) },
});

// 毎回変わる値（作った時の id）は * にそろえる
const fixed = (v) => v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '*');
// 押せる物（data-action があるもの・ボタン）と入力欄を、「種類 data-名前=値 …」の文字で集める。縮小画像と図の画面設計の中は除く
function controlsOf(doc) {
  const out = new Set();
  doc.querySelectorAll('#app [data-action], #app button, #app input, #app select, #app textarea').forEach((el) => {
    if (el.closest('.thumb, .screen, .rel-walk-thumb')) return;
    const data = Object.entries(el.dataset).map(([k, v]) => `${k}=${fixed(v)}`).sort().join(' ');
    out.add(data || `#${el.id}`);
  });
  return [...out].sort();
}

// 場面の名前 → その場面にする関数。戻り値の配列の順に、同じ状態から 1 つずつ開く
function appScenes(T, id, { panels, tabs = [] }) {
  const w = () => T.findSwim(T.store.state, id).swimlane;
  const open = (panel) => T.openSystem(id, { panel });
  const doc = T.document;
  const press = (sel) => { const el = doc.querySelector(sel); if (el) el.click(); };
  const swim = [
    ['工程を選んだ時', () => T.selectStep(w().steps[1].id)],
    ['矢印を選んだ時', () => T.selectEdge(w().edges[1].id)],
    ['工程を 2 つ以上選んだ時', () => T.runCommand('selectAll')],
    ['グループの工程を選んだ時', () => { T.actions.groupSteps(id, w().steps.slice(0, 2).map((s) => s.id)); T.selectStep(w().steps[0].id); }],
    ['グループ枠を選んだ時', () => { const f = T.actions.addFrame(id, { x: 200, y: 10, w: 300, h: 120 }, '申請'); T.ui.frameSel = f; T.renderSystem(); }],
    ['接続モード', () => T.setSwimMode('connect')],
    ['手のひらツール', () => T.setSwimMode('hand')],
  ].map(([name, run]) => [`図・${name}`, () => { open('swimlane'); run(); }]);
  return [
    ...panels.map((p) => [`入口 ${p}`, () => open(p)]),
    ...tabs.map((k) => [`設計ノート・タブ ${k}`, () => { open('notes'); press(`#sys-view [data-action="sys-note-tab"][data-stage="${k}"]`); }]),
    ...swim,
    ['画面設計を追加するメニュー', () => { open('overview'); press('#sys-list [data-action="sys-add-menu"]'); }],
    ['画面設計のメニュー', () => { open('overview'); press('#sys-list [data-action="sys-design-menu"]'); }],
    ['出力のメニュー', () => { open('overview'); press('#toolbar [data-action="export"]'); }],
    ['段階の進捗のメニュー', () => { open('notes'); press('#sys-view [data-action="sys-note-stage-menu"]'); }],
  ];
}
function homeScenes(T, sys) {
  const doc = T.document;
  const press = (sel) => { const el = doc.querySelector(sel); if (el) el.click(); };
  const home = () => { T.goHome(); if (T.ui.homeMap) press('[data-action="home-cards"]'); press(`.sys-item[data-group="${sys}"]`); };
  return [
    ['一覧', home],
    ['アプリ未登録', () => { home(); press('.sys-item[data-group^="lone:"]'); }],
    ['関連図', () => { home(); press('[data-action="home-map"]'); }],
    ['画面設計のメニュー', () => { home(); press('#home-cards [data-action="card-menu"]'); }],
    ['アプリのメニュー', () => { home(); press('.sys-head [data-action="sys-menu"]'); }],
    ['画面設計を追加するメニュー', () => { home(); press('.sys-head [data-action="sys-add-menu"]'); }],
    ['追加・取り込みのメニュー', () => { home(); press('[data-action="home-add-menu"]'); }], // v2.2.0 で、上の帯の 1 つのメニューにまとめた
    ['ごみ箱', () => { home(); T.actions.trashDesign(T.designsOfSystem(T.store.state, T.findSystem(T.store.state, sys))[0].id); press('#home-trash [data-action="toggle-trash"]'); }],
  ];
}

// 全部の場面を開いて、{ 画面: { 場面: [押せる物と入力欄] } } を返す。html を渡すと、アプリの HTML の代わりに使う（見本を作る時）
async function collectControls(html = null) {
  const states = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  const run = async (state, scenesOf) => {
    const app = bootApp({ html, localStorage: { [KEY]: JSON.stringify(state) }, ...stubs() });
    const T = await app.api();
    T.document = app.document;
    const out = {};
    for (const [name, go] of scenesOf(T)) { go(); out[name] = controlsOf(app.document); }
    app.close();
    return out;
  };
  const trip = states.rel.systems.find((y) => y.name === '出張管理').id;
  const tabs = ['read', 'flow', 'items', 'screens', 'docs'];
  return {
    最初の画面: await run(states.rel, (T) => homeScenes(T, trip)),
    最初の画面と業務フロー図: await run(states.biz, (T) => [['一覧', () => T.goHome()]]),
    アプリの画面: await run(states.rel, (T) => appScenes(T, trip, { panels: APP_PANELS, tabs })),
    システムの画面: await run(states.rel, (T) => appScenes(T, 'rel:kintone', { panels: ['overview', 'swimlane', 'walk', 'history'] })),
    業務フロー図の画面: await run(states.biz, (T) => appScenes(T, states.biz.bizFlows[0].id, { panels: ['overview', 'roles', 'swimlane', 'source', 'history'] })),
  };
}

module.exports = { collectControls, controlsOf, EXPECTED_FILE, STATE_FILE, APP_PANELS };

if (require.main === module && process.argv[2]) {
  collectControls(fs.readFileSync(process.argv[2], 'utf8')).then((r) => {
    fs.writeFileSync(EXPECTED_FILE, JSON.stringify(r, null, 1) + '\n');
    Object.entries(r).forEach(([k, v]) => Object.entries(v).forEach(([s, l]) => console.log(k, s, l.length)));
  });
}
