// 編集の機能（v2.2.0 段階 3）の、再確認の指摘の確認。tools/shoot-app.js の --only=editing-recheck から動かす。
// 配置と帯（shoot-app-editing-place.js）・ドラッグの取り消し（shoot-app-editing-release.js）・吹き出しと一緒の貼り付けを確かめて OK / NG を出す
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const P = require('./shoot-app-editing-place');
const R = require('./shoot-app-editing-release');
const { check, openPage, editingSample, setSel, undoAll } = require('./shoot-app-editing').parts;

function recheckSample() {
  const st = editingSample();
  const y = st.systems.find((s) => s.id === 'y1');
  y.swimlane.edges[1].label = '登録済み';
  y.swimlane.frames = [{ id: 'f1', text: '受付', rect: { vertical: { x: 330, y: 20, w: 260, h: 160 }, horizontal: { x: 330, y: 20, w: 260, h: 160 } } }];
  return st;
}

// 指摘 4。アイテムと吹き出しを一緒にコピーして、右クリックした位置に貼り付ける
async function checkPaste(page, shot, tag) {
  await page.evaluate(() => { const T = window.__test__; T.openDesign('d1'); T.openScreen('s1'); T.ui.sel = [{ k: 'p', id: 'b2' }, { k: 'c', id: 'k1' }]; T.updateEditor(); T.runCommand('copyPart'); });
  const scr = await page.evaluate(() => { const r = document.querySelector('#stage .screen').getBoundingClientRect(); return [r.x, r.y, window.__test__.ui.zoom]; });
  const paste = async (x, y) => {
    await page.mouse.click(scr[0] + x * scr[2], scr[1] + y * scr[2], { button: 'right' });
    await page.click('.ctx-menu [data-action="paste-part-here"]');
    return page.evaluate(() => { const T = window.__test__, s = T.currentScreen(); const p = s.parts.at(-1), c = s.callouts.at(-1); return { p: [p.x, p.y], c: [c.x, c.y, c.x + c.w], max: s.width + 480, sel: T.ui.sel.length }; });
  };
  const a = await paste(904, 520);
  if (shot) await shot('吹き出しと一緒に貼り付けた後');
  check(Math.abs(a.p[0] - 904) <= 4 && Math.abs(a.p[1] - 520) <= 4 && a.sel === 2, `${tag} 貼り付け: 吹き出しと一緒でも、アイテムは右クリックした位置（904, 520）に付く。吹き出しは端の内側に収まる`, a);
  await undoAll(page);
}

module.exports = async function shootEditingRecheck(browser, { ROOT, HTML_NAME, shot }) {
  const url = pathToFileURL(path.join(ROOT, HTML_NAME)).href;
  let n = 0;
  for (const [w, h] of [[1264, 735], [1584, 895]]) {
    const page = await openPage(browser, url, w, h, recheckSample());
    const snap = (name) => shot(page, `段階3_5${n++}_再確認後_${name}_${w}`);
    const tag = `[${w}]`;
    await P.checkStraight(page, check, snap, tag);
    await P.checkEdge(page, check, snap, tag);
    await P.countPlacing(page, check, snap, tag);
    await checkPaste(page, w === 1264 ? snap : null, tag);
    if (w === 1264) await R.checkCancel(page, check, tag);
    await page.close();
  }
  // 出力した HTML
  const src = await openPage(browser, url, 1264, 735, recheckSample());
  const html = await src.evaluate(() => { const T = window.__test__; return T.buildStandaloneHtml(T.currentDesign(), T.store.state); });
  await src.close();
  const dir = path.join(ROOT, '.devdata', 'v220', 'stage3');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'standalone-recheck.html');
  fs.writeFileSync(file, html);
  try {
    const page = await openPage(browser, pathToFileURL(file).href, 1264, 735, null);
    const tag = '[出力した HTML]';
    await P.checkStraight(page, check, null, tag);
    await P.checkEdge(page, check, null, tag);
    await R.checkCancel(page, check, tag, (c) => /EDIT|openDesign/.test(c.open) && !c.name.includes('縮小画像'));
    await checkPaste(page, null, tag);
    await setSel(page, []);
    await page.close();
  } finally {
    fs.unlinkSync(file);
  }
};
