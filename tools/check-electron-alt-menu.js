// tools/check-electron.js の場面 16（ドラッグ中の Alt。v2.2.0 段階 3 の監査の指摘）。本物の Electron のアプリをウィンドウを表示せずに起動し、
// アイテムを動かしている途中で Alt を押して放しても、アプリのメニューへフォーカスが移らないことを確かめる。
// 見分け方: メニューバーを「Alt で表示する」設定（autoHideMenuBar）にすると、Alt がメニューまで届いた時だけ、メニューバーが表示される。
// 初めに、ドラッグしていない時の Alt で表示されることを確かめる（この見分け方が効いている証拠）。
// 保存先は .devdata/check-userData-alt（終わったら消す）。node tools/check-electron.js --only=alt-menu で、この 16 だけを動かす。
'use strict';

const fs = require('fs');
const path = require('path');
const { open, closeApp, killLeftovers } = require('./check-electron-materials-app');

const USER_DATA = path.join(path.resolve(__dirname, '..'), '.devdata', 'check-userData-alt');
const report = (ok, label, detail) => { console.log(`${ok ? 'OK' : 'NG'} ドラッグ中の Alt: ${label} … ${JSON.stringify(detail)}`); return ok; };

module.exports = async function checkAltMenu(kit) {
  const { evalInMain, sleep, MAIN_PORT } = kit;
  const WIN = "require('electron').BrowserWindow.getAllWindows()[0]";
  const menuShown = () => evalInMain(`${WIN}.isMenuBarVisible()`);
  const hideMenu = () => evalInMain(`${WIN}.setAutoHideMenuBar(true); ${WIN}.setMenuBarVisibility(false); ${WIN}.isMenuBarVisible()`);
  const alt = async (type) => { await evalInMain(`${WIN}.webContents.sendInputEvent({ type: '${type}', keyCode: 'Alt'${type === 'keyDown' ? ", modifiers: ['alt']" : ''} }); 0`); await sleep(200); };
  const app = await open(kit, USER_DATA, {}, [`--inspect=${MAIN_PORT}`]);
  const { page } = app;
  try {
    await page.evaluate(() => {
      const T = window.__test__;
      const id = T.actions.createDesign({ name: '顧客管理', target: 'kintone', device: 'pc', screenName: '一覧' });
      T.openDesign(typeof id === 'string' ? id : id.id);
      const s = T.currentScreen();
      T.actions.addPart(T.ui.designId, s.id, 'button', { x: 203, y: 104 });
      T.actions.addPart(T.ui.designId, s.id, 'button', { x: 600, y: 320 });
    });
    const before = await hideMenu();
    await alt('keyDown'); await alt('keyUp');
    const control = await menuShown();
    const okControl = report(!before && control, 'ドラッグしていない時は、Alt でメニューバーが表示される（見分け方の確認）', { before, control });
    await hideMenu();
    const at = await page.evaluate(() => { const els = document.querySelectorAll('#stage .part'); const r = els[els.length - 1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.mouse.move(...at);
    await page.mouse.down();
    await page.mouse.move(at[0] - 60, at[1] + 20, { steps: 4 });
    // 対照: アプリが Alt を止めない時（preventDefault を効かなくする）は、ドラッグ中の Alt もメニューに届く
    await page.evaluate(() => { window.realPrevent = Event.prototype.preventDefault; Event.prototype.preventDefault = () => {}; });
    await alt('keyDown'); await alt('keyUp');
    const loose = await menuShown();
    await page.evaluate(() => { Event.prototype.preventDefault = window.realPrevent; });
    const okLoose = report(loose, '止めなければ、ドラッグ中の Alt でもメニューバーが表示される（修正前の動き）', { loose });
    await hideMenu();
    const tip = () => page.evaluate(() => (document.querySelector('#align-tip') || {}).textContent);
    await alt('keyDown');
    const down = await tip();
    await alt('keyUp');
    const mid = { shown: await menuShown(), down, up: await tip() };
    const okMid = report(!mid.shown && /止めています/.test(down || '') && /押すと/.test(mid.up || ''), '押して放しても、メニューバーが表示されず、吸着だけが切り替わる', mid);
    await alt('keyDown');
    await page.mouse.up();
    await alt('keyUp');
    const after = await menuShown();
    const okAfter = report(!after, '押したままマウスを放し、その後に Alt を放しても、メニューバーが表示されない', { after });
    await alt('keyDown'); await alt('keyUp');
    const again = await menuShown();
    return report(again, 'ドラッグが終わった後の Alt は、今までどおりメニューに届く', { again }) && okControl && okLoose && okMid && okAfter;
  } finally {
    await closeApp(kit, app).catch(() => {});
    await killLeftovers();
    fs.rmSync(USER_DATA, { recursive: true, force: true });
  }
};
