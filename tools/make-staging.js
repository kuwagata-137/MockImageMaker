// 検証環境の保存データを作る（2026-12-21）。出力した HTML（操作確認用 HTML・画面設計の HTML）の埋め込みのデータ（payload.data）を 1 つにまとめ、
// <出力先のフォルダ>/data/designs.json（storage.js が読む形。データの保存先が既定の場所の時）を作る。
// ユーザーにインストールを頼まずに、作った版（dist/win-unpacked）か開発版を、この保存データで起動して確かめるために使う（起動とツールの呼び出しは tools/staging-mcp.js）。
// 使い方（リポジトリの直下で）:
//   node tools/make-staging.js <出力先のフォルダ（保存先 userData にする。.devdata の中の新しいフォルダ）> <出力した HTML> [<出力した HTML> ...]
//   例: node tools/make-staging.js .devdata/staging/userData <kintone の操作確認用 HTML> <Salesforce の操作確認用 HTML>
// まとめ方: 画面設計（designs）とアプリ（systems）は、HTML の順に並べる。同じ id が 2 つの HTML にある時は止める。
//   システムの自由な名前（settings.customTargets）は、重ならないように足す。schemaVersion が HTML ごとに違う時は止める。
// designs.json がすでにある時は、上書きせずに止める（人の保存データを消さないため）。実データの名前と場所は、このファイルに書かない（引数で受け取る）
'use strict';

const fs = require('fs');
const path = require('path');

// HTML の埋め込みのデータ（<script type="application/json" id="mim-embedded">。standaloneHtml の形）を読む
function embeddedPayload(file) {
  const html = fs.readFileSync(file, 'utf8');
  const m = /<script type="application\/json" id="mim-embedded">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error(`${file} に埋め込みのデータがありません（モックイメージメーカーが出力した HTML ではありません）`);
  const payload = JSON.parse(m[1]);
  if (!payload.data || !Array.isArray(payload.data.designs)) throw new Error(`${file} の埋め込みのデータに data.designs がありません`);
  return payload;
}

// 同じ id がまだないものだけを足す。あれば止める
function pushUnique(list, items, label, file) {
  items.forEach((x) => {
    if (list.some((y) => y.id === x.id)) throw new Error(`${label}の id が重なっています: ${x.id}（${file}）`);
    list.push(x);
  });
}

// 埋め込みのデータを 1 つの保存データにまとめる
function mergePayloads(entries) {
  const state = { schemaVersion: null, settings: { customTargets: [], mapPos: {} }, systems: [], designs: [] };
  entries.forEach(({ file, payload }) => {
    const d = payload.data;
    if (state.schemaVersion != null && state.schemaVersion !== d.schemaVersion) throw new Error(`schemaVersion が違います: ${state.schemaVersion} と ${d.schemaVersion}（${file}）`);
    state.schemaVersion = d.schemaVersion;
    ((d.settings && d.settings.customTargets) || []).forEach((t) => { if (!state.settings.customTargets.includes(t)) state.settings.customTargets.push(t); });
    pushUnique(state.designs, d.designs, '画面設計', file);
    pushUnique(state.systems, d.systems || [], 'アプリ', file);
  });
  return state;
}

function makeStaging(userData, files) {
  const entries = files.map((file) => ({ file, payload: embeddedPayload(file) }));
  const state = mergePayloads(entries);
  const out = path.join(userData, 'data', 'designs.json');
  if (fs.existsSync(out)) throw new Error(`${out} がすでにあります。上書きしないため、新しいフォルダを指定してください`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(state), 'utf8');
  return { out, entries, state };
}

function main() {
  const [userData, ...files] = process.argv.slice(2);
  if (!userData || !files.length) {
    console.error('使い方: node tools/make-staging.js <出力先のフォルダ> <出力した HTML> [<出力した HTML> ...]');
    process.exitCode = 2;
    return;
  }
  const { out, entries, state } = makeStaging(path.resolve(userData), files.map((f) => path.resolve(f)));
  entries.forEach(({ file, payload }) => console.log(`${path.basename(file)}: 形式 ${payload.format}・版 ${payload.appVersion}・システム ${payload.target || '-'}・画面設計 ${payload.data.designs.length}・アプリ ${(payload.data.systems || []).length}`));
  console.log(`作成: ${out}（schemaVersion ${state.schemaVersion}・画面設計 ${state.designs.length}・アプリ ${state.systems.length}）`);
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}

module.exports = { embeddedPayload, mergePayloads, makeStaging };
