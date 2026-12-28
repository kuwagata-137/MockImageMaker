// tools/check-electron.js の場面 14（データの保存先。2026-12-21・v2.1.0 の計画外の追加）。本物の Electron のアプリをウィンドウを表示せずに起動し、次を確かめる。
//  1. 既定の場所に見本のシステム（資料 1 つ）を置いて起動し、「ファイル > データの保存先…」のウィンドウから「データを移す」の確認のウィンドウへ進む。
//     ［移す］で、選んだフォルダ（環境変数 MIM_DATA_FOLDER。日本語の名前のフォルダ。ほかのファイルがある）の直下へコピーし、指し先を書いて終わる
//     （v2.2.3 から、中に「モックイメージメーカー」を作らない。ほかのファイルは残す）
//     （ウィンドウを表示しない起動では再起動しない）
//  2. 起動し直すと、新しい保存先のデータで開き、資料を読める（designs.json の名前のまま）。移す前のフォルダ（既定の場所）が消え、使っている印を置き、終了すると印を消す
//  3. 保存先に接続できない時は、聞いて（ウィンドウを表示しない起動では MIM_DATA_ANSWERS で答える）、終了を選ぶと、データを読まずに終わる
//  4. ほかのパソコンの新しい印がある時は聞き、終了を選ぶと終わる。開くを選ぶと開き、後から開いたほかのパソコンを帯で通知する（v2.2.2 の K2）。［既定の場所に戻す］で既定の場所へ移す。
//     次の起動で、移す前のフォルダ（ネットワークの共有フォルダ）は削除せずに残し、最初の画面の帯で知らせる（質問 q210 の答え。検査の指摘 A2）
//  5. 「AI の出力」の自動の整理・AI の出力の保存先を既定に戻す・1 段上への移動（v2.2.2・v2.2.3）は check-electron-data-folders.js
// 実際の共有フォルダには触らない（.devdata/check-dl-share の中のフォルダを、このパソコンの共有 \\localhost\<ドライブ>$\… の道で、
// 選んだフォルダとして使う。共有の道を使えない時と、環境変数 MIM_CHECK_DL_LOCAL=1 の時は、ローカルの道で確かめる）。
// 場面 4 は、どちらの道でも、移す前のフォルダ（既定の場所でない）を削除せずに残すことを確かめる（検査の指摘 N2）。
// ［移す］の後は、アプリの終了と、ウィンドウのエラーメッセージ（.modal-error）のどちらか早い方を待ち、エラーメッセージを NG の内容に書く（検査の指摘 N3）。
// 保存先は .devdata/check-userData-dl（毎回消してから始める）。
// node tools/check-electron.js --only=data-location で、この 14 だけを動かす。ウィンドウの見た目の撮影は tools/shoot-app-data-location.js
// （表示しない Electron のウィンドウは描画されないため、headless の Chrome で撮る）。
'use strict';

const fs = require('fs');
const path = require('path');
const { removeTree, placeSampleSystem, SAMPLE_FILES } = require('./material-sample-place');
const { open, closeApp, killLeftovers, waitFor } = require('./check-electron-materials-app');
const { isNetworkPath } = require('../data-location');
const checkDataFolders = require('./check-electron-data-folders');

const ROOT = path.resolve(__dirname, '..');
const USER_DATA = path.join(ROOT, '.devdata', 'check-userData-dl');
const SHARE_ROOT = path.join(ROOT, '.devdata', 'check-dl-share');
const SHARE_LOCAL = path.join(SHARE_ROOT, '共有データ');
// 同じフォルダを、このパソコンの共有（SMB）の道で指す。使えなければローカルの道
function shareDir() {
  fs.mkdirSync(SHARE_LOCAL, { recursive: true });
  if (process.env.MIM_CHECK_DL_LOCAL === '1') return SHARE_LOCAL;
  if (process.platform !== 'win32' || !/^[A-Za-z]:/.test(SHARE_LOCAL)) return SHARE_LOCAL;
  const unc = `\\\\localhost\\${SHARE_LOCAL[0]}$${SHARE_LOCAL.slice(2)}`;
  try {
    fs.readdirSync(unc);
    return unc;
  } catch (_) {
    return SHARE_LOCAL;
  }
}
let SHARE = SHARE_LOCAL;
let TARGET = SHARE;
const ASK_LOG = path.join(ROOT, '.devdata', 'check-dl-ask.log');
const SYS_ID = 'y-dl-check-1';
const OTHER_FILE = '別の業務.txt';
const SYS_NAME = '出張申請（保存先の確認）';

const report = (ok, label, detail = '') => { console.log(`${ok ? 'OK' : 'NG'} データの保存先: ${label}${detail ? ` … ${detail}` : ''}`); return ok; };
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const asked = () => (fs.existsSync(ASK_LOG) ? fs.readFileSync(ASK_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).kind) : []);
const clearAsked = () => { if (fs.existsSync(ASK_LOG)) fs.unlinkSync(ASK_LOG); };

// 窓口を開いてボタンを押し、確認のウィンドウの［移す］まで進める。戻り値 { code }（アプリが終わった）か { error }（エラーメッセージ。アプリは閉じる）
async function moveByDialog(h, app, button) {
  const { page, child } = app;
  await page.evaluate(() => window.__test__.runCommand('dataLocation'));
  await page.waitForSelector(`#dialog-root [data-dl="${button}"]`);
  await page.click(`#dialog-root [data-dl="${button}"]`);
  await page.waitForFunction(() => { const t = document.querySelector('#dialog-root .modal h2'); return t && t.textContent === 'データを移す'; }, { timeout: 15000 });
  await page.click('#dialog-root [data-dlg="ok"]');
  const errorText = () => { const e = document.querySelector('#dialog-root .modal-error'); return e && !e.hidden && e.textContent.trim() ? e.textContent.trim() : null; };
  const failed = page.waitForFunction(errorText, { timeout: 0, polling: 250 }).then((v) => v.jsonValue(), () => null);
  const never = new Promise(() => {});
  const first = await h.withTimeout(Promise.race([child.exited.then((code) => ({ code })), failed.then((error) => (error ? { error } : never))]),
    120000, 'データを移した後に、アプリが終わらず、エラーメッセージも表示されない');
  if (first.error) {
    await closeApp(h, app, 'page').catch(() => {});
    return first;
  }
  app.browser.disconnect();
  return first;
}
const movedText = (r) => (r.error ? `エラーメッセージ: ${r.error}` : `終了コード ${r.code}`);

// 1. 既定の場所 → 選んだフォルダへ移す
async function moveOut(h) {
  const { materials } = await placeSampleSystem({ userData: USER_DATA, systemId: SYS_ID, systemName: SYS_NAME, names: [SAMPLE_FILES.pdf] });
  const before = fs.readFileSync(path.join(USER_DATA, 'data', 'designs.json'));
  const app = await open(h, USER_DATA, { MIM_DATA_FOLDER: SHARE });
  const info = await app.page.evaluate(() => window.dataLocationAPI.info());
  let ok = report(info.ok && info.isDefault && info.materials.files === 1, '既定の場所の大きさを表示する', `資料 ${info.materials.files} 件・合計 ${info.total.files} 件`);
  const moved = await moveByDialog(h, app, 'choose');
  const code = moved.code;
  const locFile = path.join(USER_DATA, 'data-location.json');
  const loc = fs.existsSync(locFile) ? readJson(locFile) : {};
  const copied = fs.existsSync(path.join(TARGET, 'designs.json')) && fs.readFileSync(path.join(TARGET, 'designs.json')).equals(before);
  ok = report(code === 0 && copied && fs.existsSync(path.join(TARGET, 'files', SYS_ID, materials[0].file))
    && fs.existsSync(path.join(TARGET, OTHER_FILE)) && !fs.existsSync(path.join(TARGET, 'モックイメージメーカー')),
  '［移す］で、選んだフォルダの直下へコピーして終わる（「モックイメージメーカー」を作らない・ほかのファイルは残す・designs.json は同じ中身・資料もコピーする）', movedText(moved)) && ok;
  ok = report(loc.dir === TARGET && loc.cleanup === path.join(USER_DATA, 'data') && fs.existsSync(path.join(USER_DATA, 'data', 'designs.json')),
    '指し先に新しい保存先と、再起動の後に削除する元のフォルダを書く（元のフォルダは、まだ残す）') && ok;
  return { ok, materials, moved: code === 0 };
}

// 2. 起動し直す → 新しい保存先で開き、資料を読める。元のフォルダが消える。終了で印を消す
async function reopen(h, materials) {
  const app = await open(h, USER_DATA);
  const { page } = app;
  const r = await page.evaluate(async (sysId, m) => {
    const sys = window.__test__.store.state.systems.find((y) => y.id === sysId);
    const read = await window.materialsAPI.read({ systemId: sysId, file: m.file, kind: m.kind, name: m.name, cursor: null });
    const info = await window.dataLocationAPI.info();
    return { rows: sys ? sys.materials.length : 0, read: !!(read && read.ok), dir: info.dir, isDefault: info.isDefault };
  }, SYS_ID, materials[0]);
  let ok = report(r.rows === 1 && r.read && r.dir === TARGET && !r.isDefault, '起動し直すと、新しい保存先のデータで開き、資料を読める', JSON.stringify(r));
  const gone = await waitFor(() => !fs.existsSync(path.join(USER_DATA, 'data')), 15000);
  ok = report(gone && !readJson(path.join(USER_DATA, 'data-location.json')).cleanup, '移す前のフォルダ（既定の場所）を削除し、指し先の cleanup を消す') && ok;
  const mark = fs.existsSync(path.join(TARGET, 'in-use.json')) ? readJson(path.join(TARGET, 'in-use.json')) : null;
  ok = report(!!mark && mark.pid !== process.pid, '保存先に、使っている印を置く', mark ? `${mark.host}・pid ${mark.pid}` : 'なし') && ok;
  const code = await closeApp(h, app, 'page');
  ok = report(code === 0 && !fs.readdirSync(TARGET).some((n) => n.startsWith('in-use')), '終了すると、使っている印を消す', `終了コード ${code}`) && ok;
  return ok;
}

// 3. 接続できない保存先 → 聞いて終了する
async function unreachable(h) {
  const locFile = path.join(USER_DATA, 'data-location.json');
  const saved = fs.readFileSync(locFile, 'utf8');
  const missing = path.join(SHARE_ROOT, 'つながらないサーバー', 'モックイメージメーカー');
  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: missing, cleanup: null }));
  clearAsked();
  const child = h.launch([], USER_DATA, { MIM_DATA_ANSWERS: JSON.stringify(['retry', 'quit']), MIM_DATA_ASK_LOG: ASK_LOG });
  const code = await h.withTimeout(child.exited, 60000, '接続できない時に終わらない');
  fs.writeFileSync(locFile, saved);
  return report(code === 0 && asked().join() === 'unreachable,unreachable' && !fs.existsSync(missing),
    '接続できない保存先では、聞いて（再試行・終了）、空のデータで始めずに終わる', `聞いた中身 ${asked().join('・')}`);
}

// 4. ほかのパソコンの印 → 終了・開く。開いた後に既定の場所へ戻し、次の起動で、移す前のフォルダ（既定の場所でない）を残して帯で知らせる
async function inUseAndBack(h) {
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(TARGET, 'in-use.json'), JSON.stringify({ host: 'PC-OTHER-01', user: 'user-b', pid: 1, startedAt: now, updatedAt: now }));
  clearAsked();
  const child = h.launch([], USER_DATA, { MIM_DATA_ANSWERS: JSON.stringify(['quit']), MIM_DATA_ASK_LOG: ASK_LOG });
  const code = await h.withTimeout(child.exited, 60000, 'ほかのパソコンの印がある時に終わらない');
  let ok = report(code === 0 && asked().join() === 'inUse', 'ほかのパソコンの新しい印があれば聞き、終了を選ぶと終わる', `聞いた中身 ${asked().join('・')}`);
  const app = await open(h, USER_DATA, { MIM_DATA_ANSWERS: JSON.stringify(['open']), MIM_DATA_ASK_LOG: ASK_LOG, MIM_IN_USE_REFRESH_MS: '1000' });
  let marks = [];
  await waitFor(() => { // 印は 1 秒ごとに書き直すので、書いている途中で読めない時は読み直す
    try {
      marks = fs.readdirSync(TARGET).filter((n) => n.startsWith('in-use')).map((n) => readJson(path.join(TARGET, n)).host);
      return marks.length === 2;
    } catch (_) { return false; }
  }, 15000);
  ok = report(marks.length === 2 && marks.includes('PC-OTHER-01') && marks.some((n) => n !== 'PC-OTHER-01'),
    '開くを選ぶと開き、ほかのパソコンの印を残して、自分の印を別のファイルに書く', marks.join('・')) && ok;
  const later = path.join(TARGET, 'in-use-0123456789ab.json');
  const joinedAt = new Date().toISOString();
  fs.writeFileSync(later, JSON.stringify({ host: 'PC-OTHER-02', user: 'user-c', pid: 1, startedAt: joinedAt, updatedAt: joinedAt }));
  const joined = await app.page.waitForFunction(() => { const b = document.querySelector('#banner'); return !b.hidden && b.textContent.includes('PC-OTHER-02') && b.textContent; }, { timeout: 60000 })
    .then((v) => v.jsonValue(), () => '');
  fs.unlinkSync(later);
  ok = report(!!joined && !joined.includes('PC-OTHER-01'), '使用中に、後から開いたほかのパソコンだけを帯で通知する（通知の間隔は確認用に 1 秒）', joined) && ok;
  const back = await moveByDialog(h, app, 'default');
  const loc = fs.existsSync(path.join(USER_DATA, 'data-location.json')) ? readJson(path.join(USER_DATA, 'data-location.json')) : {};
  ok = report(back.code === 0 && !loc.dir && loc.cleanup === TARGET && fs.existsSync(path.join(USER_DATA, 'data', 'designs.json')),
    '［既定の場所に戻す］で、既定の場所へ移す（指し先は既定の場所・cleanup は選んだフォルダ）', movedText(back)) && ok;
  if (back.error) return false;
  const again = await open(h, USER_DATA);
  const cleared = await waitFor(() => !fs.existsSync(path.join(USER_DATA, 'data-location.json')), 15000);
  const shown = await again.page.evaluate(() => document.body.innerText.includes('削除せずに残しました'));
  ok = report(cleared && fs.existsSync(path.join(TARGET, 'designs.json')) && shown,
    `次の起動で、移す前のフォルダ（${isNetworkPath(TARGET) ? 'ネットワークの共有フォルダ' : '既定の場所でないフォルダ'}）は削除せずに残し、最初の画面の帯で知らせる`) && ok;
  await closeApp(h, again, 'page');
  return ok;
}

module.exports = async function checkDataLocation(h) {
  removeTree(USER_DATA);
  removeTree(SHARE_ROOT);
  clearAsked();
  SHARE = shareDir();
  TARGET = SHARE;
  fs.writeFileSync(path.join(SHARE, OTHER_FILE), 'x'); // ほかのファイルがあるフォルダも、そのまま保存先になる（v2.2.3）。ほかのファイルを残す道を確かめるため、別のファイルを置く
  report(true, `選んだフォルダの道: ${isNetworkPath(SHARE) ? 'このパソコンの共有（UNC）' : 'ローカル'}`);
  try {
    const first = await moveOut(h);
    if (!first.moved) return false; // 移せなかった時は、後の場面を確かめられない
    let ok = first.ok;
    ok = (await reopen(h, first.materials)) && ok;
    ok = (await unreachable(h)) && ok;
    ok = (await inUseAndBack(h)) && ok;
    ok = (await checkDataFolders(h, { userData: USER_DATA, source: TARGET, share: SHARE, outside: path.join(path.dirname(SHARE), '出力の置き場'), appName: SYS_NAME, report, askLog: ASK_LOG, asked, clearAsked })) && ok;
    return ok;
  } finally {
    await killLeftovers();
  }
};
