// tools/check-electron-data-location.js の場面 5（v2.2.2 のフォルダ作成ルールの見直し。質問 q219）。本物の Electron のアプリをウィンドウを表示せずに起動し、
// ウィンドウ「データの保存先」のボタンを、推奨の順序（出力ファイルの整理 → 1 段上）で押して確かめる。
//  a v2.2.2 で AI の出力の保存先を別に選んだパソコンの設定（aiDir）を置く。v2.2.3 では［AI の出力の保存先を変更する…］を表示しない
//  b ［出力ファイルを整理する…］: 直下のファイルを、アプリごとのフォルダへ移す
//  c ［1 段上のフォルダへ移す…］: 1 段上に別のファイルがある間は断る。なくなった後に、データを移して終わる（ウィンドウを表示しない起動では再起動しない）。起動し直すと、移した先のデータで開く
//  d 前のフォルダを使っているほかのパソコンの代わりに、指し先を前のフォルダに戻して起動する: 切り替えを聞き、［切り替える］で移した先のデータで開く
// どのフォルダも .devdata/check-dl-share の中（実際の共有フォルダには触らない）。
'use strict';

const fs = require('fs');
const path = require('path');
const { open, closeApp } = require('./check-electron-materials-app');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const place = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// ウィンドウ「データの保存先」を開いてボタンを押し、題名 title の確認のウィンドウの肯定のボタンを押す
async function pressThrough(page, button, title) {
  await page.evaluate(() => window.__test__.runCommand('dataLocation'));
  await page.waitForSelector(`#dialog-root ${button}:not(:disabled)`, { timeout: 15000 });
  await page.click(`#dialog-root ${button}`);
  await page.waitForFunction((t) => (document.querySelector('#dialog-root .modal h2') || {}).textContent === t, { timeout: 15000 }, title);
  const text = await page.evaluate(() => document.querySelector('#dialog-root .modal-body').innerText);
  await page.click('#dialog-root [data-dlg="ok"]');
  return text;
}
const dialogClosed = (page) => page.waitForFunction(() => !document.querySelector('#dialog-root .modal'), { timeout: 60000 });

// target は「〇〇\モックイメージメーカー」（データがある）。outside は AI の出力を置く、データの外のフォルダ
module.exports = async function checkDataFolders(h, { userData, target, outside, appName, otherFile, report, askLog, asked, clearAsked }) {
  const locFile = path.join(userData, 'data-location.json');
  const upper = path.dirname(target);
  const doc = `${appName}_アプリ設計書`;
  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: target, cleanup: null }));
  fs.readdirSync(target).filter((n) => n.startsWith('in-use')).forEach((n) => fs.unlinkSync(path.join(target, n))); // 場面 4 の、ほかのパソコンの印
  place(path.join(target, 'AI の出力', `${doc}.pdf`), 'old');
  place(path.join(target, 'AI の出力', `${doc} (2).pdf`), 'new');
  fs.utimesSync(path.join(target, 'AI の出力', `${doc}.pdf`), new Date(2026, 11, 1), new Date(2026, 11, 1));
  fs.mkdirSync(outside, { recursive: true });
  const ai = path.join(outside, 'AI の出力');

  // v2.2.2 のパソコンが、AI の出力の保存先をデータの外へ変更した後の状態を置く（v2.2.3 から、画面では変更できない）
  fs.mkdirSync(ai, { recursive: true });
  for (const n of fs.readdirSync(path.join(target, 'AI の出力'))) fs.copyFileSync(path.join(target, 'AI の出力', n), path.join(ai, n));
  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: target, cleanup: null, aiDir: ai }));
  const app = await open(h, userData, { MIM_DATA_FOLDER: outside });
  await app.page.evaluate(() => window.__test__.runCommand('dataLocation'));
  await app.page.waitForSelector('#dialog-root [data-dl-ai="default"]', { timeout: 15000 });
  const noChoose = await app.page.evaluate(() => !document.querySelector('#dialog-root [data-dl-ai="choose"]'));
  await app.page.click('#dialog-root [data-dlg="cancel"]');
  await dialogClosed(app.page);
  let ok = report(noChoose && fs.readdirSync(ai).length === 2, 'v2.2.3 では［AI の出力の保存先を変更する…］を表示せず、v2.2.2 で選んだ保存先には［AI の出力の保存先を既定に戻す…］だけを表示する', fs.readdirSync(ai).join('・'));
  const list = await pressThrough(app.page, '[data-dl-organize]', '出力ファイルを整理する');
  await dialogClosed(app.page);
  const folder = path.join(ai, fs.readdirSync(ai).find((n) => n.includes('_')) || '');
  const latest = path.join(folder, `${doc}.pdf`);
  ok = report(list.includes('2 件を移します') && fs.readdirSync(ai).length === 1 && fs.existsSync(latest) && fs.readFileSync(latest, 'utf8') === 'new'
    && fs.readdirSync(path.join(folder, '旧版')).length === 1, '［出力ファイルを整理する…］で、最新版をアプリのフォルダへ、前のファイルを「旧版」へ移す', path.basename(folder)) && ok;
  const blocked = await app.page.evaluate(() => window.dataLocationAPI.info());
  ok = report(blocked.up.show && !blocked.up.ok && blocked.up.reason.includes(path.basename(otherFile)), '1 段上のフォルダに別のファイルがある時は、移せない理由を返す', blocked.up.reason) && ok;
  fs.unlinkSync(otherFile);
  await pressThrough(app.page, '[data-dl-up]', 'データを 1 段上のフォルダへ移す');
  const code = await h.withTimeout(app.child.exited, 120000, 'データを 1 段上へ移した後に、アプリが終わらない');
  app.browser.disconnect();
  const loc = readJson(locFile);
  ok = report(code === 0 && loc.dir === upper && loc.aiDir === ai && fs.existsSync(path.join(upper, 'designs.json')) && !fs.existsSync(path.join(upper, 'AI の出力'))
    && fs.existsSync(path.join(target, 'designs.json')) && fs.existsSync(path.join(target, 'data-moved.json')),
  '［1 段上のフォルダへ移す…］で、データを移して終わり、前のフォルダに「移動済み」の印を置く', fs.readdirSync(upper).join('・')) && ok;

  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: target, cleanup: null, aiDir: ai }));
  clearAsked();
  const again = await open(h, userData, { MIM_DATA_ANSWERS: JSON.stringify(['switch']), MIM_DATA_ASK_LOG: askLog });
  const info = await again.page.evaluate(() => window.dataLocationAPI.info());
  const apps = await again.page.evaluate(() => window.__test__.store.state.systems.length);
  ok = report(asked().join() === 'moved' && info.dir === upper && info.ai.dir === ai && !info.up.show && apps === 1,
    '前のフォルダで起動すると、切り替えを聞き、［切り替える］で移した先のデータで開く', `聞いた中身 ${asked().join('・')}・アプリ ${apps} 件`) && ok;
  await closeApp(h, again, 'page');
  return ok;
};
