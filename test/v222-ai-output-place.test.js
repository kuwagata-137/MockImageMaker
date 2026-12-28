'use strict';
// AI の出力のフォルダ分け（v2.2.2）の試験の、ページの側。AI の窓口が、フォルダ名の元になる名前 place と出力元 source（id と種類）を main に渡す。
// フォルダの場所は渡さない（決めるのは main。test/v222-ai-output-files.test.js）。見本は架空の業務だけを使う。

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootApp } = require('./harness');

const OLD = '2026-10-01T00:00:00.000Z';
const plain = (v) => JSON.parse(JSON.stringify(v));
const screen = (id, name) => ({ id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', parts: [], callouts: [] });
const design = (id, name, target) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, revisions: [], items: [],
  screens: [screen(`s1-${id}`, '一覧'), screen(`s2-${id}`, '詳細')], mapPos: {}, processPos: {}, flowPos: {},
});
const app = (id, name, target, designIds, extra = {}) => ({
  id, name, target, description: '', createdAt: OLD, updatedAt: OLD, trashedAt: null, designIds, roles: [], swimlane: { steps: [], edges: [] }, materials: [], notes: {}, revisions: [], ...extra,
});
const STATE = {
  schemaVersion: 4, settings: { customTargets: ['試作システム'], mapPos: {} },
  designs: [design('d1', '顧客', 'kintone'), design('d2', '訪問メモ', 'kintone'), design('d3', '../外', ''), design('d4', '試作の画面', '試作システム')],
  systems: [
    app('y0', '古いアプリ', 'kintone', ['d1', 'd2'], { trashedAt: OLD }),
    app('y1', '営業アプリ', 'salesforce', ['d1']), app('y2', '訪問アプリ', 'kintone', ['d1']),
  ],
};
async function boot() {
  const page = bootApp({ localStorage: { 'mockimagemaker.v1': JSON.stringify(plain(STATE)) } });
  const api = await page.api();
  const render = async (tool, args) => {
    const r = await api.aiDispatch(tool, args, { session: 's-1', client: 'claude-code' });
    assert.equal(r.ok, true, JSON.stringify(r.error));
    return plain(r.render);
  };
  return { page, render };
}

test('export_design: 画面設計を入れているアプリ（ごみ箱を除く最初のアプリ）と、アプリのシステムの名前を渡す。どのアプリにも入っていない時の app は null', async () => {
  const { page, render } = await boot();
  const pdf = await render('export_design', { design: 'd1', format: 'pdf' });
  assert.deepEqual([pdf.place, pdf.source], [{ system: 'Salesforce', app: '営業アプリ' }, { kind: 'design', id: 'd1', output: 'pdf' }]);
  const html = await render('export_design', { design: 'd2', format: 'html' });
  assert.deepEqual([html.place, html.source], [{ system: 'kintone', app: null }, { kind: 'design', id: 'd2', output: 'html' }]);
  const png = await render('export_design', { design: 'd3', format: 'png' });
  assert.deepEqual([png.place, png.source.output, png.files.map((f) => f.part)], [{ system: 'システムなし', app: null }, 'png', ['s1-d3', 's2-d3']]);
  page.close();
});

test('export_system_doc はアプリ、export_walkthrough はシステムを出力元にする', async () => {
  const { page, render } = await boot();
  const doc = await render('export_system_doc', { system: 'y2' });
  assert.deepEqual([doc.place, doc.source], [{ system: 'kintone', app: '訪問アプリ' }, { kind: 'app', id: 'y2', output: 'pdf' }]);
  const walk = await render('export_walkthrough', { target: 'kintone' });
  assert.deepEqual([walk.place, walk.source], [{ system: 'kintone', app: null }, { kind: 'target', id: 'kintone', output: 'walkthrough' }]);
  const proto = await render('export_walkthrough', { target: '試作システム' });
  assert.deepEqual(proto.source.id, '試作システム');
  page.close();
});

test('AI のツールの説明と手引きに、フォルダの分け方と「旧版」が書いてある', () => {
  const { TOOLS } = require('../mcp-tools');
  const { GUIDES } = require('../mcp-guide');
  const words = Object.fromEntries(TOOLS.map((x) => [x.name, x.description]));
  for (const name of ['export_design', 'export_system_doc', 'export_bdm', 'export_walkthrough']) {
    assert.match(words[name], /「<システムの名前>_/, name);
    assert.match(words[name], /「旧版」へ日時付きの名前で移す/, name);
  }
  assert.match(words.export_walkthrough, /_システム全体」/);
  assert.match(words.export_design, /_アプリ未登録」/);
  assert.match(GUIDES.rules.text, /「旧版」へ日時付きの名前で移します/);
});
