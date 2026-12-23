// tools/check-electron.js の場面 15（保存状態表示。v2.2.0 段階 4）。本物の Electron のアプリをウィンドウを表示せずに起動し、
// 上の帯の「保存中」「保存済み 時刻」が、designs.json への実際の書き込みと合うことを確かめる。
//  1. 画面設計の名前を続けて変更し、変更の直後は「保存中」、「保存済み」と表示した時点で、ファイルの中身が変更後になっている（ファイルの更新日時が、表示した時刻より前）
//  2. データのフォルダに書けない時は「保存できていません」と赤い帯を表示し、「保存済み」を残さない。書けるようになった後の変更で「保存済み」に戻り、赤い帯を閉じる
//  3. 書けない間の変更は、main が書き直した時（30 秒ごと）に、変更しなくても「保存済み」に戻る
//  4. 欄を離れずに文字を入力し、2 秒後に強制終了しても、起動し直すと文字が残っている（右のパネルの説明と、スイムレーン図の図の上の文字の欄）
// 保存先は .devdata/check-userData-save（毎回消してから始め、終わったら消す）。node tools/check-electron.js --only=save-state で、この 15 だけを動かす。
'use strict';

const fs = require('fs');
const path = require('path');
const { open, closeApp, killLeftovers } = require('./check-electron-materials-app');

const USER_DATA = path.join(path.resolve(__dirname, '..'), '.devdata', 'check-userData-save');
const DATA = path.join(USER_DATA, 'data');
const OFF = path.join(USER_DATA, 'data-off');
const FILE = path.join(DATA, 'designs.json');
const REWRITE_WAIT_MS = 50000; // main が書き直す間隔（30 秒）より長く待つ

const report = (ok, label, detail = '') => { console.log(`${ok ? 'OK' : 'NG'} 保存状態表示: ${label}${detail ? ` … ${detail}` : ''}`); return ok; };
const savedName = () => JSON.parse(fs.readFileSync(FILE, 'utf8')).designs[0].name;
const stateOf = (page) => page.evaluate(() => ({
  text: document.querySelector('#save-state').textContent.trim(), at: Date.parse(window.__test__.saveState.at), banner: !document.querySelector('#banner').hidden,
}));
// 名前を変更し、変更の直後の表示を返す
const rename = (page, name) => page.evaluate((n) => {
  const T = window.__test__;
  T.actions.renameDesign(T.ui.designId, n);
  return document.querySelector('#save-state').textContent.trim();
}, name);
const waitText = (page, head, timeout = 15000) => page.waitForFunction((h) => document.querySelector('#save-state').textContent.trim().startsWith(h), { timeout, polling: 5 }, head);

async function checkSaves(page) {
  const lines = [];
  for (let i = 1; i <= 10; i += 1) {
    const first = await rename(page, `顧客管理 ${i}`);
    await waitText(page, '保存済み');
    const s = await stateOf(page);
    lines.push({ ok: first === '保存中' && savedName() === `顧客管理 ${i}` && fs.statSync(FILE).mtimeMs <= s.at + 1, late: Math.round(s.at - fs.statSync(FILE).mtimeMs), text: s.text });
  }
  return report(lines.every((x) => x.ok), '10 回の変更で、「保存中」の後、ファイルに書き終えてから「保存済み」と表示する', `書き終わりから表示まで ${lines.map((x) => x.late).join('・')} ms ／ 表示「${lines.at(-1).text}」`);
}
// data フォルダを、書けない状態（同じ名前のファイル）にする・戻す
const blockData = () => { fs.renameSync(DATA, OFF); fs.writeFileSync(DATA, ''); };
const unblockData = () => { fs.unlinkSync(DATA); fs.renameSync(OFF, DATA); };

async function checkFailure(page, { again }) {
  blockData();
  const first = await rename(page, again ? '失敗した変更' : '書き直しを待つ変更');
  await waitText(page, '保存できていません', 30000);
  const ng = await stateOf(page);
  unblockData();
  const failedOk = report(first === '保存中' && ng.banner, '書けない時は「保存できていません」と赤い帯を表示する', `表示「${ng.text}」`);
  const t0 = Date.now();
  if (again) await rename(page, '次の変更');
  await waitText(page, '保存済み', REWRITE_WAIT_MS);
  const ok = await stateOf(page);
  const name = savedName();
  return report(!ok.banner && name === (again ? '次の変更' : '書き直しを待つ変更'), again ? '書けるようになった後の変更で「保存済み」に戻り、赤い帯を閉じる' : 'main が書き直した時に、変更しなくても「保存済み」に戻る',
    `${((Date.now() - t0) / 1000).toFixed(1)} 秒後 ／ ファイルの名前「${name}」`) && failedOk;
}

// 欄を離れずに入力し、2 秒後に強制終了する。起動し直して read が返す文字を確かめる。戻り値は { ok, app（起動し直したアプリ） }
async function checkKilledWhileTyping(h, { page }, { name, text, read }) {
  await page.keyboard.type(text);
  const typing = (await stateOf(page)).text;
  await new Promise((r) => setTimeout(r, 2000));
  const before = await stateOf(page);
  const inApp = await page.evaluate(read);
  await killLeftovers(); // 起動した Electron を、子のプロセスごと強制終了する
  const app = await open(h, USER_DATA);
  const after = await app.page.evaluate(read);
  return { app, ok: report(typing === '入力中' && before.text.startsWith('保存済み') && inApp !== text && after === text, `${name}に入力し、欄を離れずに 2 秒後に強制終了しても、文字が残る`, `入力の直後「${typing}」 ／ 2 秒後「${before.text}」 ／ 起動し直した後「${after}」`) };
}
async function checkKills(h, app) {
  await app.page.evaluate(() => { const T = window.__test__; T.actions.updateDesignInfo(T.ui.designId, { description: '' }); });
  await waitText(app.page, '保存済み');
  await app.page.click('#side-settings [data-field="design-desc"]');
  const first = await checkKilledWhileTyping(h, app, { name: '画面設計の説明', text: '備品の貸出と返却を記録する。', read: () => window.__test__.store.state.designs[0].description });
  await first.app.page.evaluate(() => {
    const T = window.__test__;
    const id = T.actions.createSystem({ name: '備品の貸出' });
    T.actions.addRole(id, '総務');
    T.openSystem(id, { panel: 'swimlane' });
    T.openSwimEditor('role', T.store.state.systems[0].roles[0].id);
  });
  await waitText(first.app.page, '保存済み');
  const second = await checkKilledWhileTyping(h, first.app, { name: '図の上の文字の欄', text: '管理部', read: () => window.__test__.store.state.systems[0].roles[0].name });
  return { app: second.app, ok: first.ok && second.ok };
}

module.exports = async function checkSaveStateScene(h) {
  fs.rmSync(USER_DATA, { recursive: true, force: true });
  try {
    const app = await open(h, USER_DATA);
    const { page } = app;
    const start = (await stateOf(page)).text;
    await page.evaluate(() => { const T = window.__test__; const d = T.actions.createDesign('顧客管理', 'kintone'); T.openDesign(d.id || d); });
    await waitText(page, '保存済み');
    const results = [report(start === '自動保存', '起動した直後は、時刻を表示しない', `表示「${start}」`), await checkSaves(page), await checkFailure(page, { again: true }), await checkFailure(page, { again: false })];
    const kills = await checkKills(h, app);
    results.push(kills.ok);
    await closeApp(h, kills.app);
    return results.every(Boolean);
  } finally {
    await killLeftovers();
    fs.rmSync(USER_DATA, { recursive: true, force: true });
  }
};
