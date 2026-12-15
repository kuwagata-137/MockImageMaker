// 使い方: node tools/shoot-app-system-walk.js [出力先のフォルダ]
// v2.1.0 のシステム全体の操作確認モード（ホーム画面・スペース・アプリケーションランチャー・画面の帯の押せる所）と、操作確認用 HTML の通知を、
// headless の Chrome で撮る（ウィンドウを表示しない）。見本は tools/system-walk-sample.js（架空の業務）。
// 画像の名前は v<版>_操作確認_<番号>_<場面>.png。ビューポートは 1280×800（09 だけ、ウィンドウの幅 1280 の中身の幅 1264）。
// 押す操作は、どれも Puppeteer で実際にマウスとキーを動かす。帯の場所の文字と通知は、ログに OK／NG で出力する（NG があれば終了コード 1）。
'use strict';

const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const W = require('./system-walk-sample');

const OUT = path.resolve(process.argv[2] || path.join(W.ROOT, 'screenshots'));
const VIEW = { width: 1280, height: 800 };
const fails = [];
const errors = [];

async function shot(page, name) {
  await W.sleep(150);
  const file = path.join(OUT, `v${W.VERSION}_操作確認_${name}.png`);
  await page.screenshot({ path: file });
  console.log('saved', path.relative(W.ROOT, file));
}
// 帯の場所の文字が want を含むかを確かめて、ログに出力する
async function expectWhere(page, want, label) {
  const b = await W.bandState(page);
  const ok = !!b.where && b.where.includes(want);
  if (!ok) fails.push(label);
  console.log(`${ok ? 'OK' : 'NG'} ${label}: 場所の文字「${b.where}」（期待「${want}」を含む）`);
  return b;
}
// 入口［操作確認］の 2 つのボタンと縮小表示が、真ん中の欄の枠（.itable）の中に収まるか
async function expectInCard(page) {
  const m = await page.evaluate(() => {
    const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right) }; };
    const card = document.querySelector('[data-action="sys-walk-start"]').closest('.itable').getBoundingClientRect();
    return { card: { l: Math.round(card.left), r: Math.round(card.right) }, start: box('[data-action="sys-walk-start"]'), exp: box('[data-action="sys-walk-export"]'), thumb: box('.rel-walk-thumb') };
  });
  const ok = [m.start, m.exp, m.thumb].every((x) => x && x.l >= m.card.l && x.r <= m.card.r);
  if (!ok) fails.push('01 入口のボタンと縮小表示が枠からはみ出す');
  console.log(`${ok ? 'OK' : 'NG'} 01 入口のボタンと縮小表示が枠の中に収まる:`, JSON.stringify(m));
}
// システムの画面を開き、左の一覧の入口［操作確認］を選ぶ
async function openWalkPanel(page, target) {
  await page.evaluate((t) => window.__test__.openSystem(window.__test__.relationId(t)), target);
  await page.waitForFunction(() => window.__test__.ui.view === 'system');
  await page.click('#sys-list .sys-entry[data-panel="walk"]');
  await W.sleep(150);
}
async function startWalk(page) {
  await page.click('[data-action="sys-walk-start"]');
  await page.waitForSelector('#walk-root .wkh');
  await W.sleep(150);
}
async function endWalk(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#walk-root'));
}

// 01〜04: kintone（システムの画面の入口・ポータル・スペース・画面設計の画面の帯のパンくず）
async function shootKintone(page) {
  await page.click('.sys-list .sys-sec[data-target="kintone"] button.nm'); // 最初の画面の左の一覧の、システムの見出し名
  await page.waitForFunction(() => window.__test__.ui.view === 'system');
  await page.click('#sys-list .sys-entry[data-panel="walk"]');
  await W.sleep(150);
  await expectInCard(page);
  await shot(page, '01_システムの画面（kintone）の入口［操作確認］');
  await startWalk(page);
  await expectWhere(page, 'システム「kintone」／ ポータル', '02 ポータル');
  await shot(page, '02_kintoneのポータル');
  await W.clickAt(page, '#wk-stage .wkh-tile[data-wgo="space"]', '営業管理');
  await expectWhere(page, 'スペース「営業管理」', '03 スペース');
  await shot(page, '03_スペースの画面');
  await W.clickAt(page, '#wk-stage .wkh-tile[data-wgo="design"]', '顧客管理');
  await expectWhere(page, '画面設計「顧客管理」／ 画面「一覧」', '04 顧客管理の一覧');
  const crumb = await W.rectOf(page, '#wk-stage .ktb-crumb .wk-go', 'ポータル');
  if (!crumb) throw new Error('帯のパンくず「ポータル」に押せる印が付いていない');
  await page.mouse.move(crumb.x, crumb.y);
  await shot(page, '04_kintoneの画面設計の画面（帯のパンくずにマウスを乗せた所）');
  await W.clickAt(page, '#wk-stage .ktb-crumb .wk-go', 'ポータル');
  await expectWhere(page, 'システム「kintone」／ ポータル', '04 パンくずの「ポータル」でポータルへ');
  // アプリの中では、範囲の外（Salesforce の取引先）へ移るボタンで、その画面へ移る（帯のシステムの名前も変わる）
  await W.clickAt(page, '#wk-stage .wkh-tile[data-wgo="design"]', '備品貸出');
  await W.clickAt(page, '#wk-stage .part.wk-go', '取引先を見る');
  await expectWhere(page, 'システム「Salesforce」／ 画面設計「取引先」', 'アプリの中で範囲の外のボタンを押すと移る');
  await endWalk(page);
}

// 05〜07・09: Salesforce（ホーム・アプリケーションランチャー・画面設計の画面の帯のタブ・幅 1264 の帯）
async function shootSalesforce(page) {
  await openWalkPanel(page, 'salesforce');
  await startWalk(page);
  await expectWhere(page, 'システム「Salesforce」／ アプリ「営業」／ ホーム', '05 ホーム');
  await shot(page, '05_Salesforceのホーム');
  await W.clickAt(page, '#wk-stage .sfb-waffle.wk-go');
  await expectWhere(page, 'アプリケーションランチャー', '06 アプリケーションランチャー');
  await shot(page, '06_アプリケーションランチャー');
  await W.clickAt(page, '#wk-stage .wkh-items .wk-go', '取引先');
  await expectWhere(page, '画面設計「取引先」／ 画面「一覧」', '07 取引先の一覧');
  const tab = await W.rectOf(page, '#wk-stage .screen-band .sfb-tab.wk-go', '商談');
  if (!tab) throw new Error('帯のタブ「商談」に押せる印が付いていない');
  await page.mouse.move(tab.x, tab.y);
  await shot(page, '07_Salesforceの画面設計の画面（帯のタブにマウスを乗せた所）');
  await page.mouse.move(5, 790); // 帯から離す
  await shootNarrowBand(page); // ［← 戻る（アプリケーションランチャー）］がいちばん長い所で撮る
  await W.clickAt(page, '#wk-stage .screen-band .sfb-tab.wk-go', '商談');
  await expectWhere(page, '画面設計「商談」／ 画面「一覧」', '07 タブ「商談」で商談の一覧へ');
  await W.clickAt(page, '#wk-stage .screen-band .sfb-tab.wk-go', 'レポート');
  const rep = await W.bandState(page);
  const repOk = rep.msg.includes('タブ「レポート」と同じ名前の画面設計がありません');
  if (!repOk) fails.push('07 タブ「レポート」の通知');
  console.log(`${repOk ? 'OK' : 'NG'} 07 タブ「レポート」の通知: 「${rep.msg}」`);
  await endWalk(page);
}

// 09: 帯をウィンドウの幅 1280（中身の幅 1264）で撮る。［← 戻る（…）］・［⌂ ホーム画面に戻る］・［操作確認を終了する］が帯の中に収まるかをログに出力する
async function shootNarrowBand(page) {
  await page.evaluate(() => { const m = document.querySelector('#wk-msg'); if (m) m.hidden = true; });
  await page.setViewport({ width: 1264, height: 800 });
  await W.sleep(200);
  const m = await page.evaluate(() => {
    const band = document.querySelector('#wk-band');
    const br = band.getBoundingClientRect();
    const kids = [...band.children].map((el) => {
      const r = el.getBoundingClientRect();
      return { el: el.dataset.walk || el.className, left: Math.round(r.left), right: Math.round(r.right), clipped: el.scrollWidth > el.clientWidth + 1 };
    });
    return { bandRight: Math.round(br.right), client: band.clientWidth, scroll: band.scrollWidth, kids };
  });
  const btnsIn = m.kids.filter((k) => /^(back|home|end)$/.test(k.el)).every((k) => k.right <= m.bandRight);
  if (!btnsIn || m.scroll > m.client) fails.push('09 幅 1264 の帯のボタンがはみ出す');
  console.log(`${btnsIn && m.scroll <= m.client ? 'OK' : 'NG'} 09 幅 1264 の帯（ボタンが帯の中に収まる）:`, JSON.stringify(m));
  await shot(page, '09_帯（ウィンドウの幅1280・中身の幅1264）');
  await page.setViewport(VIEW);
  await W.sleep(150);
}

// 08: Claude で作るアプリ（標準の見た目の簡単なホーム）
async function shootClaude(page) {
  await openWalkPanel(page, 'claude');
  await startWalk(page);
  await expectWhere(page, 'システム「Claude で作るアプリ」／ ホーム', '08 簡単なホーム');
  await shot(page, '08_Claudeで作るアプリの簡単なホーム');
  await endWalk(page);
}

// 10: 操作確認用 HTML で、範囲の外の画面へのボタン（備品貸出の［取引先を見る］）を押した時の通知
async function shootOutOfScope(browser, page) {
  const file = await W.writeWalkHtml(page, 'kintone');
  const wp = await W.openWalkHtml(browser, file, errors, VIEW);
  await W.clickAt(wp, '#wk-stage .wkh-tile[data-wgo="design"]', '備品貸出');
  await W.clickAt(wp, '#wk-stage .part.wk-go', '取引先を見る');
  const b = await W.bandState(wp);
  const ok = b.msg.includes('取引先') && b.msg.includes('この HTML には入っていません') && b.where.includes('画面設計「備品貸出」');
  if (!ok) fails.push('10 範囲の外の通知');
  console.log(`${ok ? 'OK' : 'NG'} 10 操作確認用 HTML の範囲の外の通知: 「${b.msg}」／ 場所「${b.where}」`);
  await shot(wp, '10_範囲の外の画面へのボタンを押した時の通知（操作確認用HTML）');
  await wp.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch(W.launchOptions());
  try {
    const page = await W.openSampleApp(browser, errors, VIEW);
    await shootKintone(page);
    await shootSalesforce(page);
    await shootClaude(page);
    await shootOutOfScope(browser, page);
  } finally {
    await browser.close();
  }
  if (errors.length) fails.push(`ページのエラー ${errors.length} 件`);
  console.log(fails.length ? `NG ${fails.length} 件: ${fails.join('・')}` : 'OK 全部の確かめが合った');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error('NG', e);
  process.exit(1);
});
