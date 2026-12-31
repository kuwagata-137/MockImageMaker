// main.js — Electron のメインプロセス（CheckListMaker の main.js から写した）
// 役割:
//  - アプリの窓（mock_v*.html）を作る。窓の位置と大きさを覚える（electron-window-state）
//  - 日本語のメニュー。元に戻す・やり直す・拡大・縮小は Electron の標準の動き（role）を使わず、
//    IPC（menu:command）でページへ送り、ページの runCommand() で受ける
//  - ファイルへの保存（storage.js）。終了の前に、並んでいる書き込みが終わるのを待つ
//  - 出力（PDF・PNG・HTML）と HTML の取り込みのファイルの窓（export.js）
//  - システムに入れる資料のファイルの置き場と、ページへの窓口（materials-main.js。第 9 段階の後半）
//  - 2 つ目の起動を止める（2 つ動くと、互いの designs.json を丸ごと上書きするため）
//  - AI（Claude Code など）の頼みの受け口（automation-main.js。第 7 段階）。--background の起動では窓を出さずに動き、
//    AI がつながっている間の窓の × は、終わらずに窓を隠す。タスクトレイのアイコン（automation-tray.js）とアプリのメニューの「ヘルプ > AI とつなぐ…」
//  - 使い方の窓（「ヘルプ > 使い方」。manual/manual.html を別の窓で開く。中身は manual/作成ツール/build.js が作る）
//  - 編集の画面の「AI に指示する」欄（AI サイドバー。v2.0.0 #v2-6）が、使う人の Claude Code を起動する（ai-sidebar-main.js）
//  - AI メモリ（利用者の決まりと語の置き換え。v2.2.0 段階 6）を、データの保存先に 1 件 1 ファイルで保存する（ai-memory-main.js）
//  - データの保存先（2026-12-21）。起動した時に保存先に接続できるか・ほかのパソコンが使っていないかを確かめてから窓を作る
//    （data-location-startup.js）。「ファイル > データの保存先…」の受け口は data-location-main.js
// CheckListMaker の録画・ガジェット・Word・Excel の出力は写していない。
'use strict';

const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const path = require('path');
const windowStateKeeper = require('electron-window-state');
const { initStorage } = require('./storage');
const { initExport, createPageRenderer } = require('./export');
const { initMaterials, createReadingParts } = require('./materials-main');
const { initAutomation } = require('./automation-main');
const { initTray } = require('./automation-tray');
const { initAiSidebar } = require('./ai-sidebar-main');
const { createMemory, initAiMemory } = require('./ai-memory-main');
const { createRuns } = require('./ai-memory-runs');
const { defaultDataDir, samePath } = require('./data-location');
const { prepareDataLocation, createAsker, joinedNotice } = require('./data-location-startup');
const { folderGoneText } = require('./storage-folder-gone');
const { initDataLocation } = require('./data-location-main');

const APP_HTML = 'mock_v2.3.1.html';
const APP_TITLE = 'モックイメージメーカー';
// 確かめのための起動（環境変数 MIM_HEADLESS=1）のときだけ、窓を画面に出さない
const HEADLESS = process.env.MIM_HEADLESS === '1';
// AI の入口（mcp-server.js）がアプリを起動したとき（--background）は、窓を作るが出さない（設計書 7-4）
const BACKGROUND = process.argv.includes('--background');
const APP_VERSION = APP_HTML.replace(/^mock_v|\.html$/g, '');

// npm start のときは、保存データを作業フォルダの .devdata/userData に置く
// （インストールしたアプリの %APPDATA%\MockImageMaker と混ざらないようにするため）。
// 確かめのための起動（tools/check-electron.js）は、環境変数 MIM_USER_DATA で別のフォルダを指す
if (!app.isPackaged) app.setPath('userData', process.env.MIM_USER_DATA || path.join(__dirname, '.devdata', 'userData'));
// インストールした版でも、窓を出さない確かめの起動（MIM_HEADLESS=1）のときだけは MIM_USER_DATA で保存先を変えられる
// （作った版を tools/check-mcp.js --packaged で確かめるとき、人の保存データ〔%APPDATA%\MockImageMaker〕に触らないため）
else if (HEADLESS && process.env.MIM_USER_DATA) app.setPath('userData', path.resolve(process.env.MIM_USER_DATA));
// 確かめの起動（開発版か、窓を出さない起動）では、MIM_DOCUMENTS でドキュメントの場所も変えられる（v2.2.3。データの保存先を移す確かめで、
// 人のドキュメントの AI の出力をコピー・削除しないため。tools/check-electron.js が作業フォルダの .devdata の中を指す）
if ((!app.isPackaged || HEADLESS) && process.env.MIM_DOCUMENTS) app.setPath('documents', path.resolve(process.env.MIM_DOCUMENTS));

let mainWin = null;
let storage = null;
let materials = null; // 資料の置き場（materials-main.js の戻り値 { files, finishRead }。AI の受け口 initAutomation に渡す）
let quitWaiting = false; // 終わる前の待ち（受け口を止める・保存を待つ）の途中か
let automation = null;
let tray = null; // タスクトレイのアイコン（AI がつながっている間と、裏で動いている間だけ出す。automation-tray.js）
let manualWin = null; // 使い方の窓（開いている間だけ）
let dataLocation = null; // データの保存先の受け口（data-location-main.js。終了する時に、使っている印を削除する）

// ── メニュー ───────────────────────────────────────────────
// registerAccelerator:false は、キーの表示だけをしてキーは横取りしない指定。
// Ctrl+Z などはページの keydown で受ける（入力欄の中では、文字の取り消しをブラウザに任せるため）。
function commandItem(label, command, accelerator) {
  return {
    label,
    accelerator,
    registerAccelerator: false,
    click: () => mainWin && mainWin.webContents.send('menu:command', command),
  };
}

function buildAppMenu() {
  const template = [
    {
      label: 'ファイル',
      submenu: [
        // 新しい画面設計・新しいアプリ・新しいシステムは、一覧へ戻ってからウィンドウを出す（第 9 段階。v2.0.0 #v2-2 で、
        // 今までのシステム〔newSystem〕を「アプリ」と呼び、kintone・Salesforce のようなシステムを追加する newTarget を追加した）
        commandItem('新しい画面設計…', 'newDesign'),
        commandItem('新しいアプリ…', 'newSystem'),
        commandItem('新しいシステム…', 'newTarget'),
        { type: 'separator' },
        // 出力する（PDF・HTML・PNG）は開いている画面設計を、取り込むは一覧へ戻ってから（第 5 段階）。
        // システムの画面では、出力するは小さなメニュー（説明書〔PDF〕・MPD に出力）を開け閉めする（第 10 段階の後半・第 11 段階）
        commandItem('画面設計を出力…', 'exportDialog'),
        commandItem('HTML を取り込む…', 'importHtml'),
        { type: 'separator' },
        // 改訂する・改訂履歴は、開いている画面設計について行う（第 6 段階）
        commandItem('改訂する…', 'addRevision'),
        commandItem('改訂履歴…', 'openRevisions'),
        { type: 'separator' },
        commandItem('一覧へ戻る', 'goHome'),
        { type: 'separator' },
        // データの保存先（画面設計のデータと資料を置くフォルダ）を表示・変更する（2026-12-21）
        commandItem('データの保存先…', 'dataLocation'),
        { type: 'separator' },
        { role: 'quit', label: 'モックイメージメーカーを終了する' },
      ],
    },
    {
      label: '編集',
      submenu: [
        commandItem('元に戻す', 'undo', 'CmdOrCtrl+Z'),
        commandItem('やり直す', 'redo', 'CmdOrCtrl+Y'),
        { type: 'separator' },
        { role: 'cut', label: '選んだ文字を切り取る' },
        { role: 'copy', label: '選んだ文字をコピーする' },
        { role: 'paste', label: '文字を貼り付ける' },
        { role: 'selectAll', label: '文字をすべて選ぶ' },
        { type: 'separator' },
        // 部品の操作。Ctrl+C・Ctrl+V は上の文字のコピー・貼り付けと同じキーで、ページが入力欄の外のときだけ部品に使う
        commandItem('選んだものをコピーする', 'copyPart'),
        commandItem('コピーしたものを貼り付ける', 'pastePart'),
        commandItem('選んだものを複製する', 'duplicatePart', 'CmdOrCtrl+D'),
        commandItem('選んだものを削除する', 'deletePart', 'Delete'),
        // Ctrl+A は上の「すべて選択」と同じキーで、ページが入力欄の外のときだけ部品と吹き出しに使う
        commandItem('アイテムと吹き出しをすべて選ぶ', 'selectAll'),
        { type: 'separator' },
        commandItem('番号を振り直す', 'renumber'),
        { type: 'separator' },
        commandItem('全体検索…', 'globalSearch', 'CmdOrCtrl+K'), // v2.2.0 段階 4
      ],
    },
    {
      // 画面の一覧の操作（メニューバーの「画面」の組と同じ）。PageUp・PageDown はページが入力欄の外のときだけ画面を移るのに使う
      label: '画面',
      submenu: [
        commandItem('画面を追加する…', 'addScreen'),
        commandItem('画面を複製する', 'duplicateScreen'),
        commandItem('画面を削除する…', 'deleteScreen'),
        { type: 'separator' },
        commandItem('前の画面へ移る', 'prevScreen', 'PageUp'),
        commandItem('次の画面へ移る', 'nextScreen', 'PageDown'),
      ],
    },
    {
      // いくつか選んだ部品と吹き出しを、最初に選んだものに合わせて揃える（メニューバーの「揃える」の組と同じ）
      label: '配置',
      submenu: [
        commandItem('左揃え', 'alignLeft'),
        commandItem('左右中央揃え', 'alignHCenter'),
        commandItem('右揃え', 'alignRight'),
        { type: 'separator' },
        commandItem('上揃え', 'alignTop'),
        commandItem('上下中央揃え', 'alignVCenter'),
        commandItem('下揃え', 'alignBottom'),
        { type: 'separator' },
        commandItem('左右に整列', 'distributeH'),
        commandItem('上下に整列', 'distributeV'),
        { type: 'separator' },
        commandItem('幅を揃える', 'sameWidth'),
        commandItem('高さを揃える', 'sameHeight'),
      ],
    },
    {
      // データベースの項目（メニューバーの「項目」の組と、左の一覧のいちばん上と同じ）
      label: '項目',
      submenu: [
        commandItem('データベースの項目を開く', 'openItems'),
        commandItem('関連図を開く', 'openMap'),
        commandItem('ステータスの流れを開く', 'openProcess'),
        commandItem('画面遷移図を開く', 'openFlow'),
        { type: 'separator' },
        commandItem('項目を追加する', 'addItemMenu'),
        commandItem('ほかのモックから項目を取り込む', 'importItems'),
      ],
    },
    {
      label: '表示',
      submenu: [
        commandItem('拡大', 'zoomIn', 'CmdOrCtrl+='),
        commandItem('縮小', 'zoomOut', 'CmdOrCtrl+-'),
        commandItem('表示を 100% に戻す', 'zoomReset', 'CmdOrCtrl+0'),
        { type: 'separator' },
        // ツールバーの「表示」の組の［移動先を表示する］（押すたびに表示する・隠すを切り替える）と［▶ 操作確認］と同じ（v2.0.0 #v2-1）。
        // 「操作確認」は、システムの画面で選ぶと、そのシステムのホーム画面から始める（v2.1.0）
        commandItem('移動先を表示する', 'toggleMoveTargets'),
        commandItem('操作確認', 'startWalkthrough'),
        commandItem('画面設計点検', 'designCheck'), // 点検結果を、右のパネルに表示する・閉じる（v2.2.0 段階 4）
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全画面表示' },
        // 再読み込みと開発者ツールは、開発中（npm start）だけ出す
        ...(app.isPackaged
          ? []
          : [{ type: 'separator' }, { role: 'reload', label: '再読み込み' }, { role: 'toggleDevTools', label: '開発者ツール' }]),
      ],
    },
    {
      label: 'ウィンドウ',
      submenu: [{ role: 'minimize', label: 'ウィンドウを最小化する' }, { role: 'close', label: 'ウィンドウを閉じる' }],
    },
    {
      // 使い方（使用説明書。2026-10-24）と、AI（Claude Code など）とつなぐ方法の窓（第 7 段階。q49）
      label: 'ヘルプ',
      submenu: [commandItem('使い方', 'openManual'), { type: 'separator' }, commandItem('AI と連携…', 'aiConnect')],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── 窓 ─────────────────────────────────────────────────────
function createMainWindow() {
  // 前回の窓の位置・大きさ・最大化を <userData>/window-state.json に覚えて戻す
  const winState = windowStateKeeper({ defaultWidth: 1280, defaultHeight: 800 });
  mainWin = new BrowserWindow({
    x: winState.x,
    y: winState.y,
    width: winState.width,
    height: winState.height,
    minWidth: 800,
    minHeight: 560,
    title: APP_TITLE,
    show: !HEADLESS && !BACKGROUND,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 窓を隠している間も、AI の頼みの処理（タイマー・描き直し）を遅らせない
      backgroundThrottling: false,
    },
  });
  // 窓を隠したまま始める起動（--background・確かめの起動）では、窓を初めて出すときに、覚えた最大化・全画面を戻して見張りを始める。
  // manage() は maximize() を呼び、Electron の maximize() は隠れた窓も画面に出すため（裏の起動なのに窓が出た）。
  // また、出していない窓の状態で window-state.json を書き換えない（人が最大化して使っていたことを忘れないように）
  if (HEADLESS || BACKGROUND) mainWin.once('show', () => winState.manage(mainWin));
  else winState.manage(mainWin);
  // AI がつながっている間の ×（「ファイル > 終了」でないとき）は、終わらずに窓を隠す（設計書 7-5）
  mainWin.on('close', (e) => {
    if (!automation || !automation.shouldHideOnClose()) return;
    e.preventDefault();
    mainWin.hide();
    automation.windowShownOrHidden(false); // 窓を出さない確かめの起動では hide の知らせが来ないので、ここでも知らせる
    if (tray) tray.noteHiddenByClose(); // 起動してから最初の 1 回だけ、Windows の通知で「裏で動き続けています」
  });
  mainWin.on('show', () => automation && automation.windowShownOrHidden(true));
  mainWin.on('hide', () => automation && automation.windowShownOrHidden(false));
  // 窓へ HTML ファイルなどを落としたときに、アプリの画面が置き換わるのを止める
  mainWin.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.loadFile(APP_HTML);
  mainWin.on('closed', () => {
    mainWin = null;
    // アプリの窓を閉じたら、使い方の窓も閉じる（使い方の窓だけが残って、アプリが終わらないのを防ぐ）
    if (manualWin) manualWin.close();
  });
}

// 使い方の窓（ヘルプ > 使い方）。manual/manual.html を読むだけの窓で開く（ページへの窓口は渡さない）。
// 開いているときは、もう 1 つ開かずに前に出す。中の目次は同じページの中を動くだけなので、ほかのページへは移らせない
function openManualWindow() {
  if (manualWin) {
    if (!HEADLESS) {
      if (manualWin.isMinimized()) manualWin.restore();
      manualWin.show();
      manualWin.focus();
    }
    return;
  }
  manualWin = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 640,
    minHeight: 480,
    title: '使い方 — ' + APP_TITLE,
    show: !HEADLESS,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  manualWin.removeMenu(); // アプリのメニューは出さない（命令の送り先のアプリの窓ではないため）
  manualWin.webContents.on('will-navigate', (e) => e.preventDefault());
  manualWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  manualWin.loadFile(path.join('manual', 'manual.html'));
  manualWin.on('closed', () => {
    manualWin = null;
  });
}

function focusMainWindow() {
  if (!mainWin) return;
  if (HEADLESS) {
    if (automation) automation.noteShowRequested();
    return;
  }
  if (!mainWin.isVisible()) mainWin.show(); // 裏で動いていた（--background・× で隠した）ときは窓を出す
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.focus();
}

// タスクトレイのメニューの「AI とつなぐ…」: 窓を出してから、ページに「AI とつなぐ」の窓を開かせる
function openConnectWindow() {
  focusMainWindow();
  if (mainWin) mainWin.webContents.send('menu:command', 'aiConnect');
}

// ── 起動と終了 ─────────────────────────────────────────────
if (!app.requestSingleInstanceLock({ background: BACKGROUND })) {
  // 2 つ目の起動は何もせずに終わる（1 つ目の窓は second-instance で前に出る）
  app.quit();
} else {
  // 2 つ目の起動が AI の入口からの --background なら、窓を前に出さない（人が使っている窓の邪魔をしない）
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    if (data && data.background) return;
    focusMainWindow();
  });

  // Windows の通知に出すアプリの名前の元（インストールした版はインストーラのショートカットと同じ appId。開発版は Electron の場所）
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.kuwagata.mockimagemaker' : process.execPath);

  // データの保存先を変更した後の再起動（ウィンドウを表示しない確認用の起動では、再起動せずに終わる。確認ツールが起動し直す）
  const restartApp = () => {
    if (!HEADLESS) app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--background') });
    app.quit();
  };

  app.whenReady().then(async () => {
    // データの保存先を確かめてから始める（接続できない・ほかのパソコンが使っている時は、ウィンドウで聞く。終了を選んだら終わる）
    const userData = app.getPath('userData');
    const ask = createAsker({ dialog, headless: HEADLESS });
    // 使用中に、ほかのパソコンが同じ保存先を開いた時の通知（ウィンドウがまだない時は false を返し、次の確認で通知する。v2.2.2 の K2）
    const onJoined = (marks, dir) => {
      if (!mainWin || mainWin.isDestroyed()) return false;
      mainWin.webContents.send('dataLocation:joined', joinedNotice(marks, dir));
      return true;
    };
    // 使用中に、データの保存先のフォルダが移動か削除された時の通知。戻った時は null を送って帯を閉じる（v2.2.2）
    const onFolder = (gone, dir) => {
      if (!mainWin || mainWin.isDestroyed()) return false;
      mainWin.webContents.send('dataLocation:folder', gone ? folderGoneText(dir, samePath(dir, defaultDataDir(userData))) : null);
      return true;
    };
    const place = await prepareDataLocation({ userData, ask, appVersion: APP_VERSION, onJoined, onFolder });
    if (place.quit) {
      app.quit();
      return;
    }
    storage = initStorage(app, ipcMain, { dataDir: place.dir, startNotice: place.notice, ask, restart: restartApp, onRecovered: (replaced) => mainWin && mainWin.webContents.send('storage:recovered', replaced || null) });
    await storage.resolveRescue(); // 保存できなかった変更のコピーがあれば、ウィンドウを作る前に、読み込むかを決める（v2.2.2 の K1）
    // AI メモリ（v2.2.0 段階 6）。画面名と項目名は、保存の終わりを待ってから designs.json で読む
    const memory = createMemory({
      dataDir: place.dir,
      mustExist: !samePath(place.dir, defaultDataDir(userData)),
      goneNotice: storage.goneNotice,
      beforeNames: () => storage.whenIdle(5000),
      onChange: (kind) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send('aiMemory:changed', { kind }),
    });
    initAiMemory({ ipcMain, memory });
    const runs = createRuns(); // AI サイドバーの送信の記録（依頼がどの送信からかを、automation-main.js が確かめる）
    // データの保存先を変えている間は、AI メモリの書き込みも止める（コピーの照らし合わせに含まれるため）
    const freezable = {
      ...storage,
      freeze: () => { storage.freeze(); memory.freeze(); },
      unfreeze: () => { storage.unfreeze(); memory.unfreeze(); },
      whenIdle: () => Promise.all([storage.whenIdle(), memory.whenIdle()]),
    };
    dataLocation = initDataLocation({ app, ipcMain, storage: freezable, holder: place.holder, headless: HEADLESS, restart: restartApp });
    const renderer = createPageRenderer(app); // PDF・PNG を作る（出力の窓と AI の出力で同じものを使う）
    const exporter = initExport(app, ipcMain, { headless: HEADLESS, renderer });
    // 資料を読む部品と MPD を読む・出力する部品をつなぐ（読む部品は最初の頼みで読み込む）。MPD に出力するときは、出力の窓と同じ保存の窓を使う
    materials = initMaterials({ app, ipcMain, storage, headless: HEADLESS, askSavePath: exporter.askSavePath, ...createReadingParts() });
    automation = initAutomation({ app, ipcMain, getWindow: () => mainWin, background: BACKGROUND, headless: HEADLESS, appVersion: APP_VERSION, renderer, materials, runs, memory });
    // 編集の画面の「AI に指示する」欄（v2.0.0 #v2-6）。使う人の Claude Code を起動して、このアプリの MCP の入口だけを使わせる
    initAiSidebar({ app, ipcMain, headless: HEADLESS, where: { packaged: app.isPackaged, execPath: process.execPath, resourcesPath: process.resourcesPath, root: __dirname }, runs, memory });
    ipcMain.handle('manual:open', () => {
      openManualWindow();
      return true;
    });
    buildAppMenu();
    createMainWindow();
    automation.windowCreated();
    tray = initTray({ automation, showWindow: focusMainWindow, openConnect: openConnectWindow, quit: () => app.quit(), headless: HEADLESS });
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
    memory.ensureImported(); // 説明文ルールの追加ルールを、AI メモリに取り込む（1 回だけ。失敗した時は、AI メモリを次に使う時にやり直す）
    place.cleanup().catch((err) => console.warn('移す前のデータのフォルダを削除できませんでした:', err)); // データを移した後の元のフォルダ（裏で削除する）
  }).catch(async (err) => {
    // 起動の処理の予期しない失敗。ウィンドウを作る前なら、知らせてから終了する（窓を作らず終わりもしないまま、裏に残らないように。検査の指摘 N1）
    console.error('モックイメージメーカーを起動できませんでした:', err);
    if (mainWin) return;
    if (!HEADLESS) {
      await dialog.showMessageBox({ type: 'error', noLink: true, title: 'モックイメージメーカーを起動できません', message: 'モックイメージメーカーを起動できません。',
        detail: `${(err && err.message) || err}`, buttons: ['終了する'] }).catch(() => {});
    }
    app.exit(1);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // 閉じる直前の変更が保存されないのを防ぐため、並んでいる書き込みが終わってから終わる。
  // 待つのは will-quit（窓が全部閉じたあと）で、before-quit ではない。メニューの「ファイル > 終了」（app.quit()）では、
  // before-quit の時点でまだ窓が開いていて、右の欄の打ちかけの文字の保存（ページの beforeunload で送る）が届く前に
  // 待ち終わってしまい、書きかけのまま終わるため。窓の × のときは、窓が閉じてから app.quit() になるので、どちらでも同じ
  // AI の受け口は先に止める（automation.json を消し、つながりを閉じる）。
  // 待ち終わったら app.exit(0) で終わる（app.quit() をもう一度呼ぶと、will-quit を止めた直後〔数ミリ秒〕のときは Electron が受け付けず、
  // 窓のないアプリが残り続けた。2026-10-14。will-quit は窓が全部閉じた後に来るので、すぐ終わってよい）
  app.on('will-quit', (e) => {
    if (!storage) return;
    e.preventDefault();
    if (quitWaiting) return; // 待っている間にもう一度終わろうとしたときは、待ち終わるのを待つ
    quitWaiting = true;
    // 書き終わるのを待ち（上限 10 秒。storage.js の QUIT_WAIT_MS）、保存に失敗したままの変更と、上限までに書き終わらなかった変更は、
    // このパソコンにコピーを残す。最後に、データの保存先の使っている印を削除する（接続が切れた共有フォルダで止まらないよう、上限 5 秒）
    Promise.resolve(automation && automation.stop())
      .catch(() => {})
      .then(() => storage.flushRescue())
      .then(() => dataLocation && Promise.race([dataLocation.stop(), new Promise((r) => setTimeout(r, 5000))]))
      .catch(() => {})
      .finally(() => app.exit(0));
  });
}
