// automation-version.js — AI の入口（mcp-server.js）と、動いているモックイメージメーカーの版の照合（2026-12-15）
// モックイメージメーカーを入れ替えても、前から動いている AI のセッションの入口は古いツールの一覧のまま動き、AI も人も気づかなかった（2 回起きた）。その再発防止。
//  - 入口は hello に、自分の版（package.json の version）と場所（process.execPath・mcp-server.js の場所）と、
//    ツールセットを受け取れること（toolset: true）を入れる（automation-client.js）
//  - ツールセットを受け取れる入口は、アプリのツールの一覧に置き換えるので、注意文は要らない（mcp-toolset.js）
//  - アプリは、ツールセットを受け取れない入口（hello に版がない、この再発防止より前の入口）の版が違う時、
//    その入口へのすべての返事に注意文を入れる（automation.js）。古い入口は結果を JSON の文字列にして AI に渡すので、結果の中に入れる
// Node の標準の部品だけを使う（入口は ELECTRON_RUN_AS_NODE で Node として動くため）。
'use strict';

const { SERVER_NAME } = require('./automation-connect');

const TEXT_MAX = 400; // hello で受け取る文字の長さの上限（画面に表示するため）

// 版の文字（'2.1.0'・'1.06' など）を数の並びにする。数でない所は 0 とみなす
const versionParts = (v) => String(v).split('.').map((s) => (/^\d+$/.test(s) ? Number(s) : 0));

// a が b より古ければ負、同じなら 0、新しければ正（足りない桁は 0 とみなす。'2.1' と '2.1.0' は同じ）
function compareVersions(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

const isVersion = (v) => typeof v === 'string' && v !== '';

// 入口の版の状態: 'same'（同じ・比べられない）・'older'（入口が古い）・'newer'（入口が新しい）・'unknown'（入口が版を知らせない古い入口）
function entryVersionState(entryVersion, appVersion) {
  if (!isVersion(appVersion)) return 'same';
  if (!isVersion(entryVersion)) return 'unknown';
  const d = compareVersions(entryVersion, appVersion);
  if (!d) return 'same';
  return d < 0 ? 'older' : 'newer';
}

const versionLabel = (v) => (isVersion(v) ? `v${v}` : '古い版');

// 注意文。版が同じときは ''。serverName は AI のアプリに登録した名前（開発版は mockimagemaker-dev）
//  - 入口が古い: 前から動いているセッションの入口なので、新しいセッションを始めると、登録した場所の新しい入口が起動する
//  - 入口が新しい: ツールセットを渡さない古いモックイメージメーカーが動いている（入口が付ける。mcp-server.js）
function versionNotice({ entryVersion, appVersion, serverName = SERVER_NAME }) {
  const state = entryVersionState(entryVersion, appVersion);
  if (state === 'same') return '';
  const head = `注意: AI の入口（${versionLabel(entryVersion)}）と、動いているモックイメージメーカー（${versionLabel(appVersion)}）の版が違います。`;
  if (state === 'newer') {
    return `${head}モックイメージメーカーが、更新する前の古い版のまま動いています。`
      + 'モックイメージメーカーを終了して（タスクトレイのアイコンを右クリックし、［モックイメージメーカーを終了する］を押す）、起動し直してください。起動し直した後は、そのまま依頼を続けられます。';
  }
  return `${head}使えるツールが古いままです。AI のアプリで新しいセッション（会話）を始めてください。`
    + `Claude Code の端末版では、/mcp から ${serverName} を接続し直しても直せます。`
    + '新しいセッションでも直らない時は、モックイメージメーカーの［AI と連携］のウィンドウにある登録コマンドを PowerShell で実行してから、新しいセッションを始めてください。';
}

const cleanText = (v) => (typeof v === 'string' && v ? v.slice(0, TEXT_MAX) : null);

// hello から、入口の版と場所と、ツールセットを受け取れるか（toolset: true）を取り出す（文字でない値は null）
function entryFromHello(msg) {
  return {
    version: cleanText(msg && msg.version),
    execPath: cleanText(msg && msg.execPath),
    script: cleanText(msg && msg.script),
    toolset: !!(msg && msg.toolset === true),
  };
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// アプリの返事 { id, ok, result?, error? } に注意文を入れる。古い入口は result と error.message だけを AI に渡すので、その中に入れる
// （result がオブジェクトなら先頭の欄 versionWarning、ほかは { versionWarning, result } で包む。失敗は文の先頭）
function withVersionNotice(reply, notice) {
  if (!notice || !isPlainObject(reply)) return reply;
  const out = { ...reply };
  if (out.ok === true) {
    out.result = isPlainObject(out.result) ? { versionWarning: notice, ...out.result } : { versionWarning: notice, result: out.result === undefined ? null : out.result };
  } else if (isPlainObject(out.error)) {
    out.error = { ...out.error, message: `${notice}\n${out.error.message || ''}` };
  }
  return out;
}

module.exports = { compareVersions, entryVersionState, versionNotice, versionLabel, entryFromHello, withVersionNotice };
