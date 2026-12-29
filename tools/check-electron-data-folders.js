// tools/check-electron-data-location.js の場面 5（v2.2.2 のフォルダ作成ルールの見直し・v2.2.3 の「AI の出力」の整理）。本物の Electron のアプリをウィンドウを表示せずに起動し、
// v2.2.2 の配置（「〇〇\モックイメージメーカー」と、その中の「AI の出力」）から、v2.2.3 の配置（直下にアプリごとのフォルダ）へ移る流れを確かめる。
//  a 起動すると、データの保存先の中の「AI の出力」の判別できるファイルを、直下のアプリごとのフォルダへ自動で整理し、帯で知らせる。判別できないファイルは残す
//  b v2.2.2 で AI の出力の保存先を別に選んだパソコンの設定（aiDir）を置く。［AI の出力の保存先を既定に戻す…］だけを表示し、押すと、今ある出力を移して直下へ整理する
//  c ［1 段上のフォルダへ移す…］: 1 段上に別のファイルがある間は断る。なくなった後に、データとアプリごとのフォルダを移して終わる（ウィンドウを表示しない起動では再起動しない）
//  d 前のフォルダを使っているほかのパソコンの代わりに、指し先を前のフォルダに戻して起動する: 切り替えを聞き、［切り替える］で移した先のデータで開く
// どのフォルダも .devdata/check-dl-share の中（実際の共有フォルダには触らない）。
'use strict';

const fs = require('fs');
const path = require('path');
const { open, closeApp } = require('./check-electron-materials-app');
const { copyFolder } = require('../data-folder');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const place = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const BASE_NAMES = ['files', 'ai-memory', 'AI の出力'];
// 直下のアプリごとのフォルダ（名前に「_」があるフォルダ）
const appFolderOf = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => n.includes('_') && !BASE_NAMES.includes(n) && fs.statSync(path.join(dir, n)).isDirectory()) : null);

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
// 最初の画面の帯に、pattern の文が出るまで待つ。戻り値は帯の文（出ない時は ''）
const bannerText = (page, pattern) => page.waitForFunction((p) => { const b = document.querySelector('#banner'); return b && !b.hidden && b.textContent.includes(p) && b.textContent; }, { timeout: 60000 }, pattern)
  .then((v) => v.jsonValue(), () => '');

// source はデータのあるフォルダ（場面 1〜4 の保存先）。share の中に「旧構成\モックイメージメーカー」を作り、v2.2.2 の配置を置く。outside は v2.2.2 で別に選んだ AI の出力の置き場
module.exports = async function checkDataFolders(h, { userData, source, share, outside, appName, report, askLog, asked, clearAsked }) {
  const locFile = path.join(userData, 'data-location.json');
  const legacy = path.join(share, '旧構成', 'モックイメージメーカー');
  const upper = path.dirname(legacy);
  const inbox = path.join(legacy, 'AI の出力');
  const doc = `${appName}_アプリ設計書`;
  fs.mkdirSync(legacy, { recursive: true });
  fs.copyFileSync(path.join(source, 'designs.json'), path.join(legacy, 'designs.json'));
  await copyFolder(path.join(source, 'files'), path.join(legacy, 'files')); // fs.cpSync は、共有の道と日本語の名前で Node ごと落ちることがある
  place(path.join(inbox, `${doc}.pdf`), 'old');
  place(path.join(inbox, `${doc} (2).pdf`), 'new');
  place(path.join(inbox, 'メモ.txt'), '判別できない');
  fs.utimesSync(path.join(inbox, `${doc}.pdf`), new Date(2026, 11, 1), new Date(2026, 11, 1));

  // a 起動の後の自動の整理
  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: legacy, cleanup: null }));
  const app = await open(h, userData);
  const notice = await bannerText(app.page, 'アプリごとのフォルダへ移しました');
  const folder = appFolderOf(legacy);
  const at = (...p) => path.join(legacy, folder || '?', ...p);
  let ok = report(!!notice && !!folder && fs.readFileSync(at(`${doc}.pdf`), 'utf8') === 'new' && fs.readdirSync(at('旧版')).length === 1
    && fs.readdirSync(inbox).join() === 'メモ.txt', '起動すると、「AI の出力」の判別できるファイルを直下のアプリごとのフォルダへ整理し、帯で知らせる（判別できないファイルは残す）',
  notice || JSON.stringify({ banner: await app.page.evaluate(() => { const b = document.querySelector('#banner'); return b ? `${b.hidden ? '（隠れている）' : ''}${b.textContent}` : 'なし'; }), folder, inbox: fs.readdirSync(inbox) }));
  const info = await app.page.evaluate(() => window.dataLocationAPI.info());
  ok = report(info.ai.dir === legacy && info.ai.loose === 1, '整理の後は、AI の出力の置き場所がデータの保存先で、整理する物が 1 件（判別できないファイル）', `${info.ai.dir}・${info.ai.loose} 件`) && ok;
  await closeApp(h, app, 'page');

  // b v2.2.2 で別に選んだ AI の出力の保存先を、既定に戻す
  const ai = path.join(outside, 'AI の出力');
  place(path.join(ai, folder || '?', '別紙.pdf'), 'extra');
  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: legacy, cleanup: null, aiDir: ai }));
  const custom = await open(h, userData, { MIM_DATA_FOLDER: outside });
  await custom.page.evaluate(() => window.__test__.runCommand('dataLocation'));
  await custom.page.waitForSelector('#dialog-root [data-dl-ai="default"]', { timeout: 15000 });
  const noChoose = await custom.page.evaluate(() => !document.querySelector('#dialog-root [data-dl-ai="choose"]'));
  await custom.page.click('#dialog-root [data-dlg="cancel"]');
  await dialogClosed(custom.page);
  ok = report(noChoose, 'v2.2.3 では［AI の出力の保存先を変更する…］を表示せず、v2.2.2 で選んだ保存先には［AI の出力の保存先を既定に戻す…］だけを表示する') && ok;
  const text = await pressThrough(custom.page, '[data-dl-ai="default"]', 'AI の出力の保存先を既定に戻す');
  await dialogClosed(custom.page);
  const merged = await bannerText(custom.page, 'アプリごとのフォルダへ移しました');
  const loc = readJson(locFile);
  ok = report(text.includes(legacy) && !loc.aiDir && !!merged && fs.readFileSync(at('別紙.pdf'), 'utf8') === 'extra' && fs.readdirSync(inbox).join() === 'メモ.txt',
    '［AI の出力の保存先を既定に戻す…］で、今ある出力をデータの保存先へ移し、直下のアプリごとのフォルダへ整理する', merged) && ok;

  // c 1 段上のフォルダへ移す
  const otherFile = path.join(upper, '別の業務.txt');
  fs.writeFileSync(otherFile, 'x');
  const blocked = await custom.page.evaluate(() => window.dataLocationAPI.info());
  ok = report(blocked.up.show && !blocked.up.ok && blocked.up.reason.includes(path.basename(otherFile)), '1 段上のフォルダに別のファイルがある時は、移せない理由を返す', blocked.up.reason) && ok;
  fs.unlinkSync(otherFile);
  await pressThrough(custom.page, '[data-dl-up]', 'データを 1 段上のフォルダへ移す');
  const code = await h.withTimeout(custom.child.exited, 120000, 'データを 1 段上へ移した後に、アプリが終わらない');
  custom.browser.disconnect();
  const moved = readJson(locFile);
  ok = report(code === 0 && moved.dir === upper && fs.existsSync(path.join(upper, 'designs.json')) && fs.existsSync(path.join(upper, folder || '?', `${doc}.pdf`))
    && fs.existsSync(path.join(legacy, 'designs.json')) && fs.existsSync(path.join(legacy, 'data-moved.json')),
  '［1 段上のフォルダへ移す…］で、データとアプリごとのフォルダを移して終わり、前のフォルダに「移動済み」の印を置く', fs.readdirSync(upper).join('・')) && ok;

  // d 前のフォルダで起動する
  fs.writeFileSync(locFile, JSON.stringify({ version: 1, dir: legacy, cleanup: null }));
  clearAsked();
  const again = await open(h, userData, { MIM_DATA_ANSWERS: JSON.stringify(['switch']), MIM_DATA_ASK_LOG: askLog });
  const after = await again.page.evaluate(() => window.dataLocationAPI.info());
  const apps = await again.page.evaluate(() => window.__test__.store.state.systems.length);
  ok = report(asked().join() === 'moved' && after.dir === upper && after.ai.dir === upper && !after.up.show && apps === 1,
    '前のフォルダで起動すると、切り替えを聞き、［切り替える］で移した先のデータで開く', `聞いた中身 ${asked().join('・')}・アプリ ${apps} 件`) && ok;

  // e 「旧版」のファイルを削除する（v2.3.0）。利用者のファイルと最新版は残す
  const oldDir = path.join(upper, folder || '?', '旧版');
  place(path.join(oldDir, '提出.txt'), '利用者');
  await again.page.evaluate(() => window.__test__.runCommand('dataLocation'));
  await again.page.waitForSelector('#dialog-root [data-dl-old]:not(:disabled)', { timeout: 15000 });
  await again.page.click('#dialog-root [data-dl-old]');
  await again.page.waitForSelector('#dialog-root [data-old-all]', { timeout: 15000 });
  await again.page.click('#dialog-root [data-old-all]');
  await again.page.click('#dialog-root [data-dlg="ok"]');
  await dialogClosed(again.page);
  ok = report(fs.readdirSync(oldDir).join() === '提出.txt' && fs.existsSync(path.join(upper, folder || '?', `${doc}.pdf`)),
    '［旧版を削除する…］で、「旧版」の日時付きの名前のファイルだけを削除する（利用者のファイルと最新版は残す）', fs.readdirSync(oldDir).join('・')) && ok;
  await closeApp(h, again, 'page');
  return ok;
};
