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
// 始めた時の画面は、ホーム画面（.wkh）か、Salesforce のアプリの最初の画面（画面設計の一覧の画面。v2.1.0 の受入修正）
async function startWalk(page) {
  await page.click('[data-action="sys-walk-start"]');
  await page.waitForSelector('#walk-root #wk-stage .screen');
  await W.sleep(150);
}
// Salesforce のナビゲーションバーの今の状態（アプリ名と、タブの文字。下線のタブに「（下線）」を付ける）
const sfNav = (page) => page.evaluate(() => ({
  app: (document.querySelector('#wk-stage .sfb-app') || {}).textContent || '',
  tabs: [...document.querySelectorAll('#wk-stage .sfb-nav .sfb-tab')].map((el) => el.textContent.trim() + (el.classList.contains('on') ? '（下線）' : '')).join('・'),
}));
async function expectNav(page, want, label) {
  const n = await sfNav(page);
  const ok = n.app === want.app && n.tabs === want.tabs;
  if (!ok) fails.push(label);
  console.log(`${ok ? 'OK' : 'NG'} ${label}: アプリ「${n.app}」・タブ「${n.tabs}」（期待「${want.app}」「${want.tabs}」）`);
}
async function endWalk(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#walk-root'));
}

// 帯の下の通知が want を含むかを確かめて、ログに出力する
async function expectMsg(page, want, label) {
  const b = await W.bandState(page);
  const ok = !!b.msg && b.msg.includes(want);
  if (!ok) fails.push(label);
  console.log(`${ok ? 'OK' : 'NG'} ${label}: 通知「${b.msg}」（期待「${want}」を含む）`);
}

// 01〜04・11・12: kintone（システムの画面の入口・共通ヘッダーとポータル・スペースの画面・画面設計の画面のアプリの帯・サイドメニュー・通知から詳細の画面）。
// ポータルの［未処理］を描くため、案件管理にステータスの項目を追加してから撮る
async function shootKintone(page) {
  await page.evaluate(() => window.__test__.aiDispatch('edit_items', { design: '案件管理', ops: [{ op: 'add', name: 'ステータス', type: 'status', props: { states: ['未着手', '対応中', '完了'] } }] },
    { session: 's-1', client: 'claude-code' }));
  await page.evaluate(() => { const T = window.__test__; T.aiView.cards.clear(); T.aiView.band = null; T.aiView.warn = null; T.goHome(); });
  await W.sleep(150);
  await page.click('.sys-list .sys-sec[data-target="kintone"] button.nm'); // 最初の画面の左の一覧の、システムの見出し名
  await page.waitForFunction(() => window.__test__.ui.view === 'system');
  await page.click('#sys-list .sys-entry[data-panel="walk"]');
  await W.sleep(150);
  await expectInCard(page);
  await shot(page, '01_システムの画面（kintone）の入口［操作確認］');
  await startWalk(page);
  await expectWhere(page, 'システム「kintone」／ ポータル', '02 ポータル');
  await shot(page, '02_kintoneのポータル');
  // 11: 共通ヘッダーの［サイドメニュー］
  await W.clickAt(page, '#wk-stage .wkk-head [data-wgo="menu"]');
  await shot(page, '11_kintoneのサイドメニュー');
  await W.clickAt(page, '#wk-stage .wkk-menu [data-wgo="space"]', '営業管理');
  await expectWhere(page, 'スペース「営業管理」', '03 サイドメニューからスペース');
  await page.mouse.move(5, 790);
  await shot(page, '03_スペースの画面');
  await W.clickAt(page, '#wk-stage .wkk-c-app [data-wgo="design"]', '顧客管理');
  await expectWhere(page, '画面設計「顧客管理」／ 画面「一覧」', '04 顧客管理の一覧');
  const crumb = await W.rectOf(page, '#wk-stage .wkk-crumb .wk-go', '営業管理');
  if (!crumb) throw new Error('アプリの帯のパンくず「スペース: 営業管理」に押せる印が付いていない');
  await page.mouse.move(crumb.x, crumb.y);
  await shot(page, '04_kintoneの画面設計の画面（アプリの帯のパンくずにマウスを乗せた所）');
  await W.clickAt(page, '#wk-stage .wkk-head .wkk-hb[data-wgo="none"]', null); // 共通ヘッダーの［通知一覧］
  await expectMsg(page, '通知一覧は、この試作品には入っていません', '04 共通ヘッダーの［通知一覧］の通知');
  await W.clickAt(page, '#wk-stage .wkk-tools [data-wgo="none"]', null); // パンくずの行の右端の［アプリの設定］（歯車）
  await expectMsg(page, 'アプリの設定は、この試作品には入っていません', '04 パンくずの行の［アプリの設定］の通知');
  await W.clickAt(page, '#wk-stage .wkk-crumb .wkk-cr-home');
  await expectWhere(page, 'システム「kintone」／ ポータル', '04 パンくずの家でポータルへ');
  // 12: 通知のカード → 詳細の画面（アプリの帯に［レコードを編集する］）
  await W.clickAt(page, '#wk-stage .wkk-note', '案件管理');
  await expectWhere(page, '画面設計「案件管理」／ 画面「案件の詳細」', '12 通知から案件管理の詳細の画面');
  const crumbs = await page.evaluate(() => [...document.querySelectorAll('#wk-stage .wkk-crumb .wkk-cr')].map((el) => el.textContent));
  const crumbOk = crumbs.includes('一覧: （すべて）') && crumbs.some((t) => t.startsWith('レコード: ')) && crumbs.includes('アプリ: 案件管理');
  if (!crumbOk) fails.push('12 詳細の画面のパンくず');
  console.log(`${crumbOk ? 'OK' : 'NG'} 12 詳細の画面のパンくず: ${crumbs.join(' ＞ ')}`);
  await page.mouse.move(5, 790);
  await shot(page, '12_kintoneの通知から詳細の画面（レコードを編集する）');
  await W.clickAt(page, '#wk-stage .wkk-crumb .wkk-cr-home');
  // アプリの中でも、範囲の外（Salesforce の取引先）へ移るボタンでは移らずに、帯の下で知らせる（操作確認用 HTML と同じ。検査の B6）
  await W.clickAt(page, '#wk-stage .wkk-c-app [data-wgo="design"]', '備品貸出');
  await W.clickAt(page, '#wk-stage .part.wk-go', '取引先を見る');
  await expectMsg(page, '（システム「kintone」の操作確認には入っていません）', 'アプリの中で範囲の外のボタンを押すと知らせる');
  await expectWhere(page, 'システム「kintone」／ 画面設計「備品貸出」', 'アプリの中で範囲の外のボタンを押しても移らない');
  await endWalk(page);
}

// 05〜07・09: Salesforce（アプリの最初の画面・アプリの切り替え・アプリケーションランチャー・一時タブ・画面設計の画面の帯のタブ・幅 1264 の帯）
async function shootSalesforce(page) {
  await openWalkPanel(page, 'salesforce');
  await startWalk(page);
  // アプリ「営業」は、画面種別がホームの画面（ダッシュボード）を持つので、タブ「ホーム」を置き、その画面から始まる（v2.1.0 段階 4・受入修正）。
  // 画面設計「ダッシュボード」は、画面種別がホームの画面だけなので、タブに並べない（検査の B7）
  await expectWhere(page, 'システム「Salesforce」／ アプリ「営業」／ ホーム', '05c ダッシュボードのホーム');
  const dash = await page.evaluate(() => ({
    scr: !!document.querySelector('#wk-stage .screen.wsf-homescr'),
    tabs: [...document.querySelectorAll('#wk-stage .sfb-nav .sfb-tab')].map((el) => el.textContent.trim() + (el.classList.contains('on') ? '（下線）' : '')),
    graphs: document.querySelectorAll('#wk-stage .part.pt-graph').length,
  }));
  const dashOk = dash.scr && dash.graphs === 5 && dash.tabs.join('・') === 'ホーム（下線）・取引先・商談';
  if (!dashOk) fails.push('05c ダッシュボードのホーム');
  console.log(`${dashOk ? 'OK' : 'NG'} 05c ダッシュボードのホーム:`, JSON.stringify(dash));
  await shot(page, '05c_ダッシュボードのホーム');
  // アプリの切り替え: クイックビューのアプリの行で「サポート」へ。ホームの画面がないので、タブ「ホーム」を置かず、先頭のタブ（ケース）の一覧の画面から始まる
  await W.clickAt(page, '#wk-stage .sfb-waffle.wk-go');
  await W.clickAt(page, '#wk-stage .wsf-quick li.wk-go', 'サポート');
  await expectWhere(page, 'システム「Salesforce」／ アプリ「サポート」／ 画面設計「ケース」／ 画面「一覧」', '05 サポートの最初の画面');
  await expectNav(page, { app: 'サポート', tabs: 'ケース（下線）' }, '05 サポートのナビゲーションバー');
  await shot(page, '05_アプリの切り替え（サポートの最初の画面）');
  await shootFullSize(page, '05b_アプリの切り替え（サポートの最初の画面・等倍）');
  // 3×3 の点 → クイックビュー（場所は変わらない）→［すべて表示］→ アプリケーションランチャーのウィンドウ（v2.1.0 段階 4）
  await W.clickAt(page, '#wk-stage .sfb-waffle.wk-go');
  const quickOk = !!(await W.rectOf(page, '#wk-stage .wsf-quick'));
  if (!quickOk) fails.push('06 クイックビューが開かない');
  console.log(`${quickOk ? 'OK' : 'NG'} 06 3×3 の点でクイックビューが開く`);
  await expectWhere(page, 'アプリ「サポート」／ 画面設計「ケース」', '06 クイックビューを開いても場所は変わらない');
  await shot(page, '06a_クイックビュー');
  await W.clickAt(page, '#wk-stage .wsf-quick-all .wk-go', 'すべて表示');
  await expectWhere(page, 'アプリケーションランチャー', '06 アプリケーションランチャー');
  await shot(page, '06_アプリケーションランチャー');
  // すべての項目の「取引先」（アプリ「営業」の画面設計）: アプリはサポートのまま、ナビゲーションバーの末尾の一時タブ「*取引先」で開く
  await W.clickAt(page, '#wk-stage .wsf-items .wk-go', '取引先');
  await expectWhere(page, 'アプリ「サポート」／ 画面設計「取引先」／ 画面「一覧」', '07 一時タブで取引先の一覧');
  await expectNav(page, { app: 'サポート', tabs: 'ケース・*取引先（下線）' }, '07 一時タブ');
  await shot(page, '07a_一時タブ（サポートで取引先を開いた所）');
  await page.mouse.move(5, 790); // 帯から離す
  await shootNarrowBand(page); // ［← 戻る（アプリケーションランチャー）］がいちばん長い所で撮る
  // クイックビューで「営業」へ切り替えると、一時タブを消し、ダッシュボードのホーム
  await W.clickAt(page, '#wk-stage .sfb-waffle.wk-go');
  await W.clickAt(page, '#wk-stage .wsf-quick li.wk-go', '営業');
  await expectWhere(page, 'システム「Salesforce」／ アプリ「営業」／ ホーム', '07 営業へ切り替える');
  await expectNav(page, { app: '営業', tabs: 'ホーム（下線）・取引先・商談' }, '07 営業へ切り替えると一時タブを消す');
  await W.clickAt(page, '#wk-stage .sfb-nav .sfb-tab.wk-go', '取引先');
  await expectWhere(page, 'アプリ「営業」／ 画面設計「取引先」／ 画面「一覧」', '07 取引先の一覧');
  const tab = await W.rectOf(page, '#wk-stage .screen-band .sfb-tab.wk-go', '商談');
  if (!tab) throw new Error('帯のタブ「商談」に押せる印が付いていない');
  await page.mouse.move(tab.x, tab.y);
  await shot(page, '07_Salesforceの画面設計の画面（帯のタブにマウスを乗せた所）');
  await W.clickAt(page, '#wk-stage .screen-band .sfb-tab.wk-go', '商談');
  await expectWhere(page, '画面設計「商談」／ 画面「一覧」', '07 タブ「商談」で商談の一覧へ');
  // ナビゲーションバーは、アプリ「営業」のタブ。今の画面設計のタブに下線
  await expectNav(page, { app: '営業', tabs: 'ホーム・取引先・商談（下線）' }, '07 画面設計の画面のタブ');
  await W.clickAt(page, '#wk-stage .screen-band .sfb-tab.wk-go', 'ホーム');
  await expectWhere(page, 'システム「Salesforce」／ アプリ「営業」／ ホーム', '07 タブ「ホーム」でダッシュボードのホームへ');
  await endWalk(page);
}

// ホーム画面を等倍（倍率 1）で撮る。画面の幅 1280 と高さが帯の下の欄に収まるビューポートにし、撮った後に 1280×800 に戻す（実際の画面の画像と見比べるため。v2.1.0 段階 4）
async function shootFullSize(page, name) {
  const h = await page.evaluate(() => parseFloat(document.querySelector('#wk-stage .screen').style.height));
  await page.setViewport({ width: 1280 + 48, height: Math.ceil(h) + 44 + 48 });
  await W.sleep(200);
  const k = await page.evaluate(() => document.querySelector('#wk-stage .wk-fit').dataset.scale);
  if (k !== '1') fails.push(`${name} の倍率 ${k}`);
  console.log(`${k === '1' ? 'OK' : 'NG'} ${name}: 倍率 ${k}`);
  await shot(page, name);
  await page.setViewport(VIEW);
  await W.sleep(200);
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
  await W.clickAt(wp, '#wk-stage .wkk-c-app [data-wgo="design"]', '備品貸出');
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
