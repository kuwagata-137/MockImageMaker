// 操作確認用 HTML の巡回の結果の集計（tools/walk-crawl-engine.js の巡回の生データから、外れの一覧を作る）。
// 1 つの処理で巡回した時は生データ 1 つ、複数の処理で同時に巡回した時（tools/walk-crawl-parallel.js）は、処理ごとの生データを集計する（2026-12-21）
'use strict';

// 先に入れた方を残す（同じ外れを、複数の場所・処理で見つけた時）
const recordInto = (map, entries) => entries.forEach(([k, v]) => { if (!map.has(k)) map.set(k, v); });

// 分岐の欠けを入れる（同じ画面・押した所・値を選ぶ所の欠けは、移動先のない値をまとめる）
function gapInto(map, k, v) {
  if (!map.has(k)) { map.set(k, { ...v, values: [...v.values] }); return; }
  const have = map.get(k).values;
  v.values.forEach((x) => { if (!have.includes(x)) have.push(x); });
}

// 表の行・列ボタンの結果（直接移ったか・進む条件のウィンドウになった行）を、処理ごとに集計する
function resInto(map, entries) {
  entries.forEach(([k, r]) => {
    const have = map.get(k);
    if (!have) { map.set(k, { ...r, dialog: [...r.dialog] }); return; }
    have.moved = have.moved || r.moved;
    have.dialog.push(...r.dialog);
  });
}

// raws: 巡回の生データの並び（engine の raw()）。only: 範囲を絞った時の指定（結果にそのまま入れる）
function finalizeRaw(raws, only = null) {
  const dead = new Map();
  const outOfScope = new Map();
  const notices = new Map();
  const gaps = new Map();
  const rowRes = new Map();
  const colRes = new Map();
  raws.forEach((r) => {
    recordInto(dead, r.deadEnds);
    recordInto(outOfScope, r.outOfScope);
    recordInto(notices, r.notices);
    r.branchGaps.forEach(([k, v]) => gapInto(gaps, k, v));
    resInto(rowRes, r.rowRes);
    resInto(colRes, r.colRes);
  });
  // 移らなかったツリーの行は、値を選ぶツリー（値でボタンの行き先が変わるツリー）でなければ、押しても移らない所
  const drivers = new Set(raws.flatMap((r) => r.drivers));
  raws.flatMap((r) => r.pendingTree).forEach((x) => {
    if (drivers.has(`${x.where}|ツリー`)) return;
    const map = x.entry.map === 'outOfScope' ? outOfScope : dead;
    if (!map.has(x.entry.k)) map.set(x.entry.k, x.entry.v);
  });
  rowRes.forEach((r, k) => { if (r.moved && r.dialog.length) gapInto(gaps, k, { screen: r.screen, press: `表「${r.table}」の行`, picker: '行の値', values: [...new Set(r.dialog)] }); });
  colRes.forEach((r, k) => { if (r.moved && r.dialog.length) gapInto(gaps, k, { screen: r.screen, press: `表「${r.table}」の列ボタン「${r.label}」`, picker: '行の値', values: [...new Set(r.dialog)] }); });
  const reached = new Set(raws.flatMap((r) => r.reached));
  const visited = new Set(raws.flatMap((r) => r.visited));
  const all = raws[0].all;
  return {
    target: raws[0].target,
    ...(only ? { only } : {}),
    screens: { reached: all.filter((x) => reached.has(x.k)).length, total: all.length },
    unreachable: all.filter((x) => !reached.has(x.k)).map((x) => x.name),
    deadEnds: [...dead.values()],
    branchGaps: [...gaps.values()],
    notices: [...notices.values()],
    outOfScope: [...outOfScope.values()],
    stuck: raws.flatMap((r) => r.stuck),
    unexamined: raws.flatMap((r) => r.unexamined),
    pressed: raws.reduce((n, r) => n + r.pressed, 0),
    statuses: [...new Set([...visited].flatMap((k) => String(JSON.parse(k)[1] || '').split('・')).filter(Boolean))].sort(), // たどり着いたステータス（画面に表示したもの）
    pageErrors: raws.flatMap((r) => r.pageErrors),
  };
}

module.exports = { finalizeRaw };
