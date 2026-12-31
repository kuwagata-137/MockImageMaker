// preload.js — メインプロセスとページ（mock_v*.html）の橋渡し（CheckListMaker の preload.js から写した）。
// contextIsolation:true・nodeIntegration:false のもとで、決めた窓口だけをページに出す。
// ブラウザで HTML を開いたときは、どの窓口も undefined になる（保存先は localStorage。PDF・PNG は出力できない）。
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('storageAPI', {
  available: true,
  // 画面設計の一覧全体を読む。戻り値は { ok, json: 文字列か null, notice: 帯に出す知らせか null } か { ok: false, error }
  load: () => ipcRenderer.invoke('storage:load'),
  // 画面設計の一覧全体を書く。payload は { json, mark, owners, snapshots }（storage-history-payload.js の冒頭）。戻り値は { ok } か { ok: false, error }。
  // ほかのパソコンが保存した内容を置き換えた時は { ok, replaced: { file, savedAt } }（置き換える前の内容を残したファイル。v2.3.1 の D2）
  save: (payload) => ipcRenderer.invoke('storage:save', payload),
  // 保存に失敗した変更を、main が書き直せた時の通知を受け取る（データの保存先に接続し直せた時。2026-12-21）。
  // cb の引数は、書き直しで、ほかのパソコンが保存した内容を置き換えた時の { file, savedAt }（ほかは null）
  onRecovered: (cb) => {
    ipcRenderer.removeAllListeners('storage:recovered');
    ipcRenderer.on('storage:recovered', (_e, replaced) => cb(replaced || null));
  },
  // 今の保存データと、残したファイル name（ほかのパソコンが保存した内容）を比べる（v2.3.1 の D2。storage-replaced.js の compareKept）。
  // 戻り値 { ok, file, own, other, sameDesigns, same, canSwitch, reason } か { ok: false, error }
  replacedInfo: (name) => ipcRenderer.invoke('storage:replacedInfo', name),
  // 残したファイル name の内容を保存データにする（今の保存データは、別の名前で残す）。成功するとアプリが再起動する。戻り値 { ok, kept } か { ok: false, error }
  switchReplaced: (name) => ipcRenderer.invoke('storage:replacedSwitch', name),
  // 残したファイルの数と、いちばん新しいファイルの名前 { ok, count, newest }（ウィンドウ「データの保存先」）
  replacedList: () => ipcRenderer.invoke('storage:replacedList'),
  // 今の保存データのままにすると選んだ時に、残したファイルの名前を変えて記録する（どのパソコンでも、起動した時に通知しない）。戻り値 { ok, file（新しい名前）}
  keepReplaced: (name) => ipcRenderer.invoke('storage:replacedKeep', name),
  // ほかのパソコンが、同じデータの保存先を使い始めた時の通知文を受け取る（10 分ごとの確認。v2.2.2 の K2）
  onJoined: (cb) => {
    ipcRenderer.removeAllListeners('dataLocation:joined');
    ipcRenderer.on('dataLocation:joined', (_e, notice) => cb(notice));
  },
  // データの保存先のフォルダが移動か削除された時の通知文を受け取る。戻った時は null（10 分ごとの確認。v2.2.2）
  onFolder: (cb) => {
    ipcRenderer.removeAllListeners('dataLocation:folder');
    ipcRenderer.on('dataLocation:folder', (_e, notice) => cb(notice));
  },
});

// データの保存先（2026-12-21。data-location-main.js）。どれも Promise。戻り値は { ok: true, … } か { ok: false, error: { code, message } }
contextBridge.exposeInMainWorld('dataLocationAPI', {
  // 今の保存先と大きさ { dir, isDefault, defaultDir, network, designsBytes, materials: { files, bytes }, total: { files, bytes },
  // ai: { dir, files, bytes, custom, unreachable, missing, loose, inbox }, aiLeft, up: { show, ok, reason, target } }（loose は整理する物の数、inbox は整理する「AI の出力」。v2.2.3）
  info: () => ipcRenderer.invoke('dataLocation:info'),
  // フォルダを選ぶ窓を開いて保存先を決める（useDefault なら既定の場所）。戻り値 { ok, target, hasData, network, hasOthers }（取りやめは { ok: false, canceled: true }）
  choose: (useDefault) => ipcRenderer.invoke('dataLocation:choose', { useDefault: !!useDefault }),
  // 決めた保存先へ、データを移す（hasData でない時）か切り替える。成功するとアプリが再起動する。戻り値 { ok, moved }
  apply: () => ipcRenderer.invoke('dataLocation:apply'),
  // データを 1 段上のフォルダへ移す（info の up.ok の時）。成功するとアプリが再起動する（v2.2.2）
  moveUp: () => ipcRenderer.invoke('dataLocation:moveUp'),
  // 1 段上のフォルダへ切り替えた後に、前のフォルダに後から追加された AI の出力をコピーし、続けて保存先の中の「AI の出力」を自動で整理する
  // （画面を表示した後に 1 回だけ。catalog は organizePlan と同じ）。戻り値 { ok, notice: 通知文か null }
  copyLateOutputs: (catalog) => ipcRenderer.invoke('dataLocation:lateOutputs', { catalog }),
  // 保存先の中の「AI の出力」を自動で整理する（AI の出力を移した後。v2.2.3）。戻り値 { ok, notice: 通知文か null }
  organizeAuto: (catalog) => ipcRenderer.invoke('dataLocation:organizeAuto', { catalog }),
  // AI の出力の保存先を選ぶ（useDefault なら既定の場所）。戻り値 { ok, target, isDefault, from, fromUnreachable, files, bytes, removesOld, network }
  chooseAi: (useDefault) => ipcRenderer.invoke('dataLocation:chooseAi', { useDefault: !!useDefault }),
  // 選んだ保存先へ、今ある AI の出力をコピーして変更する。戻り値 { ok, files, bytes, removed, target, from }
  // 戻り値 { ok, files, bytes, skipped, removed, target, from }。skipped は、新しい場所に同じ中身があり、コピーしなかった数
  applyAi: () => ipcRenderer.invoke('dataLocation:applyAi'),
  // 今までの出力ファイルを分ける一覧を作る。戻り値 { ok, root, inbox, merges: [{ folder, files }], folders: [{ folder, files: [{ from, to, latest }] }], left: [{ name, reason }] }
  // （inbox と merges は、保存先の中の「AI の出力」を整理する時。v2.2.3）
  organizePlan: (catalog) => ipcRenderer.invoke('dataLocation:organizePlan', { catalog }),
  // 作った一覧のとおりに移す。戻り値 { ok, latest, old, merged, failed: [{ name, reason }], left }
  organize: () => ipcRenderer.invoke('dataLocation:organize'),
  // 「旧版」のファイルの一覧を作る（削除しない。v2.3.0）。戻り値 { ok, root, folders: [{ folder, files: [{ name, size, mtimeMs }], others }] }
  oldPlan: () => ipcRenderer.invoke('dataLocation:oldPlan'),
  // 一覧のうち、選んだフォルダ（名前の配列）の「旧版」のファイルを削除する。戻り値 { ok, files, bytes, failed: [{ name, reason }] }
  removeOld: (folders) => ipcRenderer.invoke('dataLocation:removeOld', { folders }),
  // ドキュメントに残っている AI の出力を、今の AI の出力のフォルダへ移す（ドキュメントに出力していない時）
  moveAi: () => ipcRenderer.invoke('dataLocation:moveAi'),
  // データをコピーしている間の進み具合 { done, total, bytes, totalBytes } を受け取る（整理の時は bytes がない）
  onProgress: (cb) => {
    ipcRenderer.removeAllListeners('dataLocation:progress');
    ipcRenderer.on('dataLocation:progress', (_e, p) => cb(p));
  },
});

// 出力と取り込み（export.js）。どれも戻り値は { ok, path } か { ok: false, canceled: true } か { ok: false, error }
contextBridge.exposeInMainWorld('exportAPI', {
  // HTML の文字を、保存の窓で選んだ所に書く。payload は { name: 最初のファイル名, html }
  saveHtml: (payload) => ipcRenderer.invoke('export:saveHtml', payload),
  // 印刷用の HTML を PDF にする。payload は { name, html, pageSize: { width, height }（インチ）, open: 書いたら開くか }
  savePdf: (payload) => ipcRenderer.invoke('export:pdf', payload),
  // 画面ごとの HTML を PNG にする。payload は { files: [{ name, html, width, height }] }。戻り値に count（枚数）と dir（フォルダ）
  savePng: (payload) => ipcRenderer.invoke('export:png', payload),
  // 取り込む HTML を開く窓で選んで読む。戻り値は { ok, text, name } など
  openHtml: () => ipcRenderer.invoke('export:openHtml'),
});

// AI の窓口（第 7 段階。automation-main.js）。AI の頼みをページの aiDispatch に渡し、返事を main へ返す
contextBridge.exposeInMainWorld('aiAPI', {
  // cb({ tool, args, session, client, runId }) は返事 { ok, result?, error? } か、その Promise を返す。
  // runId は、AI サイドバーの送信（aiSidebarAPI.send の runId）からの依頼の時だけ。別に接続した AI の時は null（v2.2.0）
  onRequest: (cb) => {
    ipcRenderer.removeAllListeners('ai:request');
    ipcRenderer.on('ai:request', async (_e, { rid, tool, args, session, client, runId = null }) => {
      let res;
      try {
        res = await cb({ tool, args, session, client, runId });
      } catch (err) {
        res = { ok: false, error: { code: 'internal', message: `モックイメージメーカーの中で失敗しました（${(err && err.message) || err}）。` } };
      }
      ipcRenderer.send('ai:response', { rid, res });
    });
  },
  // 頼みを受けられるようになったことを知らせる（起動の終わりに 1 回）
  ready: () => ipcRenderer.send('ai:ready'),
  // AI のつながりが変わったときの知らせ { clients: [{ session, client }] } を受け取る
  onStatus: (cb) => {
    ipcRenderer.removeAllListeners('ai:status');
    ipcRenderer.on('ai:status', (_e, status) => cb(status));
  },
  // AI の出力の時の通知文を受け取る（「旧版」のファイルを自動で削除した時。v2.3.1 の D4）
  onNotice: (cb) => {
    ipcRenderer.removeAllListeners('ai:notice');
    ipcRenderer.on('ai:notice', (_e, text) => cb(text));
  },
  // 「AI とつなぐ」の窓の中身 { dev, serverName, claudeCommand, claudeRemoveCommand, json }（automation-connect.js）
  connectInfo: () => ipcRenderer.invoke('ai:connect-info'),
  // 文をクリップボードに写す。戻り値は true
  copyText: (text) => ipcRenderer.invoke('ai:copy', text),
});

// AI メモリ（利用者の決まりと語の置き換え。v2.2.0 段階 6。ai-memory-main.js）。どれも Promise。戻り値は { ok: true, … } か { ok: false, error: { code, message } }。
// 今までの説明文ルールの追加ルール（writing-rules.json）は、適用範囲「説明文」の決まりとして取り込む
contextBridge.exposeInMainWorld('aiMemoryAPI', {
  // 決まりの一覧。戻り値は { ok, rules: [{ id, scope, scopeLabel, text, origin, createdAt, lastUsedAt, enabled, author, evidence, rev, status, suspendedBy }],
  // text は、自動で登録した決まりでは指示文の原文。evidence は、text を含む一文（200 字まで。手入力の決まりは空の文字）。
  // brokenFiles: [{ id, file, removable }]（読めない決まりのファイル。removable が true の時は removeBroken で削除できる）, brokenWritingFile: 読めない追加ルールのファイルの名前か null,
  // conflicts: [{ newer: { id, scope, scopeLabel, text }, older }], broken: 読めないファイルの数, notice, limits: { rules, ruleChars }, scopes: [{ id, label }] }
  list: () => ipcRenderer.invoke('aiMemory:list', {}),
  // 決まりを手入力で追加する { scope, text }。修正する { id, rev, scope?, text? }。有効か無効にする { id, rev?, enabled }。削除する { id, rev? }
  add: (req) => ipcRenderer.invoke('aiMemory:add', req),
  update: (req) => ipcRenderer.invoke('aiMemory:update', req),
  setEnabled: (req) => ipcRenderer.invoke('aiMemory:setEnabled', req),
  remove: (req) => ipcRenderer.invoke('aiMemory:remove', req),
  removeBroken: (id) => ipcRenderer.invoke('aiMemory:removeBroken', { id }), // 読めない決まりのファイルを削除する。読める決まりは削除しない
  // 会話の「学習した内容」の［取消］。自動で登録した決まりか語の置き換えの id を渡す
  undo: (id) => ipcRenderer.invoke('aiMemory:undo', { id }),
  // 矛盾する決まりの、残す方を選ぶ { id: 新しい方, otherId: 古い方, keep: 'new' | 'old' | 'both' }。残さない方は無効にする
  resolve: (req) => ipcRenderer.invoke('aiMemory:resolve', req),
  // 語の置き換えの辞書（画面設計ごと）。words は { ok, words: [{ id, from, to, origin, createdAt, author }], limits: { words, wordChars } }
  words: (designId) => ipcRenderer.invoke('aiMemory:words', { designId }),
  addWord: (req) => ipcRenderer.invoke('aiMemory:addWord', req), // { designId, from, to }
  removeWord: (id) => ipcRenderer.invoke('aiMemory:removeWord', { id }),
  // 内容が変わった時の通知 { kind: 'rules' | 'words' } を受け取る（AI が登録した時など）
  onChanged: (cb) => {
    ipcRenderer.removeAllListeners('aiMemory:changed');
    ipcRenderer.on('aiMemory:changed', (_e, info) => cb(info));
  },
});

// AI サイドバー（編集の画面の「AI に指示する」欄。v2.0.0 #v2-6。ai-sidebar-main.js）。使う人の Claude Code を起動して指示を渡す。
// ログインの情報やトークンは扱わない（ログインは Claude Code の側で使う人が行う）
contextBridge.exposeInMainWorld('aiSidebarAPI', {
  // Claude Code があるか。戻り値は { found: true, version } か { found: false }。refresh: true で探し直す
  status: (req) => ipcRenderer.invoke('aiSidebar:status', { refresh: !!(req && req.refresh) }),
  // 指示を送る。req は { runId, text, design: { id, name }, screen: { id, name } | null, parts: [{ id, name }]（選んだアイテム。省ける）,
  // mode: 'auto' | 'ask'（「質問だけ」は 'ask'。省くと 'auto'）, sessionId }。戻り値は { ok } か { ok: false, error }
  send: (req) => ipcRenderer.invoke('aiSidebar:send', req),
  // 動いている Claude Code を止める
  stop: (runId) => ipcRenderer.invoke('aiSidebar:stop', { runId }),
  // 会話の番号・進み具合・終了時の通知 { runId, type: 'session'|'progress'|'done'|'stopped'|'error', … } を受け取る（形は ai-sidebar-main.js の冒頭）
  onEvent: (cb) => {
    ipcRenderer.removeAllListeners('aiSidebar:event');
    ipcRenderer.on('aiSidebar:event', (_e, ev) => cb(ev));
  },
});

// 落としたファイルのうち、このパソコンの中に場所がないもの（ブラウザや圧縮ファイルの中から落としたものなど。webUtils の場所が空）の、
// 入れられなかった理由（ページのお知らせ「「<名前>」は入れられませんでした。<理由>。」に出す。黙って外れていた。デバッグとリリースの見直し③-2）
const NO_PATH_REASON = 'このパソコンのフォルダに保存されていないファイルです（ブラウザや圧縮ファイルの中からドラッグ＆ドロップしたものなど）。いったんフォルダに保存してから追加してください';
function addDroppedFiles(systemId, files) {
  const list = Array.from(files || []).map((f) => ({ name: String((f && f.name) || ''), path: webUtils.getPathForFile(f) }));
  const noPath = list.filter((x) => !x.path).map((x) => ({ name: x.name, reason: NO_PATH_REASON }));
  return ipcRenderer.invoke('materials:addPaths', { systemId, paths: list.map((x) => x.path).filter(Boolean) })
    .then((res) => (res && res.ok === true && noPath.length ? { ...res, skipped: [...(Array.isArray(res.skipped) ? res.skipped : []), ...noPath] } : res));
}

// 資料の置き場（第 9 段階の後半。materials-main.js）。どれも Promise。戻り値は { ok: true, … } か { ok: false, error: { code, message } }
// （pick の取りやめは { ok: false, canceled: true }）。ファイルの場所（パス）はページに渡さず、システムの id と保存したファイルの名前（file）で指す
contextBridge.exposeInMainWorld('materialsAPI', {
  available: true,
  // 開く窓で資料を選んで、システムに入れる。戻り値は { ok, added: [{ id, name, kind, size, file, legacy }], skipped: [{ name, reason }] }
  pick: (systemId) => ipcRenderer.invoke('materials:pick', { systemId }),
  // 窓へ落としたファイル（File の並び）を、システムに入れる。パスは webUtils で取る（File.path は Electron 32 でなくなった）。戻り値は pick と同じ
  // （場所のないファイルは、skipped に理由を付けて足す。addDroppedFiles）
  addDropped: (systemId, files) => addDroppedFiles(systemId, files),
  // 資料の中身を読む。req は { systemId, file, kind, name, cursor }。戻り値は { ok, result: { notice, part, text, images: [{ page, width, height, data: PNG の base64 }], nextCursor } }
  read: (req) => ipcRenderer.invoke('materials:read', req),
  // MPD（MultipurposeDiagramMaker で保存した HTML）の資料から、スイムレーン図の案を作る。req は { systemId, file }。戻り値は { ok, plan }
  bdmPlan: (req) => ipcRenderer.invoke('materials:bdmPlan', req),
  // スイムレーン図を、資料の MPD を元にした HTML に出力する（保存の窓を出す。第 11 段階）。req は { systemId, file, plan（渡す形）, name（ファイルの名前の案）}。
  // 戻り値は { ok, path, warnings: [読み直しの食い違いの文], counts: { lanes, steps, edges } }（取りやめは { ok: false, canceled: true }）
  bdmExport: (req) => ipcRenderer.invoke('materials:bdmExport', req),
  // bdmExport の保存の窓を開く前と閉じた後の知らせ（{ open: true / false }）を受け取る（ページは、保存の窓が開いている間は返事を待つ時間を数えない）
  onSaveDialog: (cb) => {
    ipcRenderer.removeAllListeners('materials:saveDialog');
    ipcRenderer.on('materials:saveDialog', (_e, info) => cb(info));
  },
  // ページの一覧にない資料のファイルを消す。keep は { [システムの id]: [file, …] }。戻り値は { ok, removedFiles, removedDirs }
  sweep: (keep) => ipcRenderer.invoke('materials:sweep', { keep }),
  // システムを完全に削除したあと、そのシステムの資料のフォルダを消す。戻り値は { ok, removed: 消したファイルの数 }
  removeSystem: (systemId) => ipcRenderer.invoke('materials:removeSystem', { systemId }),
});

contextBridge.exposeInMainWorld('menuAPI', {
  // アプリのメニューが押されたときの命令（'undo'・'zoomIn' など）を受け取る
  onCommand: (cb) => {
    ipcRenderer.removeAllListeners('menu:command');
    ipcRenderer.on('menu:command', (_e, command) => cb(command));
  },
  // 使い方（manual/manual.html）の窓を開く。開いていれば前に出す（main.js の manual:open）
  openManual: () => ipcRenderer.invoke('manual:open'),
});
