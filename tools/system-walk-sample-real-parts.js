// 筋書きの見本（tools/system-walk-sample-real.js）の、画面設計・画面・項目・アイテムを、保存データの形で作る関数。
// 形は mock_v<版>.html の normalizeDesign・normalizeScreen・normalizePart が読む形（データの形の版 4）。位置と大きさは 8 ドットのマス目
'use strict';

const STAMP = '2026-12-01T00:00:00.000Z';

// ── 画面設計と画面 ──
const design = (id, name, target, look, items, screens) => ({
  id, name, target, look, bandTabs: [], description: '', createdAt: STAMP, updatedAt: STAMP, trashedAt: null, revisions: [],
  items, screens, mapPos: {}, processPos: {}, flowPos: {},
});
const screen = (id, name, parts, extra = {}) => ({
  id, name, device: 'pc', width: 1280, height: 800, showHeader: true, tablePos: 'right', itemView: 'input', parts, callouts: [], ...extra,
});
// スマホの画面
const phone = (id, name, parts) => screen(id, name, parts, { device: 'phone', width: 375, height: 667 });
// 詳細の画面（項目を値だけ表示）
const show = { itemView: 'show' };

// ── 項目（データベースの項目）──
const item = (id, name, type, props = {}) => ({ id, name, type, required: false, memo: '', props, lookup: null, link: null });
const text = (id, name) => item(id, name, 'text1');
const num = (id, name, unit = '') => item(id, name, 'number', { unit });
const choice = (id, name, type, options) => item(id, name, type, { options, initial: '' });
const status = (id, states, actions) => item(id, 'ステータス', 'status', { states, actions });
// テーブル（項目になる表）。cols は [列の id, 列の名前, 種類]。extra は rowTo など
const subtableItem = (id, name, cols, extra = {}) => item(id, name, 'table', {
  columns: cols.map(([cid, cname, type]) => ({ id: cid, name: cname, type, required: false, memo: '', props: {} })), ...extra,
});

// ── 移り先 ──
// 画面への移動先（designId が空ならこの画面設計）と、画面 ref（移り先の欄）。BACK は「前の画面に戻る」
const goTo = (screenId, designId = '') => ({ to: 'screen', designId, screenId });
const ref = (screenId, designId = '') => ({ designId, screenId });
const BACK = { to: 'back' };

// ── アイテム ──
const field = (id, it, x, y, sample = '', w = 320) => ({ id, type: it.type, itemId: it.id, x, y, w, h: 64, no: null, sample });
const button = (id, label, x, y, props = {}, w = 120) => ({
  id, type: 'button', x, y, w, h: 40, no: null, label, props: { style: 'primary', action: '', to: '', designId: '', screenId: '', url: '', ...props },
});
const cancel = (id, x, y, w = 120) => button(id, 'キャンセル', x, y, { ...BACK, style: 'normal' }, w);
const link = (id, label, x, y, props) => ({ id, type: 'link', x, y, w: 200, h: 24, no: null, label, props: { to: '', designId: '', screenId: '', url: '', ...props } });
const search = (id, x, y) => ({ id, type: 'search', x, y, w: 320, h: 40, no: null, label: '', props: { items: [], button: true } });
const desc = (id, label, x, y, w = 800) => ({ id, type: 'desc', x, y, w, h: 48, no: null, label, props: {} });
const graph = (id, label, x, y, w, h, props) => ({ id, type: 'graph', x, y, w, h, no: null, label, props });
const tree = (id, x, y, lines, current, lineTargets) => ({ id, type: 'tree', x, y, w: 240, h: 200, no: null, label: '', props: { lines, current, folder: true, lineTargets } });
const tabs = (id, x, y, names, current, tabTargets) => ({ id, type: 'tabs', x, y, w: 640, h: 40, no: null, label: '', props: { tabs: names, current, tabTargets } });
// タイル。lines は 1 行に「題名, 説明」、tileTargets はタイルと同じ順の移り先（移り先のないタイルは null）
const tiles = (id, x, y, lines, tileTargets) => ({ id, type: 'tileMenu', x, y, w: 1216, h: 160, no: null, label: '', props: { tiles: lines, tileTargets } });
const steps = (id, itemId, current, x, y) => ({ id, type: 'steps', itemId, x, y, w: 880, h: 40, no: null, view: { current } });
const badge = (id, itemId, current, x, y) => ({ id, type: 'status', itemId, x, y, w: 200, h: 32, no: null, view: { current, showWord: true } });
// 表の見本の行（3 行）。cols は [列の id, 項目, サンプル値 3 つ]
const tableView = (cols) => ({ rows: 3, samples: Object.fromEntries(cols.map(([cid, , s]) => [cid, s])), widths: {} });
const colRefs = (cols) => cols.map(([cid, it]) => ({ id: cid, ref: { itemId: it.id, name: it.name } }));
// レコード一覧。extra は props に追加する欄（rowTo など）
const records = (id, label, cols, x, y, w = 1232, extra = {}) => ({
  id, type: 'table', tableKind: 'records', x, y, w, h: 168, no: null, label, props: { columns: colRefs(cols), ...extra }, view: tableView(cols),
});
// 関連レコード一覧（db は関連先の画面設計）
const related = (id, label, db, cols, x, y, w = 800) => ({
  id, type: 'table', tableKind: 'related', x, y, w, h: 168, no: null, label, props: { columns: colRefs(cols), db }, view: tableView(cols),
});
// テーブル（項目 it を指す表）。cols は [列の id, サンプル値 3 つ]
const subtable = (id, it, cols, x, y, w = 640) => ({
  id, type: 'table', tableKind: 'subtable', itemId: it.id, x, y, w, h: 168, no: null, view: tableView(cols.map(([cid, s]) => [cid, null, s])),
});

module.exports = {
  STAMP, design, screen, phone, show, text, num, choice, status, subtableItem, goTo, ref, BACK,
  field, button, cancel, link, search, desc, graph, tree, tabs, tiles, steps, badge, records, related, subtable,
};
