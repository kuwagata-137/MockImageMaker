// bdm-export.js — システムのスイムレーン図を、元にする MPD（MultipurposeDiagramMaker で保存した HTML）の埋め込みに入れた HTML を作る（第 11 段階。設計書 11-3）
// 流れ: 渡す形を確かめる → 元の図の中身を取り出す（bdm-state.js）→ 元の図を読む（bdmPlan。元の位置を使うかの判定）→ 組む（bdm-compose.js）→
//       差し替える（bdm-inject.js）→ 出力した HTML を読み直して（planFromHtml）、渡した形と比べる（食い違いは warnings。始まり・終わりの読み違いなど）
// 人の「MPD に出力…」（main の IPC）と AI の export_bdm（automation-render.js）が同じ関数を使う。元のファイルは書き換えない（文字を返すだけ）。
// 業務フロー図の MPD への出力（v2.0.0 #v2-5）は、渡す形の keepOriginal・dropBoxes で、元の MPD の、工程と対応しない箱・グループ枠・補足を残す
// （業務フロー図で削除した工程の箱は dropBoxes で外す。組み方は bdm-compose.js）。読み直して比べるときは、残した箱・追加したレーン・残した矢印を外す
// Electron に触らない。node だけでテストできる
'use strict';

const { MaterialError } = require('./material-error');
const { findBdmState, extractBdmState, NOT_FOUND } = require('./bdm-state');
const { injectBdmState } = require('./bdm-inject');
const { composeBdmState, TYPE_OF_KIND } = require('./bdm-compose');
const { bdmPlan, planFromHtml } = require('./bdm-swimlane');
const { cleanText, isObject } = require('./bdm-values');

const BAD_PLAN = 'スイムレーン図の形が正しくありません。';
const NO_STEPS = 'スイムレーン図に工程がないので、MPD に出力しません。';
const KIND_NAMES = Object.freeze({ start: '始まり', task: '作業', input: 'システムへの入力', decision: '判断', doc: '書類', end: '終わり' });
const isCol = (v) => Number.isSafeInteger(v) && v >= 0;
const bad = (message = BAD_PLAN) => new MaterialError('bad_request', message);
// 見た目の欄（v1.03 段階 D・q161。MultipurposeDiagramMaker の n.color・n.stroke・n.dashed・n.fontSize・n.textAlign と、レーンの bg・hd）。
// 見た目は付け足しなので、形が違う欄は bad_request にせず、その欄だけ渡さない（アプリの SWIM_LOOK_FIX と同じ範囲）
const HEX = /^#[0-9a-fA-F]{6}$/;
const hexOf = (v) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : undefined);
const LOOK_FIX = {
  color: hexOf,
  stroke: hexOf,
  dashed: (v) => (v === true ? true : undefined),
  fontSize: (v) => (Number.isFinite(v) ? Math.max(6, Math.min(48, Math.round(v))) : undefined),
  textAlign: (v) => (v === 'left' || v === 'right' ? v : undefined),
};
function readLook(look) {
  const out = {};
  if (!isObject(look)) return out;
  for (const [k, fix] of Object.entries(LOOK_FIX)) {
    const v = fix(look[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const readLaneColor = (c) => (isObject(c) && hexOf(c.bg) && hexOf(c.hd) ? { bg: hexOf(c.bg), hd: hexOf(c.hd) } : null);
// MultipurposeDiagramMaker の本体のコードにある文字（図の中身の印がなくてもある。資料の種類の見分け〔material-kind.js〕の印の 1 つ）
const MPD_CODE_MARK = '__SWIMLANE_STATE__';

// 渡す形を確かめて、使う形にする（ページから来るので、形が違えば bad_request）。矢印は、両端の作業がない・自分への・同じ向きの 2 本目を外す
function readExportPlan(plan) {
  if (!isObject(plan) || !Array.isArray(plan.lanes) || !Array.isArray(plan.steps) || !Array.isArray(plan.edges)) throw bad();
  if (!plan.lanes.every((n) => typeof n === 'string')) throw bad();
  const keys = new Set();
  const steps = plan.steps.map((s) => {
    const ok = isObject(s) && typeof s.key === 'string' && s.key && !keys.has(s.key) && Number.isSafeInteger(s.lane) && s.lane >= 0 && s.lane < plan.lanes.length
      && isCol(s.col) && Object.hasOwn(TYPE_OF_KIND, s.kind) && typeof s.text === 'string' && (s.box == null || typeof s.box === 'string');
    if (!ok) throw bad();
    keys.add(s.key);
    return { key: s.key, lane: s.lane, col: s.col, kind: s.kind, text: s.text, box: s.box || null, look: readLook(s.look) };
  });
  if (!steps.length) throw bad(NO_STEPS);
  const pairs = new Set();
  const edges = plan.edges.filter((e) => isObject(e) && keys.has(e.from) && keys.has(e.to) && e.from !== e.to)
    .filter((e) => !pairs.has(`${e.from}\n${e.to}`) && pairs.add(`${e.from}\n${e.to}`))
    .map((e) => ({ from: e.from, to: e.to, label: typeof e.label === 'string' ? e.label : '', dashed: e.dashed === true }));
  const laneColors = plan.lanes.map((_, i) => (Array.isArray(plan.laneColors) ? readLaneColor(plan.laneColors[i]) : null));
  const input = { name: typeof plan.name === 'string' ? cleanText(plan.name) : '', lanes: plan.lanes.slice(), laneColors, steps, edges };
  if (plan.keepOriginal !== true) return input;
  // 業務フロー図の MPD への出力で、元の MPD の、工程と対応しない箱・グループ枠・補足を残すための欄（true のときだけ働く）。
  // dropBoxes は、業務フロー図で削除した工程の箱の id の並び。省ける欄なので、並びでなければ空の並びにし、並びの中の文字でない物は外す（bad_request にしない）
  return { ...input, keepOriginal: true, dropBoxes: Array.isArray(plan.dropBoxes) ? plan.dropBoxes.filter((v) => typeof v === 'string' && v) : [] };
}

// 元の図の中身。図の中身の印がない本体だけの HTML は、空の図（向きは MultipurposeDiagramMaker の既定の縦）として扱う。
// MultipurposeDiagramMaker の HTML でない（本体のコードの文字もない）・壊れているときは read_failed
function originalState(html) {
  const found = findBdmState(html);
  if (found) return found;
  if (!html.includes(MPD_CODE_MARK)) throw new MaterialError('read_failed', NOT_FOUND);
  return { diagramType: 'swimlane', orientation: 'vertical', lanes: [], nodes: [], edges: [], uid: 0 };
}

// 元の図の読み取り（元の位置を使うかの判定に使う）。読めない図の種類（ER 図など）は null（位置を使い回さない）
function readOriginal(state) {
  try {
    return bdmPlan(state);
  } catch (err) {
    if (err instanceof MaterialError && err.code === 'unsupported') return null;
    throw err;
  }
}

// 出力した HTML を読み直した案。kept（keepOriginal のときの、残した箱・追加したレーン・残した矢印の id）は、図の中身から外してから読む。
// 残した箱の分だけで食い違いを知らせないため（列の番号・始まりと終わりの見分け・役割の並び・矢印を、工程の箱と工程どうしの矢印だけで比べる）
function readBack(html, kept) {
  if (!kept) return planFromHtml(html);
  const state = extractBdmState(html);
  const without = (list, ids) => (Array.isArray(list) ? list.filter((o) => !(isObject(o) && ids.has(o.id))) : list);
  return bdmPlan({ ...state, lanes: without(state.lanes, kept.lanes), nodes: without(state.nodes, kept.nodes), edges: without(state.edges, kept.edges) });
}

const quoted = (text) => `「${cleanText(text).replace(/\s*\n\s*/g, ' ') || '（文字なし）'}」`;

// 出力した HTML を読み直した案（readBack）と、渡した形を比べる。食い違いの文の並び
function compareReadBack(read, plan, idOfKey) {
  const warnings = [];
  const roles = plan.lanes.map(cleanText); // 同じ名前の役割が 2 つあると、読み直しでは 1 つにまとまるので、食い違いとして知らせる
  if (JSON.stringify(read.roles) !== JSON.stringify(roles)) warnings.push(`MPD で読み直すと、役割の並びが「${read.roles.join('・')}」になります。`);
  const ranks = new Map([...new Set(plan.steps.map((s) => s.col))].sort((a, b) => a - b).map((c, i) => [c, i]));
  const readById = new Map(read.steps.map((s) => [s.key, s]));
  for (const s of plan.steps) {
    const r = readById.get(idOfKey.get(s.key));
    const name = `工程${quoted(s.text)}`;
    if (!r) warnings.push(`${name}は、MPD で読み直すと見つかりません。`);
    else if (r.kind !== s.kind) warnings.push(`${name}は、MPD で読み直すと種類が「${KIND_NAMES[r.kind]}」になります（モックイメージメーカーでは「${KIND_NAMES[s.kind]}」）。`);
    else if (r.role !== cleanText(plan.lanes[s.lane]) || r.col !== ranks.get(s.col) || r.text !== cleanText(s.text)) warnings.push(`${name}は、MPD で読み直すと役割・列・文字のどれかが違います。`);
  }
  const edgeKey = (from, to, label) => `${from}\n${to}\n${cleanText(label)}`;
  const want = new Set(plan.edges.map((e) => edgeKey(idOfKey.get(e.from), idOfKey.get(e.to), e.label)));
  const got = new Set(read.edges.map((e) => edgeKey(e.from, e.to, e.label)));
  const differ = [...want].filter((k) => !got.has(k)).length + [...got].filter((k) => !want.has(k)).length;
  if (differ) warnings.push(`MPD で読み直すと、矢印が ${differ} 本違います。`);
  return warnings;
}

// html: 元にする MPD の文字・plan: 渡す形 → { html（出力する文字）, warnings, counts: { lanes, steps, edges } }
// 図の中身の印がない本体だけの HTML は空の図として扱う。MultipurposeDiagramMaker の HTML でない・壊れている → read_failed、渡す形が違う・作業がない → bad_request
function exportBdmHtml(html, plan) {
  const input = readExportPlan(plan);
  const original = originalState(html);
  const { state, idOfKey, kept } = composeBdmState(original, input, readOriginal(original));
  const out = injectBdmState(html, state);
  const warnings = compareReadBack(readBack(out, kept), input, idOfKey);
  return { html: out, warnings, counts: { lanes: state.lanes.length, steps: state.nodes.length, edges: state.edges.length } };
}

module.exports = { exportBdmHtml, readExportPlan };
