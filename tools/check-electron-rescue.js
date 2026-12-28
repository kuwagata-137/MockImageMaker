// tools/check-electron.js の場面 17（保存できなかった変更のコピー。v2.2.2 の K1）。本物の Electron のアプリをウィンドウを表示せずに起動し、次を確かめる。
//  1. データの保存先（.devdata/check-rescue-share の中のフォルダ）に書けないまま終了すると、保存先と、データのハッシュを記録したコピーを残す。
//     起動し直すと、聞かずにコピーを読み込み、データの保存先に保存して、コピーを削除する
//  2. コピーを残した後に、ほかのパソコンが保存した時は、AI の入口からの起動（--background）でも、始める前に選ぶ。［コピーで開く］で、今のデータを別の名前で残す
//  3. 既定の場所に戻した時は、コピーを読み込まずに残し、最初の画面の帯で通知する（既定の場所のデータは変わらない）
// 聞くウィンドウは表示しない（環境変数 MIM_DATA_ANSWERS で答える）。保存先は .devdata/check-userData-rescue（毎回消してから始め、終わったら消す）。
// node tools/check-electron.js --only=rescue で、この 17 だけを動かす。
'use strict';

const fs = require('fs');
const path = require('path');
const { open, closeApp, killLeftovers, waitFor, saved } = require('./check-electron-materials-app');
const { removeTree } = require('./material-sample-place');

const ROOT = path.resolve(__dirname, '..');
const USER_DATA = path.join(ROOT, '.devdata', 'check-userData-rescue');
const SHARE = path.join(ROOT, '.devdata', 'check-rescue-share');
const DATA = path.join(SHARE, 'モックイメージメーカー');
const ASK_LOG = path.join(ROOT, '.devdata', 'check-rescue-ask.log');
const LOCATION = path.join(USER_DATA, 'data-location.json');

const report = (ok, label, detail = '') => { console.log(`${ok ? 'OK' : 'NG'} 保存できなかった変更のコピー: ${label}${detail ? ` … ${detail}` : ''}`); return ok; };
const readState = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'designs.json'), 'utf8'));
const nameOf = (dir) => readState(dir).designs[0].name;
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
const copies = () => list(path.join(USER_DATA, 'unsaved-changes')).filter((n) => /^designs-[0-9a-f]{12}\.json$/.test(n));
const notLoaded = () => list(DATA).filter((n) => n.startsWith('designs-not-loaded-'));
const useDir = (dir) => fs.writeFileSync(LOCATION, JSON.stringify({ version: 1, dir, cleanup: null }));
// データの保存先に書けない状態（同じ名前のファイル）にする・戻す
const block = () => { fs.renameSync(DATA, `${DATA}-off`); fs.writeFileSync(DATA, ''); };
const unblock = () => { fs.unlinkSync(DATA); fs.renameSync(`${DATA}-off`, DATA); };
const shownName = (page) => page.evaluate(() => window.__test__.store.state.designs[0].name);
const bannerOf = (page) => page.evaluate(() => { const b = document.querySelector('#banner'); return b.hidden ? '' : b.textContent; });

// 名前を name に変更し、データの保存先に書けないまま終了する
async function quitUnsaved(h, name) {
  const app = await open(h, USER_DATA);
  block();
  await app.page.evaluate((n) => { const T = window.__test__; T.actions.renameDesign(T.store.state.designs[0].id, n); }, name);
  await saved(app.page).catch(() => {}); // 書けないので、保存の失敗が返る
  const code = await closeApp(h, app);
  unblock();
  return code;
}

async function autoLoad(h) {
  const first = await open(h, USER_DATA);
  await first.page.evaluate(() => { window.__test__.actions.createDesign('顧客管理', 'kintone'); });
  await saved(first.page);
  await closeApp(h, first);
  const code = await quitUnsaved(h, '顧客管理 2');
  let ok = report(code === 0 && copies().length === 1 && nameOf(DATA) === '顧客管理', '書けないまま終了すると、保存先ごとのコピーを残す', copies().join());
  const app = await open(h, USER_DATA, { MIM_DATA_ASK_LOG: ASK_LOG });
  const [name, banner] = [await shownName(app.page), await bannerOf(app.page)];
  const written = await waitFor(() => nameOf(DATA) === '顧客管理 2' && !copies().length, 15000);
  await closeApp(h, app);
  ok = report(name === '顧客管理 2' && banner.includes('コピーから読み込みました') && written && !fs.existsSync(ASK_LOG),
    '起動し直すと、聞かずにコピーを読み込み、保存先に保存して、コピーを削除する', banner) && ok;
  return ok;
}

async function chooseInBackground(h) {
  await quitUnsaved(h, '顧客管理 3');
  const other = readState(DATA);
  other.designs[0].name = 'ほかのパソコンの変更';
  fs.writeFileSync(path.join(DATA, 'designs.json'), JSON.stringify(other));
  const app = await open(h, USER_DATA, { MIM_DATA_ANSWERS: JSON.stringify(['copy']), MIM_DATA_ASK_LOG: ASK_LOG }, ['--background']);
  const kinds = fs.readFileSync(ASK_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l).kind);
  const name = await shownName(app.page);
  const written = await waitFor(() => nameOf(DATA) === '顧客管理 3' && !copies().length, 15000);
  const ready = await waitFor(() => fs.existsSync(path.join(USER_DATA, 'automation.json')), 15000);
  await closeApp(h, app);
  const kept = notLoaded().map((n) => JSON.parse(fs.readFileSync(path.join(DATA, n), 'utf8')).designs[0].name);
  return report(kinds.join() === 'rescue' && name === '顧客管理 3' && written && ready && kept.join() === 'ほかのパソコンの変更',
    'ほかのパソコンが保存した後は、--background の起動でも選び、［コピーで開く］で今のデータを別の名前で残す', `聞いた中身 ${kinds.join()} ／ 残したデータ ${kept.join()}`);
}

async function backToDefault(h) {
  await quitUnsaved(h, '顧客管理 4');
  const home = path.join(USER_DATA, 'data');
  fs.mkdirSync(home, { recursive: true });
  const data = readState(DATA);
  data.designs[0].name = '既定の場所のデータ';
  fs.writeFileSync(path.join(home, 'designs.json'), JSON.stringify(data));
  fs.unlinkSync(LOCATION);
  const app = await open(h, USER_DATA);
  const [name, banner] = [await shownName(app.page), await bannerOf(app.page)];
  await closeApp(h, app);
  return report(name === '既定の場所のデータ' && nameOf(home) === '既定の場所のデータ' && copies().length === 1 && banner.includes('読み込みませんでした'),
    '既定の場所に戻した時は、コピーを読み込まずに残し、帯で通知する', banner);
}

module.exports = async function checkRescueScene(h) {
  // 終了した直後の Electron は、しばらくファイルを使用していることがあるので、消せるまでやり直す
  const clear = async () => {
    for (let n = 0; ; n += 1) {
      try {
        [USER_DATA, SHARE].forEach(removeTree);
        if (fs.existsSync(ASK_LOG)) fs.unlinkSync(ASK_LOG);
        return;
      } catch (err) {
        if (n >= 30) throw err;
        await h.sleep(1000);
      }
    }
  };
  await clear();
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(USER_DATA, { recursive: true });
  useDir(DATA);
  try {
    const results = [await autoLoad(h), await chooseInBackground(h), await backToDefault(h)];
    return results.every(Boolean);
  } finally {
    await killLeftovers();
    await clear();
  }
};
